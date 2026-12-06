'use strict';

const config = require('./config');

/**
 * The Palaestra's rating engine (planning/the-palaestra-design.md §4; RA1, RA2,
 * RA6, RA8, RA9, RA10, LG7; P-203 / #960). Pure: no Firestore, no clock of its
 * own. One rating per player across every league and game type, fitted from
 * the whole history of games at once.
 *
 * The model is Bradley–Terry on Fargo's base-2 scale: a 100-point gap is 2:1
 * odds in a single game,
 *
 *   P(A wins a game) = 1 / (1 + 2^(-(R_A - R_B) / 100)).
 *
 * The fit maximises the weighted log-likelihood of every game, plus a weak
 * Gaussian prior on each player's seed (σ = PRIOR_SIGMA), which keeps a
 * player with no wins (or no losses) finite and pins the scale, as
 * Bradley–Terry is otherwise unchanged by adding the same number to everyone.
 * The objective is strictly concave, so it has one answer; it is found by
 * Newton steps on one player at a time, sweeping until no rating moves.
 *
 * What counts (§4.1): every final match (`status: 'final'`), league or
 * tournament; never a void, a forfeit, or a match still being played (LG7).
 * A match whose games are recorded one by one (`games[]`, from the live
 * scorer, P-302) counts each game, a break-and-run (`flags` holding
 * BREAK_AND_RUN) weighing BR_WEIGHT for the runner's win and the opponent's
 * loss (RA8); otherwise its score counts, each game as 1. Every game weighs
 * 0.5^(ageDays / HALF_LIFE_DAYS) by the age of its match (RA9).
 */

const SCALE = 100; // rating points for 2:1 odds
const K = Math.LN2 / SCALE; // d/dR of the log-odds
const DAY = 24 * 60 * 60 * 1000;

// The flag a recorded game carries for a break-and-run (P-302 writes it).
const BREAK_AND_RUN = 'breakAndRun';

const TOLERANCE = 1e-6; // rating points: a sweep that moves nobody more is done
const MAX_SWEEPS = 2000;
const MAX_STEP = 200; // a Newton step is held to this, so a first guess far off can't overshoot

// The chance A beats B in one game.
function gameOdds(ra, rb) {
  return 1 / (1 + Math.pow(2, -(ra - rb) / SCALE));
}

// What a game weighs at an age in days: half every HALF_LIFE_DAYS.
function decay(ageDays, halfLifeDays = config.HALF_LIFE_DAYS) {
  if (!(ageDays > 0)) return 1;
  return Math.pow(0.5, ageDays / halfLifeDays);
}

// A player's rating as shown (§4.2): the seed fades out over their first
// PROVISIONAL_GAMES, and they are provisional until then.
function shown(seed, fit, games) {
  const w = Math.max(0, 1 - games / config.PROVISIONAL_GAMES);
  const displayRating = w * seed + (1 - w) * (typeof fit === 'number' ? fit : seed);
  return {
    displayRating,
    tier: config.tierFor(displayRating).tier,
    provisional: games < config.PROVISIONAL_GAMES,
  };
}

const millisOf = (t) => {
  if (t === null || t === undefined) return null;
  if (typeof t === 'number') return t;
  if (t instanceof Date) return t.getTime();
  if (typeof t.toMillis === 'function') return t.toMillis();
  return null;
};

const wholeGames = (n) => (Number.isInteger(n) && n >= 0 ? n : 0);

// The games a match contributes: `{ winner, loser, weight, games }` rows, where
// `weight` is before decay (1, or BR_WEIGHT for a break-and-run) and `games`
// how many real games the row stands for. Nothing for a match that doesn't
// count, or that doesn't name two players.
function gamesOf(match) {
  if (!match || match.status !== 'final') return [];
  const ids = Array.isArray(match.playerIds) ? match.playerIds : [];
  if (ids.length !== 2 || ids[0] === ids[1] || !ids[0] || !ids[1]) return [];
  const [a, b] = ids;
  const rows = [];
  if (Array.isArray(match.games) && match.games.length) {
    for (const game of match.games) {
      if (!game || (game.winnerId !== a && game.winnerId !== b)) continue;
      const winner = game.winnerId;
      const loser = winner === a ? b : a;
      const br = Array.isArray(game.flags) && game.flags.includes(BREAK_AND_RUN);
      rows.push({ winner, loser, weight: br ? config.BR_WEIGHT : 1, games: 1 });
    }
    return rows;
  }
  const score = match.score || {};
  const sa = wholeGames(score[a]);
  const sb = wholeGames(score[b]);
  if (sa) rows.push({ winner: a, loser: b, weight: sa, games: sa });
  if (sb) rows.push({ winner: b, loser: a, weight: sb, games: sb });
  return rows;
}

/**
 * Fits every player's rating.
 *
 *   fit({ players, matches, now, halfLifeDays?, priorSigma? })
 *     players: { [id]: { seedRating } }   (a missing seed is DEFAULT_SEED)
 *     matches: [{ status, playerIds, score, games?, finalAt?, startedAt? }]
 *     now: milliseconds, the time the games' ages are counted to
 *
 * Returns `{ ratings: { [id]: { fitRating, displayRating, tier, provisional,
 * games, gamesWon } }, iterations, converged, matches }`, where `matches` is
 * how many counted. A player met in a match but missing from `players` is fitted
 * on the default seed so their opponents' results still count, and is left
 * out of `ratings`. A rating is rounded to the hundredth, so a fit run again
 * on the same games says the same.
 */
function fit({
  players,
  matches,
  now,
  halfLifeDays = config.HALF_LIFE_DAYS,
  priorSigma = config.PRIOR_SIGMA,
}) {
  if (typeof now !== 'number' || !Number.isFinite(now)) throw new Error('fit needs `now`.');
  const known = Object.keys(players || {});
  const seed = {};
  for (const id of known) {
    const s = players[id] && players[id].seedRating;
    seed[id] = typeof s === 'number' && Number.isFinite(s) ? s : config.DEFAULT_SEED;
  }

  // Weighted wins of i over j, and plain game counts.
  const wins = new Map(); // i -> Map(j -> weighted wins of i over j)
  const games = {};
  const won = {};
  const add = (i, j, w) => {
    if (!wins.has(i)) wins.set(i, new Map());
    const row = wins.get(i);
    row.set(j, (row.get(j) || 0) + w);
  };
  let counted = 0;
  for (const match of matches || []) {
    const rows = gamesOf(match);
    if (!rows.length) continue;
    counted++;
    const at = millisOf(match.finalAt) ?? millisOf(match.startedAt) ?? now;
    const w = decay((now - at) / DAY, halfLifeDays);
    for (const row of rows) {
      for (const id of [row.winner, row.loser]) {
        if (!(id in seed)) seed[id] = config.DEFAULT_SEED;
        games[id] = games[id] || 0;
        won[id] = won[id] || 0;
      }
      add(row.winner, row.loser, row.weight * w);
      add(row.loser, row.winner, 0); // so the loser sees the pair too
      games[row.winner] += row.games;
      games[row.loser] += row.games;
      won[row.winner] += row.games;
    }
  }

  // Each player's opponents: [j, wins of i over j, wins of j over i].
  const ids = Object.keys(seed);
  const opponents = {};
  for (const i of ids) {
    const row = wins.get(i) || new Map();
    opponents[i] = [...row.keys()].map((j) => [j, row.get(j) || 0, wins.get(j)?.get(i) || 0]);
  }

  // Newton steps, one player at a time, from the seeds.
  const r = { ...seed };
  const precision = 1 / (priorSigma * priorSigma);
  let iterations = 0;
  let converged = false;
  while (iterations < MAX_SWEEPS) {
    iterations++;
    let moved = 0;
    for (const i of ids) {
      let g = -(r[i] - seed[i]) * precision;
      let h = -precision;
      for (const [j, wij, wji] of opponents[i]) {
        const n = wij + wji;
        if (!n) continue;
        const p = gameOdds(r[i], r[j]);
        g += K * (wij - n * p);
        h -= K * K * n * p * (1 - p);
      }
      let step = -g / h;
      if (step > MAX_STEP) step = MAX_STEP;
      if (step < -MAX_STEP) step = -MAX_STEP;
      r[i] += step;
      if (Math.abs(step) > moved) moved = Math.abs(step);
    }
    if (moved < TOLERANCE) {
      converged = true;
      break;
    }
  }

  const round = (x) => Math.round(x * 100) / 100;
  const ratings = {};
  for (const id of known) {
    const g = games[id] || 0;
    const fitRating = round(r[id]);
    const view = shown(seed[id], fitRating, g);
    ratings[id] = {
      fitRating,
      displayRating: round(view.displayRating),
      tier: view.tier,
      provisional: view.provisional,
      games: g,
      gamesWon: won[id] || 0,
    };
  }
  return { ratings, iterations, converged, matches: counted };
}

module.exports = { SCALE, BREAK_AND_RUN, gameOdds, decay, shown, gamesOf, fit };
