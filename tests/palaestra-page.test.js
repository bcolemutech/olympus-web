'use strict';

/**
 * The Palaestra's page (planning/the-palaestra-design.md §9, §13.1, §13.3;
 * P-102 / #957) in headless Chrome, on the real page and scripts with Firebase
 * stubbed by a small in-memory Firestore: a user without the palaestra claim
 * (or signed out) is sent back to the Grand Hall; a player sees the home
 * screen's empty state, or the leagues they are in or run, with what they are
 * in each; an app admin sees every league and the admin entry points, which a
 * player never does. On a phone the page doesn't scroll sideways and its
 * buttons are at least 48 px tall.
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest palaestra-page --verbose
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

// The leagues in the stub's Firestore: ann is in Tuesday and runs it, bea is
// in it, cat is in Thursday only, dan runs the archived Thursday-late league.
const LEAGUES = {
  tue: { name: 'Tuesday Nine-Ball', status: 'active', admins: ['ann'], memberUids: ['ann', 'bea'] },
  thu: { name: 'Thursday Eights', status: 'active', admins: ['eve'], memberUids: ['cat', 'bea'] },
  old: { name: 'Autumn Doubles', status: 'archived', admins: ['dan'], memberUids: ['cat'] },
};

// Firebase, stubbed: a signed-in user (or none) with a token's claims, and the
// leagues collection, read by get() with where('…', 'array-contains', x) and
// limit(). Every query is recorded in window.__queries.
function stub({ uid, claims, leagues, failReads }) {
  const queries = [];
  window.__queries = queries;
  const snapshot = (docs) => ({
    size: docs.length,
    empty: docs.length === 0,
    docs,
    forEach: (fn) => docs.forEach(fn),
  });
  // A query is immutable, as in Firestore: where() and limit() make a new one.
  const makeQuery = (name, wheres, max) => ({
    where: (field, op, value) => makeQuery(name, wheres.concat({ field, op, value }), max),
    limit: (n) => makeQuery(name, wheres, n),
    get() {
      queries.push({ name, wheres, limit: max });
      if (failReads) return Promise.reject(new Error('Missing or insufficient permissions.'));
      const docs = Object.keys(name === 'palaestra_leagues' ? leagues : {})
        .filter((id) =>
          wheres.every((w) => w.op === 'array-contains' && leagues[id][w.field].includes(w.value))
        )
        .map((id) => ({ id, data: () => leagues[id] }));
      return Promise.resolve(snapshot(docs));
    },
  });
  const collection = (name) => makeQuery(name, [], undefined);
  const user = uid
    ? {
        uid,
        displayName: 'Tester',
        email: 'tester@example.com',
        getIdTokenResult: () => Promise.resolve({ claims }),
      }
    : null;
  window.firebase = {
    auth: () => ({
      onAuthStateChanged: (cb) => cb(user),
      signOut: () => Promise.resolve(),
    }),
    firestore: () => ({ collection }),
    functions: () => ({ httpsCallable: () => () => Promise.resolve({ data: {} }) }),
    analytics: () => ({ logEvent() {} }),
  };
}

async function openPage({
  screen = DESKTOP,
  uid = 'zed',
  claims = {},
  leagues = LEAGUES,
  failReads,
}) {
  const context = await browser.newContext(screen);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/__/firebase/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' })
  );
  // The Grand Hall, where the page sends someone it won't let in.
  await page.route(`${origin}/`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>The Grand Hall</title>' })
  );
  await page.addInitScript(stub, { uid, claims, leagues, failReads });
  await page.goto(`${origin}/apps/palaestra/index.html`);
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

const queries = (page) => page.evaluate(() => window.__queries);
const PLAYER = { apps: ['palaestra'] };
const APP_ADMIN = { apps: ['palaestra'], roles: { palaestra: 'admin' }, passkey: true };

describe('getting in', () => {
  run('a user without the claim is sent back to the Grand Hall', { claims: {} }, async (page) => {
    await page.waitForURL(`${origin}/`);
    await expect(page.title()).resolves.toBe('The Grand Hall');
  });

  run(
    'a user with only another app’s claim is sent back too, and a role alone doesn’t open it',
    { claims: { apps: ['muse'], roles: { palaestra: 'admin' } } },
    async (page) => {
      await page.waitForURL(`${origin}/`);
    }
  );

  run('a signed-out visitor is sent back to the Grand Hall', { uid: null }, async (page) => {
    await page.waitForURL(`${origin}/`);
  });

  run(
    'a user with the claim is let in, under the shared header',
    { claims: PLAYER },
    async (page) => {
      await page.locator('#app-main').waitFor({ state: 'visible' });
      expect(page.url()).toBe(`${origin}/apps/palaestra/index.html`);
      await expect(page.locator('#app-loading').isHidden()).resolves.toBe(true);
      await expect(page.locator('.app-header-name').textContent()).resolves.toBe('The Palaestra');
      await expect(page.locator('h1:visible').innerText()).resolves.toMatch(/The Palaestra/i);
    }
  );
});

describe('an app admin signed in with only a password (S-406)', () => {
  const { passkey: _, ...WEAK } = APP_ADMIN;
  run('has what a player has, and is told why', { claims: WEAK, uid: 'bea' }, async (page) => {
    await page.locator('.pal-league').first().waitFor();
    await expect(page.locator('#pal-weak-admin').innerText()).resolves.toMatch(/passkey/);
    await expect(page.locator('#pal-weak-admin a').getAttribute('href')).resolves.toBe('/account/');
    await expect(page.locator('#pal-admin').isHidden()).resolves.toBe(true);
    await expect(page.locator('.pal-tag').first().innerText()).resolves.toMatch(/Player/i);
    // Only the leagues the rules let them read are asked for.
    expect((await queries(page)).filter((q) => !q.wheres.length)).toEqual([]);
  });

  run('a strong session shows no such word', { claims: APP_ADMIN, uid: 'boss' }, async (page) => {
    await page.locator('#pal-admin:not(.hidden)').waitFor();
    await expect(page.locator('#pal-weak-admin').isHidden()).resolves.toBe(true);
  });
});

describe('a player’s home screen', () => {
  run(
    'with no leagues shows an empty state that teaches',
    { claims: PLAYER, uid: 'zed' },
    async (page) => {
      await page.locator('#pal-leagues-empty:not(.hidden)').waitFor();
      const text = await page.locator('#pal-leagues-empty').innerText();
      expect(text).toMatch(/No leagues yet/);
      expect(text).toMatch(/standings/);
      expect(text).toMatch(/race/);
      await expect(page.locator('.pal-league').count()).resolves.toBe(0);
    }
  );

  run(
    'asks only for the leagues they are in or run',
    { claims: PLAYER, uid: 'zed' },
    async (page) => {
      await page.locator('#pal-leagues-empty:not(.hidden)').waitFor();
      expect(await queries(page)).toEqual([
        {
          name: 'palaestra_leagues',
          wheres: [{ field: 'memberUids', op: 'array-contains', value: 'zed' }],
          limit: 100,
        },
        {
          name: 'palaestra_leagues',
          wheres: [{ field: 'admins', op: 'array-contains', value: 'zed' }],
          limit: 100,
        },
        // Their own players, for rank and Play next (P-206)
        {
          name: 'palaestra_players',
          wheres: [{ field: 'uid', op: '==', value: 'zed' }],
          limit: 10,
        },
      ]);
    }
  );

  run('shows no admin entry points', { claims: PLAYER, uid: 'zed' }, async (page) => {
    await page.locator('#pal-leagues-empty:not(.hidden)').waitFor();
    await expect(page.locator('#pal-admin').isHidden()).resolves.toBe(true);
    await expect(page.locator('[data-entry]').count()).resolves.toBe(3);
    await expect(page.locator('[data-entry]').first().isVisible()).resolves.toBe(false);
  });

  run(
    'lists their leagues by name, each once, with what they are in it',
    { claims: PLAYER, uid: 'bea' },
    async (page) => {
      await page.locator('.pal-league').first().waitFor();
      const rows = await page
        .locator('.pal-league')
        .evaluateAll((items) =>
          items.map((li) => [
            li.querySelector('h3').textContent,
            li.querySelector('.pal-league-tags').innerText,
          ])
        );
      expect(rows).toEqual([
        // The cycle each league is in (P-401).
        ['Thursday Eights', 'Player\nCycle 1'],
        ['Tuesday Nine-Ball', 'Player\nCycle 1'],
      ]);
      await expect(page.locator('#pal-leagues-empty').isHidden()).resolves.toBe(true);
    }
  );

  run(
    'says league admin where they run a league, and archived where it is',
    { claims: PLAYER, uid: 'ann' },
    async (page) => {
      await page.locator('.pal-league').first().waitFor();
      const rows = await page
        .locator('.pal-league')
        .evaluateAll((items) =>
          items.map((li) => [
            li.querySelector('h3').textContent,
            li.querySelector('.pal-league-tags').innerText,
          ])
        );
      expect(rows).toEqual([['Tuesday Nine-Ball', 'League admin\nCycle 1']]);
      await expect(page.locator('#pal-admin').isHidden()).resolves.toBe(true);
    }
  );

  run('shows a league that is archived as such', { claims: PLAYER, uid: 'dan' }, async (page) => {
    await page.locator('.pal-league').first().waitFor();
    const tags = await page.locator('.pal-league .pal-tag').allInnerTexts();
    expect(tags).toEqual(['League admin', 'Archived']);
  });

  run('a league in both lists shows once', { claims: PLAYER, uid: 'ann' }, async (page) => {
    await page.locator('.pal-league').first().waitFor();
    await expect(page.locator('.pal-league').count()).resolves.toBe(1);
  });

  run(
    'says so, and keeps the page, if the leagues can’t be read',
    { claims: PLAYER, uid: 'bea', failReads: true },
    async (page) => {
      await page.locator('#pal-home-error:not(.hidden)').waitFor();
      await expect(page.locator('#pal-home-error').innerText()).resolves.toMatch(
        /Your leagues couldn’t be loaded: Missing or insufficient permissions/
      );
      await expect(page.locator('#app-main').isVisible()).resolves.toBe(true);
    }
  );
});

describe('an app admin’s home screen', () => {
  run('sees every league, as an app admin', { claims: APP_ADMIN, uid: 'boss' }, async (page) => {
    await page.locator('.pal-league').first().waitFor();
    const rows = await page
      .locator('.pal-league')
      .evaluateAll((items) =>
        items.map((li) => [
          li.querySelector('h3').textContent,
          li.querySelector('.pal-league-tags').innerText,
        ])
      );
    expect(rows.map((r) => r[0])).toEqual([
      'Autumn Doubles',
      'Thursday Eights',
      'Tuesday Nine-Ball',
    ]);
    expect(new Set(rows.map((r) => r[1].split('\n')[0]))).toEqual(new Set(['App admin']));
    expect(await queries(page)).toEqual([
      { name: 'palaestra_leagues', wheres: [], limit: 100 },
      {
        name: 'palaestra_players',
        wheres: [{ field: 'uid', op: '==', value: 'boss' }],
        limit: 10,
      },
    ]);
  });

  run('also sees the admin entry points', { claims: APP_ADMIN, uid: 'boss' }, async (page) => {
    await page.locator('#pal-admin:not(.hidden)').waitFor();
    await expect(page.locator('#pal-admin h2').innerText()).resolves.toMatch(/Admin/i);
    const entries = await page.locator('[data-entry]').allInnerTexts();
    expect(entries.map((t) => t.replace(/\s+/g, ' ').trim())).toEqual([
      'Players',
      'Leagues',
      'Audit log',
    ]);
    // All are open now (Players by P-201, Leagues by P-202, the audit log by P-403).
    for (const entry of ['players', 'leagues', 'audit']) {
      await expect(
        page.locator(`[data-entry="${entry}"]`).getAttribute('aria-disabled')
      ).resolves.toBeNull();
    }
  });

  run(
    'sees the admin entry points with no leagues too',
    { claims: APP_ADMIN, uid: 'boss', leagues: {} },
    async (page) => {
      await page.locator('#pal-leagues-empty:not(.hidden)').waitFor();
      await expect(page.locator('#pal-admin').isVisible()).resolves.toBe(true);
    }
  );

  run(
    'a role other than admin is a player’s page',
    { claims: { apps: ['palaestra'], roles: { palaestra: 'player' } }, uid: 'zed' },
    async (page) => {
      await page.locator('#pal-leagues-empty:not(.hidden)').waitFor();
      await expect(page.locator('#pal-admin').isHidden()).resolves.toBe(true);
    }
  );
});

describe('on a phone (§13.1)', () => {
  run(
    'the page doesn’t scroll sideways and its admin buttons are 48 px tall',
    { screen: PHONE, claims: APP_ADMIN, uid: 'boss' },
    async (page) => {
      await page.locator('#pal-admin:not(.hidden)').waitFor();
      const sizes = await page.evaluate(() => ({
        wide: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        heights: [...document.querySelectorAll('[data-entry]')].map(
          (b) => b.getBoundingClientRect().height
        ),
      }));
      expect(sizes.wide).toBe(false);
      expect(sizes.heights).toHaveLength(3);
      sizes.heights.forEach((h) => expect(h).toBeGreaterThanOrEqual(48));
    }
  );

  run(
    'the admin entry points stay in view at the bottom',
    { screen: PHONE, claims: APP_ADMIN, uid: 'boss' },
    async (page) => {
      await page.locator('#pal-admin:not(.hidden)').waitFor();
      const box = await page.locator('#pal-admin').boundingBox();
      const viewport = page.viewportSize();
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
      expect(box.y).toBeGreaterThan(viewport.height / 2);
    }
  );
});
