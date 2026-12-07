'use strict';

/**
 * The Muse on paper (planning/the-muse.md §3 EX1, EX3, EX4; M-402 / #993), in
 * headless Chrome with print media emulated, on the real page with Firebase
 * stubbed (./helpers/muse-stub.js): an element, a class and a schematic print
 * as they read (no header, trail or controls, folded sections open, on white);
 * the project's PDF holds only the groups ticked, with a contents entry for
 * each element and each element on a page of its own; and the timeline's list
 * by date holds what its filters keep.
 *
 * window.print is replaced by a note of what would print, so no dialog opens.
 *
 * Run: cd tests && npx jest muse-print-page --verbose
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

const DESKTOP = { viewport: { width: 1280, height: 900 } };
const PHONE = devices['iPhone 13'] || { viewport: { width: 390, height: 844 }, hasTouch: true };

const picture = (fill) =>
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="${fill}"/></svg>`
  );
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
  appearance: '',
  residence: null,
  timeline: [],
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
const rel = (other) => ({
  a: other,
  b: 'el_peter',
  aToB: 'ally of',
  bToA: 'ally of',
  description: '',
  ends: [other, 'el_peter'],
});
const on = (when) => ({ key: null, when, significance: 3, lane: null, partOf: null });
const WAR = { year: 1200 };
const TRUCE = { year: 1210 };

const FRIENDS = ['el_marta', 'el_tomas', 'el_anna', 'el_ivo'];
const P = 'muse_projects/p_print';

const DOCS = {
  'studio_images/img_a': {
    id: 'img_a',
    title: 'Peter crowned',
    kind: 'portrait',
    labels: [],
    link: picture('#c60'),
    createdAt: 50,
  },
  [P]: {
    owner: 'ann',
    title: 'The Border',
    short: 'Two kingdoms, one river',
    summary: 'A **long** quarrel.',
    cover: 'img_a',
    updatedAt: 9,
    lanes: [],
    fields: {},
  },
  [`${P}/classifications/cf_w`]: { type: 'object', name: 'Weapons', multiple: false },
  [`${P}/classes/cl_sword`]: {
    classification: 'cf_w',
    parent: null,
    depth: 1,
    name: 'Sword',
    description: 'A blade longer than a knife.',
    images: [],
    primary: null,
    mentions: [],
  },
  [`${P}/elements/el_peter`]: {
    ...blank,
    type: 'character',
    name: 'King Peter',
    aliases: ['The Old King'],
    bio: 'He rules the north.\n\nA second paragraph.',
    first: 'He rules the north.',
    images: ['img_a'],
    primary: 'img_a',
    appearance: 'Tall, with a **crown**.',
    residence: 'el_keep',
  },
  ...Object.fromEntries(
    FRIENDS.map((id, i) => [
      `${P}/elements/${id}`,
      { ...blank, type: 'character', name: ['Marta', 'Tomas', 'Anna', 'Ivo'][i], bio: 'A friend.' },
    ])
  ),
  [`${P}/elements/el_keep`]: {
    ...blank,
    type: 'location',
    name: 'The Keep',
    bio: 'A fortress on the ridge.',
  },
  [`${P}/elements/el_idea`]: { ...blank, type: 'concept', name: 'Honour', bio: 'What is owed.' },
  [`${P}/elements/el_war`]: {
    ...blank,
    type: 'event',
    name: 'The Border War',
    bio: 'Raids along the river.',
    when: WAR,
    significance: 3,
    timeline: [on(WAR)],
  },
  [`${P}/elements/el_truce`]: {
    ...blank,
    type: 'event',
    name: 'The Truce',
    bio: 'It held, for a while.',
    when: TRUCE,
    significance: 3,
    timeline: [on(TRUCE)],
  },
  [`${P}/index/0`]: {
    entries: {
      el_peter: line('character', 'King Peter', { primary: 'img_a' }),
      ...Object.fromEntries(
        FRIENDS.map((id, i) => [id, line('character', ['Marta', 'Tomas', 'Anna', 'Ivo'][i])])
      ),
      el_keep: line('location', 'The Keep'),
      el_idea: line('concept', 'Honour'),
      el_war: line('event', 'The Border War', { timeline: [on(WAR)] }),
      el_truce: line('event', 'The Truce', { timeline: [on(TRUCE)] }),
    },
    last: 'el_war',
  },
  ...Object.fromEntries(FRIENDS.map((id, i) => [`${P}/relationships/r${i + 1}`, rel(id)])),
  [`${P}/relationships/r9`]: {
    a: 'el_peter',
    b: 'el_war',
    aToB: 'fought in',
    bToA: 'was fought in by',
    description: '',
    ends: ['el_peter', 'el_war'],
  },
  [`${P}/schematics/sc_ground`]: {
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
  // No dialog: what would print is noted instead.
  await page.addInitScript(() => {
    window.__printed = [];
    window.print = () => {
      const sheet = document.getElementById('muse-print-sheet');
      window.__printed.push({
        mode: document.documentElement.dataset.musePrint || '',
        kind: (sheet && sheet.dataset.kind) || '',
      });
    };
  });
  await page.goto(`${origin}/apps/muse/index.html${hash}`);
  return { context, page, errors };
}

const run = (name, options, hash, ready, fn) =>
  test(name, async () => {
    if (!browser) {
      console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
      return;
    }
    const { context, page, errors } = await open(options, hash);
    try {
      await page.waitForSelector(`${ready}:not(.hidden)`);
      await fn(page);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

const style = (page, selector, property) =>
  page.$eval(selector, (el, p) => getComputedStyle(el)[p], property);
const display = (page, selector) => style(page, selector, 'display');

describe('a page prints as it reads (EX1)', () => {
  run(
    'an element: no header, trail or controls, on white, with its folded sections open',
    PHONE,
    '#/p/p_print/e/el_peter',
    '#muse-element',
    async (page) => {
      await page.waitForSelector('#muse-r-list > li', { state: 'attached' });
      // On screen, on a phone, its four relationships are folded.
      await expect(display(page, '#muse-e-relationships .muse-fold-body')).resolves.toBe('none');
      await page.emulateMedia({ media: 'print' });
      await expect(display(page, '#muse-e-relationships .muse-fold-body')).resolves.toBe('block');
      for (const hidden of ['#appHeader', '#muse-e-trail', '#muse-e-edit', '#muse-e-print']) {
        await expect(display(page, hidden)).resolves.toBe('none');
      }
      await expect(style(page, 'body', 'backgroundColor')).resolves.toBe('rgb(255, 255, 255)');
      await expect(style(page, '#muse-e-bio', 'color')).resolves.toBe('rgb(17, 17, 17)');
      // The photo fits the page.
      const fits = await page.$eval(
        '#muse-e-photo-main img',
        (img) => img.getBoundingClientRect().width <= document.documentElement.clientWidth
      );
      expect(fits).toBe(true);
    }
  );

  run(
    'the Print button prints the page as it reads, an element’s and a class’s',
    DESKTOP,
    '#/p/p_print/e/el_peter',
    '#muse-element',
    async (page) => {
      await page.click('#muse-e-print');
      await page.waitForFunction(() => window.__printed.length === 1);
      await expect(page.evaluate(() => window.__printed[0])).resolves.toEqual({
        mode: '',
        kind: '',
      });
      await page.evaluate(() => (window.location.hash = '#/p/p_print/c/cl_sword'));
      await page.waitForSelector('#muse-class:not(.hidden)');
      await page.emulateMedia({ media: 'print' });
      await expect(display(page, '#muse-c-print')).resolves.toBe('none');
      await expect(display(page, '#muse-c-edit')).resolves.toBe('none');
      await page.emulateMedia({ media: 'screen' });
      await page.click('#muse-c-print');
      await page.waitForFunction(() => window.__printed.length === 2);
    }
  );

  run(
    'a schematic prints its picture with the numbered points and their list',
    DESKTOP,
    '#/p/p_print/e/el_keep/m/sc_ground',
    '#muse-element',
    async (page) => {
      await page.waitForSelector('#muse-sc-stage .muse-sc-pin');
      await page.click('#muse-sc-print');
      await page.waitForFunction(() => window.__printed.length === 1);
      await expect(page.evaluate(() => window.__printed[0].mode)).resolves.toBe('schematic');
      await page.emulateMedia({ media: 'print' });
      await expect(display(page, '#muse-e-schematics')).resolves.toBe('block');
      await expect(page.locator('#muse-e-bio-card').isVisible()).resolves.toBe(false);
      await expect(display(page, '.muse-sc-zoom')).resolves.toBe('none');
      await expect(page.locator('#muse-sc-stage .muse-sc-pin').count()).resolves.toBe(3);
      await expect(page.locator('#muse-sc-stage .muse-sc-img').isVisible()).resolves.toBe(true);
      const rows = await page.$$eval('#muse-sc-points > li', (list) =>
        list.map((li) => li.textContent.replace(/\s+/g, ' ').trim())
      );
      expect(rows).toHaveLength(3);
      expect(rows.join(' ')).toMatch(/Stair.*Hall.*Cellar door/);
      // The picture whole, its pins where they were put (x 0.2, 0.5, 0.8), however
      // the page was sized or zoomed on screen.
      await expect(style(page, '#muse-sc-canvas', 'transform')).resolves.toBe('none');
      const at = await page.$$eval('#muse-sc-stage .muse-sc-pin', (pins) => {
        const box = document.getElementById('muse-sc-stage').getBoundingClientRect();
        return pins.map((pin) => {
          const r = pin.getBoundingClientRect();
          return [
            Math.round(((r.left + r.width / 2 - box.left) / box.width) * 10) / 10,
            Math.round(((r.top + r.height / 2 - box.top) / box.height) * 10) / 10,
          ];
        });
      });
      expect(at).toEqual([
        [0.2, 0.3],
        [0.5, 0.5],
        [0.8, 0.7],
      ]);
      // Afterwards the page is as it was.
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      await expect(
        page.evaluate(() => document.documentElement.hasAttribute('data-muse-print'))
      ).resolves.toBe(false);
    }
  );
});

describe('the project’s PDF (EX3)', () => {
  run(
    'holds only the groups ticked, a contents entry for each element, and each on a page of its own',
    DESKTOP,
    '#/p/p_print/settings',
    '#muse-settings',
    async (page) => {
      await page.waitForSelector('#muse-p-print-groups input');
      // Every group with elements starts ticked; the classes and the timeline do not.
      const ticked = await page.$$eval('#muse-p-print-groups input', (list) =>
        list.map((i) => [i.value, i.checked])
      );
      expect(ticked.filter((t) => t[1]).map((t) => t[0])).toEqual([
        'character',
        'location',
        'concept',
        'event',
      ]);
      await page.uncheck('#muse-p-print-concept');
      await page.uncheck('#muse-p-print-event');
      await page.click('#muse-p-print-btn');
      await page.waitForFunction(() => window.__printed.length === 1);
      await expect(page.evaluate(() => window.__printed[0])).resolves.toEqual({
        mode: 'sheet',
        kind: 'project',
      });

      const sheet = await page.evaluate(() => ({
        title: document.querySelector('.muse-ps-title').textContent,
        short: document.querySelector('.muse-ps-short').textContent,
        summary: document.querySelector('.muse-ps-cover .muse-reading').innerHTML,
        stats: document.querySelectorAll('.muse-ps-cover .muse-stat').length,
        groups: [...document.querySelectorAll('.muse-ps-group')].map((g) => g.dataset.type),
        toc: [...document.querySelectorAll('.muse-ps-toc-entry')].map((li) => li.dataset.id),
        pages: [...document.querySelectorAll('.muse-ps-el')].map((a) => a.dataset.id),
        classes: !!document.querySelector('.muse-ps-classes'),
        timeline: !!document.querySelector('.muse-ps-timeline'),
        peter: document.getElementById('muse-ps-el_peter').textContent.replace(/\s+/g, ' '),
      }));
      expect(sheet.title).toBe('The Border');
      expect(sheet.short).toBe('Two kingdoms, one river');
      expect(sheet.summary).toContain('<strong>long</strong>');
      expect(sheet.stats).toBeGreaterThan(0);
      expect(sheet.groups).toEqual(['character', 'location']);
      expect(sheet.pages.sort()).toEqual(
        ['el_peter', 'el_marta', 'el_tomas', 'el_anna', 'el_ivo', 'el_keep'].sort()
      );
      // A contents entry for each element in the sheet, and for no other.
      expect(sheet.toc.sort()).toEqual(sheet.pages.sort());
      expect(sheet.classes).toBe(false);
      expect(sheet.timeline).toBe(false);
      // An element as its page reads.
      expect(sheet.peter).toContain('Also known as The Old King');
      expect(sheet.peter).toContain('A second paragraph.');
      expect(sheet.peter).toContain('Residence');
      expect(sheet.peter).toContain('The Keep');
      expect(sheet.peter).toContain('Tall, with a crown.');
      expect(sheet.peter).toContain('ally of Marta');
      expect(await page.locator('#muse-ps-el_peter img').count()).toBe(1);

      // On paper it is the sheet alone, each element starting a page.
      await page.emulateMedia({ media: 'print' });
      await expect(display(page, '#muse-print-sheet')).resolves.toBe('block');
      await expect(display(page, '#muse-settings')).resolves.toBe('none');
      await expect(display(page, '#appHeader')).resolves.toBe('none');
      await expect(style(page, '#muse-ps-el_marta', 'breakBefore')).resolves.toBe('page');
      await expect(style(page, '.muse-ps-toc', 'breakAfter')).resolves.toBe('page');
      await page.waitForFunction(() => {
        const img = document.querySelector('#muse-ps-el_peter img');
        return img && img.complete && img.naturalWidth > 0;
      });
    }
  );

  run(
    'adds the classes and the timeline’s list when ticked',
    DESKTOP,
    '#/p/p_print/settings',
    '#muse-settings',
    async (page) => {
      await page.waitForSelector('#muse-p-print-groups input');
      for (const type of ['character', 'location', 'concept', 'event']) {
        await page.uncheck(`#muse-p-print-${type}`);
      }
      await page.click('#muse-p-print-btn');
      await expect(page.locator('#muse-p-print-error').innerText()).resolves.toMatch(
        /Tick at least/
      );
      await expect(page.evaluate(() => window.__printed.length)).resolves.toBe(0);
      await page.check('#muse-p-print-classes');
      await page.check('#muse-p-print-timeline');
      await page.click('#muse-p-print-btn');
      await page.waitForFunction(() => window.__printed.length === 1);
      const sheet = await page.evaluate(() => ({
        pages: document.querySelectorAll('.muse-ps-el').length,
        classes: document.querySelector('.muse-ps-classes').textContent,
        rows: [...document.querySelectorAll('.muse-ps-timeline .muse-tl-row')].map((r) =>
          r.textContent.replace(/\s+/g, ' ')
        ),
      }));
      expect(sheet.pages).toBe(0);
      expect(sheet.classes).toContain('Sword');
      expect(sheet.classes).toContain('A blade longer than a knife.');
      expect(sheet.rows).toHaveLength(2);
      expect(sheet.rows[0]).toContain('The Border War');
      expect(sheet.rows[1]).toContain('The Truce');
    }
  );
});

describe('the timeline’s list by date (EX4)', () => {
  run(
    'lists what the filters keep, by date, as text',
    DESKTOP,
    '#/p/p_print/timeline',
    '#muse-timeline',
    async (page) => {
      await page.waitForFunction(() => window.Muse.timelinePage.debug().shown.length === 2);
      await page.selectOption('#muse-tl-concern', 'el_peter');
      await page.waitForFunction(() => window.Muse.timelinePage.debug().shown.length === 1);
      await page.click('#muse-tl-print');
      await page.waitForFunction(() => window.__printed.length === 1);
      await expect(page.evaluate(() => window.__printed[0])).resolves.toEqual({
        mode: 'sheet',
        kind: 'timeline',
      });
      const rows = await page.$$eval('#muse-print-sheet .muse-tl-row', (list) =>
        list.map((r) => ({ tag: r.tagName, text: r.textContent.replace(/\s+/g, ' ') }))
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].tag).toBe('DIV');
      expect(rows[0].text).toContain('The Border War');
      expect(rows[0].text).not.toContain('The Truce');
      await page.emulateMedia({ media: 'print' });
      await expect(display(page, '#muse-print-sheet')).resolves.toBe('block');
      await expect(display(page, '#muse-timeline')).resolves.toBe('none');
      // Year headings keep the order.
      await expect(
        page.locator('#muse-print-sheet .muse-tl-year').allInnerTexts()
      ).resolves.toEqual(['1200 CE']);
    }
  );

  run(
    'says so when the filters keep nothing',
    DESKTOP,
    '#/p/p_print/timeline',
    '#muse-timeline',
    async (page) => {
      await page.waitForFunction(() => window.Muse.timelinePage.debug().shown.length === 2);
      await page.selectOption('#muse-tl-concern', 'el_keep');
      await page.waitForFunction(() => window.Muse.timelinePage.debug().shown.length === 0);
      await page.click('#muse-tl-print');
      await page.waitForFunction(() => window.__printed.length === 1);
      await expect(page.locator('#muse-print-sheet .muse-empty').innerText()).resolves.toMatch(
        /Nothing here/
      );
    }
  );
});
