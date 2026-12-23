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
 *   tournaments.forfeit(caller, { tournamentId, playerId, nodeId?, withdraw?, requestId? })
 *   tournaments.cancel(caller, { tournamentId })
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
 *
 * The ways out and the fixes (TO7, TO8, D17, D19; P-503 / #1082): a player
 * forfeits their match (the opponent goes on; in double elimination a
 * winners'-side forfeiter drops to the losers' side), or withdraws (every
 * match left a walkover, now and as each comes up: `withdrawnIds`), for
 * themselves, or an admin for anyone (CY4). A forfeited match is a match with
 * `status: 'forfeit'`, a live one conceded keeping its racks (CY5), never in
 * the ratings. A decided bracket match's winner changed, or the match voided,
 * takes its result back (`correctResult`, bracket.js `retract`) while the
 * matches its players were sent to haven't started; otherwise the refusal
 * names the match to void first. A tournament in setup can be deleted, and a
 * live one cancelled, its live matches voided and its played ones kept.
 */

const PLAYERS = 'palaestra_players';
const LEAGUES = 'palaestra_leagues';
const TOURNAMENTS = 'palaestra_tournaments';
const MATCHES = 'palaestra_matches';
const REQUEST = /^[A-Za-z0-9_-]{1,64}$/;
const NODE = /^(?:[WL]\d{1,2}-\d{1,2}|GF2?)$/;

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

function cleanRequestId(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !REQUEST.test(value)) {
    throw bad('A request ID is up to 64 letters, digits, - or _.');
  }
  return value;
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

// Why a tournament not under way refuses play, in words.
function notLive(t) {
  if (t.status === 'setup') return `${t.name} hasn’t started yet.`;
  if (t.status === 'cancelled') return `${t.name} was cancelled.`;
  return `${t.name} is over.`;
}

// bracket.js's refusals (RangeErrors) as the callables'.
function guard(fn) {
  try {
    return fn();
  } catch (err) {
    if (err instanceof RangeError) throw refused(err.message);
    throw err;
  }
}

// What a change to a tournament's bracket did, as the tournament's changes:
// the matches newly ready stamped (TO10), the walkovers it set off, and the
// tournament done by it (D18), or no longer done (a correction, TO8).
function moveOn(tournament, next, nodeId, at, withdrawnIds) {
  const before = tournament.bracket;
  const readied = stampReady(next, withdrawnIds, millisOf(at));
  const was = Object.fromEntries(before.nodes.map((nd) => [nd.id, nd]));
  const walkovers = next.nodes
    .filter(
      (nd) =>
        nd.id !== nodeId &&
        nd.done &&
        nd.walkover &&
        !(was[nd.id] && was[nd.id].done && was[nd.id].walkover)
    )
    .map((nd) => nd.id);
  const node = nodeId ? next.nodes.find((nd) => nd.id === nodeId) : null;
  const done = bracket.isDone(next);
  const changes = { bracket: next };
  if (done) {
    Object.assign(changes, {
      status: 'done',
      doneAt: tournament.status === 'done' && tournament.doneAt ? tournament.doneAt : at,
      winnerId: bracket.champion(next),
      places: bracket.places(next),
    });
  } else if (tournament.status === 'done') {
    Object.assign(changes, { status: 'live', doneAt: null, winnerId: null, places: [] });
  }
  const reopened = !done && tournament.status === 'done';
  return { changes, node, walkovers, readied, done, reopened, bracket: next };
}

// A bracket match's result on a tournament: the bracket moved on, as a
// tournament's changes, and what moved. Throws a refusal, in words, when the
// node can't take it.
function applyResult(tournament, nodeId, winnerId, at) {
  const withdrawn = tournament.withdrawnIds || [];
  const next = guard(() => bracket.advance(tournament.bracket, nodeId, winnerId, withdrawn));
  return moveOn(tournament, next, nodeId, at, withdrawn);
}

// A decided bracket match corrected (TO8): its result taken back, then its
// new winner sent on, or, for a void (`winnerId` null), the match freed to be
// played again. `{ blockedBy }`, the node that has started, when a match its
// players were sent to stops it.
function correctResult(tournament, nodeId, winnerId, at) {
  const withdrawn = tournament.withdrawnIds || [];
  let next;
  try {
    next = bracket.retract(tournament.bracket, nodeId);
  } catch (err) {
    if (err instanceof RangeError && err.node) {
      return { blockedBy: tournament.bracket.nodes.find((nd) => nd.id === err.node) };
    }
    if (err instanceof RangeError) throw refused(err.message);
    throw err;
  }
  if (winnerId) {
    const taken = next;
    next = guard(() => bracket.advance(taken, nodeId, winnerId, withdrawn));
  } else {
    const nd = next.nodes.find((x) => x.id === nodeId);
    nd.matchId = null;
    delete nd.forfeitRequestId;
    next = bracket.settle(next, withdrawn);
  }
  return moveOn(tournament, next, nodeId, at, withdrawn);
}

// The refusal for a correction a started match stops, naming it (TO8).
function blockedMessage(t, node, names) {
  const who = [node.slotA, node.slotB]
    .filter(isPlayer)
    .map((pid) => names[pid] || pid)
    .join(' v ');
  return `${node.id} of ${t.name} has started${who ? ` (${who})` : ''}: void it first.`;
}

// Where a decided node sent one of its players, in words for a message:
// "W3-1", or "W3-1, with a walkover in W2-2" when a match on the way was walked
// over already, so the match named is the one they are really in (#1096). Null
// for a player it sends nowhere.
function onward(plan, node, playerId) {
  const byId = Object.fromEntries(plan.nodes.map((nd) => [nd.id, nd]));
  let link = node.winnerId === playerId ? node.nextWin : node.nextLose;
  if (!link) return null;
  const walked = [];
  for (let nd = byId[link.node]; nd.walkover && nd.winnerId === playerId && nd.nextWin; ) {
    walked.push(nd.id);
    link = nd.nextWin;
    nd = byId[link.node];
  }
  if (!walked.length) return link.node;
  return `${link.node}, with ${walked.length === 1 ? 'a walkover' : 'walkovers'} in ${walked.join(' and ')}`;
}

// The grand final's reset, in words, when this node's result brought it (§8.2):
// the losers'-side player won GF, so both have lost once and GF2 is played.
function resetText(plan, node, names) {
  if (node.id !== 'GF') return '';
  const reset = plan.nodes.find((nd) => nd.id === 'GF2');
  if (!reset || reset.done) return '';
  const [a, b] = [reset.slotA, reset.slotB].map((pid) => names[pid] || pid);
  return ` The bracket resets: ${a} and ${b} play again in ${reset.id}.`;
}

// What a bracket match's result did for its winner, as the end of a message.
function onwardText(plan, node, names) {
  const to = onward(plan, node, node.winnerId);
  return to ? ` ${names[node.winnerId]} goes on to ${to}.` : resetText(plan, node, names);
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
  const ready =
    plan && t.status === 'live'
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
    withdrawn: withdrawn.map((pid) => ({ id: pid, name: names[pid] || pid })),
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
  const matchesRef = db.collection(MATCHES);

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
        throw refused(t.status === 'live' ? `${t.name} has started already.` : notLive(t));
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
          : t.status === 'cancelled'
            ? `${t.name} was cancelled.`
            : t.status === 'live'
              ? `${t.name} is under way: ${view.ready.length} ${view.ready.length === 1 ? 'match' : 'matches'} ready.`
              : `${t.name} is being set up, with ${view.entrants.length} entrants.`,
      data: { tournament: view },
    };
  }

  // ── Forfeit one match, or withdraw (TO7, CY4, CY5, D17) ──
  async function forfeit(caller, data) {
    const playerId = cleanId(data.playerId, 'A player ID');
    if (data.withdraw !== undefined && typeof data.withdraw !== 'boolean') {
      throw bad('Withdraw is true or false.');
    }
    const withdraw = data.withdraw === true;
    let nodeId = null;
    if (data.nodeId !== undefined && data.nodeId !== null) {
      if (typeof data.nodeId !== 'string' || !NODE.test(data.nodeId)) {
        throw bad('Name the bracket match, such as W2-1, L3-2 or GF.');
      }
      if (withdraw) throw bad('A withdrawal is from every match left: name no match.');
      nodeId = data.nodeId;
    }
    const requestId = cleanRequestId(data.requestId);
    return db.runTransaction(async (tx) => {
      const { ref, t, league } = await readTournament(tx, data.tournamentId);
      const playerSnap = await tx.get(playersRef.doc(playerId));
      const player = playerSnap.exists ? playerSnap.data() : null;
      if (!canManage(caller, [league]) && !(player && player.uid && player.uid === caller.uid)) {
        throw denied(
          'A player may only forfeit for themselves. An admin of the league, or an app admin, records another player’s.'
        );
      }
      if (!player) throw gone(`No such player (${playerId}).`);
      const name = nameOf(player, playerId);
      if (!(t.entrantIds || []).includes(playerId)) {
        throw refused(`${name} isn’t playing in ${t.name}.`);
      }
      const withdrawn = t.withdrawnIds || [];
      const plan = t.bracket;
      // The same request again (a lost answer): it was taken, so done.
      if (requestId && plan && plan.nodes.some((nd) => nd.forfeitRequestId === requestId)) {
        return {
          success: true,
          message: 'This forfeit is recorded already.',
          data: { done: true },
        };
      }
      if (withdraw && withdrawn.includes(playerId)) {
        return {
          success: true,
          message: `${name} has withdrawn from ${t.name} already.`,
          data: { done: true },
        };
      }
      if (t.status !== 'live') throw refused(notLive(t));
      if (withdrawn.includes(playerId)) {
        throw refused(`${name} has withdrawn from ${t.name}: every match left is a walkover.`);
      }
      const current = bracket.nextFor(plan, playerId);
      if (!current) throw refused(`${name} is out of ${t.name} already.`);
      const node = nodeId ? plan.nodes.find((nd) => nd.id === nodeId) : current;
      if (!node) throw gone(`There is no match ${nodeId} in ${t.name}.`);
      if (node.id !== current.id) {
        throw refused(`${name} isn’t in ${node.id} of ${t.name}: their match is ${current.id}.`);
      }
      const opponent = node.slotA === playerId ? node.slotB : node.slotA;
      const facing = isPlayer(opponent) && !withdrawn.includes(opponent);
      if (!withdraw && !facing) {
        throw refused(
          `${node.id} of ${t.name} doesn’t have ${name}’s opponent yet: withdraw to leave the tournament.`
        );
      }

      // CY5: a live match on it is the one conceded.
      let liveRef = null;
      let live = null;
      if (node.matchId) {
        liveRef = matchesRef.doc(node.matchId);
        const liveSnap = await tx.get(liveRef);
        if (liveSnap.exists && liveSnap.data().status === 'live') live = liveSnap.data();
      }

      const at = now();
      const nowWithdrawn = withdraw ? withdrawn.concat([playerId]) : withdrawn;
      const after = { ...t, withdrawnIds: nowWithdrawn };
      // A match forfeited: this one, or the live one a withdrawal concedes.
      // A withdrawal with nothing live: walkovers, as each comes up.
      const forfeiting = !withdraw || Boolean(live);
      const move = forfeiting
        ? applyResult(after, node.id, opponent, at)
        : moveOn(t, bracket.settle(plan, nowWithdrawn), null, at, nowWithdrawn);
      const champion = move.done ? move.changes.winnerId : null;
      const names = await namesIn(tx, [playerId, opponent, champion]);

      let matchRef = null;
      let match = null;
      if (forfeiting) {
        const mark = { byIds: [playerId], kind: 'explicit', cycle: null };
        if (live) {
          matchRef = liveRef;
          const changes = {
            status: 'forfeit',
            score: null,
            winnerId: opponent,
            forfeit: mark,
            recordedBy: caller.uid,
            finalAt: at,
          };
          tx.update(matchRef, changes);
          match = { ...live, ...changes };
        } else {
          matchRef = matchesRef.doc();
          match = {
            leagueId: t.leagueId,
            tournamentId: ref.id,
            round: node.id,
            playerIds: [node.slotA, node.slotB],
            status: 'forfeit',
            gameType: null,
            race: null,
            score: null,
            winnerId: opponent,
            forfeit: mark,
            startedBy: caller.uid,
            startedAt: at,
            recordedBy: caller.uid,
            finalAt: at,
          };
          tx.set(matchRef, match);
        }
        const decided = move.bracket.nodes.find((nd) => nd.id === node.id);
        decided.matchId = matchRef.id;
        if (requestId) decided.forfeitRequestId = requestId;
      }
      const changes = { ...move.changes, ...(withdraw ? { withdrawnIds: nowWithdrawn } : {}) };
      tx.update(ref, changes);
      addAudit(tx, db, {
        actor: actorOf(caller),
        action: withdraw ? 'tournament.withdraw' : 'tournament.forfeit',
        leagueId: t.leagueId,
        target: { type: 'tournament', id: ref.id },
        before: live ? { matchId: matchRef.id, status: 'live' } : null,
        after: {
          playerId,
          node: forfeiting ? node.id : null,
          matchId: matchRef ? matchRef.id : null,
          winnerId: forfeiting ? opponent : null,
          conceded: Boolean(live),
          ...(withdraw ? { withdrawnIds: nowWithdrawn } : {}),
          walkovers: move.walkovers,
          ready: move.readied,
          done: move.done,
          ...(move.done ? { champion } : {}),
        },
      });

      const decided = forfeiting ? move.node : null;
      let text;
      if (withdraw) {
        text =
          `${name} withdrew from ${t.name}` +
          (live ? `, conceding ${node.id} to ${names[opponent]}` : '') +
          ': every match left is a walkover.';
      } else {
        const to = move.done ? null : onward(move.bracket, decided, opponent);
        const drops = onward(move.bracket, decided, playerId);
        text = `${name} forfeited ${node.id} of ${t.name}${live ? ', the live match' : ''}: ${names[opponent]} goes on${to ? ` to ${to}` : ''}.`;
        if (drops) text += ` ${name} drops to ${drops}.`;
        text += resetText(move.bracket, decided, names);
      }
      if (move.done) {
        text += champion ? ` ${names[champion]} wins ${t.name}.` : ` ${t.name} is over.`;
      }
      return {
        success: true,
        message: text,
        data: {
          tournament: {
            id: ref.id,
            status: changes.status || t.status,
            winnerId: changes.winnerId || null,
            withdrawnIds: nowWithdrawn,
          },
          ...(match ? { match: { id: matchRef.id, ...plain(match) } } : {}),
        },
      };
    });
  }

  // ── Delete in setup; cancel while live (D19) ──────────
  async function cancel(caller, data) {
    return db.runTransaction(async (tx) => {
      const { ref, t, league } = await readTournament(tx, data.tournamentId);
      requireAdmin(caller, league, 'cancel a tournament');
      if (t.status === 'setup') {
        tx.delete(ref);
        addAudit(tx, db, {
          actor: actorOf(caller),
          action: 'tournament.cancel',
          leagueId: t.leagueId,
          target: { type: 'tournament', id: ref.id },
          before: { name: t.name, status: 'setup' },
          after: { deleted: true },
        });
        return {
          success: true,
          message: `Deleted ${t.name}: it hadn’t started.`,
          data: { deleted: true },
        };
      }
      if (t.status !== 'live') {
        throw refused(
          t.status === 'done'
            ? `${t.name} is over: it can’t be cancelled.`
            : `${t.name} is cancelled already.`
        );
      }
      const nodes = t.bracket.nodes;
      const open = nodes.filter((nd) => nd.matchId && !nd.done);
      const snaps = await Promise.all(open.map((nd) => tx.get(matchesRef.doc(nd.matchId))));
      const at = now();
      const reason = `${t.name} was cancelled.`;
      const voided = [];
      snaps.forEach((snap) => {
        if (!snap.exists || snap.get('status') !== 'live') return;
        tx.update(snap.ref, {
          status: 'void',
          voidedBy: caller.uid,
          voidedAt: at,
          voidReason: reason,
        });
        voided.push(snap.id);
        addAudit(tx, db, {
          actor: actorOf(caller),
          action: 'match.void',
          leagueId: t.leagueId,
          target: { type: 'match', id: snap.id },
          before: { status: 'live' },
          after: { status: 'void', reason },
        });
      });
      const plan = {
        ...t.bracket,
        nodes: nodes.map((nd) => (voided.includes(nd.matchId) ? { ...nd, matchId: null } : nd)),
      };
      const decided = nodes.filter((nd) => nd.done && nd.matchId).length;
      const changes = {
        status: 'cancelled',
        cancelledAt: at,
        cancelledBy: caller.uid,
        bracket: plan,
      };
      tx.update(ref, changes);
      addAudit(tx, db, {
        actor: actorOf(caller),
        action: 'tournament.cancel',
        leagueId: t.leagueId,
        target: { type: 'tournament', id: ref.id },
        before: { status: 'live' },
        after: { status: 'cancelled', voided, decided },
      });
      return {
        success: true,
        message:
          `Cancelled ${t.name}: its ${decided} decided ${decided === 1 ? 'match is' : 'matches are'} kept` +
          (voided.length
            ? `, and ${voided.length} live ${voided.length === 1 ? 'match is' : 'matches are'} voided.`
            : '.'),
        data: { tournament: { id: ref.id, status: 'cancelled' }, voided },
      };
    });
  }

  return { create, setEntrants, start, get, forfeit, cancel };
}

module.exports = {
  createTournamentService,
  applyResult,
  correctResult,
  blockedMessage,
  notLive,
  stampReady,
  onwardText,
  describe,
  TOURNAMENTS,
  WAIT_DAYS_DEFAULT,
  WAIT_DAYS_MAX,
};
