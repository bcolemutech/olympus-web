'use strict';

const cycles = require('./cycles');
const { addAudit } = require('./audit');

/**
 * Moving a league on to its next cycle (planning/the-palaestra-design.md §7.1,
 * §0 D8; P-401 / #1028), inside the write that settles a pairing.
 *
 * A Firestore transaction reads before it writes, so a write that settles a
 * pairing reads the league's pairings with the rest (`readPairings`), works
 * out the pairing as it will be, and then, with its own writes, calls
 * `advanceIn`, which moves the league on as far as cycles.js's `advanceTo`
 * says and logs each step (`league.cycle`) as the write's actor. The result's
 * trigger then rebuilds the standings with the new cycle's behind counts.
 *
 *   const pairings = await readPairings(tx, leagueRef);
 *   ...
 *   const moved = advanceIn(tx, db, { leagueRef, league, pairings, actor });
 *   // moved: { from, to } when it moved, else null
 */

// The league's pairings, read in a transaction (or plainly, without one).
async function readPairings(reader, leagueRef) {
  const query = leagueRef.collection('pairings');
  const snap = reader ? await reader.get(query) : await query.get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// The pairings with one of them as it will be once written.
function withPairing(pairings, id, changes) {
  return pairings.map((p) => (p.id === id ? { ...p, ...changes } : p));
}

// Moves the league on as far as its pairings allow, writing the cycle and one
// audit entry per step. `league` is the league as it will be after the write
// (its players, settings and status). `writer` is a transaction or a batch.
function advanceIn(writer, db, { leagueRef, league, pairings, actor, reason = null }) {
  const from = cycles.cycleOf(league);
  const to = cycles.advanceTo(league, pairings);
  if (to <= from) return null;
  writer.update(leagueRef, { currentCycle: to });
  const done = cycles.progress({ ...league, currentCycle: from }, pairings);
  for (let c = from; c < to; c++) {
    addAudit(writer, db, {
      actor,
      action: 'league.cycle',
      leagueId: leagueRef.id,
      target: { type: 'league', id: leagueRef.id },
      before: { currentCycle: c },
      after: {
        currentCycle: c + 1,
        by: 'threshold',
        ...(c === from ? { settled: done.settled, total: done.total } : {}),
        ...(reason ? { reason } : {}),
      },
    });
  }
  return { from, to };
}

// Moves a league on as far as it can, in a transaction of its own: after a
// write made in batches (a change of players), which a transaction can't
// hold. Returns `{ from, to }` when it moved, else null.
async function advanceNow(db, leagueId, actor, reason = null) {
  const leagueRef = db.collection('palaestra_leagues').doc(leagueId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(leagueRef);
    if (!snap.exists) return null;
    const pairings = await readPairings(tx, leagueRef);
    return advanceIn(tx, db, { leagueRef, league: snap.data(), pairings, actor, reason });
  });
}

module.exports = { readPairings, withPairing, advanceIn, advanceNow };
