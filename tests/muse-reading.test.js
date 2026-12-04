'use strict';

/**
 * Lists and pages made for reading (planning/the-muse.md §3 QM6–QM8; M-603 /
 * #974), in headless Chrome on the real page with Firebase stubbed, at a
 * desktop's and a phone's size:
 *   - a group's list is rows with a thumbnail, the name and the first line of
 *     the bio, and its class filter opens from a Filter button;
 *   - an element's page reads in order (photos, name, bio, then the rest) and
 *     leaves out what has nothing in it; versions and Retire show only while
 *     editing;
 *   - on a phone its long sections fold with their count and unfold on a tap;
 *     on a wider screen, and while editing, they are open;
 *   - a class's page and a schematic's points do the same.
 *
 * Run: cd tests && npx jest muse-reading --verbose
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
  first: '',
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
  first: '',
  ...extra,
});
const rel = (n, other) => ({
  a: other,
  b: 'el_peter',
  aToB: 'ally of',
  bToA: 'ally of',
  description: '',
  ends: [other, 'el_peter'],
});

const FRIENDS = ['el_marta', 'el_tomas', 'el_anna', 'el_ivo'];
const SUBS = ['cl_a', 'cl_b', 'cl_c'];

const DOCS = {
  'studio_images/img_a': image('img_a', 'Peter crowned', '#c60'),
  'muse_projects/p_read': {
    owner: 'ann',
    title: 'The Border',
    short: '',
    summary: '',
    cover: null,
    updatedAt: 9,
    lanes: [],
    fields: {},
  },
  'muse_projects/p_read/classifications/cf_w': { type: 'object', name: 'Weapons', multiple: false },
  'muse_projects/p_read/classes/cl_sword': {
    classification: 'cf_w',
    parent: null,
    depth: 1,
    name: 'Sword',
    description: 'A blade longer than a knife.',
    images: [],
    primary: null,
    mentions: [],
  },
  ...Object.fromEntries(
    SUBS.map((id, i) => [
      `muse_projects/p_read/classes/${id}`,
      {
        classification: 'cf_w',
        parent: 'cl_sword',
        depth: 2,
        name: `Kind ${i + 1}`,
        description: '',
        images: [],
        primary: null,
        mentions: [],
      },
    ])
  ),
  'muse_projects/p_read/elements/el_peter': {
    ...blank,
    type: 'character',
    name: 'King Peter',
    bio: 'He rules the north.\n\nA second paragraph.',
    first: 'He rules the north.',
    images: ['img_a'],
    primary: 'img_a',
    appearance: 'Tall, with a **crown**.',
    residence: 'el_keep',
    timeline: [],
  },
  'muse_projects/p_read/elements/el_loner': {
    ...blank,
    type: 'character',
    name: 'The Loner',
    bio: 'Keeps to himself.',
    first: 'Keeps to himself.',
    appearance: '',
    residence: null,
    timeline: [],
  },
  // Saved before M-603: no first line on its index line.
  'muse_projects/p_read/elements/el_old': {
    ...blank,
    type: 'character',
    name: 'Old Hand',
    bio: 'Written long ago.',
    appearance: '',
    residence: null,
    timeline: [],
  },
  ...Object.fromEntries(
    FRIENDS.map((id, i) => [
      `muse_projects/p_read/elements/${id}`,
      {
        ...blank,
        type: 'character',
        name: ['Marta', 'Tomas', 'Anna', 'Ivo'][i],
        bio: `Friend number ${i + 1}.`,
        first: `Friend number ${i + 1}.`,
        appearance: '',
        residence: null,
        timeline: [],
      },
    ])
  ),
  'muse_projects/p_read/elements/el_idea': { ...blank, type: 'concept', name: 'An idea' },
  'muse_projects/p_read/elements/el_keep': {
    ...blank,
    type: 'location',
    name: 'The Keep',
    bio: 'A fortress on the ridge.',
    first: 'A fortress on the ridge.',
  },
  'muse_projects/p_read/elements/el_blade': {
    ...blank,
    type: 'object',
    name: 'A rusted blade',
    bio: '# Notes\n\nAn old **blade** from [the Keep](muse:el/el_keep).',
    first: 'Notes',
    classes: ['cl_sword'],
  },
  'muse_projects/p_read/elements/el_rock': { ...blank, type: 'object', name: 'A rock' },
  'muse_projects/p_read/index/0': {
    entries: {
      el_peter: line('character', 'King Peter', {
        primary: 'img_a',
        first: 'He rules the north.',
      }),
      el_loner: line('character', 'The Loner', { first: 'Keeps to himself.' }),
      el_old: line('character', 'Old Hand'),
      el_marta: line('character', 'Marta', { first: 'Friend number 1.' }),
      el_tomas: line('character', 'Tomas', { first: 'Friend number 2.' }),
      el_anna: line('character', 'Anna', { first: 'Friend number 3.' }),
      el_ivo: line('character', 'Ivo', { first: 'Friend number 4.' }),
      el_idea: line('concept', 'An idea'),
      el_keep: line('location', 'The Keep', { first: 'A fortress on the ridge.' }),
      el_blade: line('object', 'A rusted blade', { classes: ['cl_sword'], first: 'Notes' }),
      el_rock: line('object', 'A rock'),
    },
    last: 'el_rock',
  },
  ...Object.fromEntries(
    FRIENDS.map((id, i) => [`muse_projects/p_read/relationships/r${i + 1}`, rel(i, id)])
  ),
  'muse_projects/p_read/schematics/sc_ground': {
    element: 'el_keep',
    name: 'Ground floor',
    order: 0,
    image: 'img_a',
    points: [
      { id: 'p1', name: 'Stair', description: '', x: 0.2, y: 0.3, link: null },
      { id: 'p2', name: 'Hall', description: '', x: 0.5, y: 0.5, link: null },
      { id: 'p3', name: 'Cellar door', description: '', x: 0.8, y: 0.7, link: null },
    ],
    links: [],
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
const visible = (page, selector) => page.locator(selector).isVisible();
const text = (page, selector) => page.locator(selector).innerText();
// What a control says, whatever its style does to the case.
const words = async (page, selector) =>
  (await page.locator(selector).textContent()).replace(/\s+/g, ' ').trim();
const edit = (page) => page.locator('.muse-edit-toggle:visible').first().click();
const folded = (page, section) =>
  page.evaluate((id) => document.getElementById(id).classList.contains('muse-folded'), section);
const top = async (page, selector) => (await page.locator(selector).boundingBox()).y;

// An element's page, once its relationships are in.
const element = async (page, id, relationships) => {
  await go(page, `#/p/p_read/e/${id}`, '#muse-element:not(.hidden)');
  await page.waitForFunction(
    ([want, name]) =>
      document.getElementById('muse-e-name').textContent === name &&
      document.querySelectorAll('#muse-r-list > *').length === want,
    [relationships, { el_peter: 'King Peter', el_loner: 'The Loner', el_idea: 'An idea' }[id]]
  );
};

describe('a group’s list (QM6)', () => {
  each('has rows with a thumbnail, the name and the first line of the bio', async (page) => {
    await go(page, '#/p/p_read/t/character', '#muse-type:not(.hidden)');
    await page.waitForSelector('.muse-el-row-rich');
    await expect(page.locator('.muse-el-row-name').allInnerTexts()).resolves.toEqual([
      'Anna',
      'Ivo',
      'King Peter',
      'Marta',
      'Old Hand',
      'The Loner',
      'Tomas',
    ]);
    // Every row has a thumbnail; the one with a photo shows it, the others a letter.
    await expect(page.locator('.muse-el-row-rich .muse-el-thumb').count()).resolves.toBe(7);
    const peter = '.muse-el-row[data-id="el_peter"]';
    await page.waitForSelector(`${peter} img.muse-el-thumb-img`);
    await expect(
      page.locator(`${peter} img.muse-el-thumb-img`).getAttribute('src')
    ).resolves.toMatch(/^data:image\/svg/);
    await expect(text(page, `${peter} .muse-el-thumb-letter`)).resolves.toBe('K');
    await expect(text(page, `${peter} .muse-el-row-first`)).resolves.toBe('He rules the north.');
    await expect(text(page, '.muse-el-row[data-id="el_loner"] .muse-el-row-first')).resolves.toBe(
      'Keeps to himself.'
    );
    // The name comes first, the first line under it, the photo beside both.
    const name = await page.locator(`${peter} .muse-el-row-name`).boundingBox();
    const first = await page.locator(`${peter} .muse-el-row-first`).boundingBox();
    const thumb = await page.locator(`${peter} .muse-el-thumb`).boundingBox();
    expect(first.y).toBeGreaterThan(name.y);
    expect(thumb.x + thumb.width).toBeLessThanOrEqual(name.x + 1);
    // A line written before M-603 has none, until its element is next saved.
    await expect(
      page.locator('.muse-el-row[data-id="el_old"] .muse-el-row-first').count()
    ).resolves.toBe(0);
    // Reading: no New.
    await expect(visible(page, '#muse-t-new-open')).resolves.toBe(false);
  });

  each('has its class filter behind a Filter button', async (page) => {
    // Characters have no classifications: no Filter.
    await go(page, '#/p/p_read/t/character', '#muse-type:not(.hidden)');
    await expect(visible(page, '#muse-t-filter-open')).resolves.toBe(false);
    await expect(visible(page, '#muse-t-filter')).resolves.toBe(false);

    await go(page, '#/p/p_read/t/object', '#muse-type:not(.hidden)');
    await page.waitForSelector('.muse-el-row-rich');
    await expect(words(page, '#muse-t-filter-open')).resolves.toBe('Filter');
    await expect(visible(page, '#muse-t-filter-open')).resolves.toBe(true);
    await expect(visible(page, '#muse-t-filter')).resolves.toBe(false);
    await expect(page.locator('#muse-t-filter-open').getAttribute('aria-expanded')).resolves.toBe(
      'false'
    );

    await page.click('#muse-t-filter-open');
    await expect(visible(page, '#muse-t-filter')).resolves.toBe(true);
    await expect(page.locator('#muse-t-filter-open').getAttribute('aria-expanded')).resolves.toBe(
      'true'
    );
    await page.selectOption('#muse-t-filter', 'cl_sword');
    await expect(page.locator('.muse-el-row-name').allInnerTexts()).resolves.toEqual([
      'A rusted blade',
    ]);
    // A closed filter is never a hidden one: the button says what is kept.
    await expect(words(page, '#muse-t-filter-open')).resolves.toBe('Filter · Sword');
    await page.click('#muse-t-filter-open');
    await expect(visible(page, '#muse-t-filter')).resolves.toBe(false);
    await expect(words(page, '#muse-t-filter-open')).resolves.toBe('Filter · Sword');
    await expect(page.locator('.muse-el-row').count()).resolves.toBe(1);
    // The first line has no Markdown marks.
    await expect(text(page, '.muse-el-row-first')).resolves.toBe('Notes');
  });
});

describe('an element’s page (QM7)', () => {
  each('reads in order: photos, name, bio, then the rest', async (page) => {
    await element(page, 'el_peter', 4);
    const order = [
      '#muse-e-name',
      '#muse-e-photos',
      '#muse-e-bio',
      '#muse-e-facts-card',
      '#muse-e-appearance-card',
      '#muse-e-relationships',
    ];
    const ys = [];
    for (const selector of order) {
      await expect(visible(page, selector)).resolves.toBe(true);
      ys.push(await top(page, selector));
    }
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    // The bio is read as it is written, and its details come after it.
    await expect(text(page, '#muse-e-bio')).resolves.toContain('A second paragraph.');
    await expect(text(page, '#muse-e-facts')).resolves.toContain('The Keep');
    await expect(page.locator('#muse-e-relationships').textContent()).resolves.toContain('Marta');
    // Photos are browsed as before: the primary is large, with no Edit.
    await expect(visible(page, '#muse-e-photo-main img')).resolves.toBe(true);
  });

  each('leaves out what has nothing in it while reading', async (page) => {
    await element(page, 'el_loner', 0);
    await expect(visible(page, '#muse-e-bio')).resolves.toBe(true);
    for (const section of [
      '#muse-e-photos',
      '#muse-e-facts-card',
      '#muse-e-appearance-card',
      '#muse-e-relationships',
      '#muse-e-parts',
      '#muse-e-events',
      '#muse-e-mentions',
      '#muse-e-marked',
      '#muse-e-schematics',
    ]) {
      await expect(visible(page, section)).resolves.toBe(false);
    }
    // Words that only say "nothing here" aren't in the page either.
    await expect(page.locator('#app-main').innerText()).resolves.not.toMatch(
      /No relationships yet|No photos yet|No bio yet|Nothing filled in/
    );
    // An element with no bio: its bio card is left out too.
    await element(page, 'el_idea', 0);
    await expect(visible(page, '#muse-e-bio-card')).resolves.toBe(false);
  });

  each('has versions and Retire only while editing', async (page) => {
    await element(page, 'el_loner', 0);
    await expect(visible(page, '#muse-e-versions')).resolves.toBe(false);
    await expect(visible(page, '#muse-e-retire')).resolves.toBe(false);
    await edit(page);
    await expect(visible(page, '#muse-e-versions')).resolves.toBe(true);
    await expect(visible(page, '#muse-e-retire')).resolves.toBe(true);
    // Editing shows the sections reading left out, so there is a place to add.
    await expect(visible(page, '#muse-e-relationships')).resolves.toBe(true);
    await expect(visible(page, '#muse-r-add')).resolves.toBe(true);
    await expect(visible(page, '#muse-e-photos')).resolves.toBe(true);
    await edit(page);
    await expect(visible(page, '#muse-e-versions')).resolves.toBe(false);
    await expect(visible(page, '#muse-e-retire')).resolves.toBe(false);
    await expect(visible(page, '#muse-e-relationships')).resolves.toBe(false);
  });
});

describe('folding (QM8)', () => {
  each(
    'folds relationships with their count on a phone, open on a wider screen',
    async (page, screen) => {
      await element(page, 'el_peter', 4);
      const button = '#muse-e-relationships .muse-fold-btn';
      if (screen === 'desktop') {
        await expect(words(page, button)).resolves.toBe('Relationships · 4');
        await expect(page.locator(button).isDisabled()).resolves.toBe(true);
        await expect(folded(page, 'muse-e-relationships')).resolves.toBe(false);
        await expect(visible(page, '#muse-r-list')).resolves.toBe(true);
        return;
      }
      // Folded: the heading and its count, the list out of sight.
      await expect(words(page, button)).resolves.toBe('Relationships · 4 ▸');
      await expect(page.locator(button).getAttribute('aria-expanded')).resolves.toBe('false');
      await expect(visible(page, '#muse-r-list')).resolves.toBe(false);
      // A tap unfolds it, and another folds it again.
      await page.click(button);
      await expect(words(page, button)).resolves.toBe('Relationships · 4 ▾');
      await expect(page.locator(button).getAttribute('aria-expanded')).resolves.toBe('true');
      await expect(visible(page, '#muse-r-list')).resolves.toBe(true);
      await expect(page.locator('#muse-r-list > *').count()).resolves.toBe(4);
      await page.click(button);
      await expect(visible(page, '#muse-r-list')).resolves.toBe(false);
      await page.click(button);
      // Editing opens every part and the heading is only a heading.
      await page.click(button);
      await expect(visible(page, '#muse-r-list')).resolves.toBe(false);
      await edit(page);
      await expect(visible(page, '#muse-r-list')).resolves.toBe(true);
      await expect(visible(page, '#muse-r-add')).resolves.toBe(true);
      await expect(page.locator(button).isDisabled()).resolves.toBe(true);
      await expect(words(page, button)).resolves.toBe('Relationships · 4');
      // Another page starts folded again.
      await edit(page);
      await go(page, '#/p/p_read/e/el_loner', '#muse-element:not(.hidden)');
      await element(page, 'el_peter', 4);
      await expect(folded(page, 'muse-e-relationships')).resolves.toBe(true);
    }
  );

  each('leaves a short section open', async (page) => {
    // Marta has one relationship: shown at once, with its count.
    await go(page, '#/p/p_read/e/el_marta', '#muse-element:not(.hidden)');
    await page.waitForFunction(
      () =>
        document.getElementById('muse-e-name').textContent === 'Marta' &&
        document.querySelectorAll('#muse-r-list > *').length === 1
    );
    await expect(words(page, '#muse-e-relationships .muse-fold-btn')).resolves.toBe(
      'Relationships · 1'
    );
    await expect(visible(page, '#muse-r-list')).resolves.toBe(true);
    await expect(page.locator('#muse-e-relationships .muse-fold-btn').isDisabled()).resolves.toBe(
      true
    );
  });

  each(
    'reads a class’s page in order, folding its subclasses and what is in it',
    async (page, screen) => {
      await go(page, '#/p/p_read/c/cl_sword', '#muse-class:not(.hidden)');
      await page.waitForFunction(() => document.querySelectorAll('#muse-c-subs > *').length === 3);
      // Photos (none: left out), description, subclasses, what is in it.
      await expect(visible(page, '#muse-c-photos')).resolves.toBe(false);
      const ys = [];
      for (const selector of [
        '#muse-c-name',
        '#muse-c-read',
        '#muse-c-subclasses',
        '#muse-c-members',
      ]) {
        await expect(visible(page, selector)).resolves.toBe(true);
        ys.push(await top(page, selector));
      }
      expect([...ys].sort((a, b) => a - b)).toEqual(ys);
      // What is in it has a thumbnail and the first line, as a list's rows.
      await expect(page.locator('#muse-c-below .muse-el-row-rich').count()).resolves.toBe(0);
      const subs = '#muse-c-subclasses .muse-fold-btn';
      if (screen === 'desktop') {
        await expect(words(page, subs)).resolves.toBe('Subclasses · 3');
        await expect(visible(page, '#muse-c-subs')).resolves.toBe(true);
        return;
      }
      await expect(words(page, subs)).resolves.toBe('Subclasses · 3 ▸');
      await expect(visible(page, '#muse-c-subs')).resolves.toBe(false);
      await page.click(subs);
      await expect(visible(page, '#muse-c-subs')).resolves.toBe(true);
      await expect(words(page, subs)).resolves.toBe('Subclasses · 3 ▾');
      // One element is in it (below it): short, so open, with its first line.
      await expect(visible(page, '#muse-c-members')).resolves.toBe(true);
      await expect(words(page, '#muse-c-members .muse-fold-btn')).resolves.toBe(
        'In this class · 1'
      );
    }
  );

  each('leaves out a class’s empty sections while reading', async (page) => {
    await go(page, '#/p/p_read/c/cl_a', '#muse-class:not(.hidden)');
    await page.waitForFunction(
      () => document.getElementById('muse-c-name').textContent === 'Kind 1'
    );
    for (const section of [
      '#muse-c-photos',
      '#muse-c-read',
      '#muse-c-subclasses',
      '#muse-c-members',
      '#muse-c-mentions',
    ]) {
      await expect(visible(page, section)).resolves.toBe(false);
    }
    await expect(visible(page, '#muse-c-versions')).resolves.toBe(false);
    await expect(visible(page, '#muse-c-danger')).resolves.toBe(false);
    await edit(page);
    await expect(visible(page, '#muse-c-subclasses')).resolves.toBe(true);
    await expect(visible(page, '#muse-c-members')).resolves.toBe(true);
    await expect(visible(page, '#muse-c-danger')).resolves.toBe(true);
  });

  each('rows in a class show a thumbnail and the first line', async (page) => {
    await go(page, '#/p/p_read/c/cl_sword', '#muse-class:not(.hidden)');
    await page.waitForSelector('#muse-c-below .muse-el-row, #muse-c-in .muse-el-row');
    // The blade is in Sword itself.
    const row = '#muse-c-in .muse-el-row[data-id="el_blade"]';
    await page.waitForSelector(row);
    await expect(page.locator(`${row} .muse-el-thumb`).count()).resolves.toBe(1);
    await expect(text(page, `${row} .muse-el-row-first`)).resolves.toBe('Notes');
  });

  each('folds a schematic’s points on a phone', async (page, screen) => {
    await go(page, '#/p/p_read/e/el_keep', '#muse-element:not(.hidden)');
    await page.waitForSelector('#muse-sc-points .muse-sc-row', { state: 'attached' });
    const button = '.muse-sc-points-fold .muse-fold-btn';
    if (screen === 'desktop') {
      await expect(words(page, button)).resolves.toBe('Points · 3');
      await expect(visible(page, '#muse-sc-points')).resolves.toBe(true);
      return;
    }
    await expect(words(page, button)).resolves.toBe('Points · 3 ▸');
    await expect(visible(page, '#muse-sc-points')).resolves.toBe(false);
    // The picture, and a pin's card, are there without it.
    await expect(visible(page, '#muse-sc-stage')).resolves.toBe(true);
    await page.click(button);
    await expect(visible(page, '#muse-sc-points')).resolves.toBe(true);
    await expect(page.locator('#muse-sc-points .muse-sc-row').count()).resolves.toBe(3);
  });
});
