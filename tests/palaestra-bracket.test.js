'use strict';

/**
 * Brackets (planning/the-palaestra-design.md §8, §0 TO1, TO2, TO5, TO7, D13,
 * D16, D18; P-501 / #1080): bracket.js, pure, in both its copies (the
 * server's, required, and the page's, read as a browser would after
 * config.js and race.js). For every field from 2 to 64 in both formats: each
 * entrant once, the byes only in round one, every match feeding a later one
 * or ending it, every match played to one winner (two losses for everyone
 * else in double elimination); round-one pairs kept apart in losers' round
 * 2; the bonuses on the right matches; the reset played and not; a
 * withdrawal carried through both sides; places; the same seed, the same
 * draw; refusals in words; and the two copies' being the same bytes.
 *
 * Run: cd tests && npx jest palaestra-bracket --verbose
 */

const fs = require('fs');
const path = require('path');

const SERVED = path.join(__dirname, '../public/apps/palaestra/js');
const SERVER = path.join(__dirname, '../functions/palaestra');
const bracket = require('../functions/palaestra/bracket');

const { BYE } = bracket;

function pageCopy() {
  const window = {};
  for (const file of ['config.js', 'race.js', 'bracket.js']) {
    new Function('window', fs.readFileSync(path.join(SERVED, file), 'utf8'))(window);
  }
  return window.Palaestra.bracket;
}

const ids = (n) => Array.from({ length: n }, (_, i) => `p${String(i + 1).padStart(2, '0')}`);
const isPlayer = (slot) => typeof slot === 'string' && slot !== BYE;
const byId = (b) => Object.fromEntries(b.nodes.map((nd) => [nd.id, nd]));

// Plays every ready match until none is left, the winner picked by `pick`
// (default: a seeded coin), and counts each player's losses in played matches.
function playOut(b, { seed = 7, pick, withdrawn = [], stopAt } = {}) {
  const coin = bracket.rng(seed);
  const losses = {};
  for (let guard = 0; guard < 1000; guard++) {
    const ready = bracket.ready(b, withdrawn);
    if (!ready.length) break;
    const nd = ready[0];
    if (nd.id === stopAt) break;
    const winner = pick ? pick(nd) : coin() < 0.5 ? nd.slotA : nd.slotB;
    const loser = winner === nd.slotA ? nd.slotB : nd.slotA;
    losses[loser] = (losses[loser] || 0) + 1;
    b = bracket.advance(b, nd.id, winner, withdrawn);
  }
  return { b, losses };
}

test('bracket.js is identical, byte for byte, in the page and on the server', () => {
  expect(fs.readFileSync(path.join(SERVER, 'bracket.js'), 'utf8')).toBe(
    fs.readFileSync(path.join(SERVED, 'bracket.js'), 'utf8')
  );
});

test('the page loads bracket.js after config.js and race.js, before the screens', () => {
  const html = fs.readFileSync(path.join(SERVED, '../index.html'), 'utf8');
  const order = ['config.js', 'race.js', 'bracket.js', 'state.js', 'home.js', 'league.js'].map(
    (f) => html.indexOf(`/js/${f}`)
  );
  expect(order.every((i) => i > 0)).toBe(true);
  expect([...order].sort((x, y) => x - y)).toEqual(order);
});

test('the page’s copy draws the same bracket as the server’s', () => {
  const page = pageCopy();
  for (const format of ['single', 'double']) {
    const opts = { format, entrantIds: ids(11), seed: 12345 };
    expect(JSON.stringify(page.plan(opts))).toBe(JSON.stringify(bracket.plan(opts)));
  }
});

describe('every field from 2 to 64, in both formats', () => {
  for (const format of ['single', 'double']) {
    test(`${format} elimination`, () => {
      for (let n = 2; n <= 64; n++) {
        const entrants = ids(n);
        const b = bracket.plan({ format, entrantIds: entrants, seed: 1000 + n });
        const nodes = byId(b);
        let size = 1;
        while (size < n) size *= 2;
        expect(b.size).toBe(size);
        expect(b.byes).toBe(size - n);

        // Each entrant once, all in round one; the byes there only, one a match.
        const firsts = b.nodes.filter((nd) => nd.side === 'winners' && nd.round === 1);
        expect(firsts).toHaveLength(size / 2);
        const slots = firsts.flatMap((nd) => [nd.slotA, nd.slotB]);
        expect(slots.filter(isPlayer).sort()).toEqual(entrants);
        expect(slots.filter((s) => s === BYE)).toHaveLength(size - n);
        firsts.forEach((nd) => expect(nd.slotA === BYE && nd.slotB === BYE).toBe(false));
        b.nodes
          .filter((nd) => !(nd.side === 'winners' && nd.round === 1))
          .forEach((nd) => {
            expect(nd.fromA).not.toBeNull();
            expect(nd.fromB).not.toBeNull();
          });

        // Every match feeds a later one, or ends the tournament.
        const order = Object.fromEntries(b.nodes.map((nd, i) => [nd.id, i]));
        const ends = b.nodes.filter((nd) => !nd.nextWin);
        if (format === 'single') {
          expect(ends.map((nd) => nd.id)).toEqual([`W${Math.log2(size)}-1`]);
        } else {
          expect(ends.map((nd) => nd.id).sort()).toEqual(['GF', 'GF2']);
          // Only the winners' side drops its losers, all of them.
          b.nodes.forEach((nd) => expect(Boolean(nd.nextLose)).toBe(nd.side === 'winners'));
        }
        b.nodes.forEach((nd) => {
          for (const next of [nd.nextWin, nd.nextLose].filter(Boolean)) {
            expect(order[next.node]).toBeGreaterThan(order[nd.id]);
            const to = nodes[next.node];
            expect(to[next.slot === 'A' ? 'fromA' : 'fromB'].node).toBe(nd.id);
          }
        });

        // Played to the end: one winner, every entrant placed.
        const { b: end, losses } = playOut(b, { seed: n });
        expect(bracket.isDone(end)).toBe(true);
        expect(bracket.ready(end)).toEqual([]);
        const champ = bracket.champion(end);
        expect(entrants).toContain(champ);
        const places = bracket.places(end);
        expect(places.map((p) => p.playerId).sort()).toEqual(entrants);
        expect(places[0]).toEqual({ playerId: champ, place: 1, through: 1 });
        // Nobody out until they've lost enough: once, or twice in double.
        const need = format === 'single' ? 1 : 2;
        entrants.filter((id) => id !== champ).forEach((id) => expect(losses[id]).toBe(need));
        expect(losses[champ] || 0).toBeLessThan(need);
      }
    });
  }
});

test('players who met in round one don’t meet again in losers’ round 2, where the field allows', () => {
  for (let n = 5; n <= 64; n++) {
    for (const seed of [1, 2, 3]) {
      const b = bracket.plan({ format: 'double', entrantIds: ids(n), seed });
      const met = new Set(
        b.nodes
          .filter((nd) => nd.side === 'winners' && nd.round === 1)
          .filter((nd) => isPlayer(nd.slotA) && isPlayer(nd.slotB))
          .map((nd) => [nd.slotA, nd.slotB].sort().join('|'))
      );
      const { b: end } = playOut(b, { seed: seed * 100 + n });
      end.nodes
        .filter((nd) => nd.side === 'losers' && nd.round === 2)
        .filter((nd) => isPlayer(nd.slotA) && isPlayer(nd.slotB))
        .forEach((nd) => expect(met.has([nd.slotA, nd.slotB].sort().join('|'))).toBe(false));
    }
  }
});

describe('round bonuses by what a match decides (TO5)', () => {
  const stages = (b) =>
    b.nodes.filter((nd) => nd.stage !== 'early').map((nd) => `${nd.id}:${nd.stage}:${nd.bonus}`);
  const roundBonus = { early: 0, semifinals: 1, finals: 2 };

  test('single elimination: the semifinals and the final', () => {
    const plan = (n) => bracket.plan({ format: 'single', entrantIds: ids(n), seed: 1, roundBonus });
    expect(stages(plan(4))).toEqual(['W1-1:semifinals:1', 'W1-2:semifinals:1', 'W2-1:finals:2']);
    expect(stages(plan(8))).toEqual(['W2-1:semifinals:1', 'W2-2:semifinals:1', 'W3-1:finals:2']);
    expect(stages(plan(11))).toEqual(['W3-1:semifinals:1', 'W3-2:semifinals:1', 'W4-1:finals:2']);
    expect(stages(plan(16))).toEqual(['W3-1:semifinals:1', 'W3-2:semifinals:1', 'W4-1:finals:2']);
    expect(plan(16).nodes.find((nd) => nd.id === 'W2-1')).toMatchObject({
      stage: 'early',
      bonus: 0,
    });
  });

  test('double elimination: the winners’ and losers’ finals, the grand final and its reset', () => {
    const plan = (n) => bracket.plan({ format: 'double', entrantIds: ids(n), seed: 1, roundBonus });
    const tail = ['GF:finals:2', 'GF2:finals:2'];
    expect(stages(plan(4))).toEqual(['W2-1:semifinals:1', 'L2-1:semifinals:1', ...tail]);
    expect(stages(plan(8))).toEqual(['W3-1:semifinals:1', 'L4-1:semifinals:1', ...tail]);
    expect(stages(plan(11))).toEqual(['W4-1:semifinals:1', 'L6-1:semifinals:1', ...tail]);
    expect(stages(plan(16))).toEqual(['W4-1:semifinals:1', 'L6-1:semifinals:1', ...tail]);
  });

  test('the tournament’s own numbers, and the defaults', () => {
    const own = bracket.plan({
      format: 'double',
      entrantIds: ids(8),
      seed: 1,
      roundBonus: { early: 1, semifinals: 2, finals: 4 },
    });
    expect(byId(own)['W1-1'].bonus).toBe(1);
    expect(byId(own)['L4-1'].bonus).toBe(2);
    expect(byId(own).GF2.bonus).toBe(4);
    const plain = bracket.plan({ format: 'single', entrantIds: ids(8), seed: 1 });
    expect(plain.roundBonus).toEqual({ early: 0, semifinals: 1, finals: 2 });
  });
});

describe('the grand final and its reset', () => {
  // Four players, the winners'-side player decided by who's in slot A.
  const four = () => bracket.plan({ format: 'double', entrantIds: ids(4), seed: 3 });
  const upTo = (b) => playOut(b, { pick: (nd) => nd.slotA, stopAt: 'GF' });

  test('the winners’-side player wins it: no reset, and the tournament is done', () => {
    let { b } = upTo(four());
    const gf = byId(b).GF;
    expect(bracket.ready(b).map((nd) => nd.id)).toEqual(['GF']);
    b = bracket.advance(b, 'GF', gf.slotA);
    expect(byId(b).GF2).toMatchObject({ done: true, dropped: true, slotA: null, slotB: null });
    expect(bracket.isDone(b)).toBe(true);
    expect(bracket.champion(b)).toBe(gf.slotA);
    expect(
      bracket
        .places(b)
        .slice(0, 2)
        .map((p) => p.playerId)
    ).toEqual([gf.slotA, gf.slotB]);
  });

  test('the losers’-side player wins it: the reset is played, and decides it', () => {
    let { b } = upTo(four());
    const gf = byId(b).GF;
    b = bracket.advance(b, 'GF', gf.slotB);
    expect(bracket.isDone(b)).toBe(false);
    expect(byId(b).GF2).toMatchObject({ slotA: gf.slotA, slotB: gf.slotB, done: false });
    expect(bracket.ready(b).map((nd) => nd.id)).toEqual(['GF2']);
    expect(bracket.nextFor(b, gf.slotA).id).toBe('GF2');
    b = bracket.advance(b, 'GF2', gf.slotA);
    expect(bracket.champion(b)).toBe(gf.slotA);
    expect(bracket.places(b).slice(0, 2)).toEqual([
      { playerId: gf.slotA, place: 1, through: 1 },
      { playerId: gf.slotB, place: 2, through: 2 },
    ]);
  });

  test('two entrants: the winner of their match must be beaten twice', () => {
    let b = bracket.plan({ format: 'double', entrantIds: ids(2), seed: 9 });
    const [a, z] = [byId(b)['W1-1'].slotA, byId(b)['W1-1'].slotB];
    b = bracket.advance(b, 'W1-1', a);
    expect(byId(b).GF).toMatchObject({ slotA: a, slotB: z });
    b = bracket.advance(b, 'GF', z);
    b = bracket.advance(b, 'GF2', z);
    expect(bracket.champion(b)).toBe(z);
  });
});

describe('byes and withdrawals as walkovers (D16, TO7)', () => {
  test('a bye is a walkover at once, and no one drops to the losers’ side for it', () => {
    const b = bracket.plan({ format: 'double', entrantIds: ids(3), seed: 5 });
    const nodes = byId(b);
    const bye = b.nodes.find((nd) => nd.slotB === BYE);
    expect(bye).toMatchObject({ done: true, walkover: true, winnerId: bye.slotA, loserId: null });
    // Its losers' round 1 place is a bye, so that match is a walkover too once known.
    const l1 = nodes['L1-1'];
    expect([l1.slotA, l1.slotB]).toContain(BYE);
    expect(bracket.ready(b).map((nd) => nd.id)).toEqual(['W1-' + (bye.match === 1 ? 2 : 1)]);
  });

  test('a withdrawal is carried through both sides, now and as each match comes up', () => {
    let b = bracket.plan({ format: 'double', entrantIds: ids(8), seed: 11 });
    // Round one played, slot A winning; X then withdraws from round two.
    for (const nd of bracket.ready(b)) b = bracket.advance(b, nd.id, nd.slotA);
    const w2 = byId(b)['W2-1'];
    const x = w2.slotA;
    const other = w2.slotB;
    // While waiting: X's next match in round three isn't known yet.
    const withdrawn = [x];
    b = bracket.settle(b, withdrawn);
    expect(byId(b)['W2-1']).toMatchObject({
      done: true,
      walkover: true,
      winnerId: other,
      loserId: x,
    });
    // X doesn't drop to the losers' side: a bye takes their place there.
    const drop = byId(b)['W2-1'].nextLose;
    expect(byId(b)[drop.node][drop.slot === 'A' ? 'slotA' : 'slotB']).toBe(BYE);
    expect(bracket.nextFor(b, x)).toBeNull();
    // Played to the end around them, X never plays again.
    const { b: end } = playOut(b, { seed: 3, withdrawn });
    expect(bracket.isDone(end)).toBe(true);
    end.nodes
      .filter((nd) => nd.id !== 'W1-1' && nd.id !== 'W2-1')
      .forEach((nd) => expect([nd.slotA, nd.slotB]).not.toContain(x));
    // X went out in winners' round 2: ranked with losers' round 2, where
    // they would have dropped, whose only other loser shares 5th–6th with them.
    expect(bracket.places(end).find((p) => p.playerId === x)).toMatchObject({
      place: 5,
      through: 6,
    });
  });

  test('a player withdrawn while waiting is walked over when their opponent arrives', () => {
    let b = bracket.plan({ format: 'single', entrantIds: ids(4), seed: 2 });
    const [m1, m2] = ['W1-1', 'W1-2'].map((id) => byId(b)[id]);
    b = bracket.advance(b, 'W1-1', m1.slotA);
    const withdrawn = [m1.slotA];
    b = bracket.settle(b, withdrawn);
    expect(byId(b)['W2-1'].done).toBe(false); // still waiting for W1-2
    b = bracket.advance(b, 'W1-2', m2.slotB, withdrawn);
    expect(byId(b)['W2-1']).toMatchObject({ done: true, walkover: true, winnerId: m2.slotB });
    expect(bracket.champion(b)).toBe(m2.slotB);
  });

  test('a match with a live match on it is left to its result', () => {
    let b = bracket.plan({ format: 'single', entrantIds: ids(4), seed: 2 });
    const nodes = b.nodes.map((nd) => (nd.id === 'W1-1' ? { ...nd, matchId: 'm1' } : nd));
    b = bracket.settle({ ...b, nodes }, [byId(b)['W1-1'].slotA]);
    expect(byId(b)['W1-1'].done).toBe(false);
  });

  test('both players gone: a bye goes on, and the next match is a walkover', () => {
    let b = bracket.plan({ format: 'single', entrantIds: ids(4), seed: 2 });
    const m1 = byId(b)['W1-1'];
    const m2 = byId(b)['W1-2'];
    const withdrawn = [m1.slotA, m1.slotB];
    b = bracket.settle(b, withdrawn);
    expect(byId(b)['W1-1']).toMatchObject({ done: true, walkover: true, winnerId: null });
    expect(byId(b)['W2-1'].slotA).toBe(BYE);
    b = bracket.advance(b, 'W1-2', m2.slotA, withdrawn);
    expect(bracket.champion(b)).toBe(m2.slotA);
  });
});

describe('places (D18)', () => {
  const groups = (b) =>
    bracket
      .places(b)
      .map((p) => (p.place === p.through ? `${p.place}` : `${p.place}–${p.through}`));

  test('single elimination, 8 and 11 entrants', () => {
    const eight = playOut(bracket.plan({ format: 'single', entrantIds: ids(8), seed: 4 })).b;
    expect(groups(eight)).toEqual(['1', '2', '3–4', '3–4', '5–8', '5–8', '5–8', '5–8']);
    const eleven = playOut(bracket.plan({ format: 'single', entrantIds: ids(11), seed: 4 })).b;
    expect(groups(eleven)).toEqual([
      '1',
      '2',
      '3–4',
      '3–4',
      '5–8',
      '5–8',
      '5–8',
      '5–8',
      '9–11',
      '9–11',
      '9–11',
    ]);
  });

  test('double elimination, 8 and 11 entrants', () => {
    const eight = playOut(bracket.plan({ format: 'double', entrantIds: ids(8), seed: 4 })).b;
    expect(groups(eight)).toEqual(['1', '2', '3', '4', '5–6', '5–6', '7–8', '7–8']);
    const eleven = playOut(bracket.plan({ format: 'double', entrantIds: ids(11), seed: 4 })).b;
    expect(groups(eleven)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5–6',
      '5–6',
      '7–8',
      '7–8',
      '9–11',
      '9–11',
      '9–11',
    ]);
  });

  test('none until the tournament is done', () => {
    const b = bracket.plan({ format: 'single', entrantIds: ids(8), seed: 4 });
    expect(bracket.places(b)).toEqual([]);
    expect(bracket.champion(b)).toBeNull();
  });
});

describe('the draw (TO2)', () => {
  test('the same seed and entrants give the same bracket; another seed another draw', () => {
    const opts = { format: 'double', entrantIds: ids(11), seed: 42 };
    expect(bracket.plan(opts)).toEqual(bracket.plan({ ...opts }));
    const first = (b) => b.nodes.filter((nd) => nd.round === 1 && nd.side === 'winners');
    expect(first(bracket.plan({ ...opts, seed: 43 }))).not.toEqual(first(bracket.plan(opts)));
  });

  test('the generator is the same on every machine', () => {
    const next = bracket.rng(1);
    expect([next(), next(), next()].map((x) => x.toFixed(6))).toEqual([
      '0.627074',
      '0.002736',
      '0.527447',
    ]);
  });

  test('byes go to random players: over many seeds, every entrant gets one sometimes', () => {
    const got = new Set();
    for (let seed = 0; seed < 200; seed++) {
      bracket
        .plan({ format: 'single', entrantIds: ids(5), seed })
        .nodes.filter((nd) => nd.slotB === BYE)
        .forEach((nd) => got.add(nd.slotA));
    }
    expect([...got].sort()).toEqual(ids(5));
  });

  test('byes spread over the bracket’s halves', () => {
    const b = bracket.plan({ format: 'single', entrantIds: ids(13), seed: 1 });
    const byes = b.nodes.filter((nd) => nd.slotB === BYE).map((nd) => nd.match);
    expect(byes).toEqual([1, 3, 5]);
  });

  test('shape: the field’s size, byes and rounds, for the setup screen', () => {
    expect(bracket.shape(11, 'double')).toEqual({
      size: 16,
      byes: 5,
      rounds: { winners: 4, losers: 6, final: 2 },
    });
    expect(bracket.shape(8, 'single')).toEqual({
      size: 8,
      byes: 0,
      rounds: { winners: 3, losers: 0, final: 0 },
    });
  });
});

describe('reading a bracket', () => {
  test('ready matches, and a player’s next one', () => {
    let b = bracket.plan({ format: 'single', entrantIds: ids(6), seed: 8 });
    const ready = bracket.ready(b);
    expect(ready.map((nd) => nd.id)).toEqual(['W1-2', 'W1-4']);
    const byePlayer = byId(b)['W1-1'].slotA;
    // A bye's winner waits for their round-two opponent.
    expect(bracket.nextFor(b, byePlayer)).toMatchObject({
      id: 'W2-1',
      slotA: byePlayer,
      slotB: null,
    });
    b = bracket.advance(b, 'W1-2', byId(b)['W1-2'].slotA);
    expect(bracket.nextFor(b, byePlayer).slotB).toBe(byId(b)['W1-2'].slotA);
    expect(bracket.nextFor(b, byId(b)['W1-2'].slotB)).toBeNull();
    // A withdrawn player's match isn't ready.
    expect(bracket.ready(b, [byePlayer]).map((nd) => nd.id)).toEqual(['W1-4']);
  });

  test('the plan given is left alone', () => {
    const b = bracket.plan({ format: 'single', entrantIds: ids(4), seed: 8 });
    const before = JSON.stringify(b);
    bracket.advance(b, 'W1-1', byId(b)['W1-1'].slotA);
    bracket.settle(b, [byId(b)['W1-2'].slotA]);
    expect(JSON.stringify(b)).toBe(before);
  });
});

describe('refusals, in words', () => {
  const b = bracket.plan({ format: 'single', entrantIds: ids(4), seed: 1 });

  test('a plan', () => {
    const plan = (over) => () =>
      bracket.plan({ format: 'single', entrantIds: ids(4), seed: 1, ...over });
    expect(plan({ format: 'swiss' })).toThrow('A tournament is single or double elimination.');
    expect(plan({ entrantIds: ['a'] })).toThrow('A tournament has from 2 to 64 entrants.');
    expect(plan({ entrantIds: ids(65) })).toThrow('A tournament has from 2 to 64 entrants.');
    expect(plan({ entrantIds: ['a', 'a'] })).toThrow('A player is entered once.');
    expect(plan({ entrantIds: ['a', BYE] })).toThrow('Each entrant is a player’s id.');
    expect(plan({ seed: -1 })).toThrow('A draw’s seed is a whole number from 0 to 4294967295.');
    expect(plan({ seed: 1.5 })).toThrow('A draw’s seed is a whole number');
    expect(plan({ roundBonus: { finals: 6 } })).toThrow(
      'A round bonus is a whole number from 0 to 5.'
    );
  });

  test('a result', () => {
    expect(() => bracket.advance(b, 'W9-1', 'p01')).toThrow(
      'There is no match W9-1 in this bracket.'
    );
    expect(() => bracket.advance(b, 'W2-1', 'p01')).toThrow(
      'Match W2-1 doesn’t have both its players yet.'
    );
    expect(() => bracket.advance(b, 'W1-1', 'nobody')).toThrow(
      'The winner of match W1-1 is one of its two players.'
    );
    const after = bracket.advance(b, 'W1-1', byId(b)['W1-1'].slotA);
    expect(() => bracket.advance(after, 'W1-1', byId(b)['W1-1'].slotA)).toThrow(
      'Match W1-1 is decided already.'
    );
  });
});

describe('taking a result back (TO8; P-503)', () => {
  const json = (b) => JSON.stringify(b);

  test('undone and decided the other way, as if it had gone that way at first', () => {
    const b = bracket.plan({ format: 'single', entrantIds: ids(4), seed: 3 });
    const w11 = byId(b)['W1-1'];
    const first = bracket.advance(b, 'W1-1', w11.slotA);
    const back = bracket.retract(first, 'W1-1');
    expect(byId(back)['W1-1']).toMatchObject({ done: false, winnerId: null, loserId: null });
    expect(byId(back)['W2-1'].slotA).toBeNull();
    expect(json(back)).toBe(json(b));
    expect(json(bracket.advance(back, 'W1-1', w11.slotB))).toBe(
      json(bracket.advance(b, 'W1-1', w11.slotB))
    );
    expect(json(first)).toBe(json(bracket.advance(b, 'W1-1', w11.slotA))); // left alone
  });

  test('the walkovers that followed are undone too, through the losers’ side', () => {
    // Three in double elimination: the real match's loser drops against a bye,
    // walked over at once into losers' round 2.
    const b = bracket.plan({ format: 'double', entrantIds: ids(3), seed: 5 });
    const real = bracket.ready(b)[0];
    const decided = bracket.advance(b, real.id, real.slotA);
    const l1 = byId(decided)[byId(decided)[real.id].nextLose.node];
    expect(l1).toMatchObject({ done: true, walkover: true, winnerId: real.slotB });
    const back = bracket.retract(decided, real.id);
    expect(json(back)).toBe(json(b));
    expect(json(bracket.advance(back, real.id, real.slotB))).toBe(
      json(bracket.advance(b, real.id, real.slotB))
    );
  });

  test('the grand final, with and without its reset', () => {
    const b = bracket.plan({ format: 'double', entrantIds: ids(2), seed: 1 });
    const w = byId(b)['W1-1'];
    const atGF = bracket.advance(b, 'W1-1', w.slotA);
    const gf = byId(atGF).GF;
    const reset = bracket.advance(atGF, 'GF', gf.slotB);
    expect(byId(reset).GF2).toMatchObject({ slotA: gf.slotA, slotB: gf.slotB, done: false });
    expect(json(bracket.retract(reset, 'GF'))).toBe(json(atGF));
    const over = bracket.advance(atGF, 'GF', gf.slotA);
    expect(bracket.isDone(over)).toBe(true);
    const back = bracket.retract(over, 'GF');
    expect(bracket.isDone(back)).toBe(false);
    expect(json(back)).toBe(json(atGF));
  });

  test('a match its players were sent to that has started stops it, named', () => {
    const b = bracket.plan({ format: 'single', entrantIds: ids(4), seed: 3 });
    let next = bracket.advance(b, 'W1-1', byId(b)['W1-1'].slotA);
    next = bracket.advance(next, 'W1-2', byId(next)['W1-2'].slotA);
    const live = JSON.parse(json(next));
    byId(live)['W2-1'].matchId = 'm1';
    let caught;
    try {
      bracket.retract(live, 'W1-1');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(RangeError);
    expect(caught.message).toBe('Match W2-1 has started: void it first.');
    expect(caught.node).toBe('W2-1');
    const final = bracket.advance(next, 'W2-1', byId(next)['W2-1'].slotA);
    expect(() => bracket.retract(final, 'W1-2')).toThrow('Match W2-1 has started');
    // The final itself, with nothing after it, can be taken back.
    expect(json(bracket.retract(final, 'W2-1'))).toBe(json(next));
  });

  test('refusals: no match, or no result to take back', () => {
    const b = bracket.plan({ format: 'double', entrantIds: ids(3), seed: 5 });
    expect(() => bracket.retract(b, 'W9-1')).toThrow('There is no match W9-1 in this bracket.');
    expect(() => bracket.retract(b, 'W2-1')).toThrow('Match W2-1 has no result to take back.');
    const bye = b.nodes.find((nd) => nd.walkover);
    expect(() => bracket.retract(b, bye.id)).toThrow(`Match ${bye.id} has no result to take back.`);
  });

  test('the page’s copy takes back the same', () => {
    const page = pageCopy();
    const b = bracket.plan({ format: 'double', entrantIds: ids(6), seed: 9 });
    const nd = bracket.ready(b)[0];
    const decided = bracket.advance(b, nd.id, nd.slotA);
    expect(json(page.retract(decided, nd.id))).toBe(json(bracket.retract(decided, nd.id)));
  });
});
