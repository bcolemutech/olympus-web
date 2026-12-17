'use strict';

const { Timestamp } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');
const config = require('./config');
const cycles = require('./cycles');
const { addAudit, plain } = require('./audit');
const { canManage, actorOf } = require('./access');
const { pairingId } = require('./players');
const { createStandingsService } = require('./standings');
const { readPairings, withPairing, advanceIn, advanceNow } = require('./advance');

/**
 * Forfeits and the maintenance sweep (planning/the-palaestra-design.md §7.2,
 * §7.3; LG7, LG10, CY2–CY5, D7, D10; P-402 / #1029).
 *
 *   forfeits.forfeit(caller, { leagueId, playerIds: [a, b], byIds, requestId? })
 *   forfeits.report(caller, { leagueId })
 *   forfeits.sweep(caller, { leagueId, rows: [{ pairingId, choice, owed }] })
 *
 * **A forfeit is a match** (D10): `status: 'forfeit'`, `forfeit { byIds,
 * kind: 'explicit' | 'sweep', cycle }` and no score. `byIds` are the players
 * who forfeited, one or both; with one, the other is its `winnerId`. The
 * pairing counts it (`played` + 1), clears its live match, and the league may
 * move on a cycle (D8). A forfeit counts for the standings (CY3) and for
 * nothing else: it never reaches the ratings (LG7), racks and all.
 *
 * **Who** (CY4): a user linked to a player may forfeit only that player, their
 * pairing or their live match; a league admin or an app admin may forfeit
 * either player or both. Nobody claims a forfeit win. A pairing with a live
 * match concedes that match (CY5): the same match becomes the forfeit, its
 * racks kept for the record and counted for neither the ratings nor game W–L.
 * An admin voids a forfeit like a final match (`palaestraVoidMatch`), which
 * gives the pairing its count back.
 *
 * **The sweep** (§7.2) is the admin's, not automatic. `report` lists the
 * pairings between current players that owe at least the league's
 * `overdueThreshold` *past* cycles (`currentCycle − 1 − played`, `owed` in a
 * row; D7), each with both players' behind counts and the choice preselected
 * by LG10: the player more behind forfeits (`forfeitA`, `forfeitB`, a being
 * the pairing's first player), and equally behind, `waive`. `sweep` applies
 * the rows the admin sends, each `leave`, `waive`, `forfeitA`, `forfeitB` or
 * `both`, settling every past cycle the pairing owes (CY2): one forfeit per
 * cycle (`kind: 'sweep'`), or that many waivers (`played` and `waived` up,
 * audited `pairing.waive`). A row is its own transaction and is refused,
 * with the rest applied, if its pairing has moved since the report (its
 * `owed` differs), is no longer between current players, or has a live match;
 * the outcome lists each. The batch is audited (`league.sweep`), then the
 * league may move on and its standings are rebuilt.
 */

const PLAYERS = 'palaestra_players';
const LEAGUES = 'palaestra_leagues';
const MATCHES = 'palaestra_matches';

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const CHOICES = ['forfeitA', 'forfeitB', 'both', 'waive', 'leave'];
const ROWS_MAX = 1000;

const bad = (message) => new HttpsError('invalid-argument', message);
const gone = (message) => new HttpsError('not-found', message);
const refused = (message) => new HttpsError('failed-precondition', message);

function cleanId(value, what) {
  if (typeof value !== 'string' || !ID.test(value)) throw bad(`${what} isn’t valid.`);
  return value;
}

function cleanRequestId(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(value)) {
    throw bad('A request ID is 8 to 64 letters, digits, - or _.');
  }
  return value;
}

const nameOf = (player, id) => (player && player.name ? String(player.name) : id);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// The past cycles a pairing owes: the cycles before the one the league is in
// that it isn't settled for. 0 for one that is due, ahead or done.
function pastOwed(pairing, league) {
  return Math.max(0, cycles.owed(pairing, league) - 1);
}

// The sweep's choice for a pairing (LG10): the player more behind forfeits;
// equally behind, waive.
function suggest(aBehind, bBehind) {
  if (aBehind > bBehind) return 'forfeitA';
  if (bBehind > aBehind) return 'forfeitB';
  return 'waive';
}

function createForfeitService({ db, now = () => Timestamp.now() }) {
  const leaguesRef = db.collection(LEAGUES);
  const playersRef = db.collection(PLAYERS);
  const matchesRef = db.collection(MATCHES);
  const standings = createStandingsService({ db });

  // The forfeit as written on a match: who forfeited, how, for which cycle.
  const forfeitOf = (byIds, kind, cycle) => ({ byIds, kind, cycle });

  // The other player when exactly one forfeited, else null.
  const winnerOf = (playerIds, byIds) =>
    byIds.length === 1 ? playerIds.find((id) => id !== byIds[0]) : null;

  // ── An explicit forfeit ───────────────────────────────
  async function forfeit(caller, data) {
    const leagueId = cleanId(data.leagueId, 'A league ID');
    if (!Array.isArray(data.playerIds) || data.playerIds.length !== 2) {
      throw bad('A pairing is two players.');
    }
    const [a, b] = data.playerIds.map((id) => cleanId(id, 'A player ID'));
    if (a === b) throw bad('A pairing is two different players.');
    if (!Array.isArray(data.byIds) || !data.byIds.length || data.byIds.length > 2) {
      throw bad('Name who forfeits: one of the two players, or both.');
    }
    const byIds = [...new Set(data.byIds)];
    if (byIds.length !== data.byIds.length || byIds.some((id) => id !== a && id !== b)) {
      throw bad('Only the two players of the pairing can forfeit it.');
    }
    // In the pairing's order, so a forfeit reads the same however it was sent.
    const [first, second] = [a, b].sort();
    const forfeiting = [first, second].filter((id) => byIds.includes(id));
    const requestId = cleanRequestId(data.requestId);

    const result = await db.runTransaction(async (tx) => {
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
      const byId = {
        [a]: aSnap.exists ? aSnap.data() : null,
        [b]: bSnap.exists ? bSnap.data() : null,
      };
      const names = { [a]: nameOf(byId[a], a), [b]: nameOf(byId[b], b) };

      // CY4: players concede only for themselves; admins record either side.
      if (!canManage(caller, [league])) {
        const mine = [a, b].filter((id) => byId[id] && byId[id].uid === caller.uid);
        if (!mine.length) {
          throw new HttpsError(
            'permission-denied',
            'Only one of the two players, an admin of the league, or an app admin may forfeit this pairing.'
          );
        }
        if (forfeiting.some((id) => !mine.includes(id))) {
          throw new HttpsError(
            'permission-denied',
            'A player may only forfeit for themselves. An admin of the league, or an app admin, records the other player’s forfeit.'
          );
        }
      }
      if (league.status === 'archived') {
        throw refused(`${league.name} is archived: its pairings can’t be forfeited.`);
      }
      const inLeague = league.playerIds || [];
      [a, b].forEach((id) => {
        if (!byId[id]) throw gone(`No such player (${id}).`);
        if (!inLeague.includes(id)) {
          throw refused(`${names[id]} isn’t a player in ${league.name}.`);
        }
      });
      if (!pairingSnap.exists) throw refused('These two have no pairing in this league.');
      const pairing = pairingSnap.data();

      // The same request again (a lost answer): it was taken, so done.
      if (requestId && pairing.forfeitRequestId === requestId) {
        return { done: true, league, names };
      }
      const why = cycles.refusal(pairing, league, [names[pairing.a], names[pairing.b]]);
      if (why) throw refused(why);

      // CY5: a live match is the one conceded.
      let liveRef = null;
      let live = null;
      if (pairing.liveMatchId) {
        liveRef = matchesRef.doc(pairing.liveMatchId);
        const liveSnap = await tx.get(liveRef);
        if (liveSnap.exists && liveSnap.data().status === 'live') live = liveSnap.data();
      }
      const pairings = await readPairings(tx, leagueRef);

      const at = now();
      const cycle = (pairing.played || 0) + 1;
      const winnerId = winnerOf([a, b], forfeiting);
      const mark = forfeitOf(forfeiting, 'explicit', cycle);
      let ref;
      let match;
      if (live) {
        ref = liveRef;
        const changes = {
          status: 'forfeit',
          score: null,
          winnerId,
          forfeit: mark,
          recordedBy: caller.uid,
          finalAt: at,
        };
        tx.update(ref, changes);
        match = { ...live, ...changes };
      } else {
        ref = matchesRef.doc();
        match = {
          leagueId,
          tournamentId: null,
          round: null,
          playerIds: [a, b],
          status: 'forfeit',
          gameType: null,
          race: null,
          score: null,
          winnerId,
          forfeit: mark,
          startedBy: caller.uid,
          startedAt: at,
          recordedBy: caller.uid,
          finalAt: at,
        };
        tx.set(ref, match);
      }
      const counted = {
        played: (pairing.played || 0) + 1,
        liveMatchId: live ? null : pairing.liveMatchId || null,
      };
      if (requestId) counted.forfeitRequestId = requestId;
      tx.update(pairingRef, counted);
      const moved = advanceIn(tx, db, {
        leagueRef,
        league,
        pairings: withPairing(pairings, pairingRef.id, counted),
        actor: actorOf(caller),
      });
      addAudit(tx, db, {
        actor: actorOf(caller),
        action: 'match.forfeit',
        leagueId,
        target: { type: 'match', id: ref.id },
        before: live ? { status: 'live' } : null,
        after: { playerIds: [a, b], status: 'forfeit', winnerId, ...mark, conceded: !!live },
      });
      return { done: false, league, names, ref, match, moved, forfeiting, winnerId, live: !!live };
    });

    const { league, names } = result;
    if (result.done) {
      return {
        success: true,
        message: 'This forfeit is recorded already.',
        data: { done: true },
      };
    }
    await standings.rebuild([leagueId]);
    const { forfeiting: by, winnerId, moved } = result;
    const who = by.map((id) => names[id]);
    const text = winnerId
      ? `${who[0]} forfeited${result.live ? ' the live match' : ''}: ${names[winnerId]} is given the match, with no games counted.`
      : `${who[0]} and ${who[1]} both forfeited${result.live ? ' the live match' : ''}: a loss for each, with no games counted.`;
    return {
      success: true,
      message: text + (moved ? ` ${league.name} moves on to cycle ${moved.to}.` : ''),
      data: {
        match: { id: result.ref.id, ...plain(result.match) },
        ...(moved ? { cycle: moved.to } : {}),
      },
    };
  }

  // ── The overdue report ────────────────────────────────
  async function report(caller, data) {
    const leagueId = cleanId(data.leagueId, 'A league ID');
    const leagueSnap = await leaguesRef.doc(leagueId).get();
    if (!leagueSnap.exists) throw gone('No such league.');
    const league = leagueSnap.data();
    if (!canManage(caller, [league])) {
      throw new HttpsError(
        'permission-denied',
        `Only an admin of ${league.name}, or an app admin, may see its overdue report.`
      );
    }
    const pairings = await readPairings(null, leaguesRef.doc(leagueId));
    const playerIds = Array.isArray(league.playerIds) ? league.playerIds : [];
    const snaps = playerIds.length
      ? await db.getAll(...playerIds.map((id) => playersRef.doc(id)))
      : [];
    const names = Object.fromEntries(
      snaps.map((s) => [s.id, nameOf(s.exists ? s.data() : null, s.id)])
    );
    const behind = cycles.behind(league, pairings);
    const threshold =
      (league.settings && league.settings.overdueThreshold) ||
      config.DEFAULT_LEAGUE_SETTINGS.overdueThreshold;

    const rows = pairings
      .filter((p) => cycles.current(p, league) && pastOwed(p, league) >= threshold)
      .map((p) => ({
        pairingId: p.id,
        a: p.a,
        b: p.b,
        aName: names[p.a] || p.a,
        bName: names[p.b] || p.b,
        played: p.played || 0,
        owed: pastOwed(p, league),
        aBehind: behind[p.a] || 0,
        bBehind: behind[p.b] || 0,
        suggest: suggest(behind[p.a] || 0, behind[p.b] || 0),
        liveMatchId: p.liveMatchId || null,
      }))
      .sort(
        (x, y) =>
          y.owed - x.owed ||
          x.aName.localeCompare(y.aName) ||
          x.bName.localeCompare(y.bName) ||
          (x.pairingId < y.pairingId ? -1 : 1)
      );
    return {
      success: true,
      message: rows.length
        ? `${plural(rows.length, 'pairing owes', 'pairings owe')} ${threshold} or more past cycles in ${league.name}.`
        : `Nothing in ${league.name} owes ${threshold} or more past cycles.`,
      data: {
        leagueId,
        name: league.name,
        currentCycle: cycles.cycleOf(league),
        status: league.status || 'active',
        threshold,
        rows,
      },
    };
  }

  // ── Apply the sweep ───────────────────────────────────
  // One row, in a transaction of its own. Returns `{ forfeits, waivers }`.
  async function applyRow(caller, leagueId, row) {
    const actor = actorOf(caller);
    return db.runTransaction(async (tx) => {
      const leagueRef = leaguesRef.doc(leagueId);
      const pairingRef = leagueRef.collection('pairings').doc(row.pairingId);
      const [leagueSnap, pairingSnap] = await Promise.all([tx.get(leagueRef), tx.get(pairingRef)]);
      if (!leagueSnap.exists) throw gone('No such league.');
      const league = leagueSnap.data();
      if (league.status === 'archived') throw refused(`${league.name} is archived.`);
      if (!pairingSnap.exists) throw refused('There is no such pairing in this league.');
      const pairing = pairingSnap.data();
      if (!cycles.current(pairing, league)) {
        throw refused('One of the two players has left the league.');
      }
      const owed = pastOwed(pairing, league);
      if (owed !== row.owed) {
        throw refused(
          owed
            ? `It owes ${plural(owed, 'past cycle', 'past cycles')} now, not ${row.owed}: it has moved since the report.`
            : 'It owes no past cycle now: it has moved since the report.'
        );
      }
      const [aSnap, bSnap] = await Promise.all([
        tx.get(playersRef.doc(pairing.a)),
        tx.get(playersRef.doc(pairing.b)),
      ]);
      const names = [
        nameOf(aSnap.exists ? aSnap.data() : null, pairing.a),
        nameOf(bSnap.exists ? bSnap.data() : null, pairing.b),
      ];
      if (pairing.liveMatchId) {
        const liveSnap = await tx.get(matchesRef.doc(pairing.liveMatchId));
        if (liveSnap.exists && liveSnap.data().status === 'live') {
          throw refused(`${names[0]} and ${names[1]} have a match going. Record or void it first.`);
        }
      }

      const at = now();
      let forfeits = 0;
      let waivers = 0;
      if (row.choice === 'waive') {
        // Settles each past cycle with no match and no points.
        for (let i = 0; i < owed; i++) {
          addAudit(tx, db, {
            actor,
            action: 'pairing.waive',
            leagueId,
            target: { type: 'pairing', id: pairingRef.id },
            before: { played: (pairing.played || 0) + i, waived: (pairing.waived || 0) + i },
            after: {
              played: (pairing.played || 0) + i + 1,
              waived: (pairing.waived || 0) + i + 1,
              cycle: (pairing.played || 0) + i + 1,
              by: 'sweep',
            },
          });
        }
        tx.update(pairingRef, {
          played: (pairing.played || 0) + owed,
          waived: (pairing.waived || 0) + owed,
        });
        waivers = owed;
      } else {
        const forfeiting =
          row.choice === 'forfeitA'
            ? [pairing.a]
            : row.choice === 'forfeitB'
              ? [pairing.b]
              : [pairing.a, pairing.b];
        const winnerId = winnerOf([pairing.a, pairing.b], forfeiting);
        for (let i = 0; i < owed; i++) {
          const cycle = (pairing.played || 0) + i + 1;
          const mark = forfeitOf(forfeiting, 'sweep', cycle);
          const ref = matchesRef.doc();
          tx.set(ref, {
            leagueId,
            tournamentId: null,
            round: null,
            playerIds: [pairing.a, pairing.b],
            status: 'forfeit',
            gameType: null,
            race: null,
            score: null,
            winnerId,
            forfeit: mark,
            startedBy: caller.uid,
            startedAt: at,
            recordedBy: caller.uid,
            finalAt: at,
          });
          addAudit(tx, db, {
            actor,
            action: 'match.forfeit',
            leagueId,
            target: { type: 'match', id: ref.id },
            after: { playerIds: [pairing.a, pairing.b], status: 'forfeit', winnerId, ...mark },
          });
        }
        tx.update(pairingRef, { played: (pairing.played || 0) + owed });
        forfeits = owed;
      }
      return { forfeits, waivers, names };
    });
  }

  async function sweep(caller, data) {
    const leagueId = cleanId(data.leagueId, 'A league ID');
    if (!Array.isArray(data.rows)) throw bad('The sweep is a list of rows.');
    if (data.rows.length > ROWS_MAX) throw bad(`A sweep has at most ${ROWS_MAX} rows.`);
    const seen = new Set();
    const rows = data.rows.map((row, i) => {
      if (!row || typeof row !== 'object' || Array.isArray(row))
        throw bad(`Row ${i + 1} isn’t valid.`);
      const id = cleanId(row.pairingId, `Row ${i + 1}’s pairing`);
      if (seen.has(id)) throw bad('A pairing can be in the sweep only once.');
      seen.add(id);
      if (!CHOICES.includes(row.choice)) {
        throw bad(`Row ${i + 1}’s choice is one of ${CHOICES.join(', ')}.`);
      }
      if (!Number.isInteger(row.owed) || row.owed < 1 || row.owed > 100) {
        throw bad(`Row ${i + 1} says how many past cycles it owes, as a whole number.`);
      }
      return { pairingId: id, choice: row.choice, owed: row.owed };
    });

    const leagueSnap = await leaguesRef.doc(leagueId).get();
    if (!leagueSnap.exists) throw gone('No such league.');
    const league = leagueSnap.data();
    if (!canManage(caller, [league])) {
      throw new HttpsError(
        'permission-denied',
        `Only an admin of ${league.name}, or an app admin, may sweep it.`
      );
    }
    if (league.status === 'archived') {
      throw refused(`${league.name} is archived. Make it active again to sweep it.`);
    }

    const outcome = [];
    let forfeits = 0;
    let waivers = 0;
    for (const row of rows) {
      if (row.choice === 'leave') {
        outcome.push({ ...row, status: 'left' });
        continue;
      }
      try {
        const done = await applyRow(caller, leagueId, row);
        forfeits += done.forfeits;
        waivers += done.waivers;
        outcome.push({
          ...row,
          status: 'applied',
          forfeits: done.forfeits,
          waivers: done.waivers,
          names: done.names,
        });
      } catch (err) {
        if (!(err instanceof HttpsError) || err.code === 'permission-denied') throw err;
        outcome.push({ ...row, status: 'refused', reason: err.message });
      }
    }

    const applied = outcome.filter((r) => r.status === 'applied');
    const refusedRows = outcome.filter((r) => r.status === 'refused');
    const left = outcome.filter((r) => r.status === 'left');
    let moved = null;
    if (applied.length) {
      const batch = db.batch();
      addAudit(batch, db, {
        actor: actorOf(caller),
        action: 'league.sweep',
        leagueId,
        target: { type: 'league', id: leagueId },
        after: {
          applied: applied.length,
          forfeits,
          waivers,
          left: left.length,
          refused: refusedRows.length,
          rows: outcome.map((r) => ({
            pairingId: r.pairingId,
            choice: r.choice,
            owed: r.owed,
            status: r.status,
            ...(r.reason ? { reason: r.reason } : {}),
          })),
        },
      });
      await batch.commit();
      // The sweep settled pairings: the league may move on (D8).
      moved = await advanceNow(db, leagueId, actorOf(caller), 'sweep');
      await standings.rebuild([leagueId]);
    }

    const parts = [];
    if (forfeits) parts.push(plural(forfeits, 'forfeit', 'forfeits'));
    if (waivers) parts.push(plural(waivers, 'waiver', 'waivers'));
    let message = applied.length
      ? `Swept ${plural(applied.length, 'pairing', 'pairings')} in ${league.name}: ${parts.join(' and ')}.`
      : `Nothing was swept in ${league.name}.`;
    if (left.length) message += ` ${plural(left.length, 'pairing', 'pairings')} left as they were.`;
    if (refusedRows.length) {
      message += ` ${plural(refusedRows.length, 'row was', 'rows were')} refused.`;
    }
    if (moved) message += ` ${league.name} moves on to cycle ${moved.to}.`;
    return {
      success: true,
      message,
      data: {
        leagueId,
        applied: applied.length,
        forfeits,
        waivers,
        left: left.length,
        refused: refusedRows.length,
        rows: outcome,
        ...(moved ? { cycle: moved.to } : {}),
      },
    };
  }

  return { forfeit, report, sweep };
}

module.exports = { createForfeitService, pastOwed, suggest, CHOICES };
