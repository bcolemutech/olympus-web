'use strict';

/**
 * A league's matches on the page (planning/the-palaestra-design.md §6.2,
 * §6.3, §13.1, §13.2; P-205 / #962) in headless Chrome, on the real page and
 * scripts with Firebase stubbed by a small in-memory Firestore and the four
 * match callables: the Matches tab lists a league's matches, newest first; a
 * player sets up a match against an opponent and sees the race and its odds
 * before starting it; the result goes in with two steppers held to the race,
 * and a score that doesn't fit the race is refused on the page with why; a
 * player voids their live match; an admin edits a final score and voids a
 * match; a member who isn't playing
 * sees a live match without the steppers. On a phone the screens don't
 * scroll sideways and their controls are 48 px.
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest palaestra-matches-page --verbose
 */

const { serveFixtures } = require('./helpers/fixture-server');

let chromium = null;
let devices = {};
try {
  ({ chromium, devices } = require('playwright'));
} catch {
  chromium = null;
}

jest.setTimeout(120000);

let browser = null;
let server = null;
let origin = '';

beforeAll(async () => {
  if (!chromium) return;
  try {
    browser = await chromium.launch();
  } catch {
    browser = null;
    return;
  }
  ({ server, origin } = await serveFixtures());
});

afterAll(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

const PHONE = devices['iPhone 13'] || { viewport: { width: 390, height: 844 }, hasTouch: true };
const DESKTOP = { viewport: { width: 1280, height: 900 } };
const PLAYER = { apps: ['palaestra'] };
const APP_ADMIN = { apps: ['palaestra'], roles: { palaestra: 'admin' } };

const player = (name, over = {}) => ({
  name,
  nickname: null,
  uid: null,
  seedRating: 400,
  displayRating: 400,
  provisional: false,
  games: 30,
  leagueIds: ['tue'],
  ...over,
});
const PLAYERS = {
  p1: player('Ann Lee', { uid: 'u-ann', displayRating: 455.2, leagueIds: ['tue', 'win'] }),
  p2: player('Bob Marsh', { uid: 'u-bob', displayRating: 650, leagueIds: ['tue', 'win'] }),
  p3: player('Cy Young', { uid: 'u-cy', displayRating: 310 }),
  p9: player('Old Timer', { displayRating: 500, leagueIds: [] }),
};
const DEFAULTS = {
  raceBase: 4,
  raceShort: 3,
  raceShortAtOrBelow: 449,
  raceMin: 2,
  raceMax: 6,
  breakFormat: 'alternate',
  advanceThreshold: 0.75,
  overdueThreshold: 2,
  cycleLimit: null,
};
const LEAGUES = {
  tue: {
    name: 'Tuesday 8-ball',
    status: 'active',
    admins: ['lea'],
    playerIds: ['p1', 'p2', 'p3'],
    memberUids: ['u-ann', 'u-bob', 'u-cy'],
    settings: DEFAULTS,
    currentCycle: 1,
  },
  win: {
    name: 'Winner breaks',
    status: 'active',
    admins: ['lea'],
    playerIds: ['p1', 'p2'],
    memberUids: ['u-ann', 'u-bob'],
    settings: { ...DEFAULTS, breakFormat: 'winner' },
    currentCycle: 1,
  },
  old: {
    name: 'Old league',
    status: 'archived',
    admins: ['lea'],
    playerIds: ['p1', 'p2'],
    memberUids: ['u-ann', 'u-bob'],
    settings: DEFAULTS,
    currentCycle: 1,
  },
};
const DAY = 86400000;
const T0 = Date.UTC(2026, 10, 3, 20);
const match = (over) => ({
  leagueId: 'tue',
  tournamentId: null,
  round: null,
  status: 'final',
  gameType: 8,
  winnerId: null,
  startedBy: 'u-ann',
  recordedBy: null,
  finalAt: null,
  ...over,
});
const MATCHES = {
  // Ann beat Cy 4–1 a week ago; Old Timer, gone from the league, lost to Ann.
  m1: match({
    playerIds: ['p1', 'p3'],
    race: {
      p1: 4,
      p3: 2,
      base: 4,
      roundBonus: 0,
      ratings: { p1: 455.2, p3: 310 },
      oddsWeaker: 0.404,
    },
    score: { p1: 4, p3: 1 },
    winnerId: 'p1',
    startedAt: T0,
    finalAt: T0 + 3600000,
  }),
  m0: match({
    playerIds: ['p9', 'p1'],
    race: {
      p9: 4,
      p1: 4,
      base: 4,
      roundBonus: 0,
      ratings: { p9: 500, p1: 455.2 },
      oddsWeaker: 0.45,
    },
    score: { p9: 2, p1: 4 },
    winnerId: 'p1',
    startedAt: T0 - DAY,
    finalAt: T0 - DAY + 3600000,
  }),
  // Bob and Cy are playing now.
  m2: match({
    status: 'live',
    gameType: 9,
    playerIds: ['p2', 'p3'],
    race: {
      p2: 6,
      p3: 2,
      base: 4,
      roundBonus: 0,
      ratings: { p2: 650, p3: 310 },
      oddsWeaker: 0.117,
    },
    score: { p2: 0, p3: 0 },
    startedBy: 'u-bob',
    startedAt: T0 + 7 * DAY,
  }),
  // Another league's.
  m3: match({
    leagueId: 'old',
    playerIds: ['p1', 'p2'],
    race: {
      p1: 2,
      p2: 6,
      base: 4,
      roundBonus: 0,
      ratings: { p1: 455.2, p2: 650 },
      oddsWeaker: 0.44,
    },
    score: { p1: 2, p2: 3 },
    winnerId: 'p1',
    startedAt: T0 - 30 * DAY,
  }),
};

// Firebase, stubbed: a signed-in user with a token's claims; collections that
// answer doc().get(), where (== and array-contains), orderBy (either way) and
// limit; and the four match callables, which change the in-memory data as the
// server would (the race from the page's own race.js, as the server's is the
// same file) and answer with a message, or fail with `callError`. Calls are
// in window.__calls and reads in window.__queries.
function stub({ uid, claims, players, leagues, matches, callError }) {
  const queries = [];
  const calls = [];
  window.__queries = queries;
  window.__calls = calls;
  const data = {
    palaestra_players: players,
    palaestra_leagues: leagues,
    palaestra_matches: matches,
  };
  window.__data = data;
  const snapshot = (docs) => ({
    size: docs.length,
    empty: docs.length === 0,
    docs,
    forEach: (fn) => docs.forEach(fn),
  });
  const passes = (row, f) =>
    f.op === '==' ? row[f.field] === f.value : (row[f.field] || []).includes(f.value);
  const makeQuery = (name, filters, order, max) => ({
    orderBy: (field, dir) => makeQuery(name, filters, { field, dir }, max),
    where: (field, op, value) => makeQuery(name, [...filters, { field, op, value }], order, max),
    limit: (n) => makeQuery(name, filters, order, n),
    get() {
      queries.push({ name, filters, order, limit: max });
      const rows = data[name] || {};
      const ids = Object.keys(rows)
        .filter((id) => filters.every((f) => passes(rows[id], f)))
        .sort((a, b) => {
          if (!order) return a < b ? -1 : 1;
          const x = rows[a][order.field];
          const y = rows[b][order.field];
          const by = typeof x === 'number' ? x - y : String(x).localeCompare(String(y));
          return order.dir === 'desc' ? -by : by;
        });
      return Promise.resolve(
        snapshot(
          ids.slice(0, max).map((id) => ({ id, data: () => JSON.parse(JSON.stringify(rows[id])) }))
        )
      );
    },
  });
  const collection = (name) => ({
    ...makeQuery(name, [], null, undefined),
    doc: (id) => ({
      get() {
        queries.push({ name, doc: id });
        const row = (data[name] || {})[id];
        return Promise.resolve({ id, exists: !!row, data: () => JSON.parse(JSON.stringify(row)) });
      },
    }),
  });

  const name = (id) => data.palaestra_players[id].name;
  const handlers = {
    palaestraStartMatch({ leagueId, playerIds, gameType, firstBreak }) {
      const [a, b] = playerIds;
      const races = window.Palaestra.race;
      const result = races.race(
        data.palaestra_players[a].displayRating,
        data.palaestra_players[b].displayRating,
        { settings: data.palaestra_leagues[leagueId].settings }
      );
      const id = 'new1';
      data.palaestra_matches[id] = {
        leagueId,
        tournamentId: null,
        round: null,
        playerIds,
        status: 'live',
        gameType,
        firstBreak: firstBreak || null,
        breakFormat: data.palaestra_leagues[leagueId].settings.breakFormat,
        race: races.forMatch(a, b, result),
        score: { [a]: 0, [b]: 0 },
        winnerId: null,
        startedBy: uid,
        startedAt: Date.now(),
        recordedBy: null,
        finalAt: null,
      };
      return {
        message: `Started ${name(a)} v ${name(b)}, ${gameType}-ball.`,
        data: { match: { id }, warning: result.warning },
      };
    },
    palaestraRecordResult({ matchId, score }) {
      const m = data.palaestra_matches[matchId];
      const winner = m.playerIds.find((id) => score[id] === m.race[id]);
      const loser = m.playerIds.find((id) => id !== winner);
      Object.assign(m, { status: 'final', score, winnerId: winner, finalAt: Date.now() });
      return {
        message: `${name(winner)} won ${score[winner]}–${score[loser]} against ${name(loser)}.`,
        data: {},
      };
    },
    palaestraEditMatch({ matchId, score }) {
      const m = data.palaestra_matches[matchId];
      m.score = score;
      m.winnerId = m.playerIds.find((id) => score[id] === m.race[id]);
      return { message: 'The score is now changed.', data: {} };
    },
    palaestraVoidMatch({ matchId, reason }) {
      const m = data.palaestra_matches[matchId];
      Object.assign(m, { status: 'void', voidReason: reason || null });
      return { message: `Voided ${name(m.playerIds[0])} v ${name(m.playerIds[1])}.`, data: {} };
    },
  };
  const httpsCallable = (callable) => (payload) => {
    calls.push({ name: callable, payload: JSON.parse(JSON.stringify(payload)) });
    if (callError) return Promise.reject(new Error(callError));
    return Promise.resolve({ data: { success: true, ...handlers[callable](payload) } });
  };
  const user = {
    uid,
    displayName: 'Tester',
    email: 'tester@example.com',
    getIdTokenResult: () => Promise.resolve({ claims }),
  };
  window.firebase = {
    auth: () => ({ onAuthStateChanged: (cb) => cb(user), signOut: () => Promise.resolve() }),
    firestore: () => ({ collection }),
    functions: () => ({ httpsCallable }),
    analytics: () => ({ logEvent() {} }),
  };
}

async function openPage({ screen = DESKTOP, uid = 'u-ann', claims = PLAYER, hash, callError }) {
  const context = await browser.newContext(screen);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/__/firebase/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' })
  );
  await page.route(`${origin}/`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>The Grand Hall</title>' })
  );
  await page.addInitScript(stub, {
    uid,
    claims,
    players: PLAYERS,
    leagues: LEAGUES,
    matches: MATCHES,
    callError,
  });
  await page.goto(`${origin}/apps/palaestra/index.html${hash || ''}`);
  return { context, page, errors };
}

const run = (name, options, fn) =>
  test(name, async () => {
    if (!browser) {
      console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
      return;
    }
    const { context, page, errors } = await openPage(options);
    try {
      await fn(page);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

const calls = (page) => page.evaluate(() => window.__calls);
const visible = (page, selector) => page.locator(selector).isVisible();
const text = (page, selector) => page.locator(selector).innerText();
async function step(page, id, dir, times = 1) {
  for (let i = 0; i < times; i++) {
    await page.locator(`.pal-side[data-player="${id}"] [data-step="${dir}"]`).click();
  }
}
const games = (page, id) => text(page, `.pal-side[data-player="${id}"] .pal-step-value`);
const TUE = '#league/tue/matches';

describe('the Matches tab', () => {
  run(
    'lists the league’s matches, newest first, with how each ended',
    { hash: TUE },
    async (page) => {
      await page.locator('#pal-matches-list .pal-match').first().waitFor();
      await expect(
        page.locator('#pal-matches-list .pal-match-title').allInnerTexts()
      ).resolves.toEqual([
        'Bob Marsh 6 : 2 Cy Young',
        'Ann Lee 4 : 2 Cy Young',
        'Old Timer 4 : 4 Ann Lee',
      ]);
      await expect(
        page.locator('#pal-matches-list .pal-match[data-id="m2"] .pal-tag').allInnerTexts()
      ).resolves.toEqual(['Live', '9-ball', 'Nov 10, 2026']);
      await expect(
        page.locator('#pal-matches-list .pal-match[data-id="m1"] .pal-tag').allInnerTexts()
      ).resolves.toEqual(['Final', '8-ball', 'Ann Lee won 4–1', 'Nov 3, 2026']);
      // The list is read by its league, newest first, at most 100.
      const read = (await page.evaluate(() => window.__queries)).find(
        (q) => q.name === 'palaestra_matches' && !q.doc
      );
      expect(read).toEqual({
        name: 'palaestra_matches',
        filters: [{ field: 'leagueId', op: '==', value: 'tue' }],
        order: { field: 'startedAt', dir: 'desc' },
        limit: 100,
      });
      await expect(visible(page, '#pal-match-new')).resolves.toBe(true);
      await expect(visible(page, '#pal-matches-empty')).resolves.toBe(false);
      // A match opens on its own address, and its back button returns.
      await page.locator('.pal-match[data-id="m1"] .pal-match-link').click();
      await page.locator('#pal-match-card').waitFor();
      expect(page.url()).toMatch(/#league\/tue\/matches\/m1$/);
      await page.locator('#pal-match-view .pal-back').click();
      await page.locator('#pal-matches-list-view:not(.hidden)').waitFor();
      expect(page.url()).toMatch(/#league\/tue\/matches$/);
    }
  );

  run('an archived league offers no New match', { hash: '#league/old/matches' }, async (page) => {
    await page.locator('#pal-matches-list .pal-match').first().waitFor();
    await expect(visible(page, '#pal-match-new')).resolves.toBe(false);
  });
});

describe('starting a match', () => {
  run(
    'a player picks an opponent, sees the race and its odds, and starts it',
    { hash: TUE },
    async (page) => {
      await page.locator('#pal-match-new').click();
      await page.locator('#pal-match-setup:not(.hidden)').waitFor();
      expect(page.url()).toMatch(/#league\/tue\/matches\/new$/);
      await expect(text(page, '.pal-setup-you')).resolves.toBe('You play as Ann Lee.');
      // No player to pick for oneself, and not oneself as an opponent.
      await expect(page.locator('#pal-setup-player').count()).resolves.toBe(0);
      await expect(page.locator('#pal-setup-opponent option').allInnerTexts()).resolves.toEqual([
        'Choose an opponent',
        'Bob Marsh',
        'Cy Young',
      ]);
      await expect(page.locator('#pal-match-setup [type=submit]').isDisabled()).resolves.toBe(true);

      await page.locator('#pal-setup-opponent').selectOption('p2');
      await expect(text(page, '#pal-setup-race .pal-race-line')).resolves.toBe(
        'Bob Marsh 6 : 2 Ann Lee'
      );
      await expect(text(page, '#pal-setup-race .pal-hint')).resolves.toBe(
        'Ann Lee (Barracuda, 455) races to 2; Bob Marsh (Megalodon, 650) to 6.'
      );
      await expect(text(page, '#pal-setup-race .pal-race-odds')).resolves.toBe(
        'Ann Lee’s chance: 43.9%.'
      );
      await expect(visible(page, '#pal-setup-race .pal-warn')).resolves.toBe(false);

      await page.locator('#pal-match-setup input[name="pal-setup-game"][value="9"]').check();
      await page.locator('#pal-match-setup input[name="pal-setup-break"][value="p2"]').check();
      await page.locator('#pal-match-setup [type=submit]').click();
      await page.locator('#pal-match-card').waitFor();
      expect(page.url()).toMatch(/#league\/tue\/matches\/new1$/);
      expect(await calls(page)).toEqual([
        {
          name: 'palaestraStartMatch',
          payload: { leagueId: 'tue', playerIds: ['p1', 'p2'], gameType: 9, firstBreak: 'p2' },
        },
      ]);
      await expect(text(page, '#pal-match-status')).resolves.toBe(
        'Started Ann Lee v Bob Marsh, 9-ball.'
      );
      await expect(text(page, '#pal-match-card .pal-race-line')).resolves.toBe(
        'Bob Marsh 6 : 2 Ann Lee'
      );
      await expect(text(page, '#pal-match-card > .pal-hint:not(.pal-match-breaks)')).resolves.toBe(
        'Ann Lee’s chance 43.9%, locked when the match started.'
      );
      await expect(text(page, '.pal-match-breaks')).resolves.toBe(
        'Bob Marsh broke first; after that, they take turns.'
      );
      // Pips toward each target, none won yet, and steppers for the result.
      await expect(page.locator('.pal-side[data-player="p2"] .pal-pip').count()).resolves.toBe(6);
      await expect(page.locator('.pal-side[data-player="p1"] .pal-pip').count()).resolves.toBe(2);
      await expect(page.locator('.pal-pip-won').count()).resolves.toBe(0);
      await expect(games(page, 'p1')).resolves.toBe('0');
    }
  );

  run(
    'a long gap warns before the match starts, and an admin picks both players',
    { uid: 'lea', claims: APP_ADMIN, hash: `${TUE}/new` },
    async (page) => {
      await page.locator('#pal-setup-player').waitFor();
      await page.locator('#pal-setup-player').selectOption('p2');
      await page.locator('#pal-setup-opponent').selectOption('p3');
      await expect(text(page, '#pal-setup-race .pal-race-line')).resolves.toBe(
        'Bob Marsh 6 : 2 Cy Young'
      );
      await expect(text(page, '#pal-setup-race .pal-race-odds')).resolves.toBe(
        'Cy Young’s chance: 11.7%.'
      );
      await expect(text(page, '#pal-setup-race .pal-warn')).resolves.toMatch(/^⚠ Under 35%/);
      // Changing the player keeps the opponent, unless it's the player now.
      await page.locator('#pal-setup-player').selectOption('p3');
      await expect(page.locator('#pal-setup-opponent').inputValue()).resolves.toBe('');
    }
  );

  run(
    'a refusal from the server is said on the setup, which stays',
    { hash: `${TUE}/new`, callError: 'Ann Lee and Bob Marsh have a match going already.' },
    async (page) => {
      await page.locator('#pal-setup-opponent').selectOption('p2');
      await page.locator('#pal-match-setup input[name="pal-setup-break"][value="p1"]').check();
      await page.locator('#pal-match-setup [type=submit]').click();
      await page.locator('#pal-setup-error:not(.hidden)').waitFor();
      await expect(text(page, '#pal-setup-error')).resolves.toBe(
        'Ann Lee and Bob Marsh have a match going already.'
      );
      await expect(visible(page, '#pal-match-setup')).resolves.toBe(true);
      await expect(page.locator('#pal-match-setup [type=submit]').isDisabled()).resolves.toBe(
        false
      );
    }
  );
});

describe('who breaks first (P-301)', () => {
  const submit = '#pal-match-setup [type=submit]';
  const breakers = (page) => page.locator('input[name="pal-setup-break"]');

  run(
    'Start waits until both players and who breaks are picked',
    { hash: `${TUE}/new` },
    async (page) => {
      // No opponent yet: no choice of who breaks, a hint instead.
      await expect(breakers(page).count()).resolves.toBe(0);
      await expect(text(page, '#pal-setup-breaks')).resolves.toMatch(/Choose both players/);
      await page.locator('#pal-setup-opponent').selectOption('p2');
      await expect(page.locator('#pal-setup-breaks label').allInnerTexts()).resolves.toEqual([
        'Ann Lee',
        'Bob Marsh',
      ]);
      // Nobody is picked for them, and Start waits.
      await expect(page.locator('input[name="pal-setup-break"]:checked').count()).resolves.toBe(0);
      await expect(page.locator(submit).isDisabled()).resolves.toBe(true);
      await breakers(page).nth(1).check();
      await expect(page.locator(submit).isDisabled()).resolves.toBe(false);

      // Another opponent keeps the choice only if it is still one of the two.
      await page.locator('#pal-setup-opponent').selectOption('p3');
      await expect(page.locator('#pal-setup-breaks label').allInnerTexts()).resolves.toEqual([
        'Ann Lee',
        'Cy Young',
      ]);
      await expect(page.locator('input[name="pal-setup-break"]:checked').count()).resolves.toBe(0);
      await expect(page.locator(submit).isDisabled()).resolves.toBe(true);
      await breakers(page).nth(0).check();
      await page.locator('#pal-setup-opponent').selectOption('p2');
      await expect(
        page.locator('input[name="pal-setup-break"]:checked').inputValue()
      ).resolves.toBe('p1');
      await expect(page.locator(submit).isDisabled()).resolves.toBe(false);
      expect(await calls(page)).toEqual([]);
    }
  );

  run(
    'the coin says heads or tails in words and records nothing',
    { hash: `${TUE}/new` },
    async (page) => {
      await expect(text(page, '#pal-setup-coin')).resolves.toMatch(/Nothing is kept/);
      for (const [bit, word, face] of [
        [1, 'Heads', 'H'],
        [0, 'Tails', 'T'],
      ]) {
        await page.evaluate((b) => {
          window.crypto.getRandomValues = (array) => {
            array[0] = b;
            return array;
          };
        }, bit);
        await page.locator('#pal-setup-flip').click();
        await expect(text(page, '#pal-setup-coin')).resolves.toBe(word);
        await expect(text(page, '.pal-coin')).resolves.toBe(face);
      }
      // A flip is a click on a button that is not the form's: nothing starts or is sent.
      expect(await calls(page)).toEqual([]);
      expect(page.url()).toMatch(/#league\/tue\/matches\/new$/);
      await expect(page.locator('#pal-setup-error.hidden').count()).resolves.toBe(1);
    }
  );

  run(
    'a league that gives the break to the winner says so on the match',
    { hash: '#league/win/matches/new' },
    async (page) => {
      await page.locator('#pal-setup-opponent').selectOption('p2');
      await breakers(page).nth(1).check();
      await page.locator(submit).click();
      await page.locator('#pal-match-card').waitFor();
      expect(await calls(page)).toEqual([
        {
          name: 'palaestraStartMatch',
          payload: { leagueId: 'win', playerIds: ['p1', 'p2'], gameType: 8, firstBreak: 'p2' },
        },
      ]);
      await expect(text(page, '.pal-match-breaks')).resolves.toBe(
        'Bob Marsh broke first; after that, the winner of each rack breaks.'
      );
    }
  );

  run(
    'a match started without it (before P-301) says nothing about it',
    { uid: 'u-bob', hash: `${TUE}/m2` },
    async (page) => {
      await page.locator('.pal-scorer').waitFor();
      await expect(page.locator('.pal-match-breaks').count()).resolves.toBe(0);
    }
  );
});

describe('recording the result', () => {
  run(
    'a player of the match records it with the steppers, after a confirm',
    { uid: 'u-cy', hash: `${TUE}/m2` },
    async (page) => {
      await page.locator('#pal-match-card .pal-scorer').waitFor();
      // Stronger first.
      await expect(page.locator('.pal-side .pal-side-name').allInnerTexts()).resolves.toEqual([
        'Bob Marsh',
        'Cy Young',
      ]);
      await step(page, 'p2', 'up', 4);
      await step(page, 'p3', 'up', 2);
      await expect(games(page, 'p2')).resolves.toBe('4');
      await expect(games(page, 'p3')).resolves.toBe('2');
      await expect(page.locator('.pal-pip-won').count()).resolves.toBe(6);
      // At the target, + is off.
      await expect(
        page.locator('.pal-side[data-player="p3"] [data-step="up"]').isDisabled()
      ).resolves.toBe(true);
      await expect(visible(page, '#pal-score-problem')).resolves.toBe(false);
      await page.locator('[data-action="submit-score"]').click();
      await expect(text(page, '.pal-confirm .pal-hint')).resolves.toBe(
        'Record Bob Marsh 4–2 Cy Young as the final score? After this only an admin can change it.'
      );
      expect(await calls(page)).toEqual([]);
      await page.locator('.pal-confirm [data-action="confirm"]').click();
      await page.locator('#pal-match-card .pal-result').waitFor();
      expect(await calls(page)).toEqual([
        { name: 'palaestraRecordResult', payload: { matchId: 'm2', score: { p2: 4, p3: 2 } } },
      ]);
      await expect(text(page, '#pal-match-status')).resolves.toBe(
        'Cy Young won 2–4 against Bob Marsh.'
      );
      await expect(text(page, '.pal-result')).resolves.toBe('Cy Young won.');
      await expect(page.locator('#pal-match-card .pal-tag').first().innerText()).resolves.toBe(
        'Final'
      );
      // A player can't change it now, and isn't offered to.
      await expect(page.locator('.pal-scorer').count()).resolves.toBe(0);
      await expect(page.locator('[data-action="edit"]').count()).resolves.toBe(0);
      await expect(page.locator('[data-action="void"]').count()).resolves.toBe(0);
    }
  );

  run(
    'a score that doesn’t fit the race is refused on the page, with why',
    { uid: 'u-bob', hash: `${TUE}/m2` },
    async (page) => {
      await page.locator('[data-action="submit-score"]').waitFor();
      await expect(
        page.locator('[data-action="submit-score"]').getAttribute('aria-disabled')
      ).resolves.toBe('true');
      await expect(text(page, '#pal-score-problem')).resolves.toBe(
        'Nobody has won yet: Bob Marsh needs 6 and Cy Young 2.'
      );
      await step(page, 'p2', 'up', 6);
      await step(page, 'p3', 'up', 2);
      await expect(text(page, '#pal-score-problem')).resolves.toBe(
        'Only one player can reach their target: the match ends when the first does.'
      );
      // aria-disabled, not disabled: a tap still reaches it, and is answered.
      await page.locator('[data-action="submit-score"]').click({ force: true });
      await expect(visible(page, '#pal-score-problem')).resolves.toBe(true);
      await expect(page.locator('.pal-confirm').count()).resolves.toBe(0);
      expect(await calls(page)).toEqual([]);
      // − takes it back, and the score is good.
      await step(page, 'p3', 'down');
      await expect(visible(page, '#pal-score-problem')).resolves.toBe(false);
      await expect(
        page.locator('[data-action="submit-score"]').getAttribute('aria-disabled')
      ).resolves.toBe('false');
      // The confirm can be stepped back from.
      await page.locator('[data-action="submit-score"]').click();
      await page.locator('.pal-confirm button:not([data-action])').click();
      await expect(page.locator('.pal-confirm').count()).resolves.toBe(0);
      expect(await calls(page)).toEqual([]);
    }
  );

  run(
    'a member not in the match sees it being played, without the steppers',
    { uid: 'u-ann', hash: `${TUE}/m2` },
    async (page) => {
      await page.locator('#pal-match-card .pal-sides').waitFor();
      await expect(page.locator('.pal-scorer').count()).resolves.toBe(0);
      await expect(text(page, '.pal-match-body > .pal-hint')).resolves.toBe(
        'Being played. Its players record the result.'
      );
      await expect(page.locator('[data-action="void"]').count()).resolves.toBe(0);
      await expect(text(page, '#pal-match-card > .pal-hint')).resolves.toBe(
        'Cy Young’s chance 11.7%, locked when the match started.'
      );
    }
  );
});

describe('voiding a live match', () => {
  run(
    'one of its players voids it, with no admin there',
    { uid: 'u-cy', hash: `${TUE}/m2` },
    async (page) => {
      await page.locator('[data-action="void"]').click();
      await expect(text(page, '.pal-confirm > .pal-hint')).resolves.toBe(
        'Void this match? Nothing has counted yet, and the pairing can be played again.'
      );
      await page.locator('#pal-void-reason').fill('Wrong opponent');
      await page.locator('.pal-confirm [data-action="confirm"]').click();
      await page.locator('#pal-match-status:not(.hidden)').waitFor();
      expect(await calls(page)).toEqual([
        { name: 'palaestraVoidMatch', payload: { matchId: 'm2', reason: 'Wrong opponent' } },
      ]);
      await expect(page.locator('#pal-match-card .pal-tag').first().innerText()).resolves.toBe(
        'Void'
      );
    }
  );
});

describe('an admin’s edit and void', () => {
  run('edits a final score', { uid: 'lea', claims: APP_ADMIN, hash: `${TUE}/m1` }, async (page) => {
    await page.locator('#pal-match-card .pal-sides').waitFor();
    await expect(page.locator('.pal-side-score').allInnerTexts()).resolves.toEqual(['4', '1']);
    await page.locator('[data-action="edit"]').click();
    await expect(games(page, 'p1')).resolves.toBe('4');
    await expect(games(page, 'p3')).resolves.toBe('1');
    await step(page, 'p3', 'down');
    await page.locator('[data-action="submit-score"]').click();
    await page.locator('#pal-match-status:not(.hidden)').waitFor();
    expect(await calls(page)).toEqual([
      { name: 'palaestraEditMatch', payload: { matchId: 'm1', score: { p1: 4, p3: 0 } } },
    ]);
    await expect(page.locator('.pal-side-score').allInnerTexts()).resolves.toEqual(['4', '0']);
  });

  run(
    'voids a live match, with a reason',
    { uid: 'lea', claims: APP_ADMIN, hash: `${TUE}/m2` },
    async (page) => {
      await page.locator('[data-action="void"]').click();
      await expect(text(page, '.pal-confirm > .pal-hint')).resolves.toBe(
        'Void this match? Nothing has counted yet, and the pairing can be played again.'
      );
      await page.locator('#pal-void-reason').fill('  Started by mistake ');
      await page.locator('.pal-confirm [data-action="confirm"]').click();
      await page.locator('#pal-match-status:not(.hidden)').waitFor();
      expect(await calls(page)).toEqual([
        { name: 'palaestraVoidMatch', payload: { matchId: 'm2', reason: 'Started by mistake' } },
      ]);
      await expect(page.locator('#pal-match-card .pal-tag').first().innerText()).resolves.toBe(
        'Void'
      );
      await expect(text(page, '.pal-match-body > .pal-hint')).resolves.toBe(
        'Voided: Started by mistake'
      );
      await expect(page.locator('[data-action="void"]').count()).resolves.toBe(0);
    }
  );
});

describe('on a phone (§13.1)', () => {
  const measure = (page) =>
    page.evaluate(() => ({
      wide: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      heights: [...document.querySelectorAll('.pal-btn, .pal-input, .pal-check, .pal-match-link')]
        .filter((n) => n.offsetParent !== null)
        .map((n) => n.getBoundingClientRect().height),
    }));

  run(
    'the setup and the scorer don’t scroll sideways, and their controls are 48 px',
    { screen: PHONE, uid: 'u-bob', hash: TUE },
    async (page) => {
      await page.locator('#pal-matches-list .pal-match').first().waitFor();
      let sizes = await measure(page);
      expect(sizes.wide).toBe(false);
      sizes.heights.forEach((h) => expect(h).toBeGreaterThanOrEqual(47.5));

      await page.locator('#pal-match-new').click();
      await page.locator('#pal-setup-opponent').selectOption('p3');
      sizes = await measure(page);
      expect(sizes.wide).toBe(false);
      expect(sizes.heights.length).toBeGreaterThan(4);
      sizes.heights.forEach((h) => expect(h).toBeGreaterThanOrEqual(47.5));

      await page.evaluate(() => {
        window.location.hash = '#league/tue/matches/m2';
      });
      await page.locator('.pal-scorer').waitFor();
      sizes = await measure(page);
      expect(sizes.wide).toBe(false);
      const steppers = await page
        .locator('.pal-step')
        .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect()));
      expect(steppers).toHaveLength(4);
      steppers.forEach((box) => {
        expect(box.height).toBeGreaterThanOrEqual(47.5);
        expect(box.width).toBeGreaterThanOrEqual(47.5);
      });
      sizes.heights.forEach((h) => expect(h).toBeGreaterThanOrEqual(47.5));
    }
  );
});
