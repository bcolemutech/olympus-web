'use strict';

const { Timestamp } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');
const races = require('./race');
const breaks = require('./breaks');
const config = require('./config');
const { addAudit, plain } = require('./audit');
const { canManage, actorOf } = require('./access');
const { pairingId } = require('./players');
const cycles = require('./cycles');
const { readPairings, withPairing, advanceIn } = require('./advance');
const { createStandingsService } = require('./standings');
const bracket = require('./bracket');
const tournaments = require('./tournaments');

/**
 * The Palaestra's matches (planning/the-palaestra-design.md §5.3, §6.2, §6.3,
 * §11; RA7, LG3, LG4, D3, D6; P-205 / #962): start a match from a pairing
 * with its race locked, record its final score, and, for admins, edit the
 * score or void the match. Every write is a transaction with its audit entry;
 * the ratings follow by themselves, through `palaestraOnMatchWrite` (P-203),
 * which refits whenever a match is made final, edited or voided.
 *
 *   const matches = createMatchService({ db });
 *   matches.start(caller, { leagueId, playerIds: [a, b], gameType, firstBreak? })
 *   matches.record(caller, { matchId, score?: { [a]: n, [b]: m }, requestId? })
 *   matches.recordGame(caller, { matchId, rack, winnerId, flags?, brokeId?, requestId? })
 *   matches.undoGame(caller, { matchId, rack, requestId? })
 *   matches.edit(caller, { matchId, score })
 *   matches.void(caller, { matchId, reason? })
 *
 * **Who** (D6): starting and recording are for a user linked to one of the
 * two players, an admin of the league, or an app admin, and so is voiding a
 * live match (a wrong start, or one left unfinished, with no admin at the
 * table; decided 2026-12-07). Editing a final score and voiding a final match
 * are for the admins only (LG4), so a recorded result can't be undone by
 * the player who lost it.
 *
 * **States** (§6.3): a match starts `live`, its race locked from the players'
 * current shown ratings under the league's settings (RA7): `race` is
 * race.js's `forMatch`, `{ [pid]: target, base, roundBonus, ratings, p,
 * oddsWeaker }`, and stays as it was whatever the ratings do after. Its
 * pairing holds it as `liveMatchId`, so a pairing has one live match at most.
 * Recording makes it `final`: the winner has reached their target and the
 * loser is under theirs; the pairing counts it (`played`, `lastMatchId`,
 * `lastPlayedAt`). Voiding makes it `void`: a final match's pairing gives the
 * count back and points at its last other final match.
 *
 * **Cycles** (§7.1; D7, D8, P-401 / #1028): a match starts only on a pairing
 * that is due, overdue or may be played one ahead, never past the league's
 * cycle limit (./cycles.js). The result that settles enough pairings moves
 * the league on to its next cycle in the same transaction (./advance.js), so
 * the standings the trigger rebuilds have the new cycle's behind counts. A
 * void never moves the cycle back.
 *
 * **Forfeits** (§7.3; CY3–CY5, D10, P-402 / #1029) are `forfeits.js`'s. A
 * forfeit is a match (`status: 'forfeit'`) that counts its pairing and the
 * standings, never the ratings, and it can't be scored or edited. Voiding one
 * (the admins, as a final match) gives the pairing its count back, and the
 * league's standings are rebuilt, since no rating refit does it.
 *
 * **Who breaks** (§6.1; MA1–MA3, P-301 / #1014): the lag or the coin settled
 * it at the table and nothing about either is kept. The setup names who
 * breaks the first rack (`firstBreak`, one of the two, or none from a caller
 * that doesn't know, as the connector's `record_match` can't), and the match
 * keeps the league's break format as it was (`breakFormat`), as the race is
 * kept. Who breaks each rack after that is worked out by breaks.js.
 *
 * **Rack by rack** (§6.2; RA8, MA4, MA6; P-302 / #1015): the live scorer
 * records a match's games one at a time, in `games[]`, each
 * `{ rack, winnerId, flags, brokeId?, requestId?, by, at }`, the shape the
 * rating fit reads (rating.js `gamesOf`). A rack is keyed by its number: the
 * next one is taken; the same request again (its `requestId`) is answered as
 * done; a rack already scored otherwise is refused with what it holds
 * (`already-exists`), so two phones can't score one rack twice. `brokeId` is
 * kept only where the table did something other than breaks.js works out.
 * Undo takes back the last rack only, and only the one named. The match's
 * `score` always follows its games, and `gamesVersion` counts every write to
 * them. Once a game is scored, the final score comes only from the games.
 *
 * **Bad Wi-Fi** (MA6, MA7; P-304 / #1017): the scorer queues its racks, undos
 * and Finish on the phone and sends them in order when it can, retrying a
 * call whose answer was lost. Each is safe to send twice: a rack by its
 * request ID, an undo by its rack (gone already is done), and Finish by its
 * own request ID, kept on the match as `recordRequestId`.
 *
 * **The games editor** (§6.2; MA5, P-303 / #1016): `editGames` replaces a
 * match's games whole (each rack's winner, flags and breaker; the racks
 * numbered in order), held to the race: nobody past their target, no rack
 * after someone has reached it, and a final match left with exactly one
 * player at theirs. A live match's is for who may score it; a final one's
 * for the admins only (LG4), its score and winner following the games.
 * The edit names the `gamesVersion` it was made from and is refused if it has
 * moved since (`aborted`). A rack left as it was keeps its own record (who
 * scored it, when, its request); a changed one is the editor's. The match's
 * steppers' edit (`edit`) refuses a match with racks and points here.
 *
 * **Tournaments** (§8.2; TO4, TO6, TO9–TO11, D15, D16; P-502 / #1081): a
 * bracket match starts from its tournament and node (`tournamentId`,
 * `nodeId`) once both its players are there, its race locked with the node's
 * round bonus and the tournament's game. It keeps `tournamentId` and its node
 * as `round` ('W2-1'), and no pairing: its result moves the bracket on in
 * the same transaction (tournaments.js `applyResult`), never a pairing, the
 * cycle or the standings; the ratings count it. A player has one live match
 * at a time across a league and its tournaments (TO11): a bracket match
 * waits for any other live match of either player, and a league match for a
 * live tournament match. Voiding a live bracket match frees its node. A
 * decided one's score can always be edited keeping its winner; a new winner,
 * or a void, takes its result back out of the bracket while the matches its
 * players were sent to haven't started, then puts the right players there
 * (or frees the match to be played again), and takes back a `done`; otherwise
 * it is refused, naming the match to void first (TO8; P-503). A cancelled
 * tournament's bracket is kept as it stood.
 */

const PLAYERS = 'palaestra_players';
const LEAGUES = 'palaestra_leagues';
const MATCHES = 'palaestra_matches';
const TOURNAMENTS = 'palaestra_tournaments';
const NODE = /^(?:[WL]\d{1,2}-\d{1,2}|GF2?)$/;

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const GAME_TYPES = [8, 9, 10];
const REASON_MAX = 200;

const bad = (message) => new HttpsError('invalid-argument', message);
const gone = (message) => new HttpsError('not-found', message);
const refused = (message) => new HttpsError('failed-precondition', message);

function cleanId(value, what) {
  if (typeof value !== 'string' || !ID.test(value)) throw bad(`${what} is required.`);
  return value;
}

function cleanGameType(value) {
  if (!GAME_TYPES.includes(value)) throw bad('The game is 8, 9 or 10-ball.');
  return value;
}

// Who breaks first: one of the match's two players, or nobody named.
function cleanFirstBreak(value, ids) {
  if (value === undefined || value === null) return null;
  if (!ids.includes(value)) throw bad('Who breaks first is one of the two players.');
  return value;
}

const REQUEST = /^[A-Za-z0-9_-]{1,64}$/;
const RACK_MAX = 99;

function cleanRack(value) {
  if (!Number.isInteger(value) || value < 1 || value > RACK_MAX) {
    throw bad('A rack is a whole number, from 1.');
  }
  return value;
}

function cleanRequestId(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !REQUEST.test(value)) {
    throw bad('A request ID is up to 64 letters, digits, - or _.');
  }
  return value;
}

function cleanFlags(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw bad('A rack’s flags are a list.');
  const known = config.GAME_FLAGS;
  for (const flag of value) {
    if (!known.includes(flag)) throw bad(`A rack’s flags are some of: ${known.join(', ')}.`);
  }
  // Kept in the config's order, each once.
  return known.filter((flag) => value.includes(flag));
}

// Each player's games won, from a match's games.
function tally(match, games) {
  const score = {};
  for (const id of match.playerIds) score[id] = 0;
  for (const game of games) {
    if (game && Object.prototype.hasOwnProperty.call(score, game.winnerId)) score[game.winnerId]++;
  }
  return score;
}

function cleanReason(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw bad('A reason is text.');
  const reason = value.trim().replace(/\s+/g, ' ');
  if (reason.length > REASON_MAX) throw bad(`A reason is at most ${REASON_MAX} characters.`);
  return reason || null;
}

const nameOf = (player, id) => (player && player.name ? String(player.name) : id);

/**
 * Checks a final score against a match's locked race (§6.2): a whole number
 * of games for each of its two players, nobody past their target, and exactly
 * one at it, the winner. Returns `{ score, winnerId }`; refuses with what is
 * wrong, in words, otherwise. `names` are the players' names by id.
 */
function checkScore(match, value, names = {}) {
  const [a, b] = match.playerIds;
  const name = (id) => names[id] || id;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw bad('A score is a number of games for each of the two players.');
  }
  const extra = Object.keys(value).filter((id) => id !== a && id !== b);
  if (extra.length) throw bad('A score is for the match’s two players only.');
  const score = {};
  for (const id of [a, b]) {
    const games = value[id];
    if (!Number.isInteger(games) || games < 0) {
      throw bad(`${name(id)}’s games are a whole number, 0 or more.`);
    }
    const target = match.race[id];
    if (games > target) {
      throw bad(`${name(id)} races to ${target}, so can’t win ${games}.`);
    }
    score[id] = games;
  }
  const atTarget = [a, b].filter((id) => score[id] === match.race[id]);
  if (atTarget.length === 0) {
    throw bad(
      `Nobody has won yet: ${name(a)} needs ${match.race[a]} and ${name(b)} ${match.race[b]}.`
    );
  }
  if (atTarget.length === 2) {
    throw bad('Only one player can reach their target: the match ends when the first does.');
  }
  return { score, winnerId: atTarget[0] };
}

function createMatchService({ db, now = () => Timestamp.now() }) {
  const playersRef = db.collection(PLAYERS);
  const leaguesRef = db.collection(LEAGUES);
  const matchesRef = db.collection(MATCHES);
  const tournamentsRef = db.collection(TOURNAMENTS);
  const standings = createStandingsService({ db });

  // Whether the caller may start or record a match between these players (D6).
  function mayPlay(caller, league, players) {
    return canManage(caller, [league]) || players.some((p) => p && p.uid === caller.uid);
  }

  // A live match in the way of a new one (TO11): the words for the first
  // found of the players' live matches (only tournament ones, when told), or
  // null. `names` are the players' names by id.
  async function inTheWay(tx, ids, names, { tournamentsOnly = false } = {}) {
    for (const id of ids) {
      const snap = await tx.get(
        matchesRef.where('playerIds', 'array-contains', id).where('status', '==', 'live')
      );
      const hit = snap.docs.find((d) => !tournamentsOnly || d.get('tournamentId'));
      if (!hit) continue;
      const m = hit.data();
      const otherId = (m.playerIds || []).find((pid) => pid !== id);
      let other = names[otherId];
      if (!other && otherId) {
        const o = await tx.get(playersRef.doc(otherId));
        other = nameOf(o.exists ? o.data() : null, otherId);
      }
      if (m.tournamentId) {
        const t = await tx.get(tournamentsRef.doc(m.tournamentId));
        const where = t.exists ? t.get('name') : 'a tournament';
        return `${names[id]} is playing a tournament match: ${names[id]} v ${other}, ${m.round} in ${where}. Record or void it first.`;
      }
      const l = await tx.get(leaguesRef.doc(m.leagueId));
      const where = l.exists ? l.get('name') : 'a league';
      return `${names[id]} has a match going in ${where}: ${names[id]} v ${other}. Record or void it first.`;
    }
    return null;
  }

  async function readMatch(tx, matchId) {
    const ref = matchesRef.doc(cleanId(matchId, 'A match ID'));
    const snap = await tx.get(ref);
    if (!snap.exists) throw gone('No such match.');
    return { ref, match: snap.data() };
  }

  // The league and the two players of a match, read in a transaction.
  async function readSides(tx, match) {
    const [leagueSnap, ...playerSnaps] = await Promise.all([
      tx.get(leaguesRef.doc(match.leagueId)),
      ...match.playerIds.map((id) => tx.get(playersRef.doc(id))),
    ]);
    const league = leagueSnap.exists ? leagueSnap.data() : null;
    const players = playerSnaps.map((s) => (s.exists ? s.data() : null));
    const names = {};
    match.playerIds.forEach((id, i) => (names[id] = nameOf(players[i], id)));
    return { league, players, names };
  }

  const summary = (match) => ({
    status: match.status,
    score: match.score || null,
    winnerId: match.winnerId || null,
  });

  // A decided bracket match given a new winner, or voided (`winnerId` null):
  // the bracket's correction, worked out before anything is written, or the
  // refusal naming the match that has started (TO8). Null when its bracket
  // doesn't move (a cancelled tournament's, kept as it stood).
  async function correction(tx, match, winnerId, names) {
    const tRef = tournamentsRef.doc(match.tournamentId);
    const tSnap = await tx.get(tRef);
    if (!tSnap.exists) return null;
    const t = tSnap.data();
    if (t.status !== 'live' && t.status !== 'done') return null;
    if (!winnerId && match.status === 'forfeit') {
      const out = ((match.forfeit && match.forfeit.byIds) || []).find((id) =>
        (t.withdrawnIds || []).includes(id)
      );
      if (out) throw refused(`${names[out] || out} withdrew from ${t.name}: the forfeit stands.`);
    }
    const move = tournaments.correctResult(t, match.round, winnerId, now());
    if (move.blockedBy) {
      const ids = [move.blockedBy.slotA, move.blockedBy.slotB].filter(
        (id) => typeof id === 'string' && id !== bracket.BYE && !names[id]
      );
      const snaps = await Promise.all(ids.map((id) => tx.get(playersRef.doc(id))));
      const all = { ...names };
      snaps.forEach((snap, i) => (all[ids[i]] = nameOf(snap.exists ? snap.data() : null, ids[i])));
      throw refused(tournaments.blockedMessage(t, move.blockedBy, all));
    }
    return { tRef, t, move };
  }

  // A correction written, with what it did for the audit entry and the message.
  function writeCorrection(tx, fix, winnerId, names) {
    if (!fix) return { audit: {}, text: '' };
    const { tRef, t, move } = fix;
    tx.update(tRef, move.changes);
    const champion = move.done ? move.changes.winnerId : null;
    const audit = {
      bracket: {
        tournamentId: tRef.id,
        node: move.node.id,
        walkovers: move.walkovers,
        ready: move.readied,
        done: move.done,
        reopened: move.reopened,
        ...(move.done ? { champion } : {}),
      },
    };
    let text;
    if (!winnerId) text = ` ${move.node.id} of ${t.name} can be played again.`;
    else if (move.done) text = ` ${names[champion] || champion} wins ${t.name}.`;
    else text = tournaments.onwardText(move.bracket, move.node, names);
    if (move.reopened) text += ` ${t.name} is under way again.`;
    return { audit, text };
  }

  // ── Start ─────────────────────────────────────────────
  async function start(caller, data) {
    if (data.tournamentId !== undefined && data.tournamentId !== null) {
      return startBracket(caller, data);
    }
    const leagueId = cleanId(data.leagueId, 'A league ID');
    if (!Array.isArray(data.playerIds) || data.playerIds.length !== 2) {
      throw bad('A match is between two players.');
    }
    const [a, b] = data.playerIds.map((id) => cleanId(id, 'A player ID'));
    if (a === b) throw bad('A match is between two different players.');
    const gameType = cleanGameType(data.gameType);
    const firstBreak = cleanFirstBreak(data.firstBreak, [a, b]);

    return db.runTransaction(async (tx) => {
      const leagueRef = leaguesRef.doc(leagueId);
      const pairingRef = leagueRef.collection('pairings').doc(pairingId(a, b));
      const [leagueSnap, aSnap, bSnap, pairingSnap] = await Promise.all([
        tx.get(leagueRef),
        tx.get(playersRef.doc(a)),
        tx.get(playersRef.doc(b)),
        tx.get(pairingRef),
      ]);
      if (!leagueSnap.exists) throw gone('No such league.');
      const league = leagueSnap.data();
      const players = [aSnap, bSnap].map((s) => (s.exists ? s.data() : null));
      if (!mayPlay(caller, league, players)) {
        throw new HttpsError(
          'permission-denied',
          'Only one of the two players, an admin of the league, or an app admin may start this match.'
        );
      }
      if (league.status === 'archived') {
        throw refused(`${league.name} is archived: its matches can’t be started.`);
      }
      const inLeague = league.playerIds || [];
      [a, b].forEach((id, i) => {
        if (!players[i]) throw gone(`No such player (${id}).`);
        if (!inLeague.includes(id)) {
          throw refused(`${nameOf(players[i], id)} isn’t a player in ${league.name}.`);
        }
      });
      if (!pairingSnap.exists) {
        throw refused('These two have no pairing in this league.');
      }
      const pairing = pairingSnap.data();
      // Due, overdue or one ahead, and never past the cycle limit (P-401).
      const why = cycles.refusal(
        pairing,
        league,
        [pairing.a, pairing.b].map((id) => nameOf(players[id === a ? 0 : 1], id))
      );
      if (why) throw refused(why);
      if (pairing.liveMatchId) {
        const liveSnap = await tx.get(matchesRef.doc(pairing.liveMatchId));
        if (liveSnap.exists && liveSnap.data().status === 'live') {
          throw refused(
            `${nameOf(players[0], a)} and ${nameOf(players[1], b)} have a match going already. Record or void it first.`
          );
        }
      }
      // Not while either is playing a tournament match (TO11).
      const blocked = await inTheWay(
        tx,
        [a, b],
        { [a]: nameOf(players[0], a), [b]: nameOf(players[1], b) },
        { tournamentsOnly: true }
      );
      if (blocked) throw refused(blocked);
      const ratings = players.map((p) => p.displayRating);
      if (!ratings.every((r) => typeof r === 'number' && Number.isFinite(r))) {
        throw refused('Both players need a rating to set the race.');
      }

      // The race, locked (RA7, §5.3).
      const result = races.race(ratings[0], ratings[1], { settings: league.settings });
      const race = races.forMatch(a, b, result);
      const ref = matchesRef.doc();
      const startedAt = now();
      const match = {
        leagueId,
        tournamentId: null,
        round: null,
        playerIds: [a, b],
        status: 'live',
        gameType,
        firstBreak,
        breakFormat: breaks.formatOf(league.settings && league.settings.breakFormat),
        race,
        score: { [a]: 0, [b]: 0 },
        winnerId: null,
        startedBy: caller.uid,
        startedAt,
        recordedBy: null,
        finalAt: null,
      };
      tx.set(ref, match);
      tx.update(pairingRef, { liveMatchId: ref.id });
      addAudit(tx, db, {
        actor: actorOf(caller),
        action: 'match.start',
        leagueId,
        target: { type: 'match', id: ref.id },
        after: { playerIds: [a, b], gameType, firstBreak, breakFormat: match.breakFormat, race },
      });
      const names = [nameOf(players[0], a), nameOf(players[1], b)];
      const [strong, weak] = result.weaker === 0 ? [1, 0] : [0, 1];
      const breaker = firstBreak ? names[firstBreak === a ? 0 : 1] : null;
      return {
        success: true,
        message:
          `Started ${names[0]} v ${names[1]}, ${gameType}-ball: ` +
          `${names[strong]} ${result.targets[strong]} : ${result.targets[weak]} ${names[weak]}.` +
          (breaker ? ` ${breaker} breaks.` : ''),
        data: { match: { id: ref.id, ...plain(match) }, warning: result.warning },
      };
    });
  }

  // ── Start a bracket match (P-502) ─────────────────────
  async function startBracket(caller, data) {
    const tournamentId = cleanId(data.tournamentId, 'A tournament ID');
    if (typeof data.nodeId !== 'string' || !NODE.test(data.nodeId)) {
      throw bad('Name the bracket match, such as W2-1, L3-2 or GF.');
    }
    const nodeId = data.nodeId;
    return db.runTransaction(async (tx) => {
      const tRef = tournamentsRef.doc(tournamentId);
      const tSnap = await tx.get(tRef);
      if (!tSnap.exists) throw gone('No such tournament.');
      const t = tSnap.data();
      const leagueSnap = await tx.get(leaguesRef.doc(t.leagueId));
      if (!leagueSnap.exists) throw gone('No such league.');
      const league = leagueSnap.data();
      const nodes = (t.bracket && t.bracket.nodes) || [];
      const node = nodes.find((nd) => nd.id === nodeId);
      const withdrawn = t.withdrawnIds || [];
      const present = (slot) =>
        typeof slot === 'string' && slot !== bracket.BYE && !withdrawn.includes(slot);
      const ids = node ? [node.slotA, node.slotB].filter(present) : [];
      const snaps = await Promise.all(ids.map((pid) => tx.get(playersRef.doc(pid))));
      const players = snaps.map((s) => (s.exists ? s.data() : null));
      if (!canManage(caller, [league]) && !players.some((p) => p && p.uid === caller.uid)) {
        throw new HttpsError(
          'permission-denied',
          'Only one of the two players, an admin of the league, or an app admin may start this match.'
        );
      }
      if (t.status !== 'live') throw refused(tournaments.notLive(t));
      if (league.status === 'archived') {
        throw refused(`${league.name} is archived: its matches can’t be started.`);
      }
      if (!node) throw gone(`There is no match ${nodeId} in ${t.name}.`);
      if (node.done) throw refused(`Match ${nodeId} of ${t.name} is decided already.`);
      if (ids.length !== 2) {
        throw refused(`Match ${nodeId} of ${t.name} doesn’t have both its players yet.`);
      }
      const [a, b] = ids;
      const names = { [a]: nameOf(players[0], a), [b]: nameOf(players[1], b) };
      if (players.some((p) => !p)) throw gone('No such player.');
      if (Array.isArray(data.playerIds)) {
        const given = data.playerIds.slice().sort().join();
        if (given !== [a, b].sort().join()) {
          throw refused(`Match ${nodeId} of ${t.name} is ${names[a]} v ${names[b]}.`);
        }
      }
      if (data.gameType !== undefined && data.gameType !== null && data.gameType !== t.gameType) {
        throw refused(`${t.name} plays ${t.gameType}-ball.`);
      }
      const firstBreak = cleanFirstBreak(data.firstBreak, [a, b]);
      if (node.matchId) {
        const liveSnap = await tx.get(matchesRef.doc(node.matchId));
        if (liveSnap.exists && liveSnap.data().status === 'live') {
          throw refused(
            `${names[a]} and ${names[b]} have their match going already. Record or void it first.`
          );
        }
      }
      // One live match at a time for each, league or tournament (TO11).
      const blocked = await inTheWay(tx, [a, b], names);
      if (blocked) throw refused(blocked);
      const ratings = players.map((p) => p.displayRating);
      if (!ratings.every((r) => typeof r === 'number' && Number.isFinite(r))) {
        throw refused('Both players need a rating to set the race.');
      }

      // The race, locked with the round's bonus (TO3, TO5).
      const result = races.race(ratings[0], ratings[1], {
        settings: league.settings,
        roundBonus: node.bonus || 0,
      });
      const race = races.forMatch(a, b, result);
      const ref = matchesRef.doc();
      const match = {
        leagueId: t.leagueId,
        tournamentId,
        round: nodeId,
        playerIds: [a, b],
        status: 'live',
        gameType: t.gameType,
        firstBreak,
        breakFormat: breaks.formatOf(league.settings && league.settings.breakFormat),
        race,
        score: { [a]: 0, [b]: 0 },
        winnerId: null,
        startedBy: caller.uid,
        startedAt: now(),
        recordedBy: null,
        finalAt: null,
      };
      tx.set(ref, match);
      tx.update(tRef, {
        'bracket.nodes': nodes.map((nd) => (nd.id === nodeId ? { ...nd, matchId: ref.id } : nd)),
      });
      addAudit(tx, db, {
        actor: actorOf(caller),
        action: 'match.start',
        leagueId: t.leagueId,
        target: { type: 'match', id: ref.id },
        after: {
          playerIds: [a, b],
          tournamentId,
          round: nodeId,
          gameType: t.gameType,
          firstBreak,
          breakFormat: match.breakFormat,
          race,
        },
      });
      const [strong, weak] = result.weaker === 0 ? [b, a] : [a, b];
      const breaker = firstBreak ? names[firstBreak] : null;
      return {
        success: true,
        message:
          `Started ${names[a]} v ${names[b]}, ${nodeId} of ${t.name}, ${t.gameType}-ball: ` +
          `${names[strong]} ${race[strong]} : ${race[weak]} ${names[weak]}` +
          (node.bonus ? ` (the round adds ${node.bonus})` : '') +
          '.' +
          (breaker ? ` ${breaker} breaks.` : ''),
        data: { match: { id: ref.id, ...plain(match) }, warning: result.warning },
      };
    });
  }

  // ── Record the final score ────────────────────────────
  async function record(caller, data) {
    const requestId = cleanRequestId(data.requestId);
    return db.runTransaction(async (tx) => {
      const { ref, match } = await readMatch(tx, data.matchId);
      const { league, players, names } = await readSides(tx, match);
      if (!mayPlay(caller, league, players)) {
        throw new HttpsError(
          'permission-denied',
          'Only one of the two players, an admin of the league, or an app admin may record this match.'
        );
      }
      // The same Finish again (a phone's retry, P-304): it was taken, so done.
      if (requestId && match.status === 'final' && match.recordRequestId === requestId) {
        return {
          success: true,
          message: 'This match is recorded already.',
          data: { match: { id: ref.id, ...plain(match) }, done: true },
        };
      }
      if (match.status !== 'live') {
        throw refused(
          match.status === 'final'
            ? 'This match is recorded already. An admin can edit its score.'
            : match.status === 'forfeit'
              ? 'This match was forfeited.'
              : 'This match was voided.'
        );
      }
      const [a, b] = match.playerIds;
      // A match scored rack by rack ends at its games' score (MA4).
      const games = Array.isArray(match.games) ? match.games : [];
      let given = data.score;
      if (games.length) {
        const counted = tally(match, games);
        if (given !== undefined && given !== null) {
          const same =
            given &&
            typeof given === 'object' &&
            Object.keys(given).length === 2 &&
            given[a] === counted[a] &&
            given[b] === counted[b];
          if (!same) {
            throw refused(
              `The score comes from the racks scored: ${names[a]} ${counted[a]}–${counted[b]} ${names[b]}.`
            );
          }
        }
        given = counted;
      }
      const { score, winnerId } = checkScore(match, given, names);
      const leagueRef = leaguesRef.doc(match.leagueId);
      const pairingRef = leagueRef.collection('pairings').doc(pairingId(a, b));
      // A bracket match moves its bracket on, never a pairing (TO9).
      const inBracket = Boolean(match.tournamentId);
      const tRef = inBracket ? tournamentsRef.doc(match.tournamentId) : null;
      const tSnap = inBracket ? await tx.get(tRef) : null;
      if (inBracket && !tSnap.exists) throw gone('No such tournament.');
      const pairingSnap = inBracket ? null : await tx.get(pairingRef);
      // The league's pairings, to move its cycle on with this result (D8).
      const pairings = league && !inBracket ? await readPairings(tx, leagueRef) : [];

      const finalAt = now();
      const t = inBracket ? tSnap.data() : null;
      const bracketMove = inBracket
        ? tournaments.applyResult(t, match.round, winnerId, finalAt)
        : null;
      const changes = { status: 'final', score, winnerId, recordedBy: caller.uid, finalAt };
      if (requestId) changes.recordRequestId = requestId;
      tx.update(ref, changes);
      let moved = null;
      if (bracketMove) {
        tx.update(tRef, bracketMove.changes);
        addAudit(tx, db, {
          actor: actorOf(caller),
          action: 'tournament.advance',
          leagueId: match.leagueId,
          target: { type: 'tournament', id: tRef.id },
          after: {
            node: match.round,
            matchId: ref.id,
            winnerId,
            loserId: winnerId === a ? b : a,
            nextWin: bracketMove.node.nextWin,
            nextLose: bracketMove.node.nextLose,
            walkovers: bracketMove.walkovers,
            ready: bracketMove.readied,
            done: bracketMove.done,
            ...(bracketMove.done ? { champion: bracketMove.changes.winnerId } : {}),
          },
        });
      }
      if (pairingSnap && pairingSnap.exists) {
        const pairing = pairingSnap.data();
        const counted = {
          played: (pairing.played || 0) + 1,
          lastMatchId: ref.id,
          lastPlayedAt: finalAt,
          liveMatchId: pairing.liveMatchId === ref.id ? null : pairing.liveMatchId || null,
        };
        tx.update(pairingRef, counted);
        if (league) {
          moved = advanceIn(tx, db, {
            leagueRef,
            league,
            pairings: withPairing(pairings, pairingRef.id, counted),
            actor: actorOf(caller),
          });
        }
      }
      addAudit(tx, db, {
        actor: actorOf(caller),
        action: 'match.result',
        leagueId: match.leagueId,
        target: { type: 'match', id: ref.id },
        before: summary(match),
        after: summary({ ...match, ...changes }),
      });
      const loser = winnerId === a ? b : a;
      let onward = '';
      if (bracketMove) {
        const champion = bracketMove.changes.winnerId;
        onward = bracketMove.done
          ? ` ${champion ? names[champion] || 'The winner' : 'Nobody'} wins ${t.name}.`
          : tournaments.onwardText(bracketMove.bracket, bracketMove.node, names);
      }
      return {
        success: true,
        message:
          // With the race: in a handicapped one the winner may have fewer games.
          `${names[winnerId]} won against ${names[loser]}, ${score[winnerId]}–${score[loser]} in a ${match.race[winnerId]}:${match.race[loser]} race.` +
          (moved ? ` ${league.name} moves on to cycle ${moved.to}.` : '') +
          onward,
        data: {
          match: { id: ref.id, ...plain({ ...match, ...changes }) },
          ...(moved ? { cycle: moved.to } : {}),
          ...(bracketMove
            ? {
                tournament: {
                  id: tRef.id,
                  status: bracketMove.done ? 'done' : t.status,
                  winnerId: bracketMove.changes.winnerId || null,
                },
              }
            : {}),
        },
      };
    });
  }

  // Who broke a rack, given the racks before it, and whether the flags fit
  // (shared by scoring a rack and by the editor): `{ broke, worked }`, where
  // `worked` is what breaks.js says and `broke` what the table did.
  function breakerOf(match, before, winnerId, flags, brokeGiven, names) {
    const worked = breaks.next(match, before);
    let broke = brokeGiven || worked;
    if (!broke && (flags.includes('breakAndRun') || flags.includes('breakIn'))) {
      broke = winnerId; // a break-and-run or a break-in is the breaker's
    }
    if (broke && broke !== winnerId) {
      if (flags.includes('breakAndRun')) {
        throw bad(`A break-and-run is won by whoever broke: ${names[broke]} broke this rack.`);
      }
      if (flags.includes('breakIn')) {
        throw bad(
          `The money ball on the break wins for whoever broke: ${names[broke]} broke this rack.`
        );
      }
    }
    return { broke, worked };
  }

  // A live match the caller may score (D6), read in a transaction.
  async function readLive(tx, who, matchId, what) {
    const { ref, match } = await readMatch(tx, matchId);
    const { league, players, names } = await readSides(tx, match);
    if (!mayPlay(who, league, players)) {
      throw new HttpsError(
        'permission-denied',
        `Only one of the two players, an admin of the league, or an app admin may ${what} this match.`
      );
    }
    if (match.status !== 'live') {
      throw refused(
        match.status === 'final'
          ? 'This match is recorded already.'
          : match.status === 'forfeit'
            ? 'This match was forfeited.'
            : 'This match was voided.'
      );
    }
    return { ref, match, names, games: Array.isArray(match.games) ? match.games : [] };
  }
  // ── Score one rack (the live scorer) ──────────────────
  async function recordGame(who, data) {
    const rack = cleanRack(data.rack);
    const requestId = cleanRequestId(data.requestId);
    const flags = cleanFlags(data.flags);
    if (flags.includes('moneyScratch') && flags.length > 1) {
      throw bad(
        'A scratch on the money ball loses the rack, so it can’t also be a break-and-run or the money ball on the break.'
      );
    }
    return db.runTransaction(async (tx) => {
      const { ref, match, names, games } = await readLive(tx, who, data.matchId, 'score');
      const [a, b] = match.playerIds;
      const winnerId = data.winnerId;
      if (winnerId !== a && winnerId !== b) throw bad('A rack is won by one of the two players.');
      const brokeGiven = data.brokeId === undefined || data.brokeId === null ? null : data.brokeId;
      if (brokeGiven !== null && brokeGiven !== a && brokeGiven !== b) {
        throw bad('A rack is broken by one of the two players.');
      }

      // Keyed by rack (MA6): the same request is done; another is refused.
      if (rack <= games.length) {
        const held = games[rack - 1];
        if (requestId && held.requestId === requestId) {
          return {
            success: true,
            message: `Rack ${rack} is scored already.`,
            data: { match: { id: ref.id, ...plain(match) }, done: true },
          };
        }
        throw new HttpsError(
          'already-exists',
          `Rack ${rack} is scored already: ${names[held.winnerId] || held.winnerId} won it.`,
          { rack, winnerId: held.winnerId }
        );
      }
      if (rack > games.length + 1) {
        throw refused(
          games.length
            ? `Rack ${games.length + 1} comes before rack ${rack}.`
            : 'The first rack is rack 1.'
        );
      }
      const before = tally(match, games);
      const over = [a, b].find((id) => before[id] >= match.race[id]);
      if (over) {
        throw refused(
          `${names[over]} has reached their race (${match.race[over]}): finish the match.`
        );
      }

      // Who broke: the worked-out breaker, unless the table did otherwise.
      const { broke, worked } = breakerOf(match, games, winnerId, flags, brokeGiven, names);
      const game = { rack, winnerId, flags, by: who.uid, at: now() };
      if (broke && broke !== worked) game.brokeId = broke;
      if (requestId) game.requestId = requestId;
      const next = games.concat([game]);
      const score = tally(match, next);
      const changes = { games: next, score, gamesVersion: (match.gamesVersion || 0) + 1 };
      tx.update(ref, changes);
      addAudit(tx, db, {
        actor: actorOf(who),
        action: 'match.game',
        leagueId: match.leagueId,
        target: { type: 'match', id: ref.id },
        after: { rack, winnerId, flags, brokeId: game.brokeId || null, score },
      });
      return {
        success: true,
        message: `Rack ${rack} to ${names[winnerId]}: ${names[a]} ${score[a]}–${score[b]} ${names[b]}.`,
        data: { match: { id: ref.id, ...plain({ ...match, ...changes }) } },
      };
    });
  }

  // ── Take back the last rack ───────────────────────────
  async function undoGame(who, data) {
    const rack = cleanRack(data.rack);
    const requestId = cleanRequestId(data.requestId);
    // Null, sent, is a rack seen with no request ID (the games editor's); not
    // sent at all, the last rack whoever scored it (#1079).
    const named = data.requestId !== undefined;
    return db.runTransaction(async (tx) => {
      const { ref, match, names, games } = await readLive(tx, who, data.matchId, 'score');
      if (rack > games.length) {
        return {
          success: true,
          message: `Rack ${rack} isn’t scored: nothing to undo.`,
          data: { match: { id: ref.id, ...plain(match) }, done: true },
        };
      }
      if (rack < games.length) {
        throw refused(`Only the last rack can be undone, and rack ${games.length} came after it.`);
      }
      const last = games[rack - 1];
      if (named && (last.requestId || null) !== requestId) {
        throw refused(`Rack ${rack} was scored again since: it is someone else’s now.`);
      }
      const [a, b] = match.playerIds;
      const next = games.slice(0, -1);
      const score = tally(match, next);
      const changes = { games: next, score, gamesVersion: (match.gamesVersion || 0) + 1 };
      tx.update(ref, changes);
      addAudit(tx, db, {
        actor: actorOf(who),
        action: 'match.undo',
        leagueId: match.leagueId,
        target: { type: 'match', id: ref.id },
        before: { rack, winnerId: last.winnerId, flags: last.flags || [] },
        after: { score },
      });
      return {
        success: true,
        message: `Took back rack ${rack}: ${names[a]} ${score[a]}–${score[b]} ${names[b]}.`,
        data: { match: { id: ref.id, ...plain({ ...match, ...changes }) } },
      };
    });
  }

  // ── Edit the games (live: who scores; final: admins) ──
  const gist = (games) =>
    games.map((g) => ({
      rack: g.rack,
      winnerId: g.winnerId,
      flags: g.flags || [],
      brokeId: g.brokeId || null,
    }));
  const sameList = (x, y) => x.length === y.length && x.every((f, i) => f === y[i]);

  async function editGames(caller, data) {
    if (!Number.isInteger(data.version) || data.version < 0) {
      throw bad('Name the version of the racks this edit was made from.');
    }
    if (!Array.isArray(data.games)) throw bad('The racks are a list.');
    if (data.games.length > RACK_MAX) throw bad(`A match has at most ${RACK_MAX} racks.`);
    const input = data.games.map((g) => {
      if (!g || typeof g !== 'object' || Array.isArray(g)) throw bad('A rack is an object.');
      const flags = cleanFlags(g.flags);
      if (flags.includes('moneyScratch') && flags.length > 1) {
        throw bad(
          'A scratch on the money ball loses the rack, so it can’t also be a break-and-run or the money ball on the break.'
        );
      }
      return { winnerId: g.winnerId, flags, brokeId: g.brokeId === undefined ? null : g.brokeId };
    });
    return db.runTransaction(async (tx) => {
      const { ref, match } = await readMatch(tx, data.matchId);
      const { league, players, names } = await readSides(tx, match);
      const [a, b] = match.playerIds;
      if (match.status === 'void') throw refused('This match was voided.');
      if (match.status === 'forfeit') {
        throw refused('This match was forfeited: its racks count for nothing and can’t be edited.');
      }
      if (match.status === 'live') {
        if (!mayPlay(caller, league, players)) {
          throw new HttpsError(
            'permission-denied',
            'Only one of the two players, an admin of the league, or an app admin may edit this match’s racks.'
          );
        }
      } else if (!canManage(caller, [league])) {
        throw new HttpsError(
          'permission-denied',
          'Only an admin of the league, or an app admin, may edit a recorded match’s racks.'
        );
      }
      const held = Array.isArray(match.games) ? match.games : [];
      if (match.status === 'final' && !held.length) {
        throw refused(
          'This match was entered by its final score, so it has no racks: edit its score instead.'
        );
      }
      const have = match.gamesVersion || 0;
      if (data.version !== have) {
        throw new HttpsError(
          'aborted',
          'The racks changed since you opened them (on another phone, or by an admin). Open them again.',
          { gamesVersion: have }
        );
      }

      // Rack by rack, as the scorer would have taken them.
      const next = [];
      input.forEach((g, i) => {
        const rack = i + 1;
        if (g.winnerId !== a && g.winnerId !== b) {
          throw bad(`Rack ${rack} is won by one of the two players.`);
        }
        if (g.brokeId !== null && g.brokeId !== a && g.brokeId !== b) {
          throw bad(`Rack ${rack} is broken by one of the two players.`);
        }
        const before = tally(match, next);
        const over = [a, b].find((id) => before[id] >= match.race[id]);
        if (over) {
          throw refused(
            `${names[over]} reached their race (${match.race[over]}) at rack ${next.length}: rack ${rack} can’t follow it.`
          );
        }
        let broke;
        let worked;
        try {
          ({ broke, worked } = breakerOf(match, next, g.winnerId, g.flags, g.brokeId, names));
        } catch (err) {
          throw bad(`Rack ${rack}: ${err.message}`);
        }
        const brokeId = broke && broke !== worked ? broke : null;
        const was = held[i];
        if (
          was &&
          was.winnerId === g.winnerId &&
          sameList(was.flags || [], g.flags) &&
          (was.brokeId || null) === brokeId
        ) {
          next.push(was); // as it was: its own record is kept
          return;
        }
        const game = { rack, winnerId: g.winnerId, flags: g.flags, by: caller.uid, at: now() };
        if (brokeId) game.brokeId = brokeId;
        next.push(game);
      });

      const score = tally(match, next);
      const unchanged = next.length === held.length && next.every((game, i) => game === held[i]);
      if (unchanged) {
        return {
          success: true,
          message: 'Nothing changed.',
          data: { match: { id: ref.id, ...plain(match) }, done: true },
        };
      }
      const changes = { games: next, score, gamesVersion: have + 1 };
      let winnerId = null;
      if (match.status === 'final') {
        // Still a finished match: exactly one at their target.
        winnerId = checkScore(match, score, names).winnerId;
        Object.assign(changes, { winnerId, editedBy: caller.uid, editedAt: now() });
      }
      // A new winner of a bracket match puts the bracket right (TO8).
      const fix =
        match.tournamentId && match.status === 'final' && winnerId !== match.winnerId
          ? await correction(tx, match, winnerId, names)
          : null;
      tx.update(ref, changes);
      const fixed = writeCorrection(tx, fix, winnerId, names);
      addAudit(tx, db, {
        actor: actorOf(caller),
        action: 'match.games',
        leagueId: match.leagueId,
        target: { type: 'match', id: ref.id },
        before: { games: gist(held), score: match.score || null, winnerId: match.winnerId || null },
        after: { games: gist(next), score, winnerId, ...fixed.audit },
      });
      const result = `${names[a]} ${score[a]}–${score[b]} ${names[b]}`;
      return {
        success: true,
        message:
          match.status === 'final'
            ? `Saved ${next.length} racks: ${result}. ${names[winnerId]} won.${fixed.text}`
            : `Saved ${next.length} ${next.length === 1 ? 'rack' : 'racks'}: ${result}.`,
        data: { match: { id: ref.id, ...plain({ ...match, ...changes }) } },
      };
    });
  }

  function requireAdmin(caller, league, what) {
    if (!canManage(caller, [league])) {
      throw new HttpsError(
        'permission-denied',
        `Only an admin of the league, or an app admin, may ${what} match.`
      );
    }
  }

  // ── Edit a final score (admins) ───────────────────────
  async function edit(caller, data) {
    return db.runTransaction(async (tx) => {
      const { ref, match } = await readMatch(tx, data.matchId);
      const { league, names } = await readSides(tx, match);
      requireAdmin(caller, league, 'edit a');
      if (match.status !== 'final') {
        throw refused(
          match.status === 'live'
            ? 'This match has no result yet: record it instead.'
            : match.status === 'forfeit'
              ? 'A forfeit has no score to edit. Void it to give the pairing its count back.'
              : 'A voided match can’t be edited.'
        );
      }
      if (Array.isArray(match.games) && match.games.length) {
        throw refused(
          'This match was scored rack by rack, so its score follows its racks: change them with Edit games.'
        );
      }
      const { score, winnerId } = checkScore(match, data.score, names);
      const [a, b] = match.playerIds;
      if (score[a] === match.score[a] && score[b] === match.score[b]) {
        return { success: true, message: 'Nothing changed.', data: { match: { id: ref.id } } };
      }
      // A new winner of a bracket match puts the bracket right (TO8).
      const fix =
        match.tournamentId && winnerId !== match.winnerId
          ? await correction(tx, match, winnerId, names)
          : null;
      const changes = { score, winnerId, editedBy: caller.uid, editedAt: now() };
      tx.update(ref, changes);
      const fixed = writeCorrection(tx, fix, winnerId, names);
      addAudit(tx, db, {
        actor: actorOf(caller),
        action: 'match.edit',
        leagueId: match.leagueId,
        target: { type: 'match', id: ref.id },
        before: summary(match),
        after: { ...summary({ ...match, ...changes }), ...fixed.audit },
      });
      return {
        success: true,
        message: `The score is now ${names[a]} ${score[a]}–${score[b]} ${names[b]}.${fixed.text}`,
        data: { match: { id: ref.id, ...plain({ ...match, ...changes }) } },
      };
    });
  }

  // ── Void (a live match: its players too; a final one: admins) ──
  async function voidMatch(caller, data) {
    const reason = cleanReason(data.reason);
    let forfeited = null;
    const result = await db.runTransaction(async (tx) => {
      const { ref, match } = await readMatch(tx, data.matchId);
      const { league, players, names } = await readSides(tx, match);
      if (match.status === 'live') {
        if (!mayPlay(caller, league, players)) {
          throw new HttpsError(
            'permission-denied',
            'Only one of the two players, an admin of the league, or an app admin may void this match.'
          );
        }
      } else {
        requireAdmin(caller, league, 'void a recorded');
        if (match.status !== 'final' && match.status !== 'forfeit') {
          throw refused('This match is voided already.');
        }
      }
      // A bracket match: a live one frees its node; a decided one is taken
      // back out of the bracket, while what it fed hasn't started (TO8).
      const inBracket = Boolean(match.tournamentId);
      const decided = inBracket && match.status !== 'live';
      const fix = decided ? await correction(tx, match, null, names) : null;
      const tRef = inBracket && !decided ? tournamentsRef.doc(match.tournamentId) : null;
      const tSnap = tRef ? await tx.get(tRef) : null;
      // A forfeit counts its pairing like a result, but isn't one its last (P-402).
      forfeited = match.status === 'forfeit' && !inBracket ? match.leagueId : null;
      const [a, b] = match.playerIds;
      const pairingRef = leaguesRef.doc(match.leagueId).collection('pairings').doc(pairingId(a, b));
      const pairingSnap = inBracket ? null : await tx.get(pairingRef);
      // The pair's other final matches in this league, for the pairing's last.
      const others =
        match.status === 'final' && !inBracket
          ? (await tx.get(matchesRef.where('playerIds', 'array-contains', a))).docs.filter((d) => {
              const m = d.data();
              return (
                d.id !== ref.id &&
                m.leagueId === match.leagueId &&
                m.status === 'final' &&
                (m.playerIds || []).includes(b)
              );
            })
          : [];

      const changes = { status: 'void', voidedBy: caller.uid, voidedAt: now(), voidReason: reason };
      tx.update(ref, changes);
      if (tSnap && tSnap.exists) {
        const nodes = (tSnap.get('bracket') || {}).nodes || [];
        tx.update(tRef, {
          'bracket.nodes': nodes.map((nd) =>
            nd.matchId === ref.id ? { ...nd, matchId: null } : nd
          ),
        });
      }
      const fixed = writeCorrection(tx, fix, null, names);
      if (pairingSnap && pairingSnap.exists) {
        const pairing = pairingSnap.data();
        const update = {};
        if (pairing.liveMatchId === ref.id) update.liveMatchId = null;
        if (match.status === 'final' || match.status === 'forfeit') {
          update.played = Math.max(0, (pairing.played || 0) - 1);
          if (pairing.lastMatchId === ref.id) {
            const millis = (t) => (t && t.toMillis ? t.toMillis() : 0);
            const last = others.sort(
              (x, y) => millis(y.data().finalAt) - millis(x.data().finalAt)
            )[0];
            update.lastMatchId = last ? last.id : null;
            update.lastPlayedAt = last ? last.data().finalAt || null : null;
          }
        }
        if (Object.keys(update).length) tx.update(pairingRef, update);
      }
      addAudit(tx, db, {
        actor: actorOf(caller),
        action: 'match.void',
        leagueId: match.leagueId,
        target: { type: 'match', id: ref.id },
        before: summary(match),
        after: { ...summary({ ...match, ...changes }), reason, ...fixed.audit },
      });
      return {
        success: true,
        message:
          (match.status === 'forfeit'
            ? `Voided the forfeit between ${names[a]} and ${names[b]}.`
            : `Voided ${names[a]} v ${names[b]}.`) + fixed.text,
        data: { match: { id: ref.id, ...plain({ ...match, ...changes }) } },
      };
    });
    // A forfeit is in the standings, which no refit follows: build them again.
    if (forfeited) await standings.rebuild([forfeited]);
    return result;
  }

  return { start, record, edit, void: voidMatch, recordGame, undoGame, editGames };
}

module.exports = { createMatchService, checkScore, tally, GAME_TYPES };
