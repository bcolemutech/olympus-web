'use strict';

const { FieldValue } = require('firebase-admin/firestore');
const cycles = require('./cycles');

/**
 * A league's standings (planning/the-palaestra-design.md §7.4; LG6, LG9,
 * LG11; P-206 / #963), rebuilt whole from its matches, so a result, an edit
 * and a void all come out right by building again:
 *
 *   - 2 points for a match win, 1 for a hill loss (the loser one game short
 *     of their race), 0 for any other loss (LG6);
 *   - ranked by match wins, then points, then game win % (LG9), equal on all
 *     three sharing a rank, listed by name;
 *   - only the league's own final and forfeit matches count (not a
 *     tournament's, nor a live or void one);
 *   - a forfeit (CY3; P-402 / #1029) is a match won and a match lost with no
 *     games: the player who didn't forfeit gets a match win and 2 points
 *     (`forfeitsFor` counts them), the one who did a match loss and 0
 *     (`forfeitsAgainst`); if both forfeited, each has a loss. Game W–L, game
 *     win % and hill losses are untouched;
 *   - `behind` is each player's overdue pairings in the league's cycle
 *     (./cycles.js; D7, D11, P-401), from its pairings as they are now;
 *   - a player who has left (LG11) has no row; their results stay in their
 *     opponents' rows.
 *
 * A row, `palaestra_leagues/{id}/standings/{playerId}`, is
 *   { rank, points, mw, ml, gw, gl, hillLosses, forfeitsFor, forfeitsAgainst,
 *     behind, name, tier, displayRating, provisional, games, updatedAt }
 *
 *   const standings = createStandingsService({ db });
 *   standings.rebuild(['tue'])                       // reads what it needs
 *   standings.rebuild(null, { matches, players })    // every league, from these
 */

const LEAGUES = 'palaestra_leagues';
const MATCHES = 'palaestra_matches';
const PLAYERS = 'palaestra_players';
const CHUNK = 400;

const COUNTED = ['points', 'mw', 'ml', 'gw', 'gl', 'hillLosses', 'forfeitsFor', 'forfeitsAgainst'];
const SHOWN = ['name', 'tier', 'displayRating', 'provisional', 'games'];

const zero = () => ({
  points: 0,
  mw: 0,
  ml: 0,
  gw: 0,
  gl: 0,
  hillLosses: 0,
  forfeitsFor: 0,
  forfeitsAgainst: 0,
});

// Whether a match counts toward a league's table.
function counts(match, leagueId) {
  return (
    match.leagueId === leagueId &&
    (match.status === 'final' || match.status === 'forfeit') &&
    !match.tournamentId &&
    Array.isArray(match.playerIds) &&
    match.playerIds.length === 2
  );
}

// The winner of a final match: the one named, or the one at their target.
function winnerOf(match) {
  if (match.winnerId) return match.winnerId;
  const score = match.score || {};
  const race = match.race || {};
  return match.playerIds.find((id) => race[id] && score[id] === race[id]) || null;
}

// Each player's counts in a league from its matches: `{ [id]: counts }` for
// the ids given, whoever they played.
function tally(leagueId, playerIds, matches) {
  const rows = {};
  playerIds.forEach((id) => (rows[id] = zero()));
  for (const match of matches) {
    if (!counts(match, leagueId)) continue;
    if (match.status === 'forfeit') {
      // Those who forfeited lose; the other player, if there is one, wins.
      const by = (match.forfeit && match.forfeit.byIds) || [];
      for (const id of match.playerIds) {
        const row = rows[id];
        if (!row) continue;
        if (by.includes(id)) {
          row.ml += 1;
          row.forfeitsAgainst += 1;
        } else {
          row.mw += 1;
          row.points += 2;
          row.forfeitsFor += 1;
        }
      }
      continue;
    }
    const winner = winnerOf(match);
    if (!winner) continue;
    const score = match.score || {};
    const race = match.race || {};
    const [a, b] = match.playerIds;
    for (const [id, other] of [
      [a, b],
      [b, a],
    ]) {
      const row = rows[id];
      if (!row) continue;
      row.gw += score[id] || 0;
      row.gl += score[other] || 0;
      if (id === winner) {
        row.mw += 1;
        row.points += 2;
      } else {
        row.ml += 1;
        if (typeof race[id] === 'number' && score[id] === race[id] - 1) {
          row.hillLosses += 1;
          row.points += 1;
        }
      }
    }
  }
  return rows;
}

const winPct = (row) => (row.gw + row.gl ? row.gw / (row.gw + row.gl) : 0);

// Rows `{ id, name, mw, points, gw, gl }` in their order, each with its
// `rank`: by match wins, then points, then game win %; equal on all three
// share the rank (1, 2, 2, 4) and are listed by name.
function rank(rows) {
  const key = (r) => [r.mw, r.points, winPct(r)];
  const sorted = [...rows].sort((x, y) => {
    const [a, b] = [key(x), key(y)];
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return b[i] - a[i];
    return String(x.name || '').localeCompare(String(y.name || '')) || (x.id < y.id ? -1 : 1);
  });
  let previous = null;
  sorted.forEach((row, i) => {
    const same = previous && key(previous).every((v, j) => v === key(row)[j]);
    row.rank = same ? previous.rank : i + 1;
    previous = row;
  });
  return sorted;
}

// The table for one league: its rows by player id, ranked.
function build(leagueId, playerIds, matches, players) {
  const counted = tally(leagueId, playerIds, matches);
  const rows = playerIds.map((id) => {
    const p = players[id] || {};
    return {
      id,
      ...counted[id],
      name: p.name || 'Unknown player',
      tier: p.tier === undefined ? null : p.tier,
      displayRating: typeof p.displayRating === 'number' ? p.displayRating : null,
      provisional: p.provisional === undefined ? true : !!p.provisional,
      games: p.games || 0,
    };
  });
  return rank(rows);
}

function createStandingsService({ db }) {
  const leaguesRef = db.collection(LEAGUES);

  // Rebuilds the standings of the leagues named (null: every league). With
  // `matches` (every final match) and `players` (by id) it reads neither.
  // Writes only the rows that change, and deletes those of players who left.
  async function rebuild(leagueIds, given = {}) {
    const leagueSnaps = leagueIds
      ? leagueIds.length
        ? await db.getAll(...leagueIds.map((id) => leaguesRef.doc(id)))
        : []
      : (await leaguesRef.get()).docs;
    const ops = [];
    let written = 0;
    let removed = 0;
    for (const leagueSnap of leagueSnaps) {
      if (!leagueSnap.exists) continue;
      const league = leagueSnap.data();
      const playerIds = Array.isArray(league.playerIds) ? league.playerIds : [];
      const ref = leagueSnap.ref;
      const [matches, players, existing, pairings] = await Promise.all([
        given.matches ||
          db
            .collection(MATCHES)
            .where('leagueId', '==', leagueSnap.id)
            .get()
            .then((s) => s.docs.map((d) => d.data())),
        given.players ||
          (playerIds.length
            ? db
                .getAll(...playerIds.map((id) => db.collection(PLAYERS).doc(id)))
                .then((snaps) =>
                  Object.fromEntries(snaps.filter((s) => s.exists).map((s) => [s.id, s.data()]))
                )
            : {}),
        ref.collection('standings').get(),
        ref
          .collection('pairings')
          .get()
          .then((s) => s.docs.map((d) => d.data())),
      ]);
      const was = new Map(existing.docs.map((d) => [d.id, d.data()]));
      const behind = cycles.behind(league, pairings);
      const inLeague = new Set(playerIds);
      for (const row of build(leagueSnap.id, playerIds, matches, players)) {
        const old = was.get(row.id) || {};
        const next = { rank: row.rank, behind: behind[row.id] || 0 };
        [...COUNTED, ...SHOWN].forEach((k) => (next[k] = row[k]));
        const changed = Object.keys(next).some((k) => old[k] !== next[k]);
        if (!changed && was.has(row.id)) continue;
        const doc = { ...next, updatedAt: FieldValue.serverTimestamp() };
        ops.push((b) => b.set(ref.collection('standings').doc(row.id), doc, { merge: true }));
        written++;
      }
      for (const id of was.keys()) {
        if (inLeague.has(id)) continue;
        ops.push((b) => b.delete(ref.collection('standings').doc(id)));
        removed++;
      }
    }
    for (let i = 0; i < ops.length; i += CHUNK) {
      const batch = db.batch();
      ops.slice(i, i + CHUNK).forEach((op) => op(batch));
      await batch.commit();
    }
    return { leagues: leagueSnaps.filter((s) => s.exists).length, written, removed };
  }

  return { rebuild };
}

module.exports = { createStandingsService, tally, rank, build, counts, winPct };
