'use strict';

const { z } = require('zod');
const { HttpsError } = require('firebase-functions/v2/https');
const { ToolError } = require('../../registry');
const { PRIMARY_ORIGIN } = require('../../config');
const config = require('../../../palaestra/config');
const races = require('../../../palaestra/race');
const breaks = require('../../../palaestra/breaks');
const cycles = require('../../../palaestra/cycles');
const { checkScore, GAME_TYPES } = require('../../../palaestra/matches');
const { pairingId } = require('../../../palaestra/players');

// The Palaestra's MCP connector (planning/the-palaestra-design.md §12; PL4,
// PL10, PL11; P-207 / #964). Mounted at /mcp/palaestra, for the Palaestra's
// app admins only: `requires` (functions/mcp/registry.js) has the consent
// page, every refresh and every request check the `palaestra` role of
// `admin` as well as the `palaestra` app, against the user's claims as they
// are now. It reads leagues, standings, players, matches and races, and sets
// them up from Claude.
//
// Every write is the callables' own code (functions/palaestra/*.js: players,
// leagues, matches, the recompute), given the caller `{ uid, appAdmin: true,
// actor: 'mcp:<uid>' }`, so the connector never skips a check, and each audit
// entry names it. What those refuse comes back as the tool's error, in the
// same words. Ratings and standings follow a result through the trigger on
// `palaestra_matches` (P-203, P-206), as they do for the page.
//
// Players and leagues are named by id, or by a name only one has (a player
// also by a nickname only one has), as the Muse's elements are.
//
// Later epics add their tools here (PL10): the live scorer's (P-300), the
// rolling round-robin's (P-400: `advance_cycle`, and the cycle in
// `get_league`, `get_standings` and `preview_race`, P-401; `record_forfeit`,
// `overdue_report` and `apply_sweep`, with forfeits in `list_matches` and
// `get_match`, P-402; `list_audit`, the change log, P-403) and tournaments'
// (P-500: `list_tournaments`, `create_tournament`, `set_tournament_entrants`,
// `start_tournament`, `get_tournament`, and `record_match` on a bracket match,
// P-502; `tournament_forfeit` and `cancel_tournament`, and `edit_match`,
// `edit_games` and `void_match` putting a bracket right, P-503). Tournaments
// are named as leagues are.

const APP_ID = 'palaestra';
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const PLAYERS = 'palaestra_players';
const LEAGUES = 'palaestra_leagues';
const MATCHES = 'palaestra_matches';
const TOURNAMENTS = 'palaestra_tournaments';
const AUDIT = 'palaestra_audit';
const AUDIT_MAX = 100;
const LIST_MAX = 500;
const HISTORY_MAX = 50;
const MATCH_SCAN = 2000;

const readOnly = { readOnlyHint: true, openWorldHint: false };
const writes = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const destructive = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

const PLAYER = z
  .string()
  .min(1)
  .max(200)
  .describe('A player: their id (list_players), or a name or nickname only they have.');
const LEAGUE = z
  .string()
  .min(1)
  .max(200)
  .describe('A league: its id (list_leagues), or a name only it has.');
const MATCH = z.string().regex(ID, 'a match id, from list_matches').describe('A match id.');
const TOURNAMENT = z
  .string()
  .min(1)
  .max(200)
  .describe('A tournament: its id (list_tournaments), or a name only it has.');
const NODE = z
  .string()
  .regex(
    /^(?:[WL]\d{1,2}-\d{1,2}|GF2?)$/,
    'a bracket match, as get_tournament names it: W2-1, L3-2, GF'
  )
  .describe('A bracket match by its place: W2-1 (winners’ round 2, match 1), L3-2, GF or GF2.');
const ROUND_BONUS = z
  .object({
    early: z.number().int().min(0).max(races.ROUND_BONUS_MAX).optional(),
    semifinals: z.number().int().min(0).max(races.ROUND_BONUS_MAX).optional(),
    finals: z.number().int().min(0).max(races.ROUND_BONUS_MAX).optional(),
  })
  .strict()
  .describe(
    'Games added to both players’ races by stage, over the defaults (early 0, semifinals 1, finals 2).'
  );
const SEED = z
  .number()
  .int()
  .min(config.SEED_MIN)
  .max(config.SEED_MAX)
  .describe(
    `A seed rating on the Fargo scale, ${config.SEED_MIN} to ${config.SEED_MAX} ` +
      `(${config.DEFAULT_SEED} if left out): where the player starts. It fades as they ` +
      `play and is fixed once they have ${config.PROVISIONAL_GAMES} games.`
  );
const SETTINGS = z
  .object({
    raceBase: z.number().int().optional().describe('The race two even players play (4).'),
    raceShort: z
      .number()
      .int()
      .optional()
      .describe('The shorter race when both are at or below raceShortAtOrBelow (3).'),
    raceShortAtOrBelow: z.number().int().optional().describe('449 by default.'),
    raceMin: z.number().int().optional().describe('The fewest games anyone races to (2).'),
    raceMax: z.number().int().optional().describe('The most games anyone races to (6).'),
    breakFormat: z
      .enum(config.LEAGUE_LIMITS.breakFormats)
      .optional()
      .describe('Who breaks after the first rack: alternate, or the winner of the last.'),
    advanceThreshold: z
      .number()
      .optional()
      .describe('The share of pairings played that moves the cycle on (0.75).'),
    overdueThreshold: z
      .number()
      .int()
      .optional()
      .describe('Past cycles a pairing owes before the sweep lists it (2).'),
    cycleLimit: z
      .number()
      .int()
      .nullable()
      .optional()
      .describe('The last cycle, or null for an open-ended league. Not below the cycle it is in.'),
  })
  .strict()
  .describe('Only the settings to change; the rest stay as they are (or the defaults).');
const ADMINS = z
  .array(z.string().min(1).max(320))
  .max(config.LEAGUE_LIMITS.maxAdmins)
  .describe(
    'The league’s admins, by Olympus user id or email: the whole list. Each needs The ' +
      'Palaestra already (invite_player gives it).'
  );
const GAME = z.union(GAME_TYPES.map((n) => z.literal(n))).describe('The game: 8, 9 or 10 (-ball).');

// ── Shapes ──────────────────────────────────────────────
// Timestamps as ISO text, anything else as stored.
function out(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return value;
  if (typeof value.toDate === 'function') return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(out);
  const o = {};
  for (const key of Object.keys(value)) {
    const v = out(value[key]);
    if (v !== undefined) o[key] = v;
  }
  return o;
}

const round1 = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 10) / 10 : n);
const tierOf = (rating) => {
  const t = config.tierFor(rating);
  return t ? { tier: t.tier, tierName: t.name } : { tier: null, tierName: null };
};
const page = (hash) => `${PRIMARY_ORIGIN}/apps/palaestra/#${hash}`;

function playerLine(id, p) {
  return {
    id,
    name: p.name,
    nickname: p.nickname || null,
    ...tierOf(p.displayRating),
    rating: round1(p.displayRating),
    provisional: p.provisional !== false,
    games: p.games || 0,
    linked: !!p.uid,
    leagueIds: p.leagueIds || [],
  };
}

function leagueLine(id, l) {
  return {
    id,
    name: l.name,
    status: l.status,
    players: (l.playerIds || []).length,
    currentCycle: l.currentCycle || 1,
    page: page(`league/${id}`),
  };
}

// Where a league stands in its cycle (cycles.js `progress`), in words too.
function cycleView(league, pairings) {
  const p = cycles.progress(league, pairings);
  const pct = (n) => `${Math.round(n * 100)}%`;
  let says;
  if (p.complete) says = `All ${p.limit} cycles played.`;
  else if (!p.total) says = `Cycle ${p.cycle}: no pairings yet.`;
  else {
    says =
      `Cycle ${p.cycle}${p.limit !== null ? ` of ${p.limit}` : ''}: ` +
      `${p.settled} of ${p.total} pairings played (${pct(p.share)})` +
      (p.limit !== null && p.cycle >= p.limit
        ? ', the last cycle.'
        : `, moves on at ${pct(p.threshold)} (${p.needed}).`);
  }
  return {
    cycle: p.cycle,
    limit: p.limit,
    settled: p.settled,
    total: p.total,
    threshold: p.threshold,
    needed: p.needed,
    complete: p.complete,
    says,
  };
}

// The score as the two players' names would read it: "Ann Lee 4 : 2 Bob Marsh".
function scoreLine(match, names) {
  const [a, b] = match.playerIds;
  const s = match.score || {};
  return `${names[a] || a} ${s[a] ?? 0} : ${s[b] ?? 0} ${names[b] || b}`;
}

// A forfeit's who, how and which cycle (P-402), null for any other match. Its
// racks, if it was a live match conceded, are listed but count for nothing.
function forfeitView(m, names) {
  if (m.status !== 'forfeit' || !m.forfeit) return null;
  const by = (m.forfeit.byIds || []).map((id) => ({ id, name: names[id] || id }));
  return {
    by,
    kind: m.forfeit.kind || 'explicit',
    cycle: m.forfeit.cycle || null,
    says:
      by.length === 1
        ? `${by[0].name} forfeited` +
          (m.winnerId ? `: ${names[m.winnerId] || m.winnerId} is given the match` : '') +
          ', with no games counted.'
        : `${by.map((p) => p.name).join(' and ')} both forfeited: a loss for each, with no games counted.`,
    racksNotCounted: Array.isArray(m.games) ? m.games.length : 0,
  };
}

function matchView(id, m, names) {
  const [a, b] = m.playerIds || [];
  return out({
    id,
    leagueId: m.leagueId,
    tournamentId: m.tournamentId || null,
    status: m.status,
    gameType: m.gameType,
    players: [a, b].map((pid) => ({
      id: pid,
      name: names[pid] || pid,
      raceTo: m.race ? m.race[pid] : null,
      games: m.score ? m.score[pid] : null,
    })),
    score: m.status === 'forfeit' ? null : scoreLine(m, names),
    winner: m.winnerId ? { id: m.winnerId, name: names[m.winnerId] || m.winnerId } : null,
    oddsWeaker: m.race ? m.race.oddsWeaker : null,
    firstBreak: m.firstBreak
      ? { id: m.firstBreak, name: names[m.firstBreak] || m.firstBreak }
      : null,
    breakFormat: m.breakFormat || null,
    startedAt: m.startedAt || null,
    finalAt: m.finalAt || null,
    voidReason: m.voidReason || null,
    forfeit: forfeitView(m, names),
    page: page(`league/${m.leagueId}/matches/${id}`),
  });
}

// A match's racks as the live scorer recorded them (P-302), each with who
// broke it, worked out by breaks.js where the table didn't say otherwise;
// null for a match entered by its final score.
const FLAG_WORDS = {
  breakAndRun: 'break-and-run',
  breakIn: 'money ball on the break',
  moneyScratch: 'scratch on the money ball',
};
function gamesView(m, names) {
  const games = Array.isArray(m.games) ? m.games : [];
  if (!games.length) return null;
  const broke = breaks.breakers(m, games) || [];
  const who = (id) => (id ? { id, name: names[id] || id } : null);
  return games.map((g, i) => ({
    rack: g.rack,
    winner: who(g.winnerId),
    brokeBy: who(g.brokeId || broke[i] || null),
    flags: (g.flags || []).map((f) => FLAG_WORDS[f] || f),
  }));
}

// ── The connector ───────────────────────────────────────
/**
 *   palaestraApp({ db, services })
 *     db: firebase-admin's Firestore
 *     services(): { players, leagues, matches, forfeits, tournaments, preview, ratings }, the
 *       callables' services (functions/palaestra/*.js), built on first use
 */
function palaestraApp({ db, services }) {
  const callerOf = (ctx) => ({ uid: ctx.uid, appAdmin: true, actor: `mcp:${ctx.uid}` });

  // A service's refusal (an HttpsError) as the tool's error, in its words.
  async function run(fn) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof ToolError) throw err;
      if (err instanceof HttpsError && err.code !== 'internal') {
        throw new ToolError(err.message);
      }
      throw err;
    }
  }

  // What a callable answers, as the tool's: its message, then its data.
  const answer = (result) => ({ message: result.message, ...out(result.data || {}) });

  // ── Naming players and leagues ────────────────────────
  // One read of a collection per call, however many names it resolves.
  function resolver(collection, noun, nouns, listTool, { nicknames = false } = {}) {
    let all = null;
    const norm = (s) =>
      String(s || '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase();
    return async function resolve(value) {
      const named = String(value || '').trim();
      if (!named) throw new ToolError(`Name the ${noun}.`);
      if (ID.test(named)) {
        const snap = await db.collection(collection).doc(named).get();
        if (snap.exists) return { id: snap.id, data: snap.data() };
      }
      if (!all) all = (await db.collection(collection).get()).docs;
      const want = norm(named);
      let hits = all.filter((d) => norm(d.get('name')) === want);
      if (!hits.length && nicknames) hits = all.filter((d) => norm(d.get('nickname')) === want);
      if (hits.length === 1) return { id: hits[0].id, data: hits[0].data() };
      if (!hits.length) {
        throw new ToolError(`No ${noun} is called “${named}”. ${listTool} lists them.`);
      }
      throw new ToolError(
        `${hits.length} ${nouns} are called “${named}”: ` +
          hits
            .map((d) => `${d.get('name')} (${d.id})`)
            .sort()
            .join(', ') +
          '. Name one by its id.'
      );
    };
  }
  const players = () => resolver(PLAYERS, 'player', 'players', 'list_players', { nicknames: true });
  const leagues = () => resolver(LEAGUES, 'league', 'leagues', 'list_leagues');
  const tournamentsNamed = () =>
    resolver(TOURNAMENTS, 'tournament', 'tournaments', 'list_tournaments');

  async function namesOf(ids) {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return {};
    const snaps = await db.getAll(...unique.map((id) => db.collection(PLAYERS).doc(id)));
    const names = {};
    snaps.forEach((s) => {
      names[s.id] = s.exists ? s.get('name') : s.id;
    });
    return names;
  }

  async function readMatch(id) {
    const snap = await db.collection(MATCHES).doc(id).get();
    if (!snap.exists) throw new ToolError(`No such match (${id}). list_matches lists them.`);
    return snap.data();
  }

  // ── Read ──────────────────────────────────────────────
  const listLeagues = {
    name: 'list_leagues',
    description:
      'List the leagues: id, name, status (active or archived), how many players and the ' +
      'current cycle.',
    inputSchema: {
      status: z.enum(['active', 'archived']).optional().describe('Only leagues in this state.'),
    },
    annotations: readOnly,
    handler: async (ctx, { status }) => {
      let q = db.collection(LEAGUES);
      if (status) q = q.where('status', '==', status);
      const snap = await q.limit(LIST_MAX).get();
      const list = snap.docs
        .map((d) => leagueLine(d.id, d.data()))
        .sort((x, y) => x.name.localeCompare(y.name));
      return { leagues: list, count: list.length };
    },
  };

  const getLeague = {
    name: 'get_league',
    description:
      'A league: its settings (the race scale and its ends, break format, thresholds), ' +
      'its cycle and how far through it the league is (pairings played of all, and how many ' +
      'move it on), admins (by user id) and its players with tier, rating and behind count ' +
      '(pairings owing a past cycle).',
    inputSchema: { league: LEAGUE },
    annotations: readOnly,
    handler: async (ctx, args) => {
      const { id, data } = await leagues()(args.league);
      const ids = data.playerIds || [];
      const [snaps, pairingSnap] = await Promise.all([
        ids.length ? db.getAll(...ids.map((pid) => db.collection(PLAYERS).doc(pid))) : [],
        db.collection(LEAGUES).doc(id).collection('pairings').get(),
      ]);
      const pairings = pairingSnap.docs.map((d) => d.data());
      const behind = cycles.behind(data, pairings);
      const roster = snaps
        .filter((s) => s.exists)
        .map((s) => ({ ...playerLine(s.id, s.data()), behind: behind[s.id] || 0 }))
        .sort((x, y) => x.name.localeCompare(y.name));
      return out({
        ...leagueLine(id, data),
        cycle: cycleView(data, pairings),
        settings: { ...config.DEFAULT_LEAGUE_SETTINGS, ...(data.settings || {}) },
        admins: data.admins || [],
        players: roster,
        createdAt: data.createdAt || null,
      });
    },
  };

  const getStandings = {
    name: 'get_standings',
    description:
      'A league’s table, as the page shows it: rank, points (2 a win, 1 a hill loss), ' +
      'match and game W–L, hill losses, behind (pairings owing a past cycle), rating and ' +
      'tier, ranked by match wins, then points, then game win %. It follows a result within ' +
      'seconds, once the ratings are refitted.',
    inputSchema: { league: LEAGUE },
    annotations: readOnly,
    handler: async (ctx, args) => {
      const { id, data } = await leagues()(args.league);
      const snap = await db.collection(LEAGUES).doc(id).collection('standings').get();
      const rows = snap.docs
        .map((d) => {
          const r = d.data();
          return {
            rank: r.rank ?? null,
            playerId: d.id,
            name: r.name,
            points: r.points || 0,
            matches: `${r.mw || 0}–${r.ml || 0}`,
            games: `${r.gw || 0}–${r.gl || 0}`,
            mw: r.mw || 0,
            ml: r.ml || 0,
            gw: r.gw || 0,
            gl: r.gl || 0,
            hillLosses: r.hillLosses || 0,
            behind: r.behind || 0,
            rating: round1(r.displayRating),
            tier: r.tier ?? null,
            provisional: r.provisional !== false,
          };
        })
        .sort((x, y) => (x.rank ?? 1e9) - (y.rank ?? 1e9) || x.name.localeCompare(y.name));
      return { league: { id, name: data.name }, standings: rows, page: page(`league/${id}`) };
    },
  };

  const listPlayers = {
    name: 'list_players',
    description:
      'List players by name, with tier, rating, provisional and games: everyone, or those ' +
      'in a league, of a tier, or provisional (or established).',
    inputSchema: {
      league: LEAGUE.optional(),
      tier: z.number().int().min(1).max(9).optional().describe('Tier 1 (Minnow) to 9.'),
      provisional: z
        .boolean()
        .optional()
        .describe(`true: under ${config.PROVISIONAL_GAMES} games; false: established.`),
    },
    annotations: readOnly,
    handler: async (ctx, args) => {
      let q = db.collection(PLAYERS);
      if (args.league) {
        const { id } = await leagues()(args.league);
        q = q.where('leagueIds', 'array-contains', id);
      }
      const snap = await q.limit(LIST_MAX * 4).get();
      const list = snap.docs
        .map((d) => playerLine(d.id, d.data()))
        .filter((p) => args.tier === undefined || p.tier === args.tier)
        .filter((p) => args.provisional === undefined || p.provisional === args.provisional)
        .sort((x, y) => x.name.localeCompare(y.name));
      return { players: list.slice(0, LIST_MAX), count: list.length };
    },
  };

  const getPlayer = {
    name: 'get_player',
    description:
      'A player: their rating (shown, seed and fitted), tier, provisional progress, games ' +
      'won and played, stats, leagues, whether an account is linked, and their latest ' +
      `rating history (up to ${HISTORY_MAX}, newest first).`,
    inputSchema: { player: PLAYER },
    annotations: readOnly,
    handler: async (ctx, args) => {
      const { id, data } = await players()(args.player);
      const hist = await db
        .collection(PLAYERS)
        .doc(id)
        .collection('history')
        .orderBy('at', 'desc')
        .limit(HISTORY_MAX)
        .get();
      return out({
        ...playerLine(id, data),
        tagline: (config.tierFor(data.displayRating) || {}).tagline || null,
        seedRating: data.seedRating,
        fitRating: round1(data.fitRating),
        gamesWon: data.gamesWon || 0,
        provisionalProgress: `${Math.min(data.games || 0, config.PROVISIONAL_GAMES)}/${
          config.PROVISIONAL_GAMES
        }`,
        uid: data.uid || null,
        stats: data.stats || {},
        history: hist.docs.map((d) => ({
          matchId: d.id,
          before: round1(d.get('ratingBefore')),
          after: round1(d.get('ratingAfter')),
          at: d.get('at'),
        })),
      });
    },
  };

  const listMatches = {
    name: 'list_matches',
    description:
      'List matches, newest first: in a league, of a player, in a state (live, final, void, ' +
      'forfeit), or started between two dates. Each with its players, race, score and winner; ' +
      'a forfeit says who forfeited, how (explicit or by the sweep) and for which cycle.',
    inputSchema: {
      league: LEAGUE.optional(),
      player: PLAYER.optional(),
      status: z.enum(['live', 'final', 'void', 'forfeit']).optional(),
      from: z.string().max(40).optional().describe('Started on or after (an ISO date).'),
      to: z.string().max(40).optional().describe('Started before (an ISO date).'),
      limit: z.number().int().min(1).max(200).optional().describe('At most this many (50).'),
    },
    annotations: readOnly,
    handler: async (ctx, args) => {
      const when = (text, what) => {
        if (text === undefined) return null;
        const ms = Date.parse(text);
        if (!Number.isFinite(ms)) throw new ToolError(`${what} is a date, like 2026-12-01.`);
        return ms;
      };
      const from = when(args.from, 'from');
      const to = when(args.to, 'to');
      const leagueId = args.league ? (await leagues()(args.league)).id : null;
      const playerId = args.player ? (await players()(args.player)).id : null;
      // One filter in the query, the rest here: no index for every combination.
      let q = db.collection(MATCHES);
      if (leagueId) q = q.where('leagueId', '==', leagueId);
      else if (playerId) q = q.where('playerIds', 'array-contains', playerId);
      else if (args.status) q = q.where('status', '==', args.status);
      const snap = await q.limit(MATCH_SCAN).get();
      const millis = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : 0);
      const found = snap.docs
        .map((d) => ({ id: d.id, m: d.data() }))
        .filter(({ m }) => !playerId || (m.playerIds || []).includes(playerId))
        .filter(({ m }) => !args.status || m.status === args.status)
        .filter(({ m }) => from === null || millis(m.startedAt) >= from)
        .filter(({ m }) => to === null || millis(m.startedAt) < to)
        .sort((x, y) => millis(y.m.startedAt) - millis(x.m.startedAt));
      const shown = found.slice(0, args.limit || 50);
      const names = await namesOf(shown.flatMap(({ m }) => m.playerIds || []));
      return {
        matches: shown.map(({ id, m }) => matchView(id, m, names)),
        count: found.length,
      };
    },
  };

  // The change log (P-403): `palaestra_audit`, newest first, each filter a where
  // clause with an index (firestore.indexes.json), paged by the id of the last
  // entry read.
  const listAudit = {
    name: 'list_audit',
    description:
      'The Palaestra’s change log, newest first: every change the app and this connector make ' +
      '(who, the action, what it was done to, when, and its before and after), in a league, ' +
      'by an action (such as match.result, match.forfeit, match.void, match.edit, ' +
      'league.update, league.cycle, league.sweep, pairing.waive, player.create, ' +
      'player.merge, ratings.recompute), by who did it, or between two dates. A change made ' +
      'through a connector has an actor that starts mcp:. When there are more entries, `next` ' +
      'is a cursor to pass back for the following page.',
    inputSchema: {
      league: LEAGUE.optional(),
      action: z.string().min(1).max(60).optional().describe('One action, such as match.result.'),
      actor: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe(
          'Who did it: a player with an account (their id or name), or an account’s uid. ' +
            'Changes made through the connector for that account are included.'
        ),
      from: z.string().max(40).optional().describe('On or after (an ISO date).'),
      to: z.string().max(40).optional().describe('Before (an ISO date).'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(AUDIT_MAX)
        .optional()
        .describe(`At most this many (50, at most ${AUDIT_MAX}).`),
      cursor: z.string().max(200).optional().describe('`next` from the page before.'),
    },
    annotations: readOnly,
    handler: async (ctx, args) => {
      const when = (text, what) => {
        if (text === undefined) return null;
        const ms = Date.parse(text);
        if (!Number.isFinite(ms)) throw new ToolError(`${what} is a date, like 2026-12-01.`);
        return new Date(ms);
      };
      const from = when(args.from, 'from');
      const to = when(args.to, 'to');
      let leagueId = null;
      if (args.league) leagueId = (await leagues()(args.league)).id;
      let uid = null;
      if (args.actor) {
        try {
          const player = await players()(args.actor);
          uid = player.data.uid || null;
          if (!uid) {
            throw new ToolError(
              `${player.data.name} has no account linked, so has made no changes of their own.`
            );
          }
        } catch (err) {
          const nobody = err instanceof ToolError && /^No player is called/.test(err.message);
          if (!nobody || !ID.test(args.actor)) throw err;
          uid = args.actor;
        }
      }
      let q = db.collection(AUDIT);
      if (leagueId) q = q.where('leagueId', '==', leagueId);
      if (args.action) q = q.where('action', '==', args.action);
      if (uid) q = q.where('actor', 'in', [uid, `mcp:${uid}`]);
      if (from) q = q.where('at', '>=', from);
      if (to) q = q.where('at', '<', to);
      q = q.orderBy('at', 'desc');
      if (args.cursor) {
        if (!ID.test(args.cursor)) throw new ToolError('That cursor is not from list_audit.');
        const after = await db.collection(AUDIT).doc(args.cursor).get();
        if (!after.exists) throw new ToolError('That cursor is not from list_audit.');
        q = q.startAfter(after);
      }
      const limit = args.limit || 50;
      const snap = await q.limit(limit + 1).get();
      const docs = snap.docs.slice(0, limit);
      // Who: the players linked to the accounts that appear, and the leagues' names.
      const uids = [
        ...new Set(docs.map((d) => String(d.get('actor')).replace(/^mcp:/, ''))),
      ].filter(Boolean);
      const whoByUid = {};
      for (let i = 0; i < uids.length; i += 30) {
        const found = await db
          .collection(PLAYERS)
          .where('uid', 'in', uids.slice(i, i + 30))
          .get();
        found.forEach((d) => {
          whoByUid[d.get('uid')] = d.get('name');
        });
      }
      const leagueNames = {};
      const leagueIds = [...new Set(docs.map((d) => d.get('leagueId')).filter(Boolean))];
      if (leagueIds.length) {
        const found = await db.getAll(...leagueIds.map((id) => db.collection(LEAGUES).doc(id)));
        found.forEach((d) => {
          leagueNames[d.id] = d.exists ? d.get('name') : d.id;
        });
      }
      const iso = (t) => (t && typeof t.toDate === 'function' ? t.toDate().toISOString() : null);
      return {
        entries: docs.map((d) => {
          const actor = d.get('actor');
          const account = String(actor).replace(/^mcp:/, '');
          return {
            id: d.id,
            at: iso(d.get('at')),
            actor,
            who: whoByUid[account] || null,
            viaConnector: String(actor).startsWith('mcp:'),
            action: d.get('action'),
            league: d.get('leagueId')
              ? { id: d.get('leagueId'), name: leagueNames[d.get('leagueId')] }
              : null,
            target: d.get('target') || null,
            before: d.get('before') === undefined ? null : d.get('before'),
            after: d.get('after') === undefined ? null : d.get('after'),
          };
        }),
        next: snap.docs.length > limit && docs.length ? docs[docs.length - 1].id : null,
      };
    },
  };

  const getMatch = {
    name: 'get_match',
    description:
      'A match: its players, locked race and odds, who broke first and the break format, score, winner, state and times, and its racks one by one if they were scored that way. A forfeit says who forfeited and which cycle it settled; any racks it keeps count for nothing.',
    inputSchema: { match: MATCH },
    annotations: readOnly,
    handler: async (ctx, args) => {
      const m = await readMatch(args.match);
      const names = await namesOf(m.playerIds || []);
      return {
        ...matchView(args.match, m, names),
        games: gamesView(m, names),
        gamesVersion: m.gamesVersion || 0,
      };
    },
  };

  const previewRace = {
    name: 'preview_race',
    description:
      'The race two players would play now, and the weaker one’s chance, from their shown ' +
      'ratings under a league’s settings (or the defaults), with a tournament round’s bonus. ' +
      'With a league, also whether the two may play there now (due, overdue, one ahead, or ' +
      'not until a later cycle). Locks nothing.',
    inputSchema: {
      playerA: PLAYER,
      playerB: PLAYER,
      league: LEAGUE.optional(),
      roundBonus: z.number().int().min(0).max(5).optional().describe('Games added (0).'),
    },
    annotations: readOnly,
    handler: async (ctx, args) => {
      const resolve = players();
      const [a, b] = [await resolve(args.playerA), await resolve(args.playerB)];
      const league = args.league ? await leagues()(args.league) : null;
      const leagueId = league ? league.id : undefined;
      const result = await run(async () =>
        answer(
          await services().preview.preview(callerOf(ctx), {
            playerA: a.id,
            playerB: b.id,
            leagueId,
            roundBonus: args.roundBonus,
          })
        )
      );
      if (!league || a.id === b.id) return result;
      const snap = await db
        .collection(LEAGUES)
        .doc(league.id)
        .collection('pairings')
        .doc(pairingId(a.id, b.id))
        .get();
      if (!snap.exists) return { ...result, pairing: null };
      const p = snap.data();
      const names = [p.a, p.b].map((pid) => (pid === a.id ? a.data.name : b.data.name));
      return {
        ...result,
        pairing: {
          played: p.played || 0,
          state: cycles.state(p, league.data),
          playable: cycles.playable(p, league.data),
          note: cycles.refusal(p, league.data, names) || null,
        },
      };
    },
  };

  // ── Write: players ────────────────────────────────────
  const createPlayer = {
    name: 'create_player',
    description:
      'Add players, one or many (up to 100), each with a name, a nickname and a seed ' +
      'rating. They join no league until add_players_to_league.',
    inputSchema: {
      players: z
        .array(
          z.object({
            name: z.string().min(1).max(80),
            nickname: z.string().max(40).nullable().optional(),
            seedRating: SEED.optional(),
          })
        )
        .min(1)
        .max(100),
    },
    annotations: writes,
    handler: async (ctx, args) =>
      run(async () =>
        answer(await services().players.create(callerOf(ctx), { players: args.players }))
      ),
  };

  const updatePlayer = {
    name: 'update_player',
    description:
      'Change a player’s name, nickname (null clears it) or, while they are provisional, ' +
      'their seed rating.',
    inputSchema: {
      player: PLAYER,
      name: z.string().min(1).max(80).optional(),
      nickname: z.string().max(40).nullable().optional(),
      seedRating: SEED.optional(),
    },
    annotations: writes,
    handler: async (ctx, args) => {
      const { id } = await players()(args.player);
      const data = { playerId: id };
      for (const key of ['name', 'nickname', 'seedRating']) {
        if (args[key] !== undefined) data[key] = args[key];
      }
      return run(async () => answer(await services().players.update(callerOf(ctx), data)));
    },
  };

  const mergePlayers = {
    name: 'merge_players',
    description:
      'Fold a duplicate player into the one to keep: its matches, history, leagues and ' +
      'pairings move over, and the duplicate is deleted. Can’t be undone.',
    inputSchema: {
      keeper: PLAYER.describe('The player to keep.'),
      duplicate: PLAYER.describe('The duplicate, which goes.'),
    },
    annotations: destructive,
    handler: async (ctx, args) => {
      const resolve = players();
      const keeper = await resolve(args.keeper);
      const dup = await resolve(args.duplicate);
      return run(async () =>
        answer(
          await services().players.merge(callerOf(ctx), {
            keeperId: keeper.id,
            duplicateId: dup.id,
          })
        )
      );
    },
  };

  const linkPlayerAccount = {
    name: 'link_player_account',
    description:
      'Link a player to an Olympus account, by its email or user id, so they see their ' +
      'leagues; or unlink it (unlink: true).',
    inputSchema: {
      player: PLAYER,
      email: z.string().max(320).optional(),
      uid: z.string().max(128).optional(),
      unlink: z.boolean().optional(),
    },
    annotations: writes,
    handler: async (ctx, args) => {
      const { id } = await players()(args.player);
      let data;
      if (args.unlink) data = { playerId: id, uid: null };
      else if (args.uid) data = { playerId: id, uid: args.uid };
      else if (args.email) data = { playerId: id, email: args.email };
      else throw new ToolError('Give the account’s email or user id, or unlink: true.');
      return run(async () => answer(await services().players.link(callerOf(ctx), data)));
    },
  };

  const invitePlayer = {
    name: 'invite_player',
    description:
      'Invite a person by email to claim a player: makes their Olympus account if they have ' +
      'none (and emails them to set a password), gives them The Palaestra, and links them.',
    inputSchema: { player: PLAYER, email: z.string().min(3).max(320) },
    annotations: writes,
    handler: async (ctx, args) => {
      const { id } = await players()(args.player);
      return run(async () =>
        answer(await services().players.invite(callerOf(ctx), { playerId: id, email: args.email }))
      );
    },
  };

  // ── Write: leagues ────────────────────────────────────
  const createLeague = {
    name: 'create_league',
    description:
      'Make a league with a name, settings over the defaults, and admins. Add its players ' +
      'with add_players_to_league.',
    inputSchema: {
      name: z.string().min(1).max(80),
      settings: SETTINGS.optional(),
      admins: ADMINS.optional(),
    },
    annotations: writes,
    handler: async (ctx, args) =>
      run(async () => {
        const result = await services().leagues.create(callerOf(ctx), args);
        const made = result.data && result.data.league;
        return { ...answer(result), ...(made ? { page: page(`league/${made.id}`) } : {}) };
      }),
  };

  const updateLeagueSettings = {
    name: 'update_league_settings',
    description:
      'Change a league’s name, status (archived stops its matches), settings, or admins ' +
      '(the whole list). Only what is given changes.',
    inputSchema: {
      league: LEAGUE,
      name: z.string().min(1).max(80).optional(),
      status: z.enum(['active', 'archived']).optional(),
      settings: SETTINGS.optional(),
      admins: ADMINS.optional(),
    },
    annotations: writes,
    handler: async (ctx, args) => {
      const { id } = await leagues()(args.league);
      const data = { leagueId: id };
      for (const key of ['name', 'status', 'settings', 'admins']) {
        if (args[key] !== undefined) data[key] = args[key];
      }
      return run(async () => answer(await services().leagues.update(callerOf(ctx), data)));
    },
  };

  const addPlayersToLeague = {
    name: 'add_players_to_league',
    description:
      'Add players to a league, many at once: each gets a pairing with every other player. ' +
      'One who left before comes back where they were. Added after cycle 1, they owe only ' +
      'the cycle the league is in: their earlier cycles are waived.',
    inputSchema: {
      league: LEAGUE,
      players: z.array(PLAYER).min(1).max(config.LEAGUE_LIMITS.maxPlayers),
    },
    annotations: writes,
    handler: async (ctx, args) => {
      const { id } = await leagues()(args.league);
      const resolve = players();
      const ids = [];
      for (const named of args.players) ids.push((await resolve(named)).id);
      return run(async () =>
        answer(
          await services().leagues.setPlayers(callerOf(ctx), {
            leagueId: id,
            add: [...new Set(ids)],
          })
        )
      );
    },
  };

  const removePlayerFromLeague = {
    name: 'remove_player_from_league',
    description:
      'Take a player out of a league: their unplayed pairings are waived and they leave the ' +
      'table; their results stay in their opponents’ rows.',
    inputSchema: { league: LEAGUE, player: PLAYER },
    annotations: destructive,
    handler: async (ctx, args) => {
      const { id } = await leagues()(args.league);
      const player = await players()(args.player);
      return run(async () =>
        answer(
          await services().leagues.setPlayers(callerOf(ctx), {
            leagueId: id,
            remove: [player.id],
          })
        )
      );
    },
  };

  const advanceCycle = {
    name: 'advance_cycle',
    description:
      'Move a league on to its next cycle now, one cycle, whatever share of its pairings is ' +
      'played (it moves on by itself at its threshold). Never past the cycle limit. Every ' +
      'pairing then owes one more cycle, so players may fall behind.',
    inputSchema: { league: LEAGUE },
    annotations: writes,
    handler: async (ctx, args) => {
      const { id } = await leagues()(args.league);
      return run(async () =>
        answer(await services().leagues.advance(callerOf(ctx), { leagueId: id }))
      );
    },
  };

  // ── Write: forfeits and the sweep (P-402) ─────────────
  const recordForfeit = {
    name: 'record_forfeit',
    description:
      'Record a forfeit of a pairing in a league, by one player or both: the pairing counts it ' +
      'for the cycle, the other player is given a match win (2 points) and the forfeiter a ' +
      'loss, with no games counted; ratings never change. A live match between the two ' +
      'becomes the forfeit, its racks kept but counted for nothing. Void it with void_match ' +
      'to give the pairing its count back.',
    inputSchema: {
      league: LEAGUE,
      playerA: PLAYER,
      playerB: PLAYER,
      forfeitedBy: z
        .array(PLAYER)
        .min(1)
        .max(2)
        .describe('Who forfeits: playerA, playerB, or both of them.'),
    },
    annotations: writes,
    handler: async (ctx, args) => {
      const [league, a, b] = await Promise.all([
        leagues()(args.league),
        players()(args.playerA),
        players()(args.playerB),
      ]);
      const by = await Promise.all(args.forfeitedBy.map((name) => players()(name)));
      return run(async () =>
        answer(
          await services().forfeits.forfeit(callerOf(ctx), {
            leagueId: league.id,
            playerIds: [a.id, b.id],
            byIds: by.map((p) => p.id),
          })
        )
      );
    },
  };

  const overdueReport = {
    name: 'overdue_report',
    description:
      'The maintenance sweep’s list: the pairings between current players owing at least the ' +
      'league’s overdue-after past cycles, most owed first. Each row has the cycles it owes ' +
      '(`owed`), both players’ behind counts and the suggested choice: the player more behind ' +
      'forfeits (forfeitA, forfeitB, A being the first named), and equally behind, waive. ' +
      'Read it, then apply_sweep with the choices you want.',
    inputSchema: { league: LEAGUE },
    annotations: readOnly,
    handler: async (ctx, args) => {
      const { id } = await leagues()(args.league);
      return run(async () =>
        answer(await services().forfeits.report(callerOf(ctx), { leagueId: id }))
      );
    },
  };

  const applySweep = {
    name: 'apply_sweep',
    description:
      'Apply the maintenance sweep: each row a pairing (its `pairingId` from overdue_report), ' +
      'a choice and the past cycles `owed` the report said. Every past cycle owed is settled: ' +
      'forfeitA or forfeitB, one forfeit per cycle by that player; both, a double forfeit per ' +
      'cycle; waive, no match and no points; leave, nothing. A row whose pairing has moved ' +
      'since the report (its `owed` differs) is refused and the rest applied. Standings ' +
      'change; ratings never do.',
    inputSchema: {
      league: LEAGUE,
      rows: z
        .array(
          z.object({
            pairingId: z.string().regex(ID, 'a pairing id, from overdue_report'),
            choice: z.enum(['forfeitA', 'forfeitB', 'both', 'waive', 'leave']),
            owed: z.number().int().min(1).max(100).describe('The past cycles the report said.'),
          })
        )
        .min(1)
        .max(1000),
    },
    annotations: destructive,
    handler: async (ctx, args) => {
      const { id } = await leagues()(args.league);
      return run(async () =>
        answer(await services().forfeits.sweep(callerOf(ctx), { leagueId: id, rows: args.rows }))
      );
    },
  };

  // ── Tournaments (P-502) ───────────────────────────────
  const listTournaments = {
    name: 'list_tournaments',
    description:
      'List the tournaments: id, name, league, status (setup, live or done), format, game, ' +
      'how many entrants, and the champion once done.',
    inputSchema: {
      league: LEAGUE.optional().describe('Only this league’s tournaments.'),
      status: z
        .enum(['setup', 'live', 'done', 'cancelled'])
        .optional()
        .describe('Only tournaments in this state.'),
    },
    annotations: readOnly,
    handler: async (ctx, args) => {
      let q = db.collection(TOURNAMENTS);
      let leagueName = null;
      if (args.league) {
        const league = await leagues()(args.league);
        q = q.where('leagueId', '==', league.id);
        leagueName = league.data.name;
      }
      if (args.status) q = q.where('status', '==', args.status);
      const snap = await q.limit(LIST_MAX).get();
      const leagueIds = [...new Set(snap.docs.map((d) => d.get('leagueId')).filter(Boolean))];
      const leagueSnaps = leagueIds.length
        ? await db.getAll(...leagueIds.map((id) => db.collection(LEAGUES).doc(id)))
        : [];
      const leagueNames = {};
      leagueSnaps.forEach((s) => (leagueNames[s.id] = s.exists ? s.get('name') : s.id));
      const names = await namesOf(snap.docs.map((d) => d.get('winnerId')));
      const list = snap.docs
        .map((d) => {
          const t = d.data();
          return {
            id: d.id,
            name: t.name,
            league: { id: t.leagueId, name: leagueName || leagueNames[t.leagueId] || t.leagueId },
            status: t.status,
            format: t.format,
            gameType: t.gameType,
            entrants: (t.entrantIds || []).length,
            champion: t.winnerId ? { id: t.winnerId, name: names[t.winnerId] } : null,
          };
        })
        .sort((x, y) => x.name.localeCompare(y.name));
      return out({ tournaments: list });
    },
  };

  const getTournament = {
    name: 'get_tournament',
    description:
      'A tournament: its settings, entrants and those left out, the draw’s seed, every bracket ' +
      'match (W2-1 is winners’ round 2, match 1; L for the losers’ side; GF the grand final) ' +
      'with its players, winner, walkover and live match, the matches ready to play with how ' +
      'many days each has waited and whether past its waitDays, and the places once done.',
    inputSchema: { tournament: TOURNAMENT },
    annotations: readOnly,
    handler: async (ctx, args) => {
      const { id, data } = await tournamentsNamed()(args.tournament);
      return run(async () => {
        const result = await services().tournaments.get(callerOf(ctx), { tournamentId: id });
        return { ...answer(result), page: page(`league/${data.leagueId}/tournaments`) };
      });
    },
  };

  const createTournament = {
    name: 'create_tournament',
    description:
      'Set up a tournament for a league: a name, single or double elimination, the game, ' +
      'round bonuses over the defaults, and waitDays (after how long a ready match is flagged ' +
      'as waiting; 7 unless given). Every league player is entered to start with: change the ' +
      'field with set_tournament_entrants, then start_tournament draws the bracket.',
    inputSchema: {
      league: LEAGUE,
      name: z.string().min(1).max(80),
      format: z.enum(['single', 'double']).describe('Single or double elimination.'),
      gameType: GAME,
      roundBonus: ROUND_BONUS.optional(),
      waitDays: z.number().int().min(1).max(90).optional(),
    },
    annotations: writes,
    handler: async (ctx, args) => {
      const { id: leagueId } = await leagues()(args.league);
      const data = { leagueId, name: args.name, format: args.format, gameType: args.gameType };
      if (args.roundBonus) data.roundBonus = args.roundBonus;
      if (args.waitDays !== undefined) data.waitDays = args.waitDays;
      return run(async () => answer(await services().tournaments.create(callerOf(ctx), data)));
    },
  };

  const setTournamentEntrants = {
    name: 'set_tournament_entrants',
    description:
      'Set who plays in a tournament not yet started, the whole field: players of its ' +
      'league, by id or name. The league’s other players are left out.',
    inputSchema: {
      tournament: TOURNAMENT,
      players: z.array(PLAYER).min(1).max(64),
    },
    annotations: writes,
    handler: async (ctx, args) => {
      const { id } = await tournamentsNamed()(args.tournament);
      const resolve = players();
      const entrantIds = [];
      for (const named of args.players) entrantIds.push((await resolve(named)).id);
      return run(async () =>
        answer(
          await services().tournaments.setEntrants(callerOf(ctx), { tournamentId: id, entrantIds })
        )
      );
    },
  };

  const startTournament = {
    name: 'start_tournament',
    description:
      'Start a tournament: the bracket drawn at random on the server, byes walked over, the ' +
      'field locked. get_tournament then shows the matches ready to play; record_match records ' +
      'one.',
    inputSchema: { tournament: TOURNAMENT },
    annotations: writes,
    handler: async (ctx, args) => {
      const { id } = await tournamentsNamed()(args.tournament);
      return run(async () =>
        answer(await services().tournaments.start(callerOf(ctx), { tournamentId: id }))
      );
    },
  };

  const tournamentForfeit = {
    name: 'tournament_forfeit',
    description:
      'A player forfeits their match in a live tournament (the opponent goes on; in double ' +
      'elimination a winners’-side forfeiter drops to the losers’ side and plays on), or, ' +
      'with withdraw, leaves it: every match they have left is a walkover, now and as each ' +
      'comes up. A live match on it is the one conceded, its racks kept and counting for ' +
      'nothing. A forfeit is never in the ratings.',
    inputSchema: {
      tournament: TOURNAMENT,
      player: PLAYER,
      withdraw: z.boolean().optional().describe('Leave the tournament, not just this match.'),
      bracketMatch: NODE.optional().describe(
        'The match forfeited, if you want it checked: the player’s match now.'
      ),
    },
    annotations: destructive,
    handler: async (ctx, args) => {
      const { id } = await tournamentsNamed()(args.tournament);
      const { id: playerId } = await players()(args.player);
      const data = { tournamentId: id, playerId };
      if (args.withdraw) data.withdraw = true;
      if (args.bracketMatch) data.nodeId = args.bracketMatch;
      return run(async () => answer(await services().tournaments.forfeit(callerOf(ctx), data)));
    },
  };

  const cancelTournament = {
    name: 'cancel_tournament',
    description:
      'Delete a tournament not yet started, or cancel a live one: its live matches are ' +
      'voided, the matches played are kept and stay in the ratings, and nothing more is ' +
      'played in it. A finished tournament can’t be cancelled.',
    inputSchema: { tournament: TOURNAMENT },
    annotations: destructive,
    handler: async (ctx, args) => {
      const { id } = await tournamentsNamed()(args.tournament);
      return run(async () =>
        answer(await services().tournaments.cancel(callerOf(ctx), { tournamentId: id }))
      );
    },
  };

  // The bracket match two players have ready in a tournament: by its place if
  // named, else the one ready match between them.
  async function bracketMatchOf(tournament, a, b, nodeId) {
    const t = tournament.data;
    if (t.status !== 'live') {
      throw new ToolError(
        t.status === 'done'
          ? `${t.name} is over.`
          : `${t.name} hasn’t started yet: start_tournament starts it.`
      );
    }
    const nodes = (t.bracket && t.bracket.nodes) || [];
    const pair = (nd) =>
      (nd.slotA === a.id && nd.slotB === b.id) || (nd.slotA === b.id && nd.slotB === a.id);
    if (nodeId) {
      const node = nodes.find((nd) => nd.id === nodeId);
      if (!node)
        throw new ToolError(`There is no match ${nodeId} in ${t.name}. get_tournament lists them.`);
      if (!pair(node)) {
        throw new ToolError(
          `${a.data.name} and ${b.data.name} don’t meet in ${nodeId} of ${t.name}. get_tournament shows who does.`
        );
      }
      return node;
    }
    const node = nodes.find((nd) => !nd.done && pair(nd));
    if (!node) {
      throw new ToolError(
        `${a.data.name} and ${b.data.name} have no match ready in ${t.name}. get_tournament shows the ready ones.`
      );
    }
    return node;
  }

  // ── Write: matches ────────────────────────────────────
  const recordMatch = {
    name: 'record_match',
    description:
      'Record a match played in a league, or in a tournament: starts it with the race locked ' +
      'from the two players’ ratings now, then records the final score. The winner must be ' +
      'at their race and the loser under theirs (preview_race shows a league race; a ' +
      'bracket match’s adds its round’s bonus). Ratings and standings follow within seconds. ' +
      'For a tournament, name it instead of the league: the game is the tournament’s, the ' +
      'match is the one the two players have ready (or name its place, bracketMatch), and the ' +
      'result moves the bracket on.',
    inputSchema: {
      league: LEAGUE.optional().describe('The league, for a league match.'),
      tournament: TOURNAMENT.optional().describe('The tournament, for a bracket match.'),
      bracketMatch: NODE.optional(),
      playerA: PLAYER,
      playerB: PLAYER,
      gamesA: z.number().int().min(0).max(50).describe('Games playerA won.'),
      gamesB: z.number().int().min(0).max(50).describe('Games playerB won.'),
      gameType: GAME.optional().describe(
        'The game: 8, 9 or 10 (-ball). Needed for a league match; a tournament has its own.'
      ),
      firstBreak: PLAYER.optional().describe(
        'Who broke the first rack, one of the two players, if known.'
      ),
    },
    annotations: writes,
    handler: async (ctx, args) => {
      if (args.tournament && args.league) {
        throw new ToolError('Name the league or the tournament, not both.');
      }
      if (!args.tournament && !args.league) {
        throw new ToolError('Name the league, or the tournament for a bracket match.');
      }
      if (args.bracketMatch && !args.tournament) {
        throw new ToolError('A bracket match is in a tournament: name it.');
      }
      if (!args.tournament && args.gameType === undefined) {
        throw new ToolError('Name the game: 8, 9 or 10.');
      }
      const tournament = args.tournament ? await tournamentsNamed()(args.tournament) : null;
      if (tournament && args.gameType !== undefined && args.gameType !== tournament.data.gameType) {
        throw new ToolError(`${tournament.data.name} plays ${tournament.data.gameType}-ball.`);
      }
      const { id: leagueId, data: league } = tournament
        ? await leagues()(tournament.data.leagueId)
        : await leagues()(args.league);
      const resolve = players();
      const a = await resolve(args.playerA);
      const b = await resolve(args.playerB);
      if (a.id === b.id) throw new ToolError('A match is between two different players.');
      let firstBreak;
      if (args.firstBreak) {
        firstBreak = (await resolve(args.firstBreak)).id;
        if (firstBreak !== a.id && firstBreak !== b.id) {
          throw new ToolError('The first break is one of the match’s two players.');
        }
      }
      const score = { [a.id]: args.gamesA, [b.id]: args.gamesB };
      const names = { [a.id]: a.data.name, [b.id]: b.data.name };
      const node = tournament ? await bracketMatchOf(tournament, a, b, args.bracketMatch) : null;

      // The score against the race it would lock, before anything is written,
      // in the words the callable refuses it with (matches.js checkScore).
      const ratings = [a.data.displayRating, b.data.displayRating];
      if (ratings.every((r) => typeof r === 'number' && Number.isFinite(r))) {
        const race = races.forMatch(
          a.id,
          b.id,
          races.race(ratings[0], ratings[1], {
            settings: league.settings,
            ...(node ? { roundBonus: node.bonus || 0 } : {}),
          })
        );
        await run(async () => checkScore({ playerIds: [a.id, b.id], race }, score, names));
      }

      const caller = callerOf(ctx);
      const { matches } = services();
      const started = await run(() =>
        matches.start(
          caller,
          node
            ? { tournamentId: tournament.id, nodeId: node.id, playerIds: [a.id, b.id], firstBreak }
            : { leagueId, playerIds: [a.id, b.id], gameType: args.gameType, firstBreak }
        )
      );
      const matchId = started.data.match.id;
      try {
        const recorded = await run(() => matches.record(caller, { matchId, score }));
        return {
          message: recorded.message,
          match: matchView(matchId, await readMatch(matchId), names),
          ...(recorded.data && recorded.data.tournament
            ? { tournament: out(recorded.data.tournament) }
            : {}),
          warning: started.data.warning || null,
        };
      } catch (err) {
        // The ratings moved between the check and the start: the live match
        // goes, so nothing is left half done.
        await matches
          .void(caller, { matchId, reason: 'record_match could not record its score' })
          .catch((e) => console.error('palaestra record_match: void after failure', e));
        throw err;
      }
    },
  };

  // One of a match's two players, named by id or by name.
  function playerOf(m, names, named, what) {
    const want = String(named).trim().toLowerCase();
    const pid = (m.playerIds || []).find(
      (id) => id === String(named).trim() || String(names[id] || '').toLowerCase() === want
    );
    if (!pid) {
      throw new ToolError(
        `${named} isn’t one of this match’s players${what ? ` (${what})` : ''}: ` +
          (m.playerIds || []).map((id) => `${names[id]} (${id})`).join(', ') +
          '.'
      );
    }
    return pid;
  }

  const editGames = {
    name: 'edit_games',
    description:
      'Replace the racks of a match scored rack by rack, whole: each rack’s winner, flags and ' +
      'who broke, in order (a rack is its place in the list; add or take out racks by what you ' +
      'send). Held to the race: nobody past their target, no rack after someone reached it, ' +
      'and a final match must still end with one player at theirs. Its score and the ratings ' +
      'follow; in a tournament, a new winner puts the bracket right as edit_match does. Pass the match’s gamesVersion from get_match, so an edit made from racks that ' +
      'changed meanwhile is refused; left out, the current version is used.',
    inputSchema: {
      match: MATCH,
      games: z
        .array(
          z.object({
            winner: z.string().min(1).max(200).describe('The rack’s winner, by id or name.'),
            flags: z
              .array(z.enum(config.GAME_FLAGS))
              .max(config.GAME_FLAGS.length)
              .optional()
              .describe(
                'breakAndRun, breakIn (the money ball on the break) or moneyScratch (a scratch on the money ball, which loses the rack, so alone).'
              ),
            broke: z
              .string()
              .min(1)
              .max(200)
              .optional()
              .describe('Who broke, only where it isn’t what the break format works out.'),
          })
        )
        .max(99),
      version: z.number().int().min(0).optional().describe('The match’s gamesVersion.'),
    },
    annotations: writes,
    handler: async (ctx, args) => {
      const m = await readMatch(args.match);
      const names = await namesOf(m.playerIds || []);
      const games = args.games.map((g, i) => {
        const game = {
          winnerId: playerOf(m, names, g.winner, `rack ${i + 1}`),
          flags: g.flags || [],
        };
        if (g.broke) game.brokeId = playerOf(m, names, g.broke, `who broke rack ${i + 1}`);
        return game;
      });
      const version = args.version === undefined ? m.gamesVersion || 0 : args.version;
      return run(async () =>
        answer(
          await services().matches.editGames(callerOf(ctx), {
            matchId: args.match,
            games,
            version,
          })
        )
      );
    },
  };

  const editMatch = {
    name: 'edit_match',
    description:
      'Correct the score of a final match that was entered by its final score, held to its ' +
      'locked race. Ratings and standings follow. A match scored rack by rack has its racks ' +
      'edited with edit_games instead. In a tournament, a new winner puts the bracket right ' +
      'while the matches its players were sent to haven’t started; otherwise it is refused, ' +
      'naming the match to void first.',
    inputSchema: {
      match: MATCH,
      games: z
        .record(z.string(), z.number().int().min(0).max(50))
        .describe('Games won by each of its two players, by id or name: { "Ann Lee": 4, … }.'),
    },
    annotations: writes,
    handler: async (ctx, args) => {
      const m = await readMatch(args.match);
      const names = await namesOf(m.playerIds || []);
      const score = {};
      for (const [named, games] of Object.entries(args.games)) {
        score[playerOf(m, names, named)] = games;
      }
      return run(async () =>
        answer(await services().matches.edit(callerOf(ctx), { matchId: args.match, score }))
      );
    },
  };

  const voidMatch = {
    name: 'void_match',
    description:
      'Void a live or final match, with a reason: it no longer counts, and its pairing gets ' +
      'its count back. Ratings and standings follow. A decided tournament match is taken back ' +
      'out of its bracket, to be played again, while the matches its players were sent to ' +
      'haven’t started; otherwise it is refused, naming the match to void first.',
    inputSchema: { match: MATCH, reason: z.string().max(200).optional() },
    annotations: destructive,
    handler: async (ctx, args) =>
      run(async () =>
        answer(
          await services().matches.void(callerOf(ctx), {
            matchId: args.match,
            reason: args.reason,
          })
        )
      ),
  };

  const recomputeRatings = {
    name: 'recompute_ratings',
    description:
      'Refit every rating from every final match now, and rebuild every league’s standings: ' +
      'after a seed changes, say. Results do this by themselves.',
    inputSchema: {},
    annotations: writes,
    handler: async (ctx) =>
      run(async () => answer(await services().ratings.recompute(callerOf(ctx)))),
  };

  return {
    requires: {
      allows: (claims) => !!claims.roles && claims.roles.palaestra === 'admin',
      refusal: 'The Palaestra’s connector is for its app admins only. League admins use the app.',
    },
    tools: [
      listLeagues,
      getLeague,
      getStandings,
      listPlayers,
      getPlayer,
      listMatches,
      getMatch,
      listAudit,
      previewRace,
      createPlayer,
      updatePlayer,
      mergePlayers,
      linkPlayerAccount,
      invitePlayer,
      createLeague,
      updateLeagueSettings,
      addPlayersToLeague,
      removePlayerFromLeague,
      advanceCycle,
      recordForfeit,
      overdueReport,
      applySweep,
      listTournaments,
      getTournament,
      createTournament,
      setTournamentEntrants,
      startTournament,
      tournamentForfeit,
      cancelTournament,
      recordMatch,
      editMatch,
      editGames,
      voidMatch,
      recomputeRatings,
    ],
  };
}

// The deployed connector: the callables' services, built on first use with
// firebase-admin, as functions/index.js builds them.
function register(registry) {
  let built;
  const services = () => {
    if (!built) {
      const { getFirestore } = require('firebase-admin/firestore');
      const { getAuth } = require('firebase-admin/auth');
      const { sendPasswordSetupEmail } = require('../../../password-setup');
      const db = getFirestore();
      const auth = getAuth();
      built = {
        players: require('../../../palaestra/players').createPlayerService({
          db,
          auth,
          sendSetupEmail: sendPasswordSetupEmail,
        }),
        leagues: require('../../../palaestra/leagues').createLeagueService({ db, auth }),
        matches: require('../../../palaestra/matches').createMatchService({ db }),
        forfeits: require('../../../palaestra/forfeits').createForfeitService({ db }),
        tournaments: require('../../../palaestra/tournaments').createTournamentService({ db }),
        preview: require('../../../palaestra/preview').createRacePreviewService({ db }),
        ratings: require('../../../palaestra/recompute').createRecomputeService({ db }),
      };
    }
    return built;
  };
  const db = new Proxy(
    {},
    {
      get: (_, key) => {
        const real = require('firebase-admin/firestore').getFirestore();
        const value = real[key];
        return typeof value === 'function' ? value.bind(real) : value;
      },
    }
  );
  registry.registerApp(APP_ID, palaestraApp({ db, services }));
}

module.exports = { register, palaestraApp, APP_ID };
