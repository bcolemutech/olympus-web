'use strict';

/**
 * Browsing and reverting versions on the page (planning/the-muse.md §3
 * VR1–VR4; M-401 / #992), in headless Chrome on the real page with Firebase
 * stubbed: an element's versions show only while editing, listed newest
 * first with who kept them; opening one shows only the fields that changed,
 * the bio's words removed and added; reverting asks first, keeps the present
 * as a version, and the page then reads the old text; Done hides it all. A
 * class's and the project's (on Settings) are listed the same way.
 *
 * Run: cd tests && npx jest muse-versions-page --verbose
 */

const { serveFixtures } = require('./helpers/fixture-server');
const { stub } = require('./helpers/muse-stub');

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

const SCREENS = {
  desktop: { viewport: { width: 1280, height: 900 } },
  phone: devices['iPhone 13'] || { viewport: { width: 390, height: 844 }, hasTouch: true },
};

const PETER = 'muse_projects/p1/elements/el_peter';
const peter = (bio, name = 'King Peter') => ({
  type: 'character',
  name,
  aliases: [],
  bio,
  fields: {},
  images: [],
  primary: null,
  mentions: [],
  classes: [],
  timeline: [],
  first: bio,
  appearance: '',
  residence: null,
  shard: '0',
  retired: false,
  createdAt: 1,
  updatedAt: 9,
});

const DOCS = {
  'muse_projects/p1': {
    owner: 'ann',
    title: 'The Border',
    short: '',
    summary: 'Two kingdoms.',
    cover: null,
    createdAt: 1,
    updatedAt: 9,
  },
  'muse_projects/p1/index/0': {
    entries: {
      el_peter: {
        type: 'character',
        name: 'King Peter',
        aliases: [],
        primary: null,
        classes: [],
        timeline: [],
        first: 'He rode south to war.',
      },
    },
    last: 'el_peter',
  },
  [PETER]: peter('He rode south to war.'),
  'muse_projects/p1/versions/v_old': {
    of: PETER,
    snapshot: peter('He rode north to war.'),
    name: 'Before the war',
    by: 'page',
    at: 100,
  },
  'muse_projects/p1/versions/v_mcp': {
    of: PETER,
    snapshot: peter('He rode south to war.'),
    name: null,
    by: 'mcp',
    at: 200,
  },
  'muse_projects/p1/versions/v_project': {
    of: 'muse_projects/p1',
    snapshot: { owner: 'ann', title: 'The Old Border', short: '', summary: 'Two kingdoms.' },
    name: 'First draft',
    by: 'page',
    at: 50,
  },
  'muse_projects/p1/classifications/cf_w': { type: 'object', name: 'Weapons', multiple: false },
  'muse_projects/p1/classes/cl_sword': {
    classification: 'cf_w',
    parent: null,
    depth: 1,
    name: 'Sword',
    description: 'A blade.',
    images: [],
    primary: null,
    mentions: [],
  },
  'muse_projects/p1/versions/v_class': {
    of: 'muse_projects/p1/classes/cl_sword',
    snapshot: { name: 'Swords', description: 'A blade.', images: [], primary: null },
    name: null,
    by: 'page',
    at: 60,
  },
};

async function open(options, hash) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/__/firebase/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' })
  );
  await page.addInitScript(stub, { apps: ['muse'], docs: DOCS });
  await page.goto(`${origin}/apps/muse/index.html${hash}`);
  return { context, page, errors };
}

const toggle = (page) => page.locator('.muse-edit-toggle:visible').first();
const rows = (page, box) =>
  page.$$eval(`#${box}-list .muse-v-row`, (list) =>
    list.map((r) => [...r.children].map((c) => c.textContent))
  );

const each = (name, fn) =>
  Object.entries(SCREENS).forEach(([screen, options]) =>
    test(`${name} (${screen})`, async () => {
      if (!browser) {
        console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
        return;
      }
      const { context, page, errors } = await open(options, '#/p/p1/e/el_peter');
      try {
        await page.waitForSelector('#muse-element:not(.hidden)');
        await fn(page, screen);
        expect(errors).toEqual([]);
      } finally {
        await context.close();
      }
    })
  );

describe('an element’s versions', () => {
  each('show only while editing, and Done hides them', async (page) => {
    await expect(page.locator('#muse-e-versions-box-show').isVisible()).resolves.toBe(false);
    await toggle(page).click();
    await page.waitForSelector('#muse-e-versions-box-show:visible');
    await page.click('#muse-e-versions-box-show');
    await page.waitForSelector('#muse-e-versions-box-list .muse-v-row');
    await toggle(page).click();
    await expect(page.locator('#muse-e-versions-box-show').isVisible()).resolves.toBe(false);
    await expect(page.locator('#muse-e-versions-box-list .muse-v-row').count()).resolves.toBe(0);
  });

  each('are listed newest first, with who kept them', async (page) => {
    await toggle(page).click();
    await page.click('#muse-e-versions-box-show');
    await page.waitForSelector('#muse-e-versions-box-list .muse-v-row');
    const listed = await rows(page, 'muse-e-versions-box');
    expect(listed.map((r) => r[0])).toEqual(['Kept before Claude changed it', 'Before the war']);
    expect(listed[0][1]).toMatch(/^by Claude · /);
    expect(listed[1][1]).toMatch(/^by you · /);
  });

  each('one opened shows only what changed, the words removed and added', async (page) => {
    await toggle(page).click();
    await page.click('#muse-e-versions-box-show');
    await page.click('#muse-e-versions-box-list .muse-v-item[data-version="v_old"] .muse-v-row');
    await page.waitForSelector('.muse-v-change');
    const keys = await page.$$eval('.muse-v-change', (list) => list.map((c) => c.dataset.key));
    expect(keys).toEqual(['bio']);
    await expect(page.textContent('.muse-v-change del')).resolves.toBe('north');
    await expect(page.textContent('.muse-v-change ins')).resolves.toBe('south');
    // The one kept before Claude's change matches now: nothing changed.
    await page.click('#muse-e-versions-box-list .muse-v-item[data-version="v_mcp"] .muse-v-row');
    await page.waitForSelector('text=Nothing has changed since this version.');
    await expect(page.locator('#muse-e-versions-box-revert').count()).resolves.toBe(0);
  });

  each('reverting asks first, keeps the present, and the page reads the old text', async (page) => {
    await toggle(page).click();
    await page.click('#muse-e-versions-box-show');
    await page.click('#muse-e-versions-box-list .muse-v-item[data-version="v_old"] .muse-v-row');
    await page.click('#muse-e-versions-box-revert');
    await expect(page.locator('#muse-e-versions-box-revert-yes').isVisible()).resolves.toBe(true);
    await page.click('#muse-e-versions-box-revert-no');
    await expect(page.locator('#muse-e-versions-box-revert-yes').isVisible()).resolves.toBe(false);
    await page.click('#muse-e-versions-box-revert');
    await page.click('#muse-e-versions-box-revert-yes');
    await page.waitForSelector('#muse-e-versions-box-done:not(.hidden)');
    await expect(page.textContent('#muse-e-versions-box-done')).resolves.toBe(
      'Reverted to “Before the war”.'
    );
    await expect(page.textContent('#muse-e-bio')).resolves.toContain('He rode north to war.');
    const stored = await page.evaluate(() => {
      const store = window.__store;
      const kept = [...store.keys()]
        .filter((p) => p.startsWith('muse_projects/p1/versions/'))
        .map((p) => store.get(p))
        .find((v) => v.name === 'Before reverting to “Before the war”');
      return {
        bio: store.get('muse_projects/p1/elements/el_peter').bio,
        line: store.get('muse_projects/p1/index/0').entries.el_peter.first,
        kept: kept && { by: kept.by, bio: kept.snapshot.bio },
      };
    });
    expect(stored).toEqual({
      bio: 'He rode north to war.',
      line: 'He rode north to war.',
      kept: { by: 'page', bio: 'He rode south to war.' },
    });
    // The list is shown again, the version that kept the present first.
    await page.waitForSelector('#muse-e-versions-box-list .muse-v-row');
    const listed = await rows(page, 'muse-e-versions-box');
    expect(listed[0][0]).toBe('Before reverting to “Before the war”');
  });
});

describe('a class’s and the project’s versions', () => {
  test('are listed on their pages while editing, and compared', async () => {
    if (!browser) return;
    const { context, page, errors } = await open(SCREENS.desktop, '#/p/p1/c/cl_sword');
    try {
      await page.waitForSelector('#muse-class:not(.hidden)');
      await toggle(page).click();
      await page.click('#muse-c-versions-box-show');
      await page.waitForSelector('#muse-c-versions-box-list .muse-v-row');
      expect((await rows(page, 'muse-c-versions-box')).map((r) => r[0])).toEqual([
        'Saved without a name',
      ]);
      await page.click('#muse-c-versions-box-list .muse-v-row');
      await page.waitForSelector('.muse-v-change');
      await expect(page.textContent('.muse-v-change dd')).resolves.toBe('Swords');

      await page.evaluate(() => (window.location.hash = '#/p/p1/settings'));
      await page.waitForSelector('#muse-settings:not(.hidden)');
      await toggle(page).click();
      await page.click('#muse-p-versions-box-show');
      await page.waitForSelector('#muse-p-versions-box-list .muse-v-row');
      expect((await rows(page, 'muse-p-versions-box')).map((r) => r[0])).toEqual(['First draft']);
      await page.click('#muse-p-versions-box-list .muse-v-row');
      await page.waitForSelector('.muse-v-change');
      const keys = await page.$$eval('.muse-v-change', (list) => list.map((c) => c.dataset.key));
      expect(keys).toEqual(['title']);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
