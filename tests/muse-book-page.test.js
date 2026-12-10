'use strict';

/**
 * A manuscript as a book (planning/the-muse.md §3 EX1, "M-500 details": BK1;
 * M-504 / #1007), in headless Chrome with print media emulated, on the real
 * page with Firebase stubbed (./helpers/muse-stub.js): the manuscript's page
 * offers it; the book has a title page and contents, a page for each act and
 * chapter (each starting a new page), the chapters' text with scene breaks as
 * a centred mark and the pictures fitted with their captions, and none of the
 * page's controls; notes and retired chapters are left out; and the page size
 * chosen, A5 or 6 × 9 in, is the @page rule.
 *
 * window.print is replaced by a note of what would print, so no dialog opens.
 *
 * Run: cd tests && npx jest muse-book-page --verbose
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

const picture =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#c60"/></svg>'
  );

const chapter = (title, text, extra = {}) => ({
  manuscript: 'ms_road',
  title,
  status: 'draft',
  text,
  notes: 'Private notes: never in the book.',
  words: text.split(/\s+/).filter(Boolean).length,
  mentions: [],
  images: [],
  retired: false,
  createdAt: 5,
  updatedAt: 5,
  ...extra,
});
const line = (act, place, title, words) => ({ act, place, title, status: 'draft', words });

const GATE =
  'It was cold at the gate.\n\nMara waited.\n\n***\n\nMorning came.\n\n![The gate at dawn](muse:im/img_gate)';
const DOCS = {
  'studio_images/img_gate': {
    id: 'img_gate',
    title: 'The gate',
    kind: 'scene',
    labels: [],
    link: picture,
    createdAt: 50,
  },
  'muse_projects/p_book': {
    owner: 'ann',
    title: 'Brass & Bells',
    short: '',
    summary: '',
    cover: null,
    updatedAt: 9,
    lanes: [],
    fields: {},
  },
  'muse_projects/p_book/index/0': { entries: {}, last: null },
  'muse_projects/p_book/manuscripts/ms_road': {
    title: 'The Long Road',
    peek: 'A road.',
    order: 0,
    acts: [
      { id: 'a1', title: 'Leaving' },
      { id: 'a2', title: 'Arriving' },
    ],
    contents: {
      ch_gate: line('a1', 0, 'The Gate', 14),
      ch_river: line('a1', 1, 'The River', 3),
      ch_town: line('a2', 0, 'The Town', 4),
    },
    createdAt: 5,
    updatedAt: 5,
  },
  'muse_projects/p_book/chapters/ch_gate': chapter('The Gate', GATE, { images: ['img_gate'] }),
  'muse_projects/p_book/chapters/ch_river': chapter('The River', 'Water ran by.'),
  'muse_projects/p_book/chapters/ch_town': chapter('The Town', 'The town was loud.'),
  // Retired: no line in the contents, and not in the book.
  'muse_projects/p_book/chapters/ch_cut': chapter('The Cut', 'Cut from the book.', {
    retired: true,
  }),
};

async function open(options) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/__/firebase/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' })
  );
  await page.addInitScript(stub, { apps: ['muse'], docs: DOCS });
  await page.addInitScript(() => {
    window.__printed = [];
    window.print = () => {
      const sheet = document.getElementById('muse-print-sheet');
      window.__printed.push({
        mode: document.documentElement.dataset.musePrint || '',
        kind: (sheet && sheet.dataset.kind) || '',
        size: (sheet && sheet.dataset.size) || '',
        rule: (document.getElementById('muse-book-page') || {}).textContent || '',
      });
    };
  });
  await page.goto(`${origin}/apps/muse/index.html#/p/p_book/ms/ms_road`);
  await page.waitForFunction(
    () =>
      !document.getElementById('muse-manuscript').classList.contains('hidden') &&
      document.getElementById('muse-ms-title').textContent === 'The Long Road'
  );
  return { context, page, errors };
}

const each = (name, fn) =>
  Object.entries(SCREENS).forEach(([screen, options]) =>
    test(`${name} (${screen})`, async () => {
      if (!browser) {
        console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
        return;
      }
      const { context, page, errors } = await open(options);
      try {
        await fn(page);
        expect(errors).toEqual([]);
      } finally {
        await context.close();
      }
    })
  );

const style = (page, selector, property) =>
  page.$eval(selector, (el, p) => getComputedStyle(el)[p], property);

describe('a manuscript as a book (BK1)', () => {
  each('Print as a book prints the sheet at the size chosen, A5 or 6 × 9 in', async (page) => {
    // Offered while reading, with no Edit.
    expect(await page.isVisible('#muse-ms-print-btn')).toBe(true);
    await page.click('#muse-ms-print-btn');
    await page.waitForFunction(() => window.__printed.length === 1);
    let printed = await page.evaluate(() => window.__printed[0]);
    expect(printed).toMatchObject({ mode: 'sheet', kind: 'book', size: 'a5' });
    expect(printed.rule).toContain('size: 148mm 210mm');
    expect(printed.rule).toContain('counter(page)');
    expect(printed.rule).toContain('@page :first');

    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    expect(await page.evaluate(() => !!document.getElementById('muse-book-page'))).toBe(false);
    expect(await page.evaluate(() => document.documentElement.dataset.musePrint || '')).toBe('');

    await page.selectOption('#muse-ms-print-size', '6x9');
    await page.click('#muse-ms-print-btn');
    await page.waitForFunction(() => window.__printed.length === 2);
    printed = await page.evaluate(() => window.__printed[1]);
    expect(printed).toMatchObject({ mode: 'sheet', kind: 'book', size: '6x9' });
    expect(printed.rule).toContain('size: 6in 9in');
  });

  each(
    'a title page and contents, then each act and chapter on a page of its own',
    async (page) => {
      await page.click('#muse-ms-print-btn');
      await page.waitForFunction(() => window.__printed.length === 1);
      await page.emulateMedia({ media: 'print' });

      const sheet = '#muse-print-sheet[data-kind="book"]';
      // The title page: the manuscript's title and the project's.
      expect(await page.textContent(`${sheet} .muse-bk-title-text`)).toBe('The Long Road');
      expect(await page.textContent(`${sheet} .muse-bk-project`)).toBe('Brass & Bells');
      // The contents: acts and live chapters, numbered across the book.
      expect(await page.textContent(`${sheet} .muse-bk-toc-title`)).toBe('Contents');
      expect(
        await page.$$eval(`${sheet} .muse-bk-toc-act`, (n) => n.map((x) => x.textContent))
      ).toEqual(['Leaving', 'Arriving']);
      expect(
        await page.$$eval(`${sheet} .muse-bk-toc-entry`, (n) =>
          n.map((x) => `${x.value}. ${x.textContent}`)
        )
      ).toEqual(['1. The Gate', '2. The River', '3. The Town']);
      // An act's page, each chapter's, in order.
      expect(
        await page.$$eval(`${sheet} .muse-bk-act-title, ${sheet} .muse-bk-chapter-title`, (n) =>
          n.map((x) => x.textContent)
        )
      ).toEqual(['Leaving', 'The Gate', 'The River', 'Arriving', 'The Town']);

      // Each act and chapter starts a new page; the title page and contents end one.
      for (const selector of ['.muse-bk-act', '.muse-bk-chapter']) {
        const breaks = await page.$$eval(`${sheet} ${selector}`, (nodes) =>
          nodes.map((n) => getComputedStyle(n).breakBefore)
        );
        expect(breaks.length).toBeGreaterThan(1);
        breaks.forEach((b) => expect(b).toBe('page'));
      }
      for (const selector of ['.muse-bk-title', '.muse-bk-toc']) {
        expect(await style(page, `${sheet} ${selector}`, 'breakAfter')).toBe('page');
      }
      // In a serif face.
      expect(await style(page, sheet, 'fontFamily')).toMatch(/Georgia|serif/);
    }
  );

  each(
    'the text, a scene break as a mark, the pictures fitted; no notes, no retired',
    async (page) => {
      await page.click('#muse-ms-print-btn');
      await page.waitForFunction(() => window.__printed.length === 1);
      await page.emulateMedia({ media: 'print' });

      const sheet = '#muse-print-sheet[data-kind="book"]';
      const text = await page.textContent(sheet);
      expect(text).toContain('It was cold at the gate.');
      expect(text).toContain('Water ran by.');
      expect(text).not.toContain('Private notes');
      expect(text).not.toContain('Cut from the book');
      expect(text).not.toContain('The Cut');

      // A scene break is a centred mark, not three asterisks.
      expect(await page.textContent(`${sheet} .muse-bk-break`)).toBe('⁂');
      expect(await style(page, `${sheet} .muse-bk-break`, 'textAlign')).toBe('center');
      expect(text).not.toContain('***');

      // The picture is in, loaded, within the page, with its caption.
      const img = await page.$eval(`${sheet} .muse-figure img`, (el) => ({
        src: !!el.getAttribute('src'),
        complete: el.complete,
        fits: el.getBoundingClientRect().width <= document.documentElement.clientWidth,
      }));
      expect(img).toEqual({ src: true, complete: true, fits: true });
      expect(await page.textContent(`${sheet} .muse-figcaption`)).toBe('The gate at dawn');
    }
  );

  each('no controls show: only the sheet is on paper', async (page) => {
    await page.click('#muse-ms-print-btn');
    await page.waitForFunction(() => window.__printed.length === 1);
    await page.emulateMedia({ media: 'print' });
    // What the page holds besides the sheet is hidden, controls included.
    const shown = await page.evaluate(() =>
      [...document.querySelectorAll('#app-main > *')]
        .filter((n) => getComputedStyle(n).display !== 'none')
        .map((n) => n.id)
    );
    expect(shown).toEqual(['muse-print-sheet']);
    for (const hidden of ['#appHeader', '#muse-ms-edit', '#muse-ms-print-btn']) {
      expect(await style(page, hidden, 'display')).toBe('none');
    }
    expect(
      await page.$$eval(
        '#muse-print-sheet button, #muse-print-sheet input, #muse-print-sheet select, #muse-print-sheet a[role="button"]',
        (n) => n.length
      )
    ).toBe(0);
    expect(await style(page, 'body', 'backgroundColor')).toBe('rgb(255, 255, 255)');
  });
});
