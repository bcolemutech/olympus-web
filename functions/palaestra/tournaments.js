'use strict';

const crypto = require('crypto');
const { Timestamp } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');
const bracket = require('./bracket');
const config = require('./config');
const races = require('./race');
const { addAudit, plain } = require('./audit');
const { canManage, actorOf } = require('./access');

/**
 * The Palaestra's tournaments (planning/the-palaestra-design.md §8, §10, §11;
 * TO3–TO6, TO9–TO11, D14–D16, D18–D20; P-502 / #1081): an admin of a league
 * (or an app admin) sets one up for the league, every league player entered
 * to start with, then starts it: the server draws the bracket from a seed it
 * keeps (bracket.js, P-501) and the field is locked.
 *
 *   const tournaments = createTournamentService({ db });
 *   tournaments.create(caller, { leagueId, name, format, gameType, roundBonus?, waitDays? })
 *   tournaments.setEntrants(caller, { tournamentId, entrantIds })
 *   tournaments.start(caller, { tournamentId })
 *   tournaments.get(caller, { tournamentId })
 *
 * A bracket match is played as any match (matches.js `start` with a
 * `tournamentId` and `nodeId`), its race locked with its stage's bonus; its
 * result moves the bracket on in the same transaction (`applyResult`), with
 * walkovers as far as they go, and the last makes the tournament `done` with
 * its champion and places. Tournament matches count in the ratings, never in a
 * pairing, the cycle or the standings (TO9).
 *
 * A node's `readyAt` (milliseconds) is when its second player arrived, by a
 * result, a walkover or the draw (TO10): `waitDays` after it, a ready match
 * unplayed is flagged as waiting long. Nothing settles by itself.
 */

const PLAYERS = 'palaestra_players';
const LEAGUES = 'palaestra_leagues';
const TOURNAMENTS = 'palaestra_tournaments';

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const NAME_MAX = 80;
const GAME_TYPES = [8, 9, 10];
const WAIT_DAYS_DEFAULT = 7;
const WAIT_DAYS_MAX = 90;
const DAY = 24 * 60 * 60 * 1000;

const bad = (message) => new HttpsError('invalid-argument', message);
const gone = (message) => new HttpsError('not-found', message);
const refused = (message) => new HttpsError('failed-precondition', message);
const denied = (message) => new HttpsError('permission-denied', message);

function cleanId(value, what) {
  if (typeof value !== 'string' || !ID.test(value)) throw bad(`${what} is required.`);
  return value;
}

function cleanName(value) {
  if (typeof value !== 'string') throw bad('A tournament needs a name.');
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name) throw bad('A tournament needs a name.');
  if (name.length > NAME_MAX) throw bad(`A tournament’s name is at most ${NAME_MAX} characters.`);
  return name;
}

function cleanFormat(value) {
  if (!bracket.FORMATS.includes(value)) throw bad('A tournament is single or double elimination.');
  return value;
}

function cleanGameType(value) {
  if (!GAME_TYPES.includes(value)) throw bad('The game is 8, 9 or 10-ball.');
  return value;
}

function cleanRoundBonus(value) {
  if (
    value !== undefined &&
    value !== null &&
    (typeof value !== 'object' || Array.isArray(value))
  ) {
    throw bad('Round bonuses are { early, semifinals, finals }.');
  }
  const given = value || {};
  const unknown = Object.keys(given).filter((k) => !bracket.STAGES.includes(k));
  if (unknown.length) throw bad('Round bonuses are { early, semifinals, finals }.');
  const out = {};
  for (const stage of bracket.STAGES) {
    const n =
      given[stage] === undefined || given[stage] === null
        ? config.DEFAULT_ROUND_BONUSES[stage]
        : given[stage];
    if (!Number.isInteger(n) || n < 0 || n > races.ROUND_BONUS_MAX) {
      throw bad(`A round bonus is a whole number from 0 to ${races.ROUND_BONUS_MAX}.`);
    }
    out[stage] = n;
  }
  return out;
}

function cleanWaitDays(value) {
  if (value === undefined || value === null) return WAIT_DAYS_DEFAULT;
  if (!Number.isInteger(value) || value < 1 || value > WAIT_DAYS_MAX) {
    throw bad(`Waiting days are a whole number from 1 to ${WAIT_DAYS_MAX}.`);
  }
  return value;
}

const nameOf = (player, id) => (player && player.name ? String(player.name) : id);
const millisOf = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : t);
const isPlayer = (slot) => typeof slot === 'string' && slot !== bracket.BYE;

// Marks each node that has become ready (both players there, neither
// withdrawn, undecided) with when: `readyAt`, in milliseconds (TO10). A node
// keeps the time it first became ready.
function stampReady(plan, withdrawnIds, at) {
  const ready = new Set(bracket.ready(plan, withdrawnIds).map((nd) => nd.id));
  const stamped = [];
  plan.nodes.forEach((nd) => {
    if (ready.has(nd.id) && typeof nd.readyAt !== 'number') {
      nd.readyAt = at;
      stamped.push(nd.id);
    }
  });
  return stamped;
}

// A bracket match's result on a tournament: the bracket moved on, as a
// tournament's changes, and what moved. Throws a refusal, in words, when the
// node can't take it.
function applyResult(tournament, nodeId, winnerId, at) {
  const before = tournament.bracket;
  const withdrawn = tournament.withdrawnIds || [];
  let next;
  try {
    next = bracket.advance(before, nodeId, winnerId, withdrawn);
  } catch (err) {
    if (err instanceof RangeError) throw refused(err.message);
    throw err;
  }
  const atMillis = millisOf(at);
  const readied = stampReady(next, withdrawn, atMillis);
  const was = Object.fromEntries(before.nodes.map((nd) => [nd.id, nd]));
  const walkovers = next.nodes
    .filter((nd) => nd.id !== nodeId && nd.done && !was[nd.id].done && nd.walkover)
    .map((nd) => nd.id);
  const node = next.nodes.find((nd) => nd.id === nodeId);
  const done = bracket.isDone(next);
  const changes = { bracket: next };
  if (done) {
    Object.assign(changes, {
      status: 'done',
      doneAt: at,
      winnerId: bracket.champion(next),
      places: bracket.places(next),
    });
  }
  return { changes, node, walkovers, readied, done, bracket: next };
}

// Where a node's winner went, in words for a message: "goes on to W3-1".
function onward(plan, node) {
  if (!node.nextWin) return null;
  return node.nextWin.node;
}

// A tournament as the connector shows it: its matches with names, the ready
// ones with how long they have waited (TO10), and its places when done.
function describe(id, t, names, nowMillis) {
  const name = (slot) =>
    slot === bracket.BYE ? 'bye' : slot === null ? null : names[slot] || slot;
  const withdrawn = t.withdrawnIds || [];
  const plan = t.bracket || null;
  const nodes = plan
    ? plan.nodes.map((nd) => ({
        id: nd.id,
        side: nd.side,
        round: nd.round,
        stage: nd.stage,
        bonus: nd.bonus,
        playerA: name(nd.slotA),
        playerB: name(nd.slotB),
        winner: nd.winnerId ? name(nd.winnerId) : null,
        walkover: nd.walkover || false,
        dropped: nd.dropped || false,
        done: nd.done,
        matchId: nd.matchId || null,
      }))
    : [];
  const ready = plan
    ? bracket.ready(plan, withdrawn).map((nd) => {
        const waited =
          typeof nd.readyAt === 'number'
            ? Math.max(0, Math.floor((nowMillis - nd.readyAt) / DAY))
            : 0;
        return {
          id: nd.id,
          stage: nd.stage,
          bonus: nd.bonus,
          playerA: name(nd.slotA),
          playerB: name(nd.slotB),
          playerIds: [nd.slotA, nd.slotB],
          live: Boolean(nd.matchId),
          matchId: nd.matchId || null,
          daysWaiting: waited,
          waitingLong: waited > (t.waitDays || WAIT_DAYS_DEFAULT),
        };
      })
    : [];
  return {
    id,
    leagueId: t.leagueId,
    name: t.name,
    status: t.status,
    format: t.format,
    gameType: t.gameType,
    roundBonus: t.roundBonus,
    waitDays: t.waitDays,
    entrants: (t.entrantIds || []).map((pid) => ({ id: pid, name: names[pid] || pid })),
    excluded: (t.excludedIds || []).map((pid) => ({ id: pid, name: names[pid] || pid })),
    drawSeed: t.drawSeed === undefined ? null : t.drawSeed,
    size: plan ? plan.size : null,
    byes: plan ? plan.byes : null,
    ready,
    matches: nodes,
    champion: t.winnerId ? { id: t.winnerId, name: names[t.winnerId] || t.winnerId } : null,
    places: (t.places || []).map((p) => ({ ...p, name: names[p.playerId] || p.playerId })),
  };
}

function createTournamentService({
  db,
  now = () => Timestamp.now(),
  drawSeed = () => crypto.randomInt(0, 4294967296),
}) {
  const playersRef = db.collection(PLAYERS);
  const leaguesRef = db.collection(LEAGUES);
  const tournamentsRef = db.collection(TOURNAMENTS);

  function requireAdmin(caller, league, what) {
    if (!canManage(caller, [league])) {
      throw denied(`Only an admin of the league, or an app admin, may ${what}.`);
    }
  }

  async function readTournament(tx, tournamentId) {
    const ref = tournamentsRef.doc(cleanId(tournamentId, 'A tournament ID'));
    const snap = await tx.get(ref);
    if (!snap.exists) throw gone('No such tournament.');
    const t = snap.data();
    const leagueSnap = await tx.get(leaguesRef.doc(t.leagueId));
    return { ref, t, league: leagueSnap.exists ? leagueSnap.data() : null };
  }

  async function namesIn(tx, ids) {
    const unique = [...new Set(ids.filter(isPlayer))];
    if (!unique.length) return {};
    const snaps = await Promise.all(unique.map((pid) => tx.get(playersRef.doc(pid))));
    const names = {};
    snaps.forEach((s, i) => (names[unique[i]] = nameOf(s.exists ? s.data() : null, unique[i])));
    return names;
  }

  // ── Set up ────────────────────────────────────────────
  async function create(caller, data) {
    const leagueId = cleanId(data.leagueId, 'A league ID');
    const name = cleanName(data.name);
    const format = cleanFormat(data.format);
    const gameType = cleanGameType(data.gameType);
    const roundBonus = cleanRoundBonus(data.roundBonus);
    const waitDays = cleanWaitDays(data.waitDays);
    return db.runTransaction(async (tx) => {
      const leagueSnap = await tx.get(leaguesRef.doc(leagueId));
      if (!leagueSnap.exists) throw gone('No such league.');
      const league = leagueSnap.data();
      requireAdmin(caller, league, 'set up a tournament');
      if (league.status === 'archived') {
        throw refused(`${league.name} is archived: it can’t hold a tournament.`);
      }
      const ref = tournamentsRef.doc();
      const tournament = {
        leagueId,
        name,
        format,
        gameType,
        status: 'setup',
        entrantIds: (league.playerIds || []).slice(),
        excludedIds: [],
        withdrawnIds: [],
        roundBonus,
        waitDays,
        drawSeed: null,
        bracket: null,
        winnerId: null,
        places: [],
        createdBy: caller.uid,
        createdAt: now(),
        startedAt: null,
        doneAt: null,
      };
      tx.set(ref, tournament);
      addAudit(tx, db, {
        actor: actorOf(caller),
        action: 'tournament.create',
        leagueId,
        target: { type: 'tournament', id: ref.id },
        after: {
          name,
          format,
          gameType,
          roundBonus,
          waitDays,
          entrantIds: tournament.entrantIds,
        },
      });
      const n = tournament.entrantIds.length;
      return {
        success: true,
        message: `Set up ${name} in ${league.name}: ${format} elimination, ${gameType}-ball, with ${n} ${n === 1 ? 'entrant' : 'entrants'}.`,
        data: { tournament: { id: ref.id, ...plain(tournament) } },
      };
    });
  }

  async function setEntrants(caller, data) {
    if (!Array.isArray(data.entrantIds)) throw bad('The entrants are a list of players.');
    const entrantIds = data.entrantIds.map((pid) => cleanId(pid, 'A player ID'));
    if (new Set(entrantIds).size !== entrantIds.length) throw bad('A player is entered once.');
    if (entrantIds.length > bracket.MAX_ENTRANTS) {
      throw bad(`A tournament has at most ${bracket.MAX_ENTRANTS} entrants.`);
    }
    return db.runTransaction(async (tx) => {
      const { ref, t, league } = await readTournament(tx, data.tournamentId);
      requireAdmin(caller, league, 'change a tournament’s entrants');
      if (t.status !== 'setup') throw refused(`${t.name} has started: its field is locked.`);
      const inLeague = (league && league.playerIds) || [];
      const names = await namesIn(tx, entrantIds);
      const outside = entrantIds.filter((pid) => !inLeague.includes(pid));
      if (outside.length) {
        throw refused(
          `Only ${league ? league.name : 'the league'}’s players can be entered: ` +
            `${outside.map((pid) => names[pid] || pid).join(', ')} ${outside.length === 1 ? 'isn’t' : 'aren’t'} one.`
        );
      }
      const excludedIds = inLeague.filter((pid) => !entrantIds.includes(pid));
      const changes = { entrantIds, excludedIds };
      tx.update(ref, changes);
      addAudit(tx, db, {
        actor: actorOf(caller),
        action: 'tournament.entrants',
        leagueId: t.leagueId,
        target: { type: 'tournament', id: ref.id },
        before: { entrantIds: t.entrantIds || [], excludedIds: t.excludedIds || [] },
        after: changes,
      });
      const n = entrantIds.length;
      return {
        success: true,
        message: `${t.name} has ${n} ${n === 1 ? 'entrant' : 'entrants'}${excludedIds.length ? `, ${excludedIds.length} left out` : ''}.`,
        data: { tournament: { id: ref.id, ...plain({ ...t, ...changes }) } },
      };
    });
  }

  // ── Start: the draw, the field locked ─────────────────
  async function start(caller, data) {
    const seed = drawSeed();
    return db.runTransaction(async (tx) => {
      const { ref, t, league } = await readTournament(tx, data.tournamentId);
      requireAdmin(caller, league, 'start a tournament');
      if (t.status !== 'setup') {
        throw refused(
          t.status === 'live' ? `${t.name} has started already.` : `${t.name} is over.`
        );
      }
      if (!league || league.status === 'archived') {
        throw refused('Its league is archived: the tournament can’t start.');
      }
      const entrantIds = t.entrantIds || [];
      if (entrantIds.length < bracket.MIN_ENTRANTS) {
        throw refused(`A tournament needs at least ${bracket.MIN_ENTRANTS} entrants to start.`);
      }
      const names = await namesIn(tx, entrantIds);
      const left = entrantIds.filter((pid) => !(league.playerIds || []).includes(pid));
      if (left.length) {
        throw refused(
          `${left.map((pid) => names[pid] || pid).join(', ')} left ${league.name}: take them out of the entrants first.`
        );
      }
      const plan = bracket.plan({
        format: t.format,
        entrantIds,
        seed,
        roundBonus: t.roundBonus,
      });
      const startedAt = now();
      stampReady(plan, [], millisOf(startedAt));
      const changes = { status: 'live', drawSeed: seed, bracket: plan, startedAt };
      tx.update(ref, changes);
      addAudit(tx, db, {
        actor: actorOf(caller),
        action: 'tournament.start',
        leagueId: t.leagueId,
        target: { type: 'tournament', id: ref.id },
        before: { status: t.status },
        after: {
          status: 'live',
          drawSeed: seed,
          size: plan.size,
          byes: plan.byes,
          entrantIds,
        },
      });
      const ready = bracket.ready(plan).length;
      return {
        success: true,
        message:
          `Started ${t.name}: ${entrantIds.length} players drawn into a bracket of ${plan.size}` +
          (plan.byes ? `, ${plan.byes} with a bye` : '') +
          `. ${ready} ${ready === 1 ? 'match is' : 'matches are'} ready to play.`,
        data: { tournament: { id: ref.id, ...plain({ ...t, ...changes }) } },
      };
    });
  }

  // ── Read, for the connector ───────────────────────────
  async function get(caller, data) {
    const ref = tournamentsRef.doc(cleanId(data.tournamentId, 'A tournament ID'));
    const snap = await ref.get();
    if (!snap.exists) throw gone('No such tournament.');
    const t = snap.data();
    const leagueSnap = await leaguesRef.doc(t.leagueId).get();
    requireAdmin(caller, leagueSnap.exists ? leagueSnap.data() : null, 'read this tournament');
    const ids = new Set([...(t.entrantIds || []), ...(t.excludedIds || [])]);
    const snaps = ids.size ? await db.getAll(...[...ids].map((pid) => playersRef.doc(pid))) : [];
    const names = {};
    snaps.forEach((s) => (names[s.id] = nameOf(s.exists ? s.data() : null, s.id)));
    const view = describe(snap.id, t, names, millisOf(now()));
    return {
      success: true,
      message:
        t.status === 'done'
          ? `${t.name} is over: ${view.champion ? view.champion.name : 'nobody'} won it.`
          : t.status === 'live'
            ? `${t.name} is under way: ${view.ready.length} ${view.ready.length === 1 ? 'match' : 'matches'} ready.`
            : `${t.name} is being set up, with ${view.entrants.length} entrants.`,
      data: { tournament: view },
    };
  }

  return { create, setEntrants, start, get };
}

module.exports = {
  createTournamentService,
  applyResult,
  stampReady,
  onward,
  describe,
  TOURNAMENTS,
  WAIT_DAYS_DEFAULT,
  WAIT_DAYS_MAX,
};
