'use strict';

/**
 * One Edit button on every page (planning/the-muse.md §3 QM9–QM14; M-601 /
 * #972), in headless Chrome on the real page with Firebase stubbed, on every
 * page QM13 names: your projects, a project, its settings, a group's list, an element, a location's schematic, a class,
 * the calendar and the timeline.
 *
 * On each, at a desktop and a phone's size:
 *   - with Edit off, no control that changes anything is in the page: none
 *     shown, and Tab reaches none, only what reads it (links, filters, zoom,
 *     the photos and the schematic's pins);
 *   - with Edit on, every control the page had before M-601 is there;
 *   - Done hides them again.
 * And: an unsaved part warns on Done and on leaving the page, and staying
 * keeps it; editing belongs to its page; photos are browsed without it.
 *
 * Run: cd tests && npx jest muse-edit --verbose
 */

const { serveFixtures, routeUnpkg } = require('./helpers/fixture-server');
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

const picture = (fill) =>
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="${fill}"/></svg>`
  );
const image = (id, title, fill) => ({
  id,
  title,
  kind: 'portrait',
  labels: [],
  link: picture(fill),
  createdAt: 50,
});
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
const RAID = { year: 1192, month: 5, day: 1 };
const RAID_LINE = [{ key: null, when: RAID, significance: 3, lane: 'lnorth', partOf: null }];

// One project with something on every page.
const DOCS = {
  'studio_images/img_a': image('img_a', 'Peter crowned', '#c60'),
  'studio_images/img_b': image('img_b', 'Peter at sea', '#06c'),
  'muse_projects/p_all': {
    owner: 'ann',
    title: 'The Border',
    short: 'Two kingdoms and a river',
    summary: 'The *river* runs between them.',
    cover: null,
    updatedAt: 9,
    lanes: [{ id: 'lnorth', name: 'North front', element: null }],
    fields: { character: [{ key: 'born_ab', label: 'Born', kind: 'date' }] },
  },
  'muse_projects/p_all/classifications/cf_w': { type: 'object', name: 'Weapons', multiple: false },
  'muse_projects/p_all/classes/cl_sword': {
    classification: 'cf_w',
    parent: null,
    depth: 1,
    name: 'Sword',
    description: 'A blade longer than a knife.',
    images: ['img_a', 'img_b'],
    primary: 'img_a',
    mentions: [],
  },
  'muse_projects/p_all/classes/cl_long': {
    classification: 'cf_w',
    parent: 'cl_sword',
    depth: 2,
    name: 'Longsword',
    description: '',
    images: [],
    primary: null,
    mentions: [],
  },
  'muse_projects/p_all/elements/el_peter': {
    ...blank,
    type: 'character',
    name: 'King Peter',
    bio: 'He rules the north.',
    images: ['img_a', 'img_b'],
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
  'muse_projects/p_all/elements/el_blade': {
    ...blank,
    type: 'object',
    name: 'A rusted blade',
    classes: ['cl_sword'],
  },
  'muse_projects/p_all/elements/el_raid': {
    ...blank,
    type: 'event',
    name: 'The Raid',
    when: RAID,
    significance: 3,
    lane: 'lnorth',
    partOf: null,
    timeline: RAID_LINE,
  },
  'muse_projects/p_all/index/0': {
    entries: {
      el_peter: line('character', 'King Peter', { primary: 'img_a' }),
      el_marta: line('character', 'Marta'),
      el_keep: line('location', 'The Keep'),
      el_blade: line('object', 'A rusted blade', { classes: ['cl_sword'] }),
      el_raid: line('event', 'The Raid', { timeline: RAID_LINE }),
    },
    last: 'el_raid',
  },
  'muse_projects/p_all/relationships/r1': {
    a: 'el_marta',
    b: 'el_peter',
    aToB: 'mother of',
    bToA: 'son of',
    description: '',
    ends: ['el_marta', 'el_peter'],
  },
  'muse_projects/p_all/schematics/sc_ground': {
    element: 'el_keep',
    name: 'Ground floor',
    order: 0,
    image: 'img_a',
    points: [{ id: 'p1', name: 'Stair', description: '', x: 0.5, y: 0.5, link: null }],
    links: [],
  },
  // A manuscript with an act and two chapters, one retired (M-501).
  'muse_projects/p_all/manuscripts/ms_road': {
    title: 'The Road',
    peek: 'A long walk.',
    order: 0,
    acts: [{ id: 'aone', title: 'One' }],
    contents: {
      ch_a: { act: 'aone', place: 0, title: 'Setting out', status: 'draft', words: 3 },
    },
    createdAt: 5,
    updatedAt: 5,
  },
  'muse_projects/p_all/chapters/ch_a': {
    manuscript: 'ms_road',
    title: 'Setting out',
    status: 'draft',
    text: 'We set out.',
    notes: 'A note.',
    words: 3,
    mentions: [],
    images: [],
    retired: false,
    createdAt: 5,
    updatedAt: 5,
  },
  'muse_projects/p_all/chapters/ch_b': {
    manuscript: 'ms_road',
    title: 'Cut',
    status: 'idea',
    text: 'Gone.',
    notes: '',
    words: 1,
    mentions: [],
    images: [],
    retired: true,
    createdAt: 5,
    updatedAt: 6,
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
  await routeUnpkg(page);
  await page.addInitScript(stub, { apps: ['muse'], docs: DOCS });
  await page.goto(`${origin}/apps/muse/index.html${hash}`);
  return { context, page, errors };
}

const each = (name, fn) =>
  Object.entries(SCREENS).forEach(([screen, options]) =>
    test(`${name} (${screen})`, async () => {
      if (!browser) {
        console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
        return;
      }
      const { context, page, errors } = await open(options, '');
      try {
        await page.waitForSelector('#muse-home:not(.hidden)');
        await fn(page, screen);
        expect(errors).toEqual([]);
      } finally {
        await context.close();
      }
    })
  );

const go = async (page, hash, ready) => {
  await page.evaluate((h) => (window.location.hash = h), hash);
  await page.waitForSelector(ready);
};

const editing = (page) => page.evaluate(() => window.Muse.editing.on());
const toggle = (page) => page.locator('.muse-edit-toggle:visible').first();

// Every control shown in the page (not the shared header's), as a name: its
// id, else its tag, first class and words. A disabled one counts: it is seen.
const shownControls = (page) =>
  page.evaluate(() => {
    const SELECTOR =
      'button, input, select, textarea, summary, [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
    return [...document.getElementById('app-main').querySelectorAll(SELECTOR)]
      .filter((n) => n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden')
      .map(
        (n) =>
          n.id ||
          `${n.tagName.toLowerCase()}.${n.classList[0] || ''}:${(n.textContent || '').trim()}`
      );
  });

// What Tab reaches in the page, from the top: names as above, links apart.
const tabbed = async (page, presses = 80) => {
  await page.evaluate(() => {
    if (document.activeElement) document.activeElement.blur();
    window.scrollTo(0, 0);
  });
  const seen = [];
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(() => {
      const n = document.activeElement;
      if (!n || n === document.body) return null;
      if (!document.getElementById('app-main').contains(n)) return null;
      if (n.tagName === 'A') return null;
      return (
        n.id || `${n.tagName.toLowerCase()}.${n.classList[0] || ''}:${(n.textContent || '').trim()}`
      );
    });
    if (at) seen.push(at);
  }
  return [...new Set(seen)];
};

// The controls that only read, allowed while Edit is off: the Edit itself,
// the photos shown large, the schematic's tabs, pins, rows, zoom and full
// screen, the timeline's canvas, lanes shown, filters, zoom and card, the
// print buttons and the project's print choices (M-402), and a chapter's
// size and width (M-501).
const READING = [
  /^muse-(home|p|set|t|e|c|cal|tl|ml|ms|ch)-edit$/,
  /^muse-ch-(smaller|larger|narrower|wider)$/,
  /^button\.muse-photo-frame:/,
  /^button\.muse-sc-tab:/,
  /^button\.muse-sc-pin:/,
  /^button\.muse-sc-row:/,
  /^muse-sc-(full|in|out|fit|full-close|full-points)$/,
  /^muse-sc-full-edit$/,
  /^muse-t-filter$/,
  /^muse-t-filter-open$/,
  /^button\.muse-fold-btn:/,
  /^muse-tl-(canvas|class|concern|in|out|all|card-close)$/,
  /^button\.muse-chip:/,
  /^muse-(e|c|tl|sc)-print$/,
  /^muse-p-print-/,
  /^muse-p-export-/,
  /^muse-ms-print-/,
  // A bookmark is the reader's own marker, kept like the text's size (M-503; MS3).
  /^muse-ch-bookmark$/,
  // The reader opens from a chapter (M-702; RD1).
  /^muse-ch-read$/,
];
const reading = (name) => READING.some((re) => re.test(name));

const expectReading = async (page) => {
  expect(await editing(page)).toBe(false);
  const shown = await shownControls(page);
  expect(shown.filter((n) => !reading(n))).toEqual([]);
};

// The pages, each with what Edit shows: every change control it had before
// M-601 (the inventory in the PR), and what shows when it is the phone's.
const PAGES = [
  {
    name: 'your projects',
    hash: '#/',
    ready: '#muse-home:not(.hidden) .muse-project-card',
    editOnly: ['#muse-new-open'],
  },
  {
    name: 'a project',
    hash: '#/p/p_all',
    ready: '#muse-project:not(.hidden) .muse-section-tile',
    editOnly: [
      '#muse-p-head-title',
      '#muse-p-head-short',
      '#muse-p-cover-upload',
      '#muse-p-cover-pick',
      '#muse-p-head-save',
      '#muse-p-head-cancel',
      '#muse-p-summary-text',
      '#muse-p-summary-write',
      '#muse-p-summary-show',
      '#muse-p-summary-save',
      '#muse-p-summary-cancel',
    ],
  },
  {
    name: 'its settings',
    hash: '#/p/p_all/settings',
    ready: '#muse-settings:not(.hidden) #muse-cf-list .muse-cf',
    editOnly: [
      '#muse-cf-new-open',
      '.muse-cf-add',
      '.muse-cf-rename',
      '.muse-cf-mode-btn',
      '.muse-cf-delete',
      '.muse-tree-item[data-id="cl_sword"] .muse-tree-add',
      '.muse-tree-item[data-id="cl_sword"] .muse-tree-rename',
      '.muse-tree-item[data-id="cl_sword"] .muse-tree-delete',
      '.muse-l-row .muse-l-name',
      '.muse-l-row .muse-l-element',
      '#muse-l-new-name',
      '#muse-l-add',
      '#muse-l-save',
      '#muse-l-reset',
      '#muse-f-types [data-type="character"]',
      '.muse-f-row .muse-f-label',
      '#muse-f-new-label',
      '#muse-f-new-kind',
      '#muse-f-add',
      '#muse-f-save',
      '#muse-f-reset',
      '#muse-p-versions-box-name',
      '#muse-p-versions-box-save',
      '#muse-p-rename-title',
      '#muse-p-rename-btn',
      '#muse-p-delete',
    ],
  },
  {
    name: 'a group’s list',
    hash: '#/p/p_all/t/object',
    ready: '#muse-type:not(.hidden) .muse-el-row',
    editOnly: ['#muse-t-new-open'],
  },
  {
    name: 'an element',
    hash: '#/p/p_all/e/el_peter',
    ready: '#muse-element:not(.hidden) .muse-rel',
    editOnly: [
      '#muse-e-name-input',
      '#muse-e-aliases-input',
      '#muse-e-residence',
      '[data-field="born_ab"] .muse-date-year',
      '#muse-e-bio-input',
      '#muse-e-appearance-input',
      '#muse-e-save',
      '#muse-e-cancel',
      '.muse-photo[data-id="img_b"] .muse-photo-make-primary',
      '.muse-photo[data-id="img_b"] .muse-photo-earlier',
      '.muse-photo[data-id="img_a"] .muse-photo-later',
      '.muse-photo[data-id="img_a"] .muse-photo-remove',
      '#muse-e-photo-upload',
      '#muse-e-photo-pick',
      '#muse-r-add',
      '.muse-rel-actions button:has-text("Edit")',
      '.muse-rel-actions button:has-text("Remove")',
      '#muse-e-versions-box-name',
      '#muse-e-versions-box-save',
      '#muse-e-retire',
    ],
  },
  {
    name: 'a location’s schematic',
    hash: '#/p/p_all/e/el_keep',
    ready: '#muse-element:not(.hidden) .muse-sc-pin',
    editOnly: [
      '#muse-e-sc-new-name',
      '#muse-e-sc-photo-upload',
      '#muse-e-sc-photo-pick',
      '#muse-sc-name',
      '#muse-sc-rename',
      '#muse-sc-earlier',
      '#muse-sc-later',
      '.muse-sc-more summary',
      '#muse-sc-remove',
      '#muse-sc-add-point',
      '#muse-e-sc-versions-box-name',
      '#muse-e-sc-versions-box-save',
    ],
  },
  {
    name: 'a class',
    hash: '#/p/p_all/c/cl_sword',
    ready: '#muse-class:not(.hidden) .muse-photo',
    editOnly: [
      '#muse-c-name-input',
      '#muse-c-text',
      '#muse-c-write',
      '#muse-c-show',
      '#muse-c-save',
      '#muse-c-cancel',
      '.muse-photo[data-id="img_b"] .muse-photo-make-primary',
      '.muse-photo[data-id="img_a"] .muse-photo-remove',
      '#muse-c-photo-upload',
      '#muse-c-photo-pick',
      '#muse-c-sub-open',
      '#muse-c-versions-box-name',
      '#muse-c-versions-box-save',
      '#muse-c-delete',
    ],
  },
  {
    name: 'the calendar',
    hash: '#/p/p_all/calendar',
    ready: '#muse-calendar:not(.hidden) .muse-cal-read',
    editOnly: [
      '#muse-cal-format-pick',
      '#muse-cal-format',
      '.muse-cal-row[data-month="1"] input',
      '.muse-cal-row[data-month="1"] .muse-cal-remove',
      '#muse-cal-month-add',
      '#muse-cal-weekday-add',
      '#muse-cal-season-add',
      '#muse-cal-era-add',
      '#muse-cal-first',
      '#muse-cal-hours',
      '#muse-cal-minutes',
      '#muse-cal-save',
      '#muse-cal-reset',
      '#muse-cal-gregorian',
      '#muse-cal-blank',
    ],
  },
  {
    name: 'the manuscripts',
    hash: '#/p/p_all/manuscripts',
    ready: '#muse-manuscripts:not(.hidden) .muse-ms-row',
    editOnly: ['#muse-ml-new-open', '.muse-ms-row-tools button'],
  },
  {
    name: 'a manuscript',
    hash: '#/p/p_all/ms/ms_road',
    ready: '#muse-manuscript:not(.hidden) .muse-ms-chapter',
    editOnly: [
      '#muse-ms-title-input',
      '#muse-ms-peek-input',
      '#muse-ms-save',
      '#muse-ms-cancel',
      '.muse-ms-act-edit input',
      '.muse-ms-chapter .muse-ms-move',
      '[aria-label="Retire Setting out"]',
      '#muse-ms-chapter-open',
      '#muse-ms-act-open',
      '[aria-label="Bring Cut back"]',
      '#muse-ms-versions-box-save',
      '#muse-ms-delete',
    ],
  },
  {
    name: 'a chapter',
    hash: '#/p/p_all/ms/ms_road/ch_a',
    ready: '#muse-chapter:not(.hidden) .muse-ch-block',
    editOnly: [
      '#muse-ch-title-input',
      '#muse-ch-status',
      '#muse-ch-notes-input',
      '#muse-ch-bar',
      '#muse-ch-image',
      '#muse-ch-full',
      '#muse-ch-versions-box-save',
      '#muse-ch-retire',
    ],
  },
  {
    name: 'the timeline',
    hash: '#/p/p_all/timeline',
    ready: '#muse-timeline:not(.hidden)',
    editOnly: ['#muse-tl-edit-hint'],
    phone: 'list', // a list by date: nothing to edit, so no Edit
  },
];

describe('every page opens read-only, and its one Edit shows every change control (QM9–QM13)', () => {
  PAGES.forEach((p) => {
    each(p.name, async (page, screen) => {
      await go(page, p.hash, p.ready);
      // Reading: nothing that changes anything is shown, or reached by Tab.
      await expectReading(page);
      expect((await tabbed(page)).filter((n) => !reading(n))).toEqual([]);
      if (screen === 'phone' && p.phone === 'list') {
        await expect(page.locator('.muse-edit-toggle:visible').count()).resolves.toBe(0);
        return;
      }
      await expect(toggle(page).innerText()).resolves.toMatch(/^edit$/i);
      await expect(toggle(page).getAttribute('aria-pressed')).resolves.toBe('false');

      // Edit: every control the page had is there.
      await toggle(page).click();
      expect(await editing(page)).toBe(true);
      await expect(toggle(page).innerText()).resolves.toMatch(/^done$/i);
      await expect(toggle(page).getAttribute('aria-pressed')).resolves.toBe('true');
      const missing = [];
      for (const selector of p.editOnly) {
        if (!(await page.locator(selector).first().isVisible())) missing.push(selector);
      }
      expect(missing).toEqual([]);

      // Done: hidden again.
      await toggle(page).click();
      await expectReading(page);
    });
  });
});

describe('editing a page', () => {
  each(
    'the forms open in place, save on their own and stay open; Done closes them',
    async (page) => {
      await go(page, '#/p/p_all', '#muse-project:not(.hidden)');
      await expect(page.locator('#muse-p-summary-form').isVisible()).resolves.toBe(false);
      await toggle(page).click();
      // In place of the summary as read, its form, holding what is saved.
      await expect(page.locator('#muse-p-summary-read').isVisible()).resolves.toBe(false);
      await expect(page.locator('#muse-p-summary-text').inputValue()).resolves.toBe(
        'The *river* runs between them.'
      );
      await page.fill('#muse-p-summary-text', 'The *river* is the border.');
      await page.click('#muse-p-summary-save');
      await page.waitForFunction(() => !window.Muse.editing.anyUnsaved());
      // Saved, still editing; the other forms untouched.
      expect(await editing(page)).toBe(true);
      await expect(page.locator('#muse-p-summary-form').isVisible()).resolves.toBe(true);
      await expect(
        page.evaluate(() => window.__store.get('muse_projects/p_all').summary)
      ).resolves.toBe('The *river* is the border.');
      // "Undo changes" puts a form back as it is saved.
      await page.fill('#muse-p-head-short', 'Not this');
      await page.click('#muse-p-head-cancel');
      await expect(page.locator('#muse-p-head-short').inputValue()).resolves.toBe(
        'Two kingdoms and a river'
      );
      // Nothing is unsaved now, so Done asks nothing.
      let asked = false;
      page.once('dialog', (d) => {
        asked = true;
        return d.dismiss();
      });
      await toggle(page).click();
      expect(asked).toBe(false);
      await expect(page.locator('#muse-p-summary em').innerText()).resolves.toBe('river');
      await expect(page.locator('#muse-p-summary').innerText()).resolves.toMatch(/the border/);
    }
  );

  each('an unsaved part warns on Done; staying keeps it, leaving drops it', async (page) => {
    await go(page, '#/p/p_all/e/el_peter', '#muse-element:not(.hidden)');
    await toggle(page).click();
    await page.fill('#muse-e-name-input', 'Peter the Bold');
    const messages = [];
    // Stay.
    page.once('dialog', (d) => {
      messages.push(d.message());
      return d.dismiss();
    });
    await toggle(page).click();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/aren’t saved/);
    expect(await editing(page)).toBe(true);
    await expect(page.locator('#muse-e-name-input').inputValue()).resolves.toBe('Peter the Bold');
    // Leave them.
    page.once('dialog', (d) => d.accept());
    await toggle(page).click();
    expect(await editing(page)).toBe(false);
    await expect(page.locator('#muse-e-name').innerText()).resolves.toBe('King Peter');
    await expect(
      page.evaluate(() => window.__store.get('muse_projects/p_all/elements/el_peter').name)
    ).resolves.toBe('King Peter');
    // Opened again, the form holds what is saved, and nothing is unsaved.
    await toggle(page).click();
    await expect(page.locator('#muse-e-name-input').inputValue()).resolves.toBe('King Peter');
    await expect(page.evaluate(() => window.Muse.editing.anyUnsaved())).resolves.toBe(false);
  });

  each('an unsaved part warns on leaving the page; staying keeps the page', async (page) => {
    await go(page, '#/p/p_all/c/cl_sword', '#muse-class:not(.hidden)');
    await toggle(page).click();
    await page.fill('#muse-c-text', 'Long, and sharp.');
    // A link away: stay, and the address is put back.
    page.once('dialog', (d) => d.dismiss());
    await page.click('#muse-c-trail a:first-child');
    await page.waitForTimeout(150);
    await expect(page.evaluate(() => window.location.hash)).resolves.toBe('#/p/p_all/c/cl_sword');
    await expect(page.locator('#muse-class').isVisible()).resolves.toBe(true);
    await expect(page.locator('#muse-c-text').inputValue()).resolves.toBe('Long, and sharp.');
    expect(await editing(page)).toBe(true);
    // Again, and leave: the project opens read-only, the class unchanged.
    page.once('dialog', (d) => d.accept());
    await page.click('#muse-c-trail a:first-child');
    await page.waitForSelector('#muse-project:not(.hidden)');
    expect(await editing(page)).toBe(false);
    await expect(
      page.evaluate(() => window.__store.get('muse_projects/p_all/classes/cl_sword').description)
    ).resolves.toBe('A blade longer than a knife.');
  });

  each('a draft with a Save of its own warns too: lanes and the calendar', async (page) => {
    await go(page, '#/p/p_all/settings', '#muse-settings:not(.hidden)');
    await toggle(page).click();
    await page.fill('#muse-l-new-name', 'South front');
    await page.click('#muse-l-add');
    let asked = 0;
    page.on('dialog', (d) => {
      asked += 1;
      return d.dismiss();
    });
    await toggle(page).click();
    expect(asked).toBe(1);
    expect(await editing(page)).toBe(true);
    await page.click('#muse-l-save');
    await page.waitForSelector('#muse-l-done:not(.hidden)');
    await toggle(page).click();
    expect(asked).toBe(1);
    expect(await editing(page)).toBe(false);

    await go(page, '#/p/p_all/calendar', '#muse-calendar:not(.hidden)');
    await toggle(page).click();
    await page.click('#muse-cal-weekday-add');
    await toggle(page).click();
    expect(asked).toBe(2);
    expect(await editing(page)).toBe(true);
    await page.click('#muse-cal-reset');
    await toggle(page).click();
    expect(asked).toBe(2);
    expect(await editing(page)).toBe(false);
  });

  each('editing belongs to its page: every other page opens read-only (QM10)', async (page) => {
    await go(page, '#/p/p_all/t/character', '#muse-type:not(.hidden) .muse-el-row');
    await toggle(page).click();
    await expect(page.locator('#muse-t-new-open').isVisible()).resolves.toBe(true);
    await page.click('.muse-el-row[data-id="el_peter"]');
    await page.waitForSelector('#muse-element:not(.hidden)');
    await expectReading(page);
    await page.goBack();
    await page.waitForSelector('#muse-type:not(.hidden)');
    await expectReading(page);
    // New appears only while editing (QM12).
    await expect(page.locator('#muse-t-new-open').isVisible()).resolves.toBe(false);
  });

  each('a schematic’s point is moved, and points added, only while editing', async (page) => {
    await go(page, '#/p/p_all/e/el_keep', '#muse-element:not(.hidden) .muse-sc-pin');
    await page.click('.muse-sc-row[data-id="p1"]');
    await expect(page.locator('#muse-sc-edit').count()).resolves.toBe(0);
    await toggle(page).click();
    await expect(page.locator('#muse-sc-edit').isVisible()).resolves.toBe(true);
    await expect(page.locator('#muse-sc-remove-point').isVisible()).resolves.toBe(true);
    await toggle(page).click();
    await expect(page.locator('#muse-sc-edit').count()).resolves.toBe(0);
  });
});

describe('photos are browsed without editing (QM14)', () => {
  [
    ['an element', '#/p/p_all/e/el_peter', '#muse-element:not(.hidden)', 'muse-e'],
    ['a class', '#/p/p_all/c/cl_sword', '#muse-class:not(.hidden)', 'muse-c'],
  ].forEach(([name, hash, ready, prefix]) => {
    each(`on ${name}: the primary large, another tapped to see it large`, async (page) => {
      await go(page, hash, ready);
      expect(await editing(page)).toBe(false);
      const large = () => page.locator(`#${prefix}-photo-main img`).getAttribute('alt');
      await page.waitForSelector(`#${prefix}-photo-main img`);
      await expect(large()).resolves.toBe('Peter crowned');
      await page.click(`#${prefix}-photo-strip .muse-photo[data-id="img_b"] .muse-photo-view`);
      await page.waitForFunction(
        (p) => document.querySelector(`#${p}-photo-main img`)?.alt === 'Peter at sea',
        prefix
      );
      // Nothing changed, and nothing to change with.
      await expect(page.locator('.muse-photo-btn:visible').count()).resolves.toBe(0);
      await expect(page.locator(`#${prefix}-photos-add`).isVisible()).resolves.toBe(false);
    });
  });
});
