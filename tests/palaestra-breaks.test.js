'use strict';

/**
 * Who breaks (planning/the-palaestra-design.md §6.1, §0 MA2, MA3, D2; P-301 /
 * #1014): breaks.js, pure, in both its copies (the server's, required, and
 * the page's, read as a browser would after config.js). Who breaks each rack
 * under `alternate` and `winner`, from either first breaker, a rack whose
 * breaker was recorded as someone else's (the next rack follows from who
 * really broke), a match that doesn't say who broke first, an unknown break
 * format, and the two copies' being the same bytes.
 *
 * Run: cd tests && npx jest palaestra-breaks --verbose
 */

const fs = require('fs');
const path = require('path');

const SERVED = path.join(__dirname, '../public/apps/palaestra/js');
const SERVER = path.join(__dirname, '../functions/palaestra');

// The page's copy, loaded as the page loads it: config.js, then breaks.js, on a window.
function pageCopy() {
  const window = {};
  for (const file of ['config.js', 'breaks.js']) {
    new Function('window', fs.readFileSync(path.join(SERVED, file), 'utf8'))(window);
  }
  return window.Palaestra.breaks;
}

test('breaks.js is identical, byte for byte, in the page and on the server', () => {
  expect(fs.readFileSync(path.join(SERVER, 'breaks.js'), 'utf8')).toBe(
    fs.readFileSync(path.join(SERVED, 'breaks.js'), 'utf8')
  );
});

test('the page loads breaks.js after config.js', () => {
  const html = fs.readFileSync(path.join(SERVED, '../index.html'), 'utf8');
  const order = ['config.js', 'breaks.js', 'matches.js'].map((f) => html.indexOf(`/js/${f}`));
  expect(order.every((i) => i > 0)).toBe(true);
  expect([...order].sort((x, y) => x - y)).toEqual(order);
});

describe.each([
  ['the server’s copy', () => require('../functions/palaestra/breaks')],
  ['the page’s copy', pageCopy],
])('%s', (_name, load) => {
  const { breakers, next, formatOf, FORMATS } = load();
  const match = (firstBreak, breakFormat) => ({
    playerIds: ['ann', 'bob'],
    firstBreak,
    breakFormat,
  });
  const wins = (...ids) => ids.map((winnerId) => ({ winnerId }));

  test('the formats are the league settings’ formats', () => {
    expect([...FORMATS]).toEqual(['alternate', 'winner']);
    expect(formatOf('winner')).toBe('winner');
    expect(formatOf('alternate')).toBe('alternate');
    for (const unknown of ['', 'loser', undefined, null, 3])
      expect(formatOf(unknown)).toBe('alternate');
  });

  test('the first rack is broken by the first breaker, under either format', () => {
    for (const format of ['alternate', 'winner']) {
      expect(next(match('ann', format), [])).toBe('ann');
      expect(next(match('bob', format), [])).toBe('bob');
      expect(breakers(match('bob', format), [])).toEqual([]);
    }
  });

  test('alternate: the players take turns, whoever wins', () => {
    const m = match('ann', 'alternate');
    const games = wins('ann', 'ann', 'bob', 'ann', 'ann');
    expect(breakers(m, games)).toEqual(['ann', 'bob', 'ann', 'bob', 'ann']);
    expect(next(m, games)).toBe('bob');
    const b = match('bob', 'alternate');
    expect(breakers(b, games)).toEqual(['bob', 'ann', 'bob', 'ann', 'bob']);
    expect(next(b, games)).toBe('ann');
  });

  test('winner: whoever won the last rack breaks the next', () => {
    const m = match('ann', 'winner');
    const games = wins('bob', 'bob', 'ann', 'bob');
    expect(breakers(m, games)).toEqual(['ann', 'bob', 'bob', 'ann']);
    expect(next(m, games)).toBe('bob');
    const b = match('bob', 'winner');
    expect(breakers(b, games)).toEqual(['bob', 'bob', 'bob', 'ann']);
    expect(next(b, games)).toBe('bob');
  });

  test('a match with no break format is alternate; an unknown one too', () => {
    const games = wins('ann', 'ann');
    expect(breakers(match('ann', undefined), games)).toEqual(['ann', 'bob']);
    expect(breakers(match('ann', 'loser'), games)).toEqual(['ann', 'bob']);
  });

  test('a recorded breaker wins over the worked-out one, and the next rack follows from it', () => {
    // Alternate: rack 2 should be Bob's, but Ann broke it again; rack 3 is Bob's.
    const alt = match('ann', 'alternate');
    const games = [{ winnerId: 'ann' }, { winnerId: 'bob', brokeId: 'ann' }, { winnerId: 'ann' }];
    expect(breakers(alt, games)).toEqual(['ann', 'ann', 'bob']);
    expect(next(alt, games)).toBe('ann');
    // Winner: rack 2 is Ann's (she won rack 1), but Bob broke it; rack 3 is its winner's.
    const win = match('ann', 'winner');
    const other = [{ winnerId: 'ann' }, { winnerId: 'bob', brokeId: 'bob' }, { winnerId: 'ann' }];
    expect(breakers(win, other)).toEqual(['ann', 'bob', 'bob']);
    expect(next(win, other)).toBe('ann');
    // A breaker that isn't one of the two is ignored.
    expect(breakers(alt, [{ winnerId: 'ann', brokeId: 'cy' }])).toEqual(['ann']);
  });

  test('a game with no valid winner falls back to taking turns, even under winner', () => {
    const m = match('ann', 'winner');
    expect(breakers(m, [{}, { winnerId: 'cy' }, { winnerId: 'bob' }])).toEqual([
      'ann',
      'bob',
      'ann',
    ]);
    expect(breakers(m, [null, undefined])).toEqual(['ann', 'bob']);
    expect(next(m, undefined)).toBe('ann');
  });

  test('a match that doesn’t say who broke first has no breakers', () => {
    for (const m of [
      match(null, 'alternate'),
      match(undefined, 'alternate'),
      match('cy', 'alternate'),
      { playerIds: ['ann'], firstBreak: 'ann' },
      { playerIds: ['ann', 'ann'], firstBreak: 'ann' },
      {},
      null,
    ]) {
      expect(breakers(m, wins('ann'))).toBeNull();
      expect(next(m, wins('ann'))).toBeNull();
    }
  });
});
