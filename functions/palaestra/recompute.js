'use strict';

const crypto = require('crypto');
const { FieldValue } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');
const { fit } = require('./rating');
const { addAudit } = require('./audit');
const { createStandingsService } = require('./standings');
const { actorOf } = require('./access');

/**
 * The Palaestra's recompute (planning/the-palaestra-design.md §4.1, §11;
 * P-203 / #960): fits every player's rating from every final match
 * (./rating.js) and writes what changed to the player documents, with a
 * `history/{matchId}` entry, rating before and after, for the players of the
 * matches that asked for it. Each player's `stats.matches` and
 * `stats.matchesWon` are counted from the same matches, with the live
 * scorer's `breakAndRuns`, `breakIns` and `moneyScratches` from their games
 * (P-302; never from a final score entered whole), and every league's
 * standings are rebuilt from them with the new ratings (./standings.js,
 * P-206), so a result, an edit and a void each reach the table.
 *
 *   const ratings = createRecomputeService({ db, now?, leaseMs? });
 *   ratings.onMatchWritten(before, after, matchId)   // the trigger
 *   ratings.recompute(caller)                        // the callable
 *
 * **Writes close together end in one correct result.** Each recompute is a
 * full fit of everything, so the last one to read is right; the danger is an
 * older run writing after a newer one. So runs take turns, through one
 * document, `palaestra_meta/ratings` (server only; no rule allows it):
 *
 *   { requested, done, pending: [{ matchId, playerIds }], lease: { holder, until } }
 *
 * A request adds one to `requested` (and its match to `pending`) and, in the
 * same transaction, takes the lease if nobody holds it. The holder fits, writes,
 * and then, in a transaction, gives the lease back only if `requested` is what
 * it read when it began; if not, someone asked in the meantime and it fits
 * again. A request that finds the lease held leaves its work to the holder,
 * which is bound to see it. A lease outlives a function's timeout, so a
 * holder that dies only delays the next request until it runs out.
 */

const PLAYERS = 'palaestra_players';
const MATCHES = 'palaestra_matches';
const META = 'palaestra_meta';
const META_ID = 'ratings';

const LEASE_MS = 5 * 60 * 1000; // longer than the functions' 240 s timeout
const MAX_ROUNDS = 10; // fits by one holder before it lets the next request run
const CHUNK = 400;

const RATED = ['fitRating', 'displayRating', 'tier', 'provisional', 'games', 'gamesWon'];

// What of a match the ratings depend on: a write that changes none of it, or
// one where the match is final neither before nor after, needs no recompute.
function ratedPart(match) {
  if (!match) return null;
  return JSON.stringify({
    status: match.status || null,
    playerIds: match.playerIds || null,
    score: match.score || null,
    games: match.games || null,
    finalAt: match.finalAt
      ? String(match.finalAt.toMillis ? match.finalAt.toMillis() : match.finalAt)
      : null,
  });
}

function needsRecompute(before, after) {
  const wasFinal = !!before && before.status === 'final';
  const isFinal = !!after && after.status === 'final';
  if (!wasFinal && !isFinal) return false;
  return ratedPart(before) !== ratedPart(after);
}

// `afterRound(summary)` runs after each round's writes, before the lease is
// given back (tests use it to write in the middle of a recompute).
function createRecomputeService({ db, now = () => Date.now(), leaseMs = LEASE_MS, afterRound }) {
  const metaRef = db.collection(META).doc(META_ID);
  const playersRef = db.collection(PLAYERS);
  const matchesRef = db.collection(MATCHES);
  const standings = createStandingsService({ db });

  // Asks for a recompute; true when this caller holds the lease and must run it.
  async function request(holder, item) {
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(metaRef);
      const meta = snap.exists ? snap.data() : {};
      const t = now();
      const free = !meta.lease || !meta.lease.until || meta.lease.until <= t;
      const update = {
        requested: (meta.requested || 0) + 1,
        done: meta.done || 0,
        pending: [...(meta.pending || []), ...(item ? [item] : [])],
      };
      if (free) update.lease = { holder, until: t + leaseMs };
      tx.set(metaRef, update, { merge: true });
      return free;
    });
  }

  // The holder's next round: what it is fitting for, and the matches whose
  // history it writes (taken off `pending`). Null if it lost the lease.
  async function begin(holder) {
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(metaRef);
      const meta = snap.exists ? snap.data() : {};
      if (!meta.lease || meta.lease.holder !== holder) return null;
      tx.update(metaRef, { pending: [], lease: { holder, until: now() + leaseMs } });
      return { requested: meta.requested || 0, pending: meta.pending || [] };
    });
  }

  // Gives the lease back if nothing was asked since `requested`; else keeps it.
  async function finish(holder, requested, force) {
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(metaRef);
      const meta = snap.exists ? snap.data() : {};
      if (!meta.lease || meta.lease.holder !== holder) return true; // not ours any more
      if ((meta.requested || 0) === requested || force) {
        tx.update(metaRef, { done: requested, lease: FieldValue.delete() });
        return true;
      }
      return false;
    });
  }

  // One fit of everything, written. `pending` are the matches whose players
  // get a history entry.
  async function round(pending) {
    const [playerSnap, matchSnap] = await Promise.all([
      playersRef.get(),
      // Forfeits are read for the standings only: they change no rating (LG7).
      matchesRef.where('status', 'in', ['final', 'forfeit']).get(),
    ]);
    const players = {};
    const current = {};
    playerSnap.docs.forEach((d) => {
      const data = d.data();
      players[d.id] = { seedRating: data.seedRating };
      current[d.id] = data;
    });
    const everyMatch = matchSnap.docs.map((d) => d.data());
    const matches = everyMatch.filter((m) => m.status === 'final');
    const result = fit({ players, matches, now: now() });
    const matchCounts = {};
    const blank = () => ({
      matches: 0,
      matchesWon: 0,
      breakAndRuns: 0,
      breakIns: 0,
      moneyScratches: 0,
    });
    for (const m of matches) {
      if (!Array.isArray(m.playerIds) || m.playerIds.length !== 2) continue;
      for (const pid of m.playerIds) {
        const c = (matchCounts[pid] = matchCounts[pid] || blank());
        c.matches += 1;
        if (m.winnerId === pid) c.matchesWon += 1;
      }
      // The live scorer's flags (P-302): a break-and-run and the money ball on
      // the break are the rack's winner's; a scratch on the money ball its loser's.
      for (const game of Array.isArray(m.games) ? m.games : []) {
        const winner = game && game.winnerId;
        if (!m.playerIds.includes(winner)) continue;
        const loser = m.playerIds[0] === winner ? m.playerIds[1] : m.playerIds[0];
        const flags = Array.isArray(game.flags) ? game.flags : [];
        if (flags.includes('breakAndRun')) matchCounts[winner].breakAndRuns += 1;
        if (flags.includes('breakIn')) matchCounts[winner].breakIns += 1;
        if (flags.includes('moneyScratch')) matchCounts[loser].moneyScratches += 1;
      }
    }

    const ops = [];
    const changed = [];
    for (const id of Object.keys(result.ratings)) {
      const next = result.ratings[id];
      const was = current[id];
      const diff = {};
      for (const key of RATED) if (was[key] !== next[key]) diff[key] = next[key];
      // Matches played and won, and the live scorer's stats (P-302).
      const stats = was.stats || {};
      const played = matchCounts[id] || blank();
      for (const key of ['matches', 'matchesWon', 'breakAndRuns', 'breakIns', 'moneyScratches']) {
        if ((stats[key] || 0) !== played[key]) diff[`stats.${key}`] = played[key];
      }
      if (!Object.keys(diff).length) continue;
      diff.updatedAt = FieldValue.serverTimestamp();
      ops.push((b) => b.update(playersRef.doc(id), diff));
      changed.push(id);
    }

    // History: the rating before and after, for the players of each match that
    // asked, if it still counts; a match that no longer does (voided, made a
    // forfeit, deleted) loses its entries.
    const seen = new Set();
    const matchIds = [...new Set(pending.map((p) => p.matchId))];
    const matchDocs = matchIds.length
      ? await db.getAll(...matchIds.map((id) => matchesRef.doc(id)))
      : [];
    const byId = new Map(matchDocs.map((d) => [d.id, d.exists ? d.data() : null]));
    for (const item of pending) {
      const match = byId.get(item.matchId);
      const ids = match && Array.isArray(match.playerIds) ? match.playerIds : item.playerIds || [];
      for (const pid of ids) {
        const key = `${pid}/${item.matchId}`;
        if (seen.has(key) || !current[pid]) continue;
        seen.add(key);
        const ref = playersRef.doc(pid).collection('history').doc(item.matchId);
        if (match && match.status === 'final') {
          const before = current[pid].displayRating;
          const after = result.ratings[pid].displayRating;
          ops.push((b) =>
            b.set(ref, {
              ratingBefore: typeof before === 'number' ? before : null,
              ratingAfter: after,
              at: match.finalAt || FieldValue.serverTimestamp(),
            })
          );
        } else {
          ops.push((b) => b.delete(ref));
        }
      }
    }

    for (let i = 0; i < ops.length; i += CHUNK) {
      const batch = db.batch();
      ops.slice(i, i + CHUNK).forEach((op) => op(batch));
      await batch.commit();
    }

    // Every league's table, from the same matches and the new ratings.
    const shown = {};
    for (const id of Object.keys(current)) {
      shown[id] = { ...current[id], ...(result.ratings[id] || {}) };
    }
    await standings.rebuild(null, { matches: everyMatch, players: shown });
    return {
      players: Object.keys(result.ratings).length,
      changed,
      matches: result.matches,
      iterations: result.iterations,
      converged: result.converged,
    };
  }

  // Asks for a recompute and, holding the lease, fits until nobody has asked
  // since. Returns the last round's summary, or null when another holder has it.
  async function run(item) {
    const holder = crypto.randomUUID();
    if (!(await request(holder, item))) return null;
    let last = null;
    for (let i = 1; i <= MAX_ROUNDS; i++) {
      const work = await begin(holder);
      if (!work) return last;
      last = await round(work.pending);
      last.round = i;
      if (afterRound) await afterRound(last);
      if (await finish(holder, work.requested, i === MAX_ROUNDS)) return last;
    }
    /* c8 ignore next */
    return last;
  }

  // ── The trigger ───────────────────────────────────────
  async function onMatchWritten(before, after, matchId) {
    if (!needsRecompute(before, after)) return null;
    const playerIds = (after && after.playerIds) || (before && before.playerIds) || [];
    return run({ matchId, playerIds: playerIds.filter((id) => typeof id === 'string') });
  }

  // ── The callable (app admins) ─────────────────────────
  async function recompute(caller) {
    if (!caller.appAdmin) {
      throw new HttpsError(
        'permission-denied',
        'Only a Palaestra admin may recompute the ratings.'
      );
    }
    const summary = await run(null);
    if (!summary) {
      return {
        success: true,
        message: 'A recompute is already running; it will include everything up to now.',
        data: { running: true },
      };
    }
    const batch = db.batch();
    addAudit(batch, db, {
      actor: actorOf(caller),
      action: 'ratings.recompute',
      target: { type: 'ratings', id: 'all' },
      after: {
        players: summary.players,
        changed: summary.changed.length,
        matches: summary.matches,
        converged: summary.converged,
      },
    });
    await batch.commit();
    const n = summary.changed.length;
    return {
      success: true,
      message:
        `Fitted ${summary.players} ${summary.players === 1 ? 'player' : 'players'} ` +
        `from ${summary.matches} ${summary.matches === 1 ? 'match' : 'matches'}; ` +
        `${n} ${n === 1 ? 'rating' : 'ratings'} changed.`,
      data: { ...summary, running: false },
    };
  }

  return { onMatchWritten, recompute, run };
}

module.exports = { createRecomputeService, needsRecompute, META, META_ID };
