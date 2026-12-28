'use strict';

/**
 * The Palaestra's audit log on screen (planning/the-palaestra-design.md §13.3;
 * CY7, D12; P-403 / #1030) in headless Chrome, on the real page and scripts
 * with Firebase stubbed by a small in-memory Firestore that answers the log's
 * queries (equality, `in`, a date range, newest first, a cursor): a league's
 * Audit tab filtered by action, a match's rack entries folded under one line
 * and opened, an entry's changed fields shown, who did it said in words
 * ("You", a linked player, "Claude, by the connector"); the app admin's Audit
 * screen with every entry, 50 at a time with More, and its league and date
 * filters; and who sees them. The rules and the indexes are checked against
 * the emulator in palaestra-rules.test.js.
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest palaestra-audit-page --verbose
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
const APP_ADMIN = { apps: ['palaestra'], roles: { palaestra: 'admin' }, passkey: true };
const PLAYER = { apps: ['palaestra'] };

const stat = { matches: 0, matchesWon: 0, breakAndRuns: 0, breakIns: 0, moneyScratches: 0 };
const player = (name, over = {}) => ({
  name,
  nickname: null,
  uid: null,
  seedRating: 400,
  displayRating: 400,
  provisional: true,
  games: 0,
  leagueIds: [],
  stats: stat,
  ...over,
});
const PLAYERS = {
  p1: player('Ann Lee', { uid: 'u-ann', displayRating: 455.2, games: 41, leagueIds: ['tue'] }),
  p2: player('Bob Marsh', { displayRating: 650, leagueIds: ['tue'] }),
  p3: player('Cy Young', { uid: 'u-cy', displayRating: 310, games: 12, leagueIds: ['tue'] }),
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
const LEAGUES = {
  tue: {
    name: 'Tuesday 8-ball',
    status: 'active',
    admins: ['lea', 'u-ann'],
    playerIds: ['p1', 'p2', 'p3'],
    memberUids: ['u-ann', 'u-cy'],
    settings: SETTINGS,
    currentCycle: 1,
  },
  thu: {
    name: 'Thursday 9-ball',
    status: 'active',
    admins: ['lea'],
    playerIds: [],
    memberUids: [],
    settings: SETTINGS,
    currentCycle: 1,
  },
};

// The log, newest first by `at` (milliseconds here; Firestore's timestamps in
// life). Ann's account is `u-ann`; `lea` has no player; `mcp:lea` is Claude,
// by the connector, for Lea's account.
const T0 = Date.UTC(2026, 11, 10, 12, 0, 0);
const MIN = 60000;
const DAY = 24 * 60 * MIN;
let entryNumber = 0;
const entry = (minutesAgo, over) => ({
  [`e${String(++entryNumber).padStart(3, '0')}`]: {
    actor: 'u-ann',
    action: 'match.result',
    leagueId: 'tue',
    target: { type: 'match', id: 'm1' },
    before: null,
    after: null,
    at: T0 - minutesAgo * MIN,
    ...over,
  },
});
const AUDIT = Object.assign(
  {},
  // Ann records Ann 4–1 Cy.
  entry(5, {
    before: { status: 'live', score: { p1: 0, p3: 0 }, winnerId: null },
    after: { playerIds: ['p1', 'p3'], status: 'final', score: { p1: 4, p3: 1 }, winnerId: 'p1' },
  }),
  // Claude forfeits Bob to Ann, through the connector.
  entry(30, {
    actor: 'mcp:lea',
    action: 'match.forfeit',
    target: { type: 'match', id: 'm2' },
    after: { playerIds: ['p1', 'p2'], status: 'forfeit', winnerId: 'p1', byIds: ['p2'] },
  }),
  // Three racks and an undo on match m1, in that order: the fold.
  entry(66, {
    action: 'match.game',
    after: { rack: 1, winnerId: 'p1', score: { p1: 1, p3: 0 } },
  }),
  entry(64, {
    action: 'match.game',
    after: { rack: 2, winnerId: 'p3', score: { p1: 1, p3: 1 } },
  }),
  entry(62, {
    action: 'match.undo',
    before: { rack: 2, winnerId: 'p3', flags: [] },
    after: { score: { p1: 1, p3: 0 } },
  }),
  entry(60, {
    action: 'match.game',
    after: { rack: 2, winnerId: 'p1', score: { p1: 2, p3: 0 } },
  }),
  // A league admin with no player changes the settings.
  entry(120, {
    actor: 'lea',
    action: 'league.update',
    target: { type: 'league', id: 'tue' },
    before: { name: 'Tuesday 8-ball', settings: { raceMax: 6, breakFormat: 'alternate' } },
    after: { name: 'Tuesday 8-ball', settings: { raceMax: 7, breakFormat: 'winner' } },
  }),
  // Thursday's own.
  entry(180, {
    actor: 'lea',
    action: 'league.create',
    leagueId: 'thu',
    target: { type: 'league', id: 'thu' },
    after: { name: 'Thursday 9-ball', status: 'active' },
  }),
  // Outside any league: a merge and a refit.
  entry(240, {
    actor: 'lea',
    action: 'player.merge',
    leagueId: null,
    target: { type: 'player', id: 'p1' },
    before: { name: 'Ann Lee' },
    after: { name: 'Ann Lee', merged: ['p9'] },
  }),
  entry(250, {
    actor: 'boss',
    action: 'ratings.recompute',
    leagueId: null,
    target: { type: 'ratings', id: 'all' },
    after: { players: 3, changed: 2, matches: 4, converged: true },
  })
);
// Fifty-five waivers in Thursday's, long before the rest: a second page.
for (let i = 0; i < 55; i++) {
  Object.assign(
    AUDIT,
    entry(3 * 24 * 60 + i, {
      actor: 'lea',
      action: 'pairing.waive',
      leagueId: 'thu',
      target: { type: 'pairing', id: 'p1_p2' },
      after: { played: i + 1, waived: i + 1 },
    })
  );
}

// Firebase, stubbed: a signed-in user with a token's claims, and collections
// that answer doc().get() and the queries the pages make: == , in, >=, <,
// array-contains, orderBy either way, startAfter and limit. Reads are in
// window.__queries.
function stub({ uid, claims, players, leagues, audit }) {
  const queries = [];
  window.__queries = queries;
  window.__calls = [];
  const data = { palaestra_players: players, palaestra_leagues: leagues, palaestra_audit: audit };
  Object.keys(leagues).forEach((leagueId) => {
    const ids = leagues[leagueId].playerIds || [];
    const rows = {};
    ids.forEach((a, i) =>
      ids.slice(i + 1).forEach((b) => {
        const [x, y] = a < b ? [a, b] : [b, a];
        rows[`${x}_${y}`] = { a: x, b: y, played: 0, waived: 0 };
      })
    );
    data[`palaestra_leagues/${leagueId}/pairings`] = rows;
  });
  const snapshot = (docs) => ({
    size: docs.length,
    empty: docs.length === 0,
    docs,
    forEach: (fn) => docs.forEach(fn),
  });
  const value = (v) => (v instanceof Date ? v.getTime() : v);
  const passes = (row, f) => {
    const have = row[f.field];
    const want = value(f.value);
    if (f.op === '==') return have === want;
    if (f.op === 'in') return want.includes(have);
    if (f.op === '>=') return have >= want;
    if (f.op === '<') return have < want;
    if (f.op === 'array-contains') return (have || []).includes(want);
    return true;
  };
  const makeQuery = (name, filters, order, max, after) => ({
    orderBy: (field, dir) => makeQuery(name, filters, { field, dir }, max, after),
    where: (field, op, v) =>
      makeQuery(name, [...filters, { field, op, value: v }], order, max, after),
    limit: (n) => makeQuery(name, filters, order, n, after),
    startAfter: (doc) => makeQuery(name, filters, order, max, doc),
    get() {
      queries.push({
        name,
        filters: filters.map((f) => ({ ...f, value: value(f.value) })),
        order,
        limit: max,
        after: after ? after.id : null,
      });
      const rows = data[name] || {};
      let ids = Object.keys(rows)
        .filter((id) => filters.every((f) => passes(rows[id], f)))
        .sort((a, b) => {
          if (!order) return a < b ? -1 : 1;
          const x = rows[a][order.field];
          const y = rows[b][order.field];
          const by = typeof x === 'number' ? x - y : String(x).localeCompare(String(y));
          // Ties by id, the way Firestore breaks them, in the same direction.
          const tie = a < b ? -1 : 1;
          return order.dir === 'desc' ? (by ? -by : -tie) : by || tie;
        });
      if (after) ids = ids.slice(ids.indexOf(after.id) + 1);
      return Promise.resolve(
        snapshot(
          ids.slice(0, max).map((id) => ({ id, data: () => JSON.parse(JSON.stringify(rows[id])) }))
        )
      );
    },
  });
  const collection = (name) => ({
    ...makeQuery(name, [], null, undefined, null),
    doc: (id) => ({
      collection: (sub) => collection(`${name}/${id}/${sub}`),
      get() {
        queries.push({ name, doc: id });
        const row = (data[name] || {})[id];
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
    functions: () => ({ httpsCallable: () => () => Promise.reject(new Error('no calls')) }),
    analytics: () => ({ logEvent() {} }),
  };
}

async function openPage({ screen = DESKTOP, uid = 'lea', claims = PLAYER, hash = '' }) {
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
    audit: AUDIT,
  });
  await page.goto(`${origin}/apps/palaestra/index.html${hash}`);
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

const auditQueries = (page) =>
  page.evaluate(() => window.__queries.filter((q) => q.name === 'palaestra_audit'));
const lastAudit = async (page) => (await auditQueries(page)).slice(-1)[0];
const TAB = '#league/tue/audit';
const texts = (page, selector) => page.locator(selector).allInnerTexts();
const entries = (page, root) =>
  texts(page, `${root} > .pal-audit-entry .pal-audit-line, ${root} > .pal-audit-fold > summary`);

describe('a league’s Audit tab', () => {
  run(
    'is for its admins: a plain member has no tab',
    { uid: 'u-cy', hash: '#league/tue' },
    async (page) => {
      await page.locator('#pal-league-tabs [data-tab="standings"]:not(.hidden)').waitFor();
      expect(await texts(page, '#pal-league-tabs [data-tab]:not(.hidden)')).toEqual([
        'Standings',
        'Matches',
        'Players',
        'Tournaments',
      ]);
    }
  );

  run(
    'a league admin reads its entries, newest first, asked for by its league',
    { hash: TAB },
    async (page) => {
      await page.locator('#pal-audit-league-list .pal-audit-entry').first().waitFor();
      expect(await texts(page, '#pal-league-tabs [data-tab]:not(.hidden)')).toContain('Audit');
      const q = await lastAudit(page);
      expect(q.filters).toEqual([{ field: 'leagueId', op: '==', value: 'tue' }]);
      expect(q.order).toEqual({ field: 'at', dir: 'desc' });
      // 50 and the one that says there are more.
      expect(q.limit).toBe(51);
      expect(await entries(page, '#pal-audit-league-list')).toEqual([
        'Ann Lee recorded a result: Ann Lee v Cy Young',
        'Claude, by the connector recorded a forfeit: Ann Lee v Bob Marsh',
        'Racks of Ann Lee v Cy Young: 3 scored, 1 undone',
        'You changed the league’s settings: Tuesday 8-ball',
      ]);
      // Another league's entries and the league-less ones are not here.
      await expect(page.locator('#pal-audit-league-count').innerText()).resolves.toBe(
        '7 entries shown, all there are.'
      );
      expect(await page.locator('#pal-audit-league-more:not(.hidden)').count()).toBe(0);
      // No League filter on a league's own tab.
      expect(await page.locator('#pal-audit-league-league').count()).toBe(0);
    }
  );

  run(
    'says who in words (a player, You, the connector), and where an entry links',
    { hash: TAB },
    async (page) => {
      await page.locator('#pal-audit-league-list .pal-audit-entry').first().waitFor();
      const first = page.locator('#pal-audit-league-list > .pal-audit-entry').first();
      await expect(first.locator('.pal-audit-who').innerText()).resolves.toBe('Ann Lee');
      expect(await texts(page, '#pal-audit-league-list > .pal-audit-entry .pal-audit-who')).toEqual(
        ['Ann Lee', 'Claude, by the connector', 'You']
      );
      expect(await first.locator('a.pal-audit-target').getAttribute('href')).toBe(
        '#league/tue/matches/m1'
      );
      expect(await first.locator('time').getAttribute('datetime')).toBe(
        new Date(T0 - 5 * MIN).toISOString()
      );
      const settings = page.locator('.pal-audit-entry[data-action="league.update"]');
      expect(await settings.locator('a.pal-audit-target').getAttribute('href')).toBe('#league/tue');
    }
  );

  run('shows what changed, from before to after', { hash: TAB }, async (page) => {
    await page.locator('#pal-audit-league-list .pal-audit-entry').first().waitFor();
    const result = page.locator(
      '#pal-audit-league-list > .pal-audit-entry[data-action="match.result"]'
    );
    expect(await result.locator('.pal-audit-change').allInnerTexts()).toEqual([
      'status: live → final',
      'score › Ann Lee: 0 → 4',
      'score › Cy Young: 0 → 1',
      'winner id: nothing → Ann Lee',
      'player ids: Ann Lee, Cy Young',
    ]);
    const settings = page.locator('.pal-audit-entry[data-action="league.update"]');
    expect(await settings.locator('.pal-audit-change').allInnerTexts()).toEqual([
      'settings › race max: 6 → 7',
      'settings › break format: alternate → winner',
    ]);
  });

  run(
    'folds a match’s rack entries under one line, opened to see them',
    { hash: TAB },
    async (page) => {
      await page.locator('#pal-audit-league-list .pal-audit-fold').waitFor();
      expect(await page.locator('.pal-audit-fold').count()).toBe(1);
      const fold = page.locator('.pal-audit-fold');
      // Closed: the rack entries are not shown.
      expect(await fold.evaluate((node) => node.open)).toBe(false);
      expect(await fold.locator('.pal-audit-entry:visible').count()).toBe(0);
      await fold.locator('summary').click();
      expect(await fold.evaluate((node) => node.open)).toBe(true);
      expect(await fold.locator('.pal-audit-entry').count()).toBe(4);
      expect(await fold.locator('.pal-audit-line').allInnerTexts()).toEqual(
        [
          'Ann Lee scored a rack',
          'Ann Lee undid a rack',
          'Ann Lee scored a rack',
          'Ann Lee scored a rack',
        ].map((text) => `${text}: Ann Lee v Cy Young`)
      );
      expect(
        await fold.locator('.pal-audit-entry').first().locator('.pal-audit-change').allInnerTexts()
      ).toEqual(['rack: 2', 'winner id: Ann Lee', 'score › Ann Lee: 2', 'score › Cy Young: 0']);
    }
  );

  run('filters by action, and by who', { hash: TAB }, async (page) => {
    await page.locator('#pal-audit-league-list .pal-audit-entry').first().waitFor();
    await page.locator('#pal-audit-league-action').selectOption('match.forfeit');
    await page.locator('#pal-audit-league-list .pal-audit-entry').first().waitFor();
    expect(await lastAudit(page)).toMatchObject({
      filters: [
        { field: 'leagueId', op: '==', value: 'tue' },
        { field: 'action', op: '==', value: 'match.forfeit' },
      ],
      order: { field: 'at', dir: 'desc' },
    });
    await expect(texts(page, '#pal-audit-league-list .pal-audit-line')).resolves.toEqual([
      'Claude, by the connector recorded a forfeit: Ann Lee v Bob Marsh',
    ]);

    // Who: "Ann Lee" asks for her account's entries and the connector's for it.
    await page.locator('#pal-audit-league-action').selectOption('');
    await page.locator('#pal-audit-league-actor').selectOption('u-ann');
    await page.waitForFunction(() =>
      window.__queries.some((q) => (q.filters || []).some((f) => f.field === 'actor'))
    );
    expect(await lastAudit(page)).toMatchObject({
      filters: [
        { field: 'leagueId', op: '==', value: 'tue' },
        { field: 'actor', op: 'in', value: ['u-ann', 'mcp:u-ann'] },
      ],
    });
    await expect(page.locator('#pal-audit-league-count').innerText()).resolves.toBe(
      '5 entries shown, all there are.'
    );
    // Who is offered: the players with accounts.
    const who = await texts(page, '#pal-audit-league-actor option');
    expect(who).toEqual(expect.arrayContaining(['Anyone', 'Ann Lee', 'Cy Young']));

    // A filter with nothing says so; Clear filters brings the entries back.
    await page.locator('#pal-audit-league-action').selectOption('match.void');
    await page.locator('#pal-audit-league-empty:not(.hidden)').waitFor();
    await expect(page.locator('#pal-audit-league-count').innerText()).resolves.toBe('');
    await page.locator('.pal-audit-filters button', { hasText: 'Clear filters' }).click();
    await page.locator('#pal-audit-league-list .pal-audit-entry').first().waitFor();
    expect(await page.locator('#pal-audit-league-empty:not(.hidden)').count()).toBe(0);
    expect(await page.locator('#pal-audit-league-list > *').count()).toBe(4);
  });

  run('a failed read says so', { hash: TAB }, async (page) => {
    await page.locator('#pal-audit-league-list .pal-audit-entry').first().waitFor();
    await page.evaluate(() => {
      const real = window.firebase.firestore;
      window.firebase.firestore = () => {
        const db = real();
        return {
          collection: (name) => {
            const c = db.collection(name);
            if (name !== 'palaestra_audit') return c;
            const failing = {
              ...c,
              where: () => failing,
              orderBy: () => failing,
              limit: () => failing,
              get: () => Promise.reject(new Error('Missing or insufficient permissions.')),
            };
            return failing;
          },
        };
      };
    });
    // Re-reading goes through the page's own db handle, so ask it directly.
    await page.evaluate(() => {
      window.Palaestra.state.db = window.firebase.firestore();
    });
    await page.locator('#pal-audit-league-action').selectOption('match.void');
    await page.locator('#pal-audit-league .pal-error:not(.hidden)').waitFor();
    await expect(page.locator('#pal-audit-league .pal-error').innerText()).resolves.toBe(
      'The audit log couldn’t be read: Missing or insufficient permissions.'
    );
  });
});

describe('the Audit screen', () => {
  run(
    'an app admin opens it from home: every entry, newest first, 50 at a time',
    { uid: 'boss', claims: APP_ADMIN },
    async (page) => {
      await page.locator('[data-entry="audit"]').click();
      await page.locator('#pal-audit-app-list .pal-audit-entry').first().waitFor();
      expect(await page.evaluate(() => window.location.hash)).toBe('#audit');
      expect((await lastAudit(page)).filters).toEqual([]);
      expect(
        await page.locator('#pal-audit-app-list > .pal-audit-entry').count()
      ).toBeLessThanOrEqual(50);
      await expect(page.locator('#pal-audit-app-count').innerText()).resolves.toBe(
        '50 entries shown.'
      );
      expect((await lastAudit(page)).limit).toBe(51);
      // A league's name on each entry, and "No league" on a merge.
      await expect(page.locator('#pal-audit-app-list .pal-tag').first().innerText()).resolves.toBe(
        'Tuesday 8-ball'
      );

      // More carries on from the last entry read.
      await page.locator('#pal-audit-app-more').click();
      await page.waitForFunction(() =>
        document.querySelector('#pal-audit-app-count').textContent.includes('all there are')
      );
      const next = await lastAudit(page);
      expect(next.after).toMatch(/^e\d{3}$/);
      expect(next.limit).toBe(51);
      await expect(page.locator('#pal-audit-app-count').innerText()).resolves.toBe(
        '65 entries shown, all there are.'
      );
      expect(await page.locator('#pal-audit-app-more:not(.hidden)').count()).toBe(0);
    }
  );

  run(
    'filters by league, outside any league, and a date range',
    { uid: 'boss', claims: APP_ADMIN, hash: '#audit' },
    async (page) => {
      await page.locator('#pal-audit-app-list .pal-audit-entry').first().waitFor();
      // The leagues offered, by name.
      expect(await texts(page, '#pal-audit-app-league option')).toEqual([
        'Every league',
        'Outside any league',
        'Thursday 9-ball',
        'Tuesday 8-ball',
      ]);
      await page.locator('#pal-audit-app-league').selectOption('_none');
      await page.waitForFunction(
        () => document.querySelectorAll('#pal-audit-app-list > .pal-audit-entry').length === 2
      );
      expect((await lastAudit(page)).filters).toEqual([
        { field: 'leagueId', op: '==', value: null },
      ]);
      await expect(texts(page, '#pal-audit-app-list .pal-audit-line')).resolves.toEqual([
        'Someone (lea) merged two players: Ann Lee',
        'You refitted the ratings',
      ]);
      await expect(
        texts(page, '#pal-audit-app-list .pal-tag:not(.pal-audit-time)')
      ).resolves.toEqual(['No league', 'No league']);

      await page.locator('#pal-audit-app-league').selectOption('thu');
      await page.waitForFunction(() =>
        document.querySelector('#pal-audit-app-count').textContent.startsWith('50')
      );
      // From and to: the day of the recent entries (local time), not the waivers three days before.
      const day = await page.evaluate((t0) => {
        const d = new Date(t0);
        const pad = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      }, T0);
      await page.locator('#pal-audit-app-league').selectOption('');
      await page.locator('#pal-audit-app-from').fill(day);
      await page.locator('#pal-audit-app-to').fill(day);
      await page.waitForFunction(() =>
        document.querySelector('#pal-audit-app-count').textContent.includes('all there are')
      );
      const ranged = await lastAudit(page);
      expect(ranged.filters.map((f) => [f.field, f.op])).toEqual([
        ['at', '>='],
        ['at', '<'],
      ]);
      expect(ranged.filters[1].value - ranged.filters[0].value).toBe(DAY);
      const shown = await page.locator('#pal-audit-app-list > *').count();
      expect(shown).toBeGreaterThan(0);
      expect(shown).toBeLessThan(12);
    }
  );

  run(
    'is not there for a league admin, or a player',
    { uid: 'lea', hash: '#audit' },
    async (page) => {
      // The address is the home screen's: the Audit screen is an app admin's.
      await page.locator('#pal-home:not(.hidden)').waitFor();
      expect(await page.locator('#pal-audit:not(.hidden)').count()).toBe(0);
      expect(await page.locator('[data-entry="audit"]:visible').count()).toBe(0);
      expect(await auditQueries(page)).toEqual([]);
    }
  );

  run(
    'on a phone it fits, and its controls are 48 px',
    { uid: 'boss', claims: APP_ADMIN, screen: PHONE, hash: '#audit' },
    async (page) => {
      await page.locator('#pal-audit-app-list .pal-audit-entry').first().waitFor();
      const sideways = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(sideways).toBe(false);
      for (const selector of [
        '#pal-audit-app-more',
        '#pal-audit-app-action',
        '.pal-audit-filters button',
      ]) {
        const box = await page.locator(selector).first().boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(47.5);
      }
    }
  );
});
