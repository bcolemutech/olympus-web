'use strict';

/**
 * What players look at (planning/the-palaestra-design.md §7.4, §13.1,
 * §13.2; P-206 / #963) in headless Chrome at phone size, on the real page and
 * scripts with Firebase stubbed by a small in-memory Firestore: the
 * Standings tab's table in rank order, with its tier badges and its folded
 * rows (games and rating under each player, opened by More), and every column
 * on a wide screen; home's league cards with rank and points, and Play next
 * with each opponent's race and chance, its Play button opening the match
 * setup with that opponent chosen; and a provisional player's profile with
 * its progress, sparkline, stats, recent matches and head-to-head. Nothing
 * scrolls sideways and the controls are 48 px.
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest palaestra-standings-page --verbose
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

const DAY = 86400000;
const NOW = Date.now();
const stats = (over = {}) => ({
  matches: 0,
  matchesWon: 0,
  breakAndRuns: 0,
  breakIns: 0,
  moneyScratches: 0,
  ...over,
});
const player = (name, over = {}) => ({
  name,
  nickname: null,
  uid: null,
  seedRating: 400,
  displayRating: 400,
  provisional: false,
  games: 40,
  gamesWon: 20,
  leagueIds: ['tue'],
  stats: stats(),
  ...over,
});
const PLAYERS = {
  p1: player('Ann Lee', {
    uid: 'u-ann',
    nickname: 'Cue Ball',
    displayRating: 455.2,
    tier: 5,
    provisional: true,
    games: 18,
    gamesWon: 10,
    leagueIds: ['tue', 'old'],
    stats: stats({ matches: 3, matchesWon: 2, breakAndRuns: 1 }),
  }),
  p2: player('Bob Marsh', { uid: 'u-bob', displayRating: 650, tier: 9 }),
  p3: player('Cy Young', { displayRating: 310, tier: 2 }),
  p4: player('Dee Wu', { displayRating: 520, tier: 6 }),
};
const SETTINGS = {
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
const league = (name, over = {}) => ({
  name,
  status: 'active',
  admins: ['lea'],
  playerIds: ['p1', 'p2', 'p3', 'p4'],
  memberUids: ['u-ann', 'u-bob'],
  settings: SETTINGS,
  currentCycle: 1,
  ...over,
});
const row = (p, over) => ({
  points: 0,
  mw: 0,
  ml: 0,
  gw: 0,
  gl: 0,
  hillLosses: 0,
  forfeitsFor: 0,
  forfeitsAgainst: 0,
  behind: 0,
  name: PLAYERS[p].name,
  tier: PLAYERS[p].tier,
  displayRating: PLAYERS[p].displayRating,
  provisional: PLAYERS[p].provisional,
  games: PLAYERS[p].games,
  ...over,
});
const match = (a, b, race, score, at, over = {}) => ({
  leagueId: 'tue',
  tournamentId: null,
  playerIds: [a, b],
  status: 'final',
  gameType: 8,
  race: { [a]: race[0], [b]: race[1], base: 4, roundBonus: 0 },
  score: { [a]: score[0], [b]: score[1] },
  winnerId: score[0] === race[0] ? a : b,
  startedAt: at,
  finalAt: at + 3600000,
  ...over,
});

const DATA = {
  palaestra_players: PLAYERS,
  'palaestra_players/p1/history': {
    old: { ratingBefore: 400, ratingAfter: 430, at: NOW - 200 * DAY }, // before the 90 days
    m1: { ratingBefore: 440, ratingAfter: 448, at: NOW - 20 * DAY },
    m2: { ratingBefore: 448, ratingAfter: 452, at: NOW - 12 * DAY },
    m3: { ratingBefore: 452, ratingAfter: 455.2, at: NOW - 5 * DAY },
  },
  palaestra_leagues: {
    tue: league('Tuesday 8-ball', { currentCycle: 3 }),
    old: league('Old league', { status: 'archived', playerIds: ['p1', 'p2'] }),
    empty: league('Fresh league', { playerIds: ['p1', 'p3'] }),
  },
  'palaestra_leagues/tue/standings': {
    p2: row('p2', { rank: 1, mw: 2, ml: 0, points: 4, gw: 12, gl: 5, behind: 1 }),
    p1: row('p1', { rank: 2, mw: 2, ml: 1, points: 5, gw: 9, gl: 7, hillLosses: 1, behind: 1 }),
    p4: row('p4', { rank: 3, mw: 1, ml: 1, points: 2, gw: 6, gl: 6 }),
    p3: row('p3', { rank: 4, mw: 0, ml: 3, points: 0, gw: 2, gl: 11 }),
  },
  'palaestra_leagues/old/standings': {
    p1: row('p1', { rank: 1, mw: 3, points: 6 }),
    p2: row('p2', { rank: 2, ml: 3 }),
  },
  'palaestra_leagues/empty/standings': {
    p1: row('p1', { rank: 1 }),
    p3: row('p3', { rank: 1 }),
  },
  // In cycle 3 (P-401): Ann and Bob one ahead, Ann and Cy due, Ann and Dee
  // overdue, Bob and Cy overdue.
  'palaestra_leagues/tue/pairings': {
    p1_p2: { a: 'p1', b: 'p2', played: 3 },
    p1_p3: { a: 'p1', b: 'p3', played: 2 },
    p1_p4: { a: 'p1', b: 'p4', played: 0 },
    p2_p3: { a: 'p2', b: 'p3', played: 1 },
  },
  'palaestra_leagues/empty/pairings': {
    p1_p3: { a: 'p1', b: 'p3', played: 0 },
  },
  palaestra_matches: {
    m1: match('p1', 'p3', [4, 2], [4, 1], NOW - 20 * DAY),
    m2: match('p2', 'p1', [6, 2], [6, 1], NOW - 12 * DAY), // Ann's hill loss
    m3: match('p1', 'p3', [4, 2], [4, 0], NOW - 5 * DAY),
    m4: match('p1', 'p2', [2, 6], [0, 0], NOW - DAY, { status: 'live', winnerId: null }),
    m5: match('p2', 'p3', [6, 2], [6, 1], NOW - 3 * DAY),
  },
};

// Firebase, stubbed: a signed-in user with a token's claims, and Firestore
// over `data` (keyed by collection path) answering doc().get(),
// doc().collection(), where (==, >= and array-contains), orderBy (either
// way) and limit. Reads are in window.__queries.
function stub({ uid, claims, data }) {
  const queries = [];
  window.__queries = queries;
  const value = (v) => (v instanceof Date ? v.getTime() : v);
  const passes = (row, f) => {
    const v = row[f.field];
    if (f.op === '==') return v === value(f.value);
    if (f.op === '>=') return v >= value(f.value);
    return (v || []).includes(f.value);
  };
  const snapshot = (docs) => ({
    size: docs.length,
    empty: docs.length === 0,
    docs,
    forEach: (fn) => docs.forEach(fn),
  });
  const makeQuery = (path, filters, order, max) => ({
    orderBy: (field, dir) => makeQuery(path, filters, { field, dir }, max),
    where: (field, op, v) => makeQuery(path, [...filters, { field, op, value: v }], order, max),
    limit: (n) => makeQuery(path, filters, order, n),
    get() {
      queries.push({ path, filters, order, limit: max });
      const rows = data[path] || {};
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
  const collection = (path) => ({
    ...makeQuery(path, [], null, undefined),
    doc: (id) => ({
      collection: (sub) => collection(`${path}/${id}/${sub}`),
      get() {
        queries.push({ path, doc: id });
        const row = (data[path] || {})[id];
        return Promise.resolve({ id, exists: !!row, data: () => JSON.parse(JSON.stringify(row)) });
      },
    }),
  });
  const user = {
    uid,
    displayName: 'Tester',
    email: 'tester@example.com',
    getIdTokenResult: () => Promise.resolve({ claims }),
  };
  window.firebase = {
    auth: () => ({ onAuthStateChanged: (cb) => cb(user), signOut: () => Promise.resolve() }),
    firestore: () => ({ collection }),
    functions: () => ({ httpsCallable: () => () => Promise.reject(new Error('Not here.')) }),
    analytics: () => ({ logEvent() {} }),
  };
}

async function openPage({ screen = PHONE, uid = 'u-ann', claims = PLAYER, hash }) {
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
  await page.addInitScript(stub, { uid, claims, data: DATA });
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

const text = (page, selector) => page.locator(selector).innerText();
const visible = (page, selector) => page.locator(selector).isVisible();
const noSideways = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const heights = (page, selector) =>
  page
    .locator(selector)
    .evaluateAll((nodes) =>
      nodes.filter((n) => n.offsetParent !== null).map((n) => n.getBoundingClientRect().height)
    );

describe('the Standings tab', () => {
  run(
    'on a phone: rank order, tier badges, games and rating folded under More',
    { hash: '#league/tue/standings' },
    async (page) => {
      await page.locator('.pal-standings').waitFor();
      await expect(text(page, '.pal-standings caption')).resolves.toBe(
        'Ranked by match wins, then points, then game win %.'
      );
      const rows = page.locator('tr.pal-standing');
      await expect(rows.evaluateAll((n) => n.map((r) => r.dataset.player))).resolves.toEqual([
        'p2',
        'p1',
        'p4',
        'p3',
      ]);
      // Rank, name and tier, wins, points, W–L; the tier read out in words.
      await expect(
        page
          .locator('tr.pal-standing[data-player="p1"] > *')
          .evaluateAll((n) => n.filter((c) => c.offsetParent !== null).map((c) => c.innerText))
      ).resolves.toEqual([
        '2',
        // Behind on a pairing, in words under the name (P-401).
        expect.stringMatching(/^5\s*Tier 5, Barracuda:\s*Ann Lee\s*⚠ 1 overdue\s*More$/),
        '2',
        '5',
        '2–1',
      ]);
      await expect(text(page, 'tr.pal-standing[data-player="p1"] .pal-sr')).resolves.toBe(
        'Tier 5, Barracuda:'
      );
      // Folded: games and rating aren't shown until More opens them.
      await expect(visible(page, 'thead .pal-fold >> nth=0')).resolves.toBe(false);
      await expect(visible(page, '#pal-standing-more-p1')).resolves.toBe(false);
      const more = page.locator('tr.pal-standing[data-player="p1"] .pal-fold-toggle');
      await expect(more.getAttribute('aria-expanded')).resolves.toBe('false');
      await more.click();
      await expect(more.getAttribute('aria-expanded')).resolves.toBe('true');
      await expect(text(page, '#pal-standing-more-p1')).resolves.toMatch(
        /Games\s+9–7 \(56%\)\s+Rating\s+455 \(provisional\)\s+Hill losses\s+1\s+Behind\s+1 overdue pairing$/
      );
      await more.click();
      await expect(visible(page, '#pal-standing-more-p1')).resolves.toBe(false);
      // The header stays at the top as the table scrolls.
      await expect(
        page
          .locator('.pal-standings thead th')
          .first()
          .evaluate((n) => getComputedStyle(n).position)
      ).resolves.toBe('sticky');
      await expect(noSideways(page)).resolves.toBe(true);
      const sizes = await heights(page, '.pal-fold-toggle, .pal-standing-link, .pal-tab');
      expect(sizes.length).toBeGreaterThan(8);
      sizes.forEach((h) => expect(h).toBeGreaterThanOrEqual(47.5));
      // A player's name opens their profile.
      await page.locator('tr.pal-standing[data-player="p4"] .pal-standing-link').click();
      await page.locator('.pal-profile-name').waitFor();
      expect(page.url()).toMatch(/#league\/tue\/players\/p4$/);
    }
  );

  run(
    'on a wide screen every column shows, and there is nothing to open',
    { screen: DESKTOP, hash: '#league/tue/standings' },
    async (page) => {
      await page.locator('.pal-standings').waitFor();
      await expect(page.locator('.pal-standings thead th').allInnerTexts()).resolves.toEqual([
        '#',
        'Player',
        'Wins',
        'Points',
        'W–L',
        'Behind',
        'Games',
        'Rating',
      ]);
      await expect(
        page.locator('tr.pal-standing[data-player="p2"] td').allInnerTexts()
      ).resolves.toEqual(['1', '2', '4', '2–0', '1', '12–5', '650']);
      await expect(visible(page, '.pal-fold-toggle >> nth=0')).resolves.toBe(false);
    }
  );

  run(
    'a league with no matches yet says how the table fills',
    { hash: '#league/empty/standings' },
    async (page) => {
      await page.locator('#pal-standings-hint:not(.hidden)').waitFor();
      await expect(text(page, '#pal-standings-hint')).resolves.toMatch(/^No matches yet/);
      await expect(page.locator('tr.pal-standing .pal-col-rank').allInnerTexts()).resolves.toEqual([
        '1',
        '1',
      ]);
    }
  );
});

describe('home', () => {
  run(
    'league cards with rank and points, and Play next with the race against each',
    { hash: '' },
    async (page) => {
      await page.locator('#pal-play-next:not(.hidden)').waitFor();
      await expect(
        page.locator('.pal-league[data-id="tue"] .pal-tag').allInnerTexts()
      ).resolves.toEqual([
        'Player',
        'Cycle 3',
        'Rank 2 of 4',
        '5 points',
        '⚠ Behind on 1 pairing',
      ]);
      await expect(
        page.locator('.pal-league[data-id="old"] .pal-tag').allInnerTexts()
      ).resolves.toEqual(['Player', 'Archived', 'Rank 1 of 2', '6 points']);
      // A league with nothing played teaches where to start (§13.1).
      await expect(text(page, '.pal-league[data-id="empty"] .pal-hint')).resolves.toBe(
        'No matches yet. Pick an opponent from Play next.'
      );
      await expect(visible(page, '.pal-league[data-id="tue"] .pal-hint')).resolves.toBe(false);

      // Tuesday's opponents: overdue, then due, then one ahead (P-401), each
      // said in words; none from the archived league.
      const tue = page.locator('.pal-next-group[data-league="tue"]');
      await expect(tue.locator('.pal-next-name').allInnerTexts()).resolves.toEqual([
        'Dee Wu',
        'Cy Young',
        'Bob Marsh',
      ]);
      await expect(tue.locator('.pal-next-head .pal-tag').allInnerTexts()).resolves.toEqual([
        '⚠ Overdue · 2 cycles',
        'Due',
        'One ahead',
      ]);
      await expect(
        tue.locator('.pal-next').evaluateAll((n) => n.map((e) => e.dataset.state))
      ).resolves.toEqual(['overdue', 'due', 'ahead']);
      await expect(page.locator('.pal-next-group[data-league="old"]').count()).resolves.toBe(0);
      await expect(tue.locator('.pal-race-line').allInnerTexts()).resolves.toEqual([
        'Dee Wu 6 : 4 Ann Lee',
        'Ann Lee 4 : 2 Cy Young',
        'Bob Marsh 6 : 2 Ann Lee',
      ]);
      await expect(tue.locator('.pal-race-odds').allInnerTexts()).resolves.toEqual([
        'Your chance: 49.1%.',
        'Cy Young’s chance: 40.4%.',
        'Your chance: 43.9%.',
      ]);
      await expect(tue.locator('.pal-next-head .pal-hint').first().innerText()).resolves.toBe(
        'Marlin, 520 · not played yet'
      );
      await expect(noSideways(page)).resolves.toBe(true);
      (await heights(page, '.pal-next-play, .pal-league .pal-link')).forEach((h) =>
        expect(h).toBeGreaterThanOrEqual(47.5)
      );

      // Play opens the setup with the opponent chosen and the race shown.
      await tue.locator('.pal-next[data-player="p2"] .pal-next-play').click();
      await page.locator('#pal-match-setup:not(.hidden)').waitFor();
      expect(page.url()).toMatch(/#league\/tue\/matches\/new\/p2$/);
      await expect(page.locator('#pal-setup-opponent').inputValue()).resolves.toBe('p2');
      await expect(text(page, '#pal-setup-race .pal-race-line')).resolves.toBe(
        'Bob Marsh 6 : 2 Ann Lee'
      );
    }
  );

  run(
    'a user with no player linked gets no Play next',
    { uid: 'u-nobody', hash: '' },
    async (page) => {
      await page.locator('#pal-leagues-empty:not(.hidden)').waitFor();
      await expect(visible(page, '#pal-play-next')).resolves.toBe(false);
    }
  );
});

describe('a player’s profile', () => {
  run(
    'a provisional player: progress, the 90-day sparkline, stats, recent matches and head-to-head',
    { uid: 'u-bob', hash: '#league/tue/players/p1' },
    async (page) => {
      await page.locator('.pal-profile-name').waitFor();
      await expect(visible(page, '#pal-members-view')).resolves.toBe(false);
      await expect(text(page, '.pal-profile-name')).resolves.toBe('Ann Lee');
      await expect(text(page, '.pal-profile-head .pal-nickname')).resolves.toBe('“Cue Ball”');
      await expect(text(page, '.pal-tier-large')).resolves.toMatch(/5\s*Barracuda/);
      await expect(text(page, '.pal-rating-big')).resolves.toBe('455');
      // Provisional in words, with its progress (§13.1).
      await expect(text(page, '.pal-provisional .pal-tag')).resolves.toBe('Provisional');
      await expect(text(page, '.pal-progress-text')).resolves.toBe(
        '18/30 games to an established rating'
      );
      await expect(
        page.locator('#pal-profile-progress').evaluate((n) => [n.value, n.max])
      ).resolves.toEqual([18, 30]);
      // The sparkline: 440 before the first match in 90 days, then each after.
      const spark = page.locator('svg.pal-sparkline');
      await expect(spark.getAttribute('aria-label')).resolves.toBe(
        'Rating over the last 90 days: from 440 to 455, over 3 matches.'
      );
      await expect(
        page
          .locator('svg.pal-sparkline polyline')
          .evaluate((n) => n.getAttribute('points').split(' ').length)
      ).resolves.toBe(4);
      await expect(text(page, '.pal-trend .pal-hint')).resolves.toBe('90 days: 440 → 455 (up 15).');
      const history = (await page.evaluate(() => window.__queries)).find(
        (q) => q.path === 'palaestra_players/p1/history'
      );
      expect(history.filters[0]).toMatchObject({ field: 'at', op: '>=' });
      expect(history.order).toEqual({ field: 'at', dir: undefined });

      await expect(
        page.locator('.pal-profile-part .pal-facts').first().innerText()
      ).resolves.toMatch(
        /Games\s+18 played, 10 won \(56%\)\s+Matches\s+3 played, 2 won \(67%\)\s+Break-and-runs\s+1/
      );
      // Recent matches in the league, finals only, newest first.
      await expect(page.locator('.pal-recent a').allInnerTexts()).resolves.toEqual([
        'Won 4–0 against Cy Young',
        'Lost 1–6 against Bob Marsh',
        'Won 4–1 against Cy Young',
      ]);
      await expect(page.locator('.pal-recent a').first().getAttribute('href')).resolves.toBe(
        '#league/tue/matches/m3'
      );
      // Head-to-head with every league opponent, played ones first.
      await expect(
        page
          .locator('.pal-h2h tbody tr')
          .evaluateAll((rows) => rows.map((r) => [...r.children].map((c) => c.innerText)))
      ).resolves.toEqual([
        ['Cy Young', '2–0', '8–1'],
        ['Bob Marsh', '0–1', '1–6'],
        ['Dee Wu', 'Not played', '–'],
      ]);
      await expect(noSideways(page)).resolves.toBe(true);
      // Back to the Players list.
      await page.locator('#pal-profile .pal-back').click();
      await page.locator('#pal-members-view:not(.hidden)').waitFor();
      expect(page.url()).toMatch(/#league\/tue\/players$/);
      // And a member's name opens their profile there.
      await page.locator('#pal-league-members .pal-player[data-id="p2"] .pal-link').click();
      await page.locator('.pal-profile-name').waitFor();
      await expect(text(page, '.pal-profile-name')).resolves.toBe('Bob Marsh');
      await expect(text(page, '#pal-profile .pal-tag-inline')).resolves.toBe('Established');
    }
  );
});
