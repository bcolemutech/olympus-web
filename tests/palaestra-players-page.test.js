'use strict';

/**
 * The Palaestra's Players screen (planning/the-palaestra-design.md §13.1,
 * §13.3; P-201 / #958) in headless Chrome, on the real page and scripts with
 * Firebase stubbed by a small in-memory Firestore and callables: an app admin
 * opens it from the home screen, finds a player by name or nickname, adds one
 * with a seed slider that shows the tier it picks, edits, merges, links and
 * invites, each through its callable, and sees what came back; a player is
 * never offered it. On a phone it doesn't scroll sideways, its buttons are at
 * least 48 px tall and Add player sits at the bottom.
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest palaestra-players-page --verbose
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
// Zoe is listed first by creation, Ann first by name: the page asks for them by name.
const PLAYERS = {
  p3: {
    name: 'Zoe Park',
    nickname: 'Hammer',
    uid: null,
    seedRating: 560,
    displayRating: 560,
    provisional: true,
    games: 12,
    leagueIds: ['tue'],
    stats: stat,
  },
  p1: {
    name: 'Ann Lee',
    nickname: null,
    uid: 'u-ann',
    seedRating: 400,
    displayRating: 455.2,
    provisional: false,
    games: 41,
    leagueIds: ['tue', 'thu'],
    stats: stat,
  },
  p2: {
    name: 'Bob Marsh',
    nickname: 'The Shark',
    uid: null,
    seedRating: 650,
    displayRating: 650,
    provisional: true,
    games: 0,
    leagueIds: [],
    stats: stat,
  },
};

// Firebase, stubbed: a signed-in user with a token's claims; the leagues and
// players collections (get() with where array-contains, orderBy and limit);
// and the callables, which record each call in window.__calls and answer with
// a message, or fail with `callError`. Every query is in window.__queries.
function stub({ uid, claims, players, callError }) {
  const queries = [];
  const calls = [];
  window.__queries = queries;
  window.__calls = calls;
  const data = { palaestra_players: players, palaestra_leagues: {} };
  const snapshot = (docs) => ({
    size: docs.length,
    empty: docs.length === 0,
    docs,
    forEach: (fn) => docs.forEach(fn),
  });
  const makeQuery = (name, order, max) => ({
    orderBy: (field) => makeQuery(name, field, max),
    where: () => makeQuery(name, order, max),
    limit: (n) => makeQuery(name, order, n),
    get() {
      queries.push({ name, order, limit: max });
      if (window.__failReads)
        return Promise.reject(new Error('Missing or insufficient permissions.'));
      const rows = data[name] || {};
      const docs = Object.keys(rows)
        .sort((a, b) =>
          order ? String(rows[a][order]).localeCompare(String(rows[b][order])) : a < b ? -1 : 1
        )
        .map((id) => ({ id, data: () => ({ ...rows[id] }) }));
      return Promise.resolve(snapshot(docs));
    },
  });
  const httpsCallable = (name) => (payload) => {
    calls.push({ name, payload });
    if (callError) return Promise.reject(new Error(callError));
    return Promise.resolve({ data: { success: true, message: `${name} done.`, data: {} } });
  };
  const user = uid
    ? {
        uid,
        displayName: 'Tester',
        email: 'tester@example.com',
        getIdTokenResult: () => Promise.resolve({ claims }),
      }
    : null;
  window.firebase = {
    auth: () => ({ onAuthStateChanged: (cb) => cb(user), signOut: () => Promise.resolve() }),
    firestore: () => ({ collection: (name) => makeQuery(name, null, undefined) }),
    functions: () => ({ httpsCallable }),
    analytics: () => ({ logEvent() {} }),
  };
}

async function openPage({
  screen = DESKTOP,
  uid = 'boss',
  claims = APP_ADMIN,
  failReads,
  ...rest
}) {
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
  await page.addInitScript(
    (options) => {
      window.__failReads = options.failReads;
    },
    { failReads }
  );
  await page.addInitScript(stub, { uid, claims, players: PLAYERS, callError: rest.callError });
  await page.goto(`${origin}/apps/palaestra/index.html${rest.hash || ''}`);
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

const names = (page) => page.locator('.pal-player-name').allInnerTexts();
const calls = (page) => page.evaluate(() => window.__calls);
const open = async (page, extra = {}) => {
  await page.locator('[data-entry="players"]').click();
  await page.locator('.pal-player').first().waitFor();
  return extra;
};
const cardOf = (page, name) => page.locator('.pal-player', { hasText: name });
const press = (page, name, action) =>
  cardOf(page, name).locator(`[data-action="${action}"]`).click();

describe('getting to the screen', () => {
  run('an app admin opens Players from the home screen, and back again', {}, async (page) => {
    await page.locator('#pal-admin:not(.hidden)').waitFor();
    await open(page);
    await expect(page.locator('#pal-players').isVisible()).resolves.toBe(true);
    await expect(page.locator('#pal-home').isVisible()).resolves.toBe(false);
    expect(page.url()).toMatch(/#players$/);
    await page.locator('#pal-players-back').click();
    await page.locator('#pal-home:not(.hidden)').waitFor();
    await expect(page.locator('#pal-players').isVisible()).resolves.toBe(false);
  });

  run('the browser’s back button leaves it too', {}, async (page) => {
    await open(page);
    await page.goBack();
    await page.locator('#pal-home:not(.hidden)').waitFor();
  });

  run('opens straight from its address for an app admin', { hash: '#players' }, async (page) => {
    await page.locator('.pal-player').first().waitFor();
    await expect(page.locator('#pal-players').isVisible()).resolves.toBe(true);
  });

  run(
    'a player who types its address gets the home screen, and no players are read',
    { claims: PLAYER, uid: 'zed', hash: '#players' },
    async (page) => {
      await page.locator('#pal-home:not(.hidden)').waitFor();
      await expect(page.locator('#pal-players').isVisible()).resolves.toBe(false);
      await expect(page.locator('[data-entry="players"]').isVisible()).resolves.toBe(false);
      const queries = await page.evaluate(() => window.__queries);
      // Home reads only the user's own players (P-206), never the list.
      expect(queries.some((q) => q.name === 'palaestra_players' && q.order === 'name')).toBe(false);
    }
  );
});

describe('the list', () => {
  run(
    'shows every player by name, with tier, rating, games and account in words',
    {},
    async (page) => {
      await open(page);
      expect(await names(page)).toEqual(['Ann Lee', 'Bob Marsh', 'Zoe Park']);
      await expect(page.locator('#pal-players-count').innerText()).resolves.toBe('3 players');
      const queries = await page.evaluate(() => window.__queries);
      // Home's read of the user's own players (P-206) is left aside.
      expect(queries.filter((q) => q.name === 'palaestra_players' && q.limit !== 10)).toEqual([
        { name: 'palaestra_players', order: 'name', limit: 500 },
      ]);

      const ann = (await cardOf(page, 'Ann Lee').locator('.pal-tag').allInnerTexts()).join('|');
      expect(ann).toBe('Tier 5 · Barracuda|455 rating|41 games|Linked to an account|2 leagues');
      const zoe = (await cardOf(page, 'Zoe Park').locator('.pal-tag').allInnerTexts()).join('|');
      expect(zoe).toBe(
        'Tier 7 · Hammerhead|560 rating|Provisional · 12/30 games|No account|1 league'
      );
      await expect(cardOf(page, 'Zoe Park').locator('.pal-nickname').innerText()).resolves.toBe(
        '“Hammer”'
      );
    }
  );

  run('finds a player by name or nickname, and says when none match', {}, async (page) => {
    await open(page);
    await page.locator('#pal-players-search').fill('shark');
    expect(await names(page)).toEqual(['Bob Marsh']);
    await page.locator('#pal-players-search').fill('LEE');
    expect(await names(page)).toEqual(['Ann Lee']);
    await page.locator('#pal-players-search').fill('nobody');
    expect(await names(page)).toEqual([]);
    await expect(page.locator('#pal-players-empty').innerText()).resolves.toMatch(
      /No player matches “nobody”/
    );
  });

  run(
    'says so, and keeps the page, if the players can’t be read',
    { failReads: true },
    async (page) => {
      await page.locator('#pal-admin:not(.hidden)').waitFor();
      await page.locator('[data-entry="players"]').click();
      await page.locator('#pal-players-error:not(.hidden)').waitFor();
      await expect(page.locator('#pal-players-error').innerText()).resolves.toMatch(
        /The players couldn’t be loaded: Missing or insufficient permissions/
      );
    }
  );

  run('offers Invite only to a player with no account', {}, async (page) => {
    await open(page);
    await expect(cardOf(page, 'Ann Lee').locator('[data-action="invite"]').count()).resolves.toBe(
      0
    );
    await expect(cardOf(page, 'Zoe Park').locator('[data-action="invite"]').count()).resolves.toBe(
      1
    );
    await expect(cardOf(page, 'Ann Lee').locator('[data-action="link"]').innerText()).resolves.toBe(
      'Account'
    );
  });
});

describe('adding a player', () => {
  run(
    'starts the seed at 400 and shows the tier it picks as the slider moves',
    {},
    async (page) => {
      await open(page);
      await page.locator('#pal-players-add').click();
      await page.locator('#pal-player-form:not(.hidden)').waitFor();
      const out = page.locator('.pal-seed-out');
      await expect(out.innerText()).resolves.toMatch(/^400 · Tier 4 Pike/);
      await page.locator('#pal-f-seed').fill('560');
      await expect(out.innerText()).resolves.toMatch(
        /^560 · Tier 7 Hammerhead — Dangerous from anywhere/
      );
      await page.locator('#pal-f-seed').fill('300');
      await expect(out.innerText()).resolves.toMatch(/^300 · Tier 2 Guppy/);
      await page.locator('#pal-f-seed').fill('295');
      await expect(out.innerText()).resolves.toMatch(/^295 · Tier 1 Minnow/);
      await page.locator('#pal-f-seed').fill('650');
      await expect(out.innerText()).resolves.toMatch(/^650 · Tier 9 Megalodon/);
    }
  );

  run(
    'sends the name, nickname and seed to the callable, and says what came back',
    {},
    async (page) => {
      await open(page);
      await page.locator('#pal-players-add').click();
      await page.locator('#pal-f-name').fill('  Cy Young ');
      await page.locator('#pal-f-nickname').fill('Cy');
      await page.locator('#pal-f-seed').fill('520');
      await page.locator('#pal-player-form button[type="submit"]').click();
      await page.locator('#pal-players-status:not(.hidden)').waitFor();
      expect(await calls(page)).toEqual([
        {
          name: 'palaestraCreatePlayer',
          payload: { name: 'Cy Young', nickname: 'Cy', seedRating: 520 },
        },
      ]);
      await expect(page.locator('#pal-players-status').innerText()).resolves.toBe(
        'palaestraCreatePlayer done.'
      );
      // The form closes and the list is read again.
      await expect(page.locator('#pal-player-form').isVisible()).resolves.toBe(false);
      const queries = await page.evaluate(() => window.__queries);
      expect(
        queries.filter((q) => q.name === 'palaestra_players' && q.order === 'name')
      ).toHaveLength(2);
    }
  );

  run('sends no nickname as null, and the default seed untouched', {}, async (page) => {
    await open(page);
    await page.locator('#pal-players-add').click();
    await page.locator('#pal-f-name').fill('Di');
    await page.locator('#pal-player-form button[type="submit"]').click();
    await page.locator('#pal-players-status:not(.hidden)').waitFor();
    expect((await calls(page))[0].payload).toEqual({ name: 'Di', nickname: null, seedRating: 400 });
  });

  run('cancel and Escape close it without a call', {}, async (page) => {
    await open(page);
    await page.locator('#pal-players-add').click();
    await page.locator('#pal-player-form button', { hasText: 'Cancel' }).click();
    await expect(page.locator('#pal-player-form').isVisible()).resolves.toBe(false);
    await page.locator('#pal-players-add').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#pal-player-form').isVisible()).resolves.toBe(false);
    expect(await calls(page)).toEqual([]);
  });

  run(
    'shows the function’s refusal in the form and lets them fix it',
    {
      callError: 'A player needs a name.',
    },
    async (page) => {
      await open(page);
      await page.locator('#pal-players-add').click();
      await page.locator('#pal-player-form button[type="submit"]').click();
      await page.locator('#pal-form-error:not(.hidden)').waitFor();
      await expect(page.locator('#pal-form-error').innerText()).resolves.toBe(
        'A player needs a name.'
      );
      await expect(page.locator('#pal-form-error').getAttribute('role')).resolves.toBe('alert');
      // Still open, and its buttons work again.
      await expect(
        page.locator('#pal-player-form button[type="submit"]').isDisabled()
      ).resolves.toBe(false);
    }
  );
});

describe('editing a player', () => {
  run('fills the form, and sends the seed for a provisional player', {}, async (page) => {
    await open(page);
    await press(page, 'Zoe Park', 'edit');
    await expect(page.locator('#pal-f-name').inputValue()).resolves.toBe('Zoe Park');
    await expect(page.locator('#pal-f-nickname').inputValue()).resolves.toBe('Hammer');
    await expect(page.locator('#pal-f-seed').inputValue()).resolves.toBe('560');
    await page.locator('#pal-f-nickname').fill('');
    await page.locator('#pal-f-seed').fill('480');
    await page.locator('#pal-player-form button[type="submit"]').click();
    await page.locator('#pal-players-status:not(.hidden)').waitFor();
    expect(await calls(page)).toEqual([
      {
        name: 'palaestraUpdatePlayer',
        payload: { playerId: 'p3', name: 'Zoe Park', nickname: null, seedRating: 480 },
      },
    ]);
  });

  run('fixes the seed of an established player and says why, and sends none', {}, async (page) => {
    await open(page);
    await press(page, 'Ann Lee', 'edit');
    await expect(page.locator('#pal-f-seed').isDisabled()).resolves.toBe(true);
    await expect(page.locator('#pal-f-seed-hint').innerText()).resolves.toMatch(/Established/);
    await page.locator('#pal-f-name').fill('Ann Leigh');
    await page.locator('#pal-player-form button[type="submit"]').click();
    await page.locator('#pal-players-status:not(.hidden)').waitFor();
    expect((await calls(page))[0].payload).toEqual({
      playerId: 'p1',
      name: 'Ann Leigh',
      nickname: null,
    });
  });
});

describe('merging', () => {
  run('offers every other player to keep, and sends keeper and duplicate', {}, async (page) => {
    await open(page);
    await press(page, 'Zoe Park', 'merge');
    const options = await page.locator('#pal-f-keeper option').allInnerTexts();
    expect(options).toEqual(['Ann Lee', 'Bob Marsh “The Shark”']);
    await expect(page.locator('#pal-f-keeper-hint').innerText()).resolves.toMatch(
      /Zoe Park is deleted/
    );
    await expect(page.locator('#pal-player-form button[type="submit"]').innerText()).resolves.toBe(
      'Merge and delete Zoe Park'
    );
    await page.locator('#pal-f-keeper').selectOption('p2');
    await page.locator('#pal-player-form button[type="submit"]').click();
    await page.locator('#pal-players-status:not(.hidden)').waitFor();
    expect(await calls(page)).toEqual([
      { name: 'palaestraMergePlayers', payload: { keeperId: 'p2', duplicateId: 'p3' } },
    ]);
  });
});

describe('linking and inviting', () => {
  run('links by email or by user ID, whichever is typed', {}, async (page) => {
    await open(page);
    await press(page, 'Zoe Park', 'link');
    await page.locator('#pal-f-account').fill('zoe@example.com');
    await page.locator('#pal-player-form button[type="submit"]').click();
    await page.locator('#pal-players-status:not(.hidden)').waitFor();
    await press(page, 'Bob Marsh', 'link');
    await page.locator('#pal-f-account').fill('uid-123');
    await page.locator('#pal-player-form button[type="submit"]').click();
    await page.waitForFunction(() => window.__calls.length === 2);
    expect(await calls(page)).toEqual([
      {
        name: 'palaestraLinkPlayerAccount',
        payload: { playerId: 'p3', email: 'zoe@example.com' },
      },
      { name: 'palaestraLinkPlayerAccount', payload: { playerId: 'p2', uid: 'uid-123' } },
    ]);
  });

  run(
    'a linked player can be unlinked, and the field is closed to another account',
    {},
    async (page) => {
      await open(page);
      await press(page, 'Ann Lee', 'link');
      await expect(page.locator('#pal-f-account').isDisabled()).resolves.toBe(true);
      await expect(page.locator('#pal-player-form button[type="submit"]').count()).resolves.toBe(0);
      await page.locator('#pal-player-form button', { hasText: 'Unlink account' }).click();
      await page.locator('#pal-players-status:not(.hidden)').waitFor();
      expect(await calls(page)).toEqual([
        { name: 'palaestraLinkPlayerAccount', payload: { playerId: 'p1', uid: null } },
      ]);
    }
  );

  run('invites by email', {}, async (page) => {
    await open(page);
    await press(page, 'Bob Marsh', 'invite');
    await page.locator('#pal-f-email').fill('bob@example.com');
    await page.locator('#pal-player-form button[type="submit"]').click();
    await page.locator('#pal-players-status:not(.hidden)').waitFor();
    expect(await calls(page)).toEqual([
      {
        name: 'palaestraInvitePlayer',
        payload: { playerId: 'p2', email: 'bob@example.com' },
      },
    ]);
  });
});

describe('on a phone (§13.1)', () => {
  run(
    'doesn’t scroll sideways, its buttons are 48 px tall and Add player is at the bottom',
    { screen: PHONE },
    async (page) => {
      await open(page);
      await press(page, 'Zoe Park', 'edit');
      const sizes = await page.evaluate(() => ({
        wide: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        heights: [...document.querySelectorAll('.pal-btn, .pal-input, .pal-slider')]
          .filter((n) => n.offsetParent !== null)
          .map((n) => n.getBoundingClientRect().height),
      }));
      expect(sizes.wide).toBe(false);
      expect(sizes.heights.length).toBeGreaterThan(8);
      sizes.heights.forEach((h) => expect(h).toBeGreaterThanOrEqual(47.5));
      const box = await page.locator('#pal-players-add').boundingBox();
      const viewport = page.viewportSize();
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
      expect(box.y).toBeGreaterThan(viewport.height / 2);
    }
  );
});
