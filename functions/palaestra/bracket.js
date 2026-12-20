/* global module, window, require */
(function () {
  'use strict';

  // Brackets (planning/the-palaestra-design.md §8, §0 TO1, TO2, TO5, TO7,
  // D13, D16, D18; P-501 / #1080): a tournament's bracket as a pure plan,
  // worked out the same way on the page and the server. Single or double
  // elimination for 2 to 64 entrants, drawn from a kept seed.
  //
  // The field is made up to the next power of two, `size`, with byes: the
  // `size − n` of them are in round one only, one to a match, spread over the
  // bracket (in bit-reversed order of the matches, so the halves get them in
  // turn), and the entrants are shuffled into the other places by a seeded
  // generator, so who gets a bye is random (TO2) and the same seed and
  // entrants always give the same bracket.
  //
  // Nodes are matches: `{ id, side, round, match, stage, bonus, slotA, slotB,
  // fromA, fromB, nextWin, nextLose, winnerId, loserId, done, walkover }`.
  //
  //   side      'winners', 'losers' or 'final' (the grand final and its reset)
  //   id        'W2-1' (winners' round 2, match 1), 'L3-2', 'GF', 'GF2'
  //   stage     'early', 'semifinals' or 'finals', and `bonus` the
  //             tournament's bonus for it (TO5)
  //   slotA/B   a player's id, BYE, or null while not yet known
  //   fromA/B   where that slot's player comes from, `{ node, as: 'winner' |
  //             'loser' }`, or null in round one
  //   nextWin   where the winner goes, `{ node, slot: 'A' | 'B' }`, or null
  //   nextLose  where the loser goes (double elimination's winners' side)
  //
  // Double elimination: the losers of winners' round 1 meet in losers'
  // round 1; each later winners' round's losers drop into an even losers'
  // round, crosswise (reversed, then halves swapped, in turn), so two players
  // who met in round one don't meet again in losers' round 2. The winners'
  // final's winner meets the losers' final's winner in the grand final; if
  // the losers'-side player wins it, the reset (GF2) is played, since the
  // other has lost only once (§8.2); otherwise the reset is `dropped`.
  //
  // A result taken back (`retract`, TO8) undoes what it did, walkovers that
  // followed included, unless a match it sent a player to has started.
  //
  // A walkover: a match with a bye or a withdrawn player in it is settled as
  // soon as both its places are known, without a match (D16, TO7). The
  // player there goes on, and nobody drops to the losers' side (a bye goes
  // in their place); with nobody there, a bye goes on. A match with a live
  // match on it (`matchId`, not done) is left to be settled by its result.
  //
  // Every function returns a new bracket and leaves the one given alone.
  //
  //   plan({ format, entrantIds, seed, roundBonus })   the bracket, settled
  //   shape(n, format)          { size, byes, rounds } for the setup screen
  //   settle(bracket, withdrawnIds)       walkovers, as far as they go
  //   advance(bracket, nodeId, winnerId, withdrawnIds)   a result
  //   ready(bracket, withdrawnIds)        the matches that can be played
  //   nextFor(bracket, playerId)          a player's undecided match, or null
  //   isDone(bracket), champion(bracket), places(bracket)
  //
  // This file is the same, byte for byte, in functions/palaestra/bracket.js
  // and public/apps/palaestra/js/bracket.js (a test fails if the copies
  // differ), since functions/ deploys on its own (D2).

  var required = typeof module === 'object' && module.exports && typeof require === 'function';
  var config = required ? require('./config') : window.Palaestra.config;
  var race = required ? require('./race') : window.Palaestra.race;

  var FORMATS = ['single', 'double'];
  var STAGES = ['early', 'semifinals', 'finals'];
  var MIN_ENTRANTS = 2;
  var MAX_ENTRANTS = 64;
  // A place no player fills: a bye, or the place a walkover's loser would
  // have dropped to.
  var BYE = '~bye';

  // ── The draw ──────────────────────────────────────────

  // A small seeded generator (mulberry32): a whole number seed from 0 to
  // 2^32 − 1 gives the same numbers in [0, 1) on every machine.
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Fisher–Yates with the seeded generator.
  function shuffle(list, seed) {
    var out = list.slice();
    var next = rng(seed);
    for (var i = out.length - 1; i > 0; i--) {
      var j = Math.floor(next() * (i + 1));
      var t = out[i];
      out[i] = out[j];
      out[j] = t;
    }
    return out;
  }

  // 0..count−1 in bit-reversed order (count a power of two): 0, 4, 2, 6, 1, …
  function spread(count) {
    var bits = Math.round(Math.log(count) / Math.LN2);
    var out = [];
    for (var i = 0; i < count; i++) {
      var r = 0;
      for (var b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      out.push(r);
    }
    return out;
  }

  function sizeFor(n) {
    var size = 1;
    while (size < n) size *= 2;
    return size;
  }

  function checkCount(n) {
    if (!(typeof n === 'number' && n % 1 === 0 && n >= MIN_ENTRANTS && n <= MAX_ENTRANTS)) {
      throw new RangeError(
        'A tournament has from ' + MIN_ENTRANTS + ' to ' + MAX_ENTRANTS + ' entrants.'
      );
    }
  }

  function checkFormat(format) {
    if (FORMATS.indexOf(format) < 0) {
      throw new RangeError('A tournament is single or double elimination.');
    }
  }

  // The field's size, its byes and its rounds (winners', losers' and final),
  // for the setup screen before Start.
  function shape(n, format) {
    checkCount(n);
    checkFormat(format);
    var size = sizeFor(n);
    var k = Math.round(Math.log(size) / Math.LN2);
    return {
      size: size,
      byes: size - n,
      rounds: {
        winners: k,
        losers: format === 'double' ? 2 * (k - 1) : 0,
        final: format === 'double' ? 2 : 0,
      },
    };
  }

  function bonusesOf(given) {
    var out = {};
    STAGES.forEach(function (stage) {
      var value =
        given && given[stage] !== undefined && given[stage] !== null
          ? given[stage]
          : config.DEFAULT_ROUND_BONUSES[stage];
      var whole = typeof value === 'number' && value % 1 === 0;
      if (!whole || value < 0 || value > race.ROUND_BONUS_MAX) {
        throw new RangeError(
          'A round bonus is a whole number from 0 to ' + race.ROUND_BONUS_MAX + '.'
        );
      }
      out[stage] = value;
    });
    return out;
  }

  // ── The plan ──────────────────────────────────────────

  function makeNode(id, side, round, match) {
    return {
      id: id,
      side: side,
      round: round,
      match: match,
      stage: 'early',
      bonus: 0,
      slotA: null,
      slotB: null,
      fromA: null,
      fromB: null,
      nextWin: null,
      nextLose: null,
      winnerId: null,
      loserId: null,
      done: false,
      walkover: false,
    };
  }

  function wId(round, m) {
    return 'W' + round + '-' + (m + 1);
  }
  function lId(round, m) {
    return 'L' + round + '-' + (m + 1);
  }

  // Joins a node's winner or loser to a slot of a later node.
  function feed(byId, fromId, as, toId, slot) {
    byId[fromId][as === 'winner' ? 'nextWin' : 'nextLose'] = { node: toId, slot: slot };
    byId[toId][slot === 'A' ? 'fromA' : 'fromB'] = { node: fromId, as: as };
  }

  // Which match of a dropping round a winners' round's loser goes to: the
  // j-th drop (losers of winners' round j + 1) is reversed when j is odd and
  // has its halves swapped when j is even, so the players meeting there come
  // from far apart in the bracket.
  function dropTo(j, m, count) {
    if (count === 1) return 0;
    return j % 2 === 1 ? count - 1 - m : (m + count / 2) % count;
  }

  function plan(opts) {
    opts = opts || {};
    var format = opts.format;
    checkFormat(format);
    var ids = opts.entrantIds;
    if (!Array.isArray(ids)) throw new RangeError('A tournament’s entrants are a list of players.');
    checkCount(ids.length);
    var seen = {};
    ids.forEach(function (id) {
      if (typeof id !== 'string' || !id || id === BYE) {
        throw new RangeError('Each entrant is a player’s id.');
      }
      if (seen[id]) throw new RangeError('A player is entered once.');
      seen[id] = true;
    });
    var seed = opts.seed;
    if (!(typeof seed === 'number' && seed % 1 === 0 && seed >= 0 && seed <= 4294967295)) {
      throw new RangeError('A draw’s seed is a whole number from 0 to 4294967295.');
    }
    var bonus = bonusesOf(opts.roundBonus);

    var n = ids.length;
    var size = sizeFor(n);
    var k = Math.round(Math.log(size) / Math.LN2);
    var nodes = [];
    var byId = {};
    function add(nd) {
      nodes.push(nd);
      byId[nd.id] = nd;
      return nd;
    }

    // Winners' side (all of single elimination).
    for (var r = 1; r <= k; r++) {
      for (var m = 0; m < size / Math.pow(2, r); m++) add(makeNode(wId(r, m), 'winners', r, m + 1));
    }
    for (r = 1; r < k; r++) {
      for (m = 0; m < size / Math.pow(2, r); m++) {
        feed(byId, wId(r, m), 'winner', wId(r + 1, Math.floor(m / 2)), m % 2 ? 'B' : 'A');
      }
    }

    if (format === 'double') {
      var last = 2 * (k - 1); // the losers' final's round (0 when k is 1)
      for (var j = 1; j <= k - 1; j++) {
        var count = size / Math.pow(2, j + 1);
        for (m = 0; m < count; m++) add(makeNode(lId(2 * j - 1, m), 'losers', 2 * j - 1, m + 1));
        for (m = 0; m < count; m++) add(makeNode(lId(2 * j, m), 'losers', 2 * j, m + 1));
      }
      add(makeNode('GF', 'final', 1, 1));
      add(makeNode('GF2', 'final', 2, 1));

      if (k === 1) {
        feed(byId, wId(1, 0), 'winner', 'GF', 'A');
        feed(byId, wId(1, 0), 'loser', 'GF', 'B');
      } else {
        // Winners' round 1's losers pair off in losers' round 1.
        for (m = 0; m < size / 2; m++) {
          feed(byId, wId(1, m), 'loser', lId(1, Math.floor(m / 2)), m % 2 ? 'B' : 'A');
        }
        for (j = 1; j <= k - 1; j++) {
          count = size / Math.pow(2, j + 1);
          for (m = 0; m < count; m++) {
            // Odd round's winner meets a dropping loser in the even round.
            feed(byId, lId(2 * j - 1, m), 'winner', lId(2 * j, m), 'A');
            feed(byId, wId(j + 1, m), 'loser', lId(2 * j, dropTo(j, m, count)), 'B');
            if (2 * j < last) {
              feed(
                byId,
                lId(2 * j, m),
                'winner',
                lId(2 * j + 1, Math.floor(m / 2)),
                m % 2 ? 'B' : 'A'
              );
            }
          }
        }
        feed(byId, wId(k, 0), 'winner', 'GF', 'A');
        feed(byId, lId(last, 0), 'winner', 'GF', 'B');
      }
      // The reset takes the grand final's two players, if it is played.
      byId.GF2.fromA = { node: 'GF', as: 'winner' };
      byId.GF2.fromB = { node: 'GF', as: 'loser' };
    }

    // Stages and their bonuses (TO5).
    nodes.forEach(function (nd) {
      var stage = 'early';
      if (format === 'single') {
        if (nd.round === k) stage = 'finals';
        else if (nd.round === k - 1) stage = 'semifinals';
      } else if (nd.side === 'final') {
        stage = 'finals';
      } else if (nd.side === 'winners' ? nd.round === k : nd.round === 2 * (k - 1)) {
        stage = 'semifinals';
      }
      nd.stage = stage;
      nd.bonus = bonus[stage];
    });

    // Round one: the byes, one to a match, spread; then the shuffled field.
    var firsts = size / 2;
    var byes = size - n;
    var byeAt = {};
    spread(firsts)
      .slice(0, byes)
      .forEach(function (m) {
        byeAt[m] = true;
      });
    var field = shuffle(ids, seed);
    var at = 0;
    for (m = 0; m < firsts; m++) {
      var first = byId[wId(1, m)];
      first.slotA = field[at++];
      first.slotB = byeAt[m] ? BYE : field[at++];
    }

    return settle(
      {
        format: format,
        size: size,
        entrants: n,
        byes: byes,
        seed: seed,
        roundBonus: bonus,
        nodes: nodes,
      },
      []
    );
  }

  // ── Results ───────────────────────────────────────────

  function copy(bracket) {
    return JSON.parse(JSON.stringify(bracket));
  }

  function index(bracket) {
    var byId = {};
    bracket.nodes.forEach(function (nd) {
      byId[nd.id] = nd;
    });
    return byId;
  }

  function isPlayer(slot) {
    return typeof slot === 'string' && slot !== BYE;
  }

  function present(slot, out) {
    return isPlayer(slot) && !out[slot];
  }

  function outSet(withdrawnIds) {
    var out = {};
    (withdrawnIds || []).forEach(function (id) {
      out[id] = true;
    });
    return out;
  }

  function place(byId, next, who) {
    if (!next) return;
    byId[next.node][next.slot === 'A' ? 'slotA' : 'slotB'] = who;
  }

  // A node decided: its winner and loser sent on. `loserOn` is who drops to
  // the losers' side (a bye after a walkover).
  function decide(byId, nd, winnerId, loserId, loserOn, walkover) {
    nd.done = true;
    nd.walkover = walkover;
    nd.winnerId = isPlayer(winnerId) ? winnerId : null;
    nd.loserId = isPlayer(loserId) ? loserId : null;
    if (nd.id === 'GF') {
      var reset = byId.GF2;
      // The reset only if the losers'-side player won the grand final.
      if (isPlayer(winnerId) && winnerId === nd.slotB) {
        reset.slotA = nd.slotA;
        reset.slotB = nd.slotB;
      } else {
        reset.done = true;
        reset.dropped = true;
      }
      return;
    }
    place(byId, nd.nextWin, isPlayer(winnerId) ? winnerId : BYE);
    place(byId, nd.nextLose, loserOn);
  }

  // Walkovers, as far as they go: every undecided match whose two places
  // are known and that has a bye or a withdrawn player in it, without a live
  // match on it.
  function settle(bracket, withdrawnIds) {
    var out = copy(bracket);
    var gone = outSet(withdrawnIds);
    var byId = index(out);
    var moved = true;
    while (moved) {
      moved = false;
      out.nodes.forEach(function (nd) {
        if (nd.done || nd.matchId || nd.slotA === null || nd.slotB === null) return;
        var a = present(nd.slotA, gone);
        var b = present(nd.slotB, gone);
        if (a && b) return; // a match to play
        var winner = a ? nd.slotA : b ? nd.slotB : BYE;
        var loser = a ? nd.slotB : b ? nd.slotA : isPlayer(nd.slotA) ? nd.slotA : nd.slotB;
        decide(byId, nd, winner, loser, BYE, true);
        moved = true;
      });
    }
    return out;
  }

  // Taking a result back (TO8; P-503): what a decided match did is undone,
  // with every walkover that followed from it, so the match can be decided
  // again (`advance`) or played again. A match its players were sent to that
  // has started (a match on it, live or decided) stops it: a RangeError,
  // naming that match in `node`, the one to void first.
  function blocked(nd) {
    var err = new RangeError('Match ' + nd.id + ' has started: void it first.');
    err.node = nd.id;
    throw err;
  }

  function started(nd) {
    return Boolean(nd.matchId) || (nd.done && !nd.walkover && !nd.dropped);
  }

  // Empties the place a decided match sent someone to, first undoing what
  // that place's match did if it was a walkover.
  function unplace(byId, next) {
    if (!next) return;
    var target = byId[next.node];
    if (started(target)) blocked(target);
    if (target.done) undo(byId, target);
    target[next.slot === 'A' ? 'slotA' : 'slotB'] = null;
    delete target.readyAt;
  }

  function undo(byId, nd) {
    if (nd.id === 'GF') {
      var reset = byId.GF2;
      if (reset.dropped) {
        reset.done = false;
        delete reset.dropped;
      } else {
        if (started(reset)) blocked(reset);
        if (reset.done) undo(byId, reset);
        reset.slotA = null;
        reset.slotB = null;
        delete reset.readyAt;
      }
    } else {
      unplace(byId, nd.nextWin);
      unplace(byId, nd.nextLose);
    }
    nd.done = false;
    nd.walkover = false;
    nd.winnerId = null;
    nd.loserId = null;
  }

  function retract(bracket, nodeId) {
    var out = copy(bracket);
    var byId = index(out);
    var nd = byId[nodeId];
    if (!nd) throw new RangeError('There is no match ' + nodeId + ' in this bracket.');
    if (!nd.done || nd.walkover || nd.dropped) {
      throw new RangeError('Match ' + nodeId + ' has no result to take back.');
    }
    undo(byId, nd);
    return out;
  }

  // A match's result: its winner, one of its two players. Throws, in words,
  // for a match that isn't there, is decided, or hasn't both players.
  function advance(bracket, nodeId, winnerId, withdrawnIds) {
    var out = copy(bracket);
    var byId = index(out);
    var nd = byId[nodeId];
    if (!nd) throw new RangeError('There is no match ' + nodeId + ' in this bracket.');
    if (nd.done) throw new RangeError('Match ' + nodeId + ' is decided already.');
    if (!isPlayer(nd.slotA) || !isPlayer(nd.slotB)) {
      throw new RangeError('Match ' + nodeId + ' doesn’t have both its players yet.');
    }
    if (winnerId !== nd.slotA && winnerId !== nd.slotB) {
      throw new RangeError('The winner of match ' + nodeId + ' is one of its two players.');
    }
    var loserId = winnerId === nd.slotA ? nd.slotB : nd.slotA;
    var gone = outSet(withdrawnIds);
    decide(byId, nd, winnerId, loserId, gone[loserId] ? BYE : loserId, false);
    return settle(out, withdrawnIds);
  }

  // ── Reading a bracket ─────────────────────────────────

  // The matches that can be played now: both players there, neither
  // withdrawn, not decided (a live one included: its `matchId` says so).
  function ready(bracket, withdrawnIds) {
    var gone = outSet(withdrawnIds);
    return bracket.nodes.filter(function (nd) {
      return !nd.done && present(nd.slotA, gone) && present(nd.slotB, gone);
    });
  }

  // A player's undecided match, waiting for its other player or ready; null
  // once they are out or the tournament is done. A player is in one at most.
  function nextFor(bracket, playerId) {
    for (var i = 0; i < bracket.nodes.length; i++) {
      var nd = bracket.nodes[i];
      if (!nd.done && (nd.slotA === playerId || nd.slotB === playerId)) return nd;
    }
    return null;
  }

  function finalNode(bracket) {
    var byId = index(bracket);
    if (bracket.format === 'double') return byId.GF2.dropped ? byId.GF : byId.GF2;
    var k = Math.round(Math.log(bracket.size) / Math.LN2);
    return byId[wId(k, 0)];
  }

  function isDone(bracket) {
    return bracket.nodes.every(function (nd) {
      return nd.done;
    });
  }

  // The winner of a done tournament, or null.
  function champion(bracket) {
    if (!isDone(bracket)) return null;
    return finalNode(bracket).winnerId;
  }

  // How far a player went, from the match they went out in: later rounds
  // rank higher. Double elimination ranks by the losers' side, a player who
  // withdrew on the winners' side ranking with the losers' round they would
  // have dropped to (D18).
  function depth(bracket, nd) {
    if (bracket.format === 'single') return nd.round;
    var k = Math.round(Math.log(bracket.size) / Math.LN2);
    if (nd.side === 'final') return 2 * k;
    if (nd.side === 'losers') return nd.round;
    return nd.round === 1 ? 1 : 2 * (nd.round - 1);
  }

  // A done tournament's places: 1st and 2nd, then shared places by how far
  // each player went, `{ playerId, place, through }` (through = place when
  // not shared), best first (D18). No third-place match. Empty until done.
  function places(bracket) {
    if (!isDone(bracket)) return [];
    var winner = champion(bracket);
    // The match each player went out in: the last they were in, not won.
    var lastIn = {};
    bracket.nodes.forEach(function (nd) {
      if (!nd.done || nd.dropped) return;
      [nd.slotA, nd.slotB].forEach(function (id) {
        if (isPlayer(id)) lastIn[id] = nd;
      });
    });
    var rows = [];
    Object.keys(lastIn).forEach(function (id) {
      if (id === winner) return;
      rows.push({ playerId: id, depth: depth(bracket, lastIn[id]) });
    });
    rows.sort(function (x, y) {
      return y.depth - x.depth || (x.playerId < y.playerId ? -1 : x.playerId > y.playerId ? 1 : 0);
    });
    var out = winner ? [{ playerId: winner, place: 1, through: 1 }] : [];
    var at = out.length + 1;
    for (var i = 0; i < rows.length; ) {
      var group = rows.filter(function (row) {
        return row.depth === rows[i].depth;
      });
      group.forEach(function (row) {
        out.push({ playerId: row.playerId, place: at, through: at + group.length - 1 });
      });
      at += group.length;
      i += group.length;
    }
    return out;
  }

  var api = {
    BYE: BYE,
    FORMATS: FORMATS,
    STAGES: STAGES,
    MIN_ENTRANTS: MIN_ENTRANTS,
    MAX_ENTRANTS: MAX_ENTRANTS,
    rng: rng,
    shuffle: shuffle,
    shape: shape,
    plan: plan,
    settle: settle,
    advance: advance,
    retract: retract,
    ready: ready,
    nextFor: nextFor,
    isDone: isDone,
    champion: champion,
    places: places,
  };

  if (typeof window !== 'undefined') {
    window.Palaestra = window.Palaestra || {};
    window.Palaestra.bracket = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
