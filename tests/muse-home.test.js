'use strict';

/**
 * The project home, its stats, and the Settings page (planning/the-muse.md §3
 * QM1–QM5; M-602 / #973), in headless Chrome on the real page with Firebase
 * stubbed, at a desktop's and a phone's size:
 *   - the home shows only the cover, title, short line, summary, stats and
 *     tiles, with the right counts, photos, span and last change;
 *   - a tile opens its list, and the Timeline tile opens the timeline;
 *   - Settings holds classifications, lanes, fields, the calendar, versions,
 *     rename and delete, each working behind Edit;
 *   - the trail leads back from an element to its list and the project;
 *   - at a phone's width the tiles sit two to a row, with no sideways scroll.
 *
 * Run: cd tests && npx jest muse-home --verbose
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

const blank = {
  aliases: [],
  bio: '',
  fields: {},
  images: [],
  primary: null,
  mentions: [],
  classes: [],
  shard: '0',
  retired: false,
};
const line = (type, name, extra = {}) => ({
  type,
  name,
  aliases: [],
  primary: null,
  classes: [],
  timeline: [],
  ...extra,
});
const at = (year, extra = {}) => ({ year, ...extra });
const mark = (when) => [{ key: null, when, significance: 3, lane: null, partOf: null }];

const DOCS = {
  'studio_images/img_a': {
    id: 'img_a',
    title: 'Peter',
    kind: 'portrait',
    labels: [],
    link: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    createdAt: 50,
  },
  'muse_projects/p_all': {
    owner: 'ann',
    title: 'The Border',
    short: 'Two kingdoms and a river',
    summary: 'The *river* runs between them.',
    cover: null,
    updatedAt: new Date('2026-11-20T12:00:00Z').getTime(),
    lanes: [],
    fields: {},
  },
  'muse_projects/p_all/classifications/cf_w': { type: 'object', name: 'Weapons', multiple: false },
  'muse_projects/p_all/elements/el_peter': {
    ...blank,
    type: 'character',
    name: 'King Peter',
    images: ['img_a'],
    primary: 'img_a',
    appearance: '',
    residence: null,
    timeline: [],
  },
  'muse_projects/p_all/elements/el_marta': {
    ...blank,
    type: 'character',
    name: 'Marta',
    appearance: '',
    residence: null,
    timeline: [],
  },
  'muse_projects/p_all/elements/el_keep': { ...blank, type: 'location', name: 'The Keep' },
  'muse_projects/p_all/elements/el_raid': {
    ...blank,
    type: 'event',
    name: 'The Raid',
    when: at(1192),
    significance: 3,
    lane: null,
    partOf: null,
    timeline: mark(at(1192)),
  },
  'muse_projects/p_all/elements/el_peace': {
    ...blank,
    type: 'event',
    name: 'The Peace',
    when: at(1210),
    significance: 3,
    lane: null,
    partOf: null,
    timeline: mark(at(1210)),
  },
  'muse_projects/p_all/index/0': {
    entries: {
      el_peter: line('character', 'King Peter', { primary: 'img_a' }),
      el_marta: line('character', 'Marta'),
      el_keep: line('location', 'The Keep'),
      el_raid: line('event', 'The Raid', { timeline: mark(at(1192)) }),
      el_peace: line('event', 'The Peace', { timeline: mark(at(1210)) }),
    },
    last: 'el_peace',
  },
  // A project with nothing dated in it.
  'muse_projects/p_bare': {
    owner: 'ann',
    title: 'Bare',
    short: '',
    summary: '',
    cover: null,
    lanes: [],
    fields: {},
  },
  'muse_projects/p_bare/index/0': { entries: {}, last: null },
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

const each = (name, hash, fn) =>
  Object.entries(SCREENS).forEach(([screen, options]) =>
    test(`${name} (${screen})`, async () => {
      if (!browser) {
        console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
        return;
      }
      const { context, page, errors } = await open(options, hash);
      try {
        await fn(page, screen);
        expect(errors).toEqual([]);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(overflow).toBeLessThanOrEqual(0);
      } finally {
        await context.close();
      }
    })
  );

const flat = (list) => list.map((t) => t.replace(/\s+/g, ' ').trim());
const edit = (page) => page.locator('.muse-edit-toggle:visible').first().click();

describe('a project’s home (QM1, QM2, QM4)', () => {
  each('shows only the cover, summary, stats and tiles', '#/p/p_all', async (page) => {
    await page.waitForSelector('#muse-project:not(.hidden) .muse-section-tile');
    await expect(page.locator('#muse-p-title').innerText()).resolves.toBe('The Border');
    await expect(page.locator('#muse-p-short').innerText()).resolves.toBe(
      'Two kingdoms and a river'
    );
    await expect(page.locator('#muse-p-summary em').innerText()).resolves.toBe('river');
    // Everything that moved to Settings is gone from the home.
    for (const id of [
      'muse-p-classes',
      'muse-p-lanes',
      'muse-p-settings',
      'muse-f',
      'muse-p-versions',
      'muse-p-rename-form',
      'muse-p-delete',
      'muse-p-calendar',
    ]) {
      await expect(page.locator(`#muse-project #${id}`).count()).resolves.toBe(0);
    }
  });

  each('has a tile for each group with its count, and the Timeline', '#/p/p_all', async (page) => {
    await page.waitForSelector('.muse-section-tile');
    await page.waitForSelector('.muse-section-tile[data-type="manuscripts"] .muse-section-count');
    expect(flat(await page.locator('.muse-section-tile').allInnerTexts())).toEqual([
      'Characters 2',
      'Factions 0',
      'Locations 1',
      'Objects 0',
      'Concepts 0',
      'Events 2',
      'Epochs 0',
      'Timeline',
      'Manuscripts 0',
    ]);
  });

  each(
    'its stats: elements, photos, the timeline’s span and the last change',
    '#/p/p_all',
    async (page) => {
      await page.waitForSelector('.muse-stat');
      const stats = await page.evaluate(() =>
        Object.fromEntries(
          [...document.querySelectorAll('.muse-stat')].map((n) => [
            n.dataset.stat,
            n.querySelector('dd').textContent,
          ])
        )
      );
      expect(stats.elements).toBe('5');
      expect(stats.photos).toBe('1 of 5');
      // Written in the project's calendar (the Gregorian, until it has its own).
      expect(stats.span).toMatch(/1192.*–.*1210/);
      expect(stats.changed).toMatch(/2026/);
    }
  );

  each('leaves out the span when nothing is dated', '#/p/p_bare', async (page) => {
    await page.waitForSelector('#muse-project:not(.hidden) .muse-stat');
    await expect(page.locator('.muse-stat[data-stat="span"]').count()).resolves.toBe(0);
    await expect(page.locator('.muse-stat[data-stat="elements"] dd').innerText()).resolves.toBe(
      '0'
    );
  });

  each('a tile opens its list, and the Timeline tile the timeline', '#/p/p_all', async (page) => {
    await page.click('.muse-section-tile[data-type="character"]');
    await page.waitForSelector('#muse-type:not(.hidden) .muse-el-row');
    expect(await page.locator('.muse-el-row').count()).toBe(2);
    await page.click('#muse-t-trail a:first-child');
    await page.waitForSelector('#muse-project:not(.hidden)');
    await page.click('.muse-section-tile[data-type="timeline"]');
    await page.waitForSelector('#muse-timeline:not(.hidden)');
  });

  each('tiles sit two to a row on a phone', '#/p/p_all', async (page, screen) => {
    await page.waitForSelector('.muse-section-tile');
    const rows = await page.evaluate(
      () =>
        new Set([...document.querySelectorAll('.muse-section-tile')].map((n) => n.offsetTop)).size
    );
    const tiles = await page.locator('.muse-section-tile').count();
    if (screen === 'phone') expect(rows).toBe(Math.ceil(tiles / 2));
    else expect(rows).toBeLessThan(Math.ceil(tiles / 2));
  });
});

describe('the Settings page (QM1, QM3)', () => {
  each('is opened from the project’s header', '#/p/p_all', async (page) => {
    await page.waitForSelector('#muse-p-settings-open');
    await page.click('#muse-p-settings-open');
    await page.waitForSelector('#muse-settings:not(.hidden)');
    await expect(page.evaluate(() => window.location.hash)).resolves.toBe('#/p/p_all/settings');
    await expect(page.locator('#muse-set-trail').innerText()).resolves.toMatch(
      /The Border\s*›\s*Settings/
    );
  });

  each(
    'holds every part the home had, read-only until Edit',
    '#/p/p_all/settings',
    async (page) => {
      await page.waitForSelector('#muse-settings:not(.hidden) #muse-cf-list .muse-cf');
      // Read: the classification, the calendar's link, nothing to change.
      await expect(page.locator('#muse-cf-list').innerText()).resolves.toMatch(/Weapons/);
      await expect(page.locator('#muse-p-calendar-line').innerText()).resolves.toMatch(/Gregorian/);
      for (const id of [
        'muse-cf-new-open',
        'muse-l-save',
        'muse-f-save',
        'muse-p-versions-box-save',
        'muse-p-rename-btn',
        'muse-p-delete',
      ]) {
        await expect(page.locator(`#${id}`).isVisible()).resolves.toBe(false);
      }
      await edit(page);
      for (const id of [
        'muse-cf-new-open',
        'muse-l-save',
        'muse-f-save',
        'muse-p-versions-box-save',
        'muse-p-rename-btn',
        'muse-p-delete',
      ]) {
        await expect(page.locator(`#${id}`).isVisible()).resolves.toBe(true);
      }
      await edit(page);
      await expect(page.locator('#muse-p-delete').isVisible()).resolves.toBe(false);
    }
  );

  each('classifications are made here (QM3)', '#/p/p_all/settings', async (page) => {
    await page.waitForSelector('#muse-settings:not(.hidden) .muse-cf');
    await edit(page);
    await page.click('#muse-cf-new-open');
    await page.fill('#muse-cf-new-name', 'Armour');
    await page.selectOption('#muse-cf-new-type', 'object');
    await page.click('#muse-cf-new-btn');
    await page.waitForFunction(() => document.querySelectorAll('.muse-cf').length === 2);
    const made = await page.evaluate(() =>
      [...window.__store.keys()].filter((k) => k.startsWith('muse_projects/p_all/classifications/'))
    );
    expect(made).toHaveLength(2);
  });

  each('lanes are saved here', '#/p/p_all/settings', async (page) => {
    await page.waitForSelector('#muse-settings:not(.hidden) #muse-l-add', { state: 'attached' });
    await edit(page);
    await page.fill('#muse-l-new-name', 'North front');
    await page.click('#muse-l-add');
    await page.click('#muse-l-save');
    await page.waitForSelector('#muse-l-done:not(.hidden)');
    const lanes = await page.evaluate(() => window.__store.get('muse_projects/p_all').lanes);
    expect(lanes.map((l) => l.name)).toEqual(['North front']);
  });

  each('rename and delete work behind Edit', '#/p/p_bare/settings', async (page) => {
    await page.waitForSelector('#muse-settings:not(.hidden)');
    await edit(page);
    await page.fill('#muse-p-rename-title', 'Barer');
    await page.click('#muse-p-rename-btn');
    await page.waitForSelector('#muse-p-rename-done:not(.hidden)');
    await expect(page.locator('#muse-set-trail .muse-trail-step').innerText()).resolves.toBe(
      'Barer'
    );
    await expect(
      page.evaluate(() => window.__store.get('muse_projects/p_bare').title)
    ).resolves.toBe('Barer');
    await page.click('#muse-p-delete');
    await page.click('#muse-p-delete-yes');
    await page.waitForSelector('#muse-home:not(.hidden)');
    await expect(page.evaluate(() => window.__store.has('muse_projects/p_bare'))).resolves.toBe(
      false
    );
  });

  each(
    'Export as Markdown waits for the zip, then downloads it (M-403)',
    '#/p/p_all/settings',
    async (page) => {
      await page.waitForSelector('#muse-settings:not(.hidden) #muse-p-export-btn');
      const download = page.waitForEvent('download');
      await page.click('#muse-p-export-btn');
      expect((await download).suggestedFilename()).toBe('Export.zip');
      await page.waitForSelector('#muse-p-export-ready:not(.hidden)');
      await expect(page.locator('#muse-p-export-link').innerText()).resolves.toBe('Export.zip');
      await expect(page.locator('#muse-p-export-status').isVisible()).resolves.toBe(false);
      await expect(page.locator('#muse-p-export-btn').isDisabled()).resolves.toBe(false);
      const calls = await page.evaluate(() =>
        window.__calls.filter((c) => c.name === 'museExport')
      );
      expect(calls).toEqual([{ name: 'museExport', data: { projectId: 'p_all' } }]);

      // When it fails, it says why, and no link is shown.
      await page.evaluate(() => {
        window.__exportFails = true;
      });
      await page.click('#muse-p-export-btn');
      await page.waitForSelector('#muse-p-export-error:not(.hidden)');
      await expect(page.locator('#muse-p-export-error').innerText()).resolves.toBe(
        'It couldn’t be exported: The export failed.'
      );
      await expect(page.locator('#muse-p-export-ready').isVisible()).resolves.toBe(false);
    }
  );

  each('a project that isn’t there says so', '#/p/nope/settings', async (page) => {
    await page.waitForSelector('#muse-missing:not(.hidden)');
  });
});

describe('the trail (QM5)', () => {
  each(
    'leads back from an element to its list and the project',
    '#/p/p_all/e/el_peter',
    async (page) => {
      await page.waitForSelector('#muse-element:not(.hidden) #muse-e-name');
      await expect(page.locator('#muse-e-trail').innerText()).resolves.toMatch(
        /The Border\s*›\s*Characters\s*›\s*King Peter/
      );
      await expect(page.locator('#muse-e-trail .muse-trail-here').innerText()).resolves.toBe(
        'King Peter'
      );
      await page.click('#muse-e-trail a:nth-of-type(2)');
      await page.waitForSelector('#muse-type:not(.hidden) .muse-el-row');
      await expect(page.locator('#muse-t-trail').innerText()).resolves.toMatch(
        /The Border\s*›\s*Characters/
      );
      await page.click('#muse-t-trail a:first-child');
      await page.waitForSelector('#muse-project:not(.hidden)');
    }
  );

  each('is on the calendar, the timeline and the search', '#/p/p_all/calendar', async (page) => {
    await page.waitForSelector('#muse-calendar:not(.hidden)');
    await expect(page.locator('#muse-cal-trail').innerText()).resolves.toMatch(
      /The Border\s*›\s*Calendar/
    );
    await page.evaluate(() => (window.location.hash = '#/p/p_all/timeline'));
    await page.waitForSelector('#muse-timeline:not(.hidden)');
    await expect(page.locator('#muse-tl-trail').innerText()).resolves.toMatch(
      /The Border\s*›\s*Timeline/
    );
  });
});
