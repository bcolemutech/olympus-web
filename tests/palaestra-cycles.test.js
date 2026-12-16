'use strict';

/**
 * Cycles (planning/the-palaestra-design.md §7.1, §7.2, §0 CY1, CY6, D7, D8;
 * P-401 / #1028): cycles.js, pure, in both its copies (the server's,
 * required, and the page's, read as a browser would after config.js). A
 * pairing's owed and state at each boundary; behind counts among current
 * players only; the threshold met and not; advancing by more than one cycle;
 * never past the limit, nor for an archived league; the progress and the
 * refusals in words; and the two copies' being the same bytes.
 *
 * Run: cd tests && npx jest palaestra-cycles --verbose
 */

const fs = require('fs');
const path = require('path');

const SERVED = path.join(__dirname, '../public/apps/palaestra/js');
const SERVER = path.join(__dirname, '../functions/palaestra');
const server = require('../functions/palaestra/cycles');

function pageCopy() {
  const window = {};
  for (const file of ['config.js', 'cycles.js']) {
    new Function('window', fs.readFileSync(path.join(SERVED, file), 'utf8'))(window);
  }
  return window.Palaestra.cycles;
}

test('cycles.js is identical, byte for byte, in the page and on the server', () => {
  expect(fs.readFileSync(path.join(SERVER, 'cycles.js'), 'utf8')).toBe(
    fs.readFileSync(path.join(SERVED, 'cycles.js'), 'utf8')
  );
});

test('the page loads cycles.js after config.js and before the screens that use it', () => {
  const html = fs.readFileSync(path.join(SERVED, '../index.html'), 'utf8');
  const order = ['config.js', 'cycles.js', 'home.js', 'matches.js', 'league.js'].map((f) =>
    html.indexOf(`/js/${f}`)
  );
  expect(order.every((i) => i > 0)).toBe(true);
  expect([...order].sort((x, y) => x - y)).toEqual(order);
});

const league = (over = {}) => ({
  status: 'active',
  currentCycle: 3,
  playerIds: ['a', 'b', 'c', 'd'],
  settings: { advanceThreshold: 0.75, cycleLimit: null },
  ...over,
});
const pairing = (a, b, played) => ({ a, b, played });

// Every pair of the players given, each played `n` times (or as `over` says).
function allPairs(ids, n, over = {}) {
  const out = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const key = ids[i] + ids[j];
      out.push(pairing(ids[i], ids[j], key in over ? over[key] : n));
    }
  }
  return out;
}

describe.each([
  ['server', () => server],
  ['page', pageCopy],
])('the %s copy', (_, load) => {
  const cycles = load();

  test('owed and state at each boundary (D7)', () => {
    const l = league(); // cycle 3
    const at = (played) => cycles.state(pairing('a', 'b', played), l);
    expect(cycles.owed(pairing('a', 'b', 0), l)).toBe(3);
    expect(at(0)).toBe('overdue');
    expect(at(1)).toBe('overdue');
    expect(at(2)).toBe('due');
    expect(at(3)).toBe('ahead');
    expect(at(4)).toBe('done');
    expect(at(5)).toBe('done');
    expect(cycles.playable(pairing('a', 'b', 3), l)).toBe(true);
    expect(cycles.playable(pairing('a', 'b', 4), l)).toBe(false);
  });

  test('a league that says nothing is in cycle 1, with no limit', () => {
    expect(cycles.cycleOf({})).toBe(1);
    expect(cycles.limitOf({})).toBe(null);
    expect(cycles.state(pairing('a', 'b', 0), {})).toBe('due');
    expect(cycles.state(pairing('a', 'b', 1), {})).toBe('ahead');
  });

  test('at the cycle limit nothing plays past it (CY6)', () => {
    const l = league({ currentCycle: 3, settings: { cycleLimit: 3, advanceThreshold: 0.75 } });
    expect(cycles.state(pairing('a', 'b', 2), l)).toBe('due');
    expect(cycles.state(pairing('a', 'b', 3), l)).toBe('done');
    // A cycle before the limit, one ahead stops at the limit too.
    const before = { ...l, currentCycle: 2 };
    expect(cycles.state(pairing('a', 'b', 2), before)).toBe('ahead');
    expect(cycles.state(pairing('a', 'b', 3), before)).toBe('done');
    expect(cycles.refusal(pairing('a', 'b', 3), before, ['Ann', 'Bob'])).toBe(
      'Ann and Bob have played all 3 cycles of the league.'
    );
  });

  test('a pairing a cycle ahead already is refused, in words', () => {
    const l = league();
    expect(cycles.refusal(pairing('a', 'b', 3), l, ['Ann', 'Bob'])).toBe('');
    expect(cycles.refusal(pairing('a', 'b', 4), l, ['Ann', 'Bob'])).toBe(
      'Ann and Bob have played a cycle ahead already: they can play again once the league reaches cycle 4.'
    );
  });

  test('behind counts overdue pairings among current players only (CY1)', () => {
    const l = league({ playerIds: ['a', 'b', 'c'] }); // d has left
    const pairings = [
      pairing('a', 'b', 0), // overdue for both
      pairing('a', 'c', 1), // overdue for both
      pairing('b', 'c', 2), // due
      pairing('a', 'd', 0), // d is gone: counts for nobody
    ];
    expect(cycles.behind(l, pairings)).toEqual({ a: 2, b: 1, c: 1 });
  });

  test('the threshold met and not, among current players', () => {
    // Cycle 1, 4 players: 6 pairings, 75% is 5 (4.5 rounded up).
    const l = league({ currentCycle: 1 });
    expect(cycles.advanceTo(l, allPairs(['a', 'b', 'c', 'd'], 1, { cd: 0, bd: 0 }))).toBe(1);
    expect(cycles.advanceTo(l, allPairs(['a', 'b', 'c', 'd'], 1, { cd: 0 }))).toBe(2);
    // 3 of 4 at exactly 75% is enough, without float dust.
    const three = league({ currentCycle: 1, playerIds: ['a', 'b', 'c'] });
    const p = [pairing('a', 'b', 1), pairing('a', 'c', 1), pairing('b', 'c', 0)];
    expect(cycles.advanceTo(three, p)).toBe(1); // 2 of 3 is 67%
    // A departed player's unplayed pairings don't hold it back.
    const gone = league({ currentCycle: 1, playerIds: ['a', 'b'] });
    expect(cycles.advanceTo(gone, [pairing('a', 'b', 1), pairing('a', 'c', 0)])).toBe(2);
  });

  test('a league moves on more than once when pairings were played ahead (D8)', () => {
    const l = league({ currentCycle: 1, playerIds: ['a', 'b', 'c'] });
    const p = [pairing('a', 'b', 3), pairing('a', 'c', 2), pairing('b', 'c', 2)];
    // 100% settled for cycles 1 and 2; for 3, 1 of 3.
    expect(cycles.advanceTo({ ...l, settings: { advanceThreshold: 1 } }, p)).toBe(3);
  });

  test('never past the limit, never back, never for an archived league or no pairings', () => {
    const p = allPairs(['a', 'b', 'c', 'd'], 9);
    expect(
      cycles.advanceTo(
        league({ currentCycle: 1, settings: { cycleLimit: 4, advanceThreshold: 0.75 } }),
        p
      )
    ).toBe(4);
    expect(cycles.advanceTo(league({ currentCycle: 5 }), allPairs(['a', 'b', 'c', 'd'], 0))).toBe(
      5
    );
    expect(cycles.advanceTo(league({ currentCycle: 1, status: 'archived' }), p)).toBe(1);
    expect(cycles.advanceTo(league({ currentCycle: 1, playerIds: ['a'] }), [])).toBe(1);
  });

  test('progress: the cycle, the share and what it takes, and every cycle played', () => {
    const l = league({ currentCycle: 2 });
    const p = allPairs(['a', 'b', 'c', 'd'], 2, { ab: 1, cd: 1, ac: 1 });
    expect(cycles.progress(l, p)).toEqual({
      cycle: 2,
      settled: 3,
      total: 6,
      share: 0.5,
      threshold: 0.75,
      needed: 5,
      limit: null,
      complete: false,
    });
    const last = league({ currentCycle: 2, settings: { cycleLimit: 2, advanceThreshold: 0.75 } });
    expect(cycles.progress(last, allPairs(['a', 'b', 'c', 'd'], 2)).complete).toBe(true);
    expect(cycles.progress(last, p).complete).toBe(false);
  });
});
