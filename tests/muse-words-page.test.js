'use strict';

/**
 * Words a day, bookmarks and where you left off on the page (planning/the-
 * muse.md §3 MS3, MS4, "M-500 details": ST1, ST2; M-503 / #1006), in headless
 * Chrome on the real page with Firebase stubbed, at a desktop's and a phone's
 * size:
 *   - typing raises today's words in the editor, and what is saved writes the
 *     day (its start kept) and the project's time zone;
 *   - a bookmark made in one browser opens at its line in another (a second
 *     device), found again by its words if the text has moved;
 *   - Continue opens a manuscript at the line last read, on the same device
 *     and not on another;
 *   - the manuscript page shows its words and the last 30 days; the project's
 *     home has words in manuscripts and words today;
 *   - a bookmark is renamed and removed while editing.
 *
 * Run: cd tests && npx jest muse-words-page --verbose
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

const chapter = (title, text, extra = {}) => ({
  manuscript: 'ms_road',
  title,
  status: 'draft',
  text,
  notes: '',
  words: text.split(/\s+/).filter(Boolean).length,
  mentions: [],
  images: [],
  retired: false,
  createdAt: 5,
  updatedAt: 5,
  ...extra,
});

// Thirty paragraphs of six words, each a line of its own with a blank line
// between: paragraph n is on line 2n − 1; 180 words.
const paragraphs = (from = 1, to = 30) =>
  Array.from({ length: to - from + 1 }, (_, i) => `Paragraph ${from + i} of the long walk.`).join(
    '\n\n'
  );
const LONG = paragraphs();

const docs = (text = LONG, extra = {}) => ({
  'muse_projects/p_book': {
    owner: 'ann',
    title: 'The Long Road',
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
    peek: '',
    order: 0,
    acts: [],
    contents: {
      ch_walk: {
        act: null,
        place: 0,
        title: 'The Walk',
        status: 'draft',
        words: text.split(/\s+/).filter(Boolean).length,
      },
    },
    createdAt: 5,
    updatedAt: 5,
  },
  'muse_projects/p_book/chapters/ch_walk': chapter('The Walk', text),
  ...extra,
});

async function open(options, hash, seed = docs()) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/__/firebase/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' })
  );
  await routeUnpkg(page);
  await page.addInitScript(stub, { apps: ['muse'], docs: seed });
  await page.goto(`${origin}/apps/muse/index.html#${hash}`);
  return { context, page, errors };
}

const each = (name, fn) =>
  Object.entries(SCREENS).forEach(([screen, options]) =>
    test(`${name} (${screen})`, async () => {
      if (!browser) {
        console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
        return;
      }
      const opened = [];
      const launch = async (hash, seed, extra) => {
        const got = await open({ ...options, ...extra }, hash, seed);
        opened.push(got);
        return got;
      };
      try {
        await fn(launch, { screen });
        opened.forEach(({ errors }) => expect(errors).toEqual([]));
      } finally {
        await Promise.all(opened.map(({ context }) => context.close()));
      }
    })
  );

const CHAPTER_HASH = '/p/p_book/ms/ms_road/ch_walk';

const chapterShown = (page) =>
  page.waitForFunction(
    () =>
      !document.getElementById('muse-chapter').classList.contains('hidden') &&
      document.getElementById('muse-ch-title').textContent === 'The Walk'
  );

const manuscriptShown = (page) =>
  page.waitForFunction(
    () =>
      !document.getElementById('muse-manuscript').classList.contains('hidden') &&
      document.getElementById('muse-ms-title').textContent === 'The Long Road'
  );

const go = (page, hash) => page.evaluate((h) => (window.location.hash = h), '#' + hash);
const stored = (page, path) => page.evaluate((p) => window.__store.get(p), path);
const keys = (page, prefix) =>
  page.evaluate((p) => [...window.__store.keys()].filter((k) => k.startsWith(p)), prefix);

// The line under the reading bar, as a reader sees it.
const lineRead = (page) =>
  page.evaluate(() => {
    const blocks = [...document.querySelectorAll('#muse-ch-text .muse-ch-block')];
    const under = document.getElementById('muse-ch-readbar').getBoundingClientRect().bottom;
    return Number(blocks.find((b) => b.getBoundingClientRect().bottom > under).dataset.line);
  });

// Reads down to a paragraph's line, as a reader scrolls.
async function readTo(page, line) {
  await page.evaluate(
    (n) =>
      document.querySelector(`.muse-ch-block[data-line="${n}"]`).scrollIntoView({ block: 'start' }),
    line
  );
  await page.evaluate(() => window.scrollBy(0, -80));
}

const leftOff = (page) =>
  page.evaluate(() => JSON.parse(window.localStorage.getItem('muse.left.p_book.ms_road')));

describe('words a day (MS4, ST1)', () => {
  each('typing raises today’s words, and saving writes the day', async (launch) => {
    const { page } = await launch(CHAPTER_HASH);
    await chapterShown(page);
    await page.locator('.muse-edit-toggle:visible').first().click();
    await page.waitForSelector('#muse-ch-editor .cm-content');
    await page.waitForFunction(
      () => document.getElementById('muse-ch-today').textContent === '0 words today'
    );

    await page.locator('#muse-ch-editor .cm-content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' One two three four five.');
    await page.waitForFunction(
      () => document.getElementById('muse-ch-today').textContent === '5 words today'
    );

    // It saves itself; the day is written with it, its start the words before.
    await page.waitForFunction(
      () => document.getElementById('muse-ch-saved').textContent === 'Saved',
      null,
      { timeout: 10000 }
    );
    const key = await page.evaluate(() =>
      window.Muse.days.dayKey(Date.now(), window.Muse.state.project.timeZone)
    );
    expect(await stored(page, `muse_projects/p_book/days/${key}`)).toEqual({
      start: 180,
      words: 185,
    });
    // The project's time zone, the device's, is written the first time.
    const zone = (await stored(page, 'muse_projects/p_book')).timeZone;
    expect(typeof zone).toBe('string');
    expect(await page.evaluate((z) => window.Muse.days.zoneOk(z), zone)).toBe(true);

    // Cutting it back is net: never below nothing.
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await page.waitForFunction(
      () => document.getElementById('muse-ch-today').textContent === '0 words today'
    );
    await page.waitForFunction(
      (k) => {
        const day = window.__store.get(`muse_projects/p_book/days/${k}`);
        return day && day.words === 0;
      },
      key,
      { timeout: 10000 }
    );
    expect((await stored(page, `muse_projects/p_book/days/${key}`)).start).toBe(180);
    expect((await stored(page, `muse_projects/p_book/days/${key}`)).words).toBe(0);
  });

  each(
    'the manuscript shows its words and the last 30 days; the home, its stats',
    async (launch) => {
      const { page } = await launch(CHAPTER_HASH);
      await chapterShown(page);
      const key = await page.evaluate(() =>
        window.Muse.days.dayKey(Date.now(), window.Muse.state.project.timeZone || undefined)
      );
      // Yesterday: 40 words written; today: 25 so far.
      await page.evaluate(
        ([today]) => {
          const before = window.Muse.days.before(today, 1);
          window.__store.set(`muse_projects/p_book/days/${before}`, { start: 140, words: 180 });
          window.__store.set(`muse_projects/p_book/days/${today}`, { start: 155, words: 180 });
        },
        [key]
      );
      await go(page, '/p/p_book/ms/ms_road');
      await manuscriptShown(page);
      await page.waitForFunction(() =>
        /180 words in this manuscript · 25 words written today/.test(
          document.getElementById('muse-ms-words').textContent
        )
      );
      const bars = await page.$$eval('#muse-ms-bars .muse-bar-col', (cols) =>
        cols.map((c) => [c.dataset.day, c.title])
      );
      expect(bars).toHaveLength(30);
      expect(bars[28][1]).toMatch(/40 words/);
      expect(bars[29][1]).toMatch(/25 words/);
      expect(bars[0][1]).toMatch(/0 words/);

      await go(page, '/p/p_book');
      await page.waitForSelector('[data-stat="words"]');
      expect(await page.textContent('[data-stat="words"] .muse-stat-value')).toBe('180 words');
      expect(await page.textContent('[data-stat="today"] .muse-stat-value')).toBe('25 words');
    }
  );
});

describe('bookmarks (MS3)', () => {
  each('a bookmark made in one browser opens at its line in another', async (launch) => {
    const first = await launch(CHAPTER_HASH);
    await chapterShown(first.page);
    await readTo(first.page, 39);
    const line = await lineRead(first.page);
    expect(line).toBeGreaterThan(20);
    await first.page.click('#muse-ch-bookmark');
    await first.page.waitForFunction(
      (n) => document.getElementById('muse-ch-bm-status').textContent === `Bookmarked line ${n}.`,
      line
    );
    const [path] = await keys(first.page, 'muse_projects/p_book/bookmarks/');
    const made = await stored(first.page, path);
    expect(made).toMatchObject({
      manuscript: 'ms_road',
      chapter: 'ch_walk',
      line,
      name: `The Walk · line ${line}`,
    });
    expect(made.text).toMatch(/^Paragraph \d+ of the long walk\.$/);
    // It's listed on the chapter at once.
    await first.page.waitForSelector('#muse-ch-bms .muse-bm-row');

    // Another device: nothing kept there but the stored documents.
    const seed = docs(LONG, { [path]: made });
    const second = await launch('/p/p_book/ms/ms_road', seed);
    await manuscriptShown(second.page);
    await second.page.waitForSelector('#muse-ms-bms .muse-bm-link');
    expect(await second.page.textContent('#muse-ms-bms .muse-bm-link')).toBe(made.name);
    expect(await second.page.getAttribute('#muse-ms-bms .muse-bm-link', 'href')).toMatch(
      new RegExp(`/ch_walk/${line}$`)
    );
    await second.page.click('#muse-ms-bms .muse-bm-link');
    await chapterShown(second.page);
    await second.page.waitForSelector('.muse-ch-here');
    expect(
      await second.page.$eval('.muse-ch-here', (b) => Number(b.dataset.line))
    ).toBeLessThanOrEqual(line);
    expect(await second.page.$eval('.muse-ch-here', (b) => b.textContent)).toBe(
      made.text.replace(/\.$/, '.')
    );
  });

  each('a bookmark whose line moved is found by its words', async (launch) => {
    // Written when the text began at paragraph 1; two paragraphs now come first.
    const bookmark = {
      manuscript: 'ms_road',
      chapter: 'ch_walk',
      line: 9,
      name: 'The fifth',
      text: 'Paragraph 5 of the long walk.',
    };
    const text = ['A new first scene.', '', 'Another.', '', LONG].join('\n');
    const seed = docs(text, { 'muse_projects/p_book/bookmarks/bm1': bookmark });
    const { page } = await launch('/p/p_book/ms/ms_road', seed);
    await manuscriptShown(page);
    await page.waitForSelector('#muse-ms-bms .muse-bm-link');
    expect(await page.getAttribute('#muse-ms-bms .muse-bm-link', 'href')).toMatch(/\/ch_walk\/13$/);
    expect(await page.textContent('#muse-ms-bms .muse-bm-where')).toMatch(/Moved to line 13/);
    await page.click('#muse-ms-bms .muse-bm-link');
    await chapterShown(page);
    await page.waitForSelector('.muse-ch-here');
    expect(await page.$eval('.muse-ch-here', (b) => b.dataset.line)).toBe('13');
  });

  each('words gone: the bookmark keeps its line and says so', async (launch) => {
    const bookmark = {
      manuscript: 'ms_road',
      chapter: 'ch_walk',
      line: 5,
      name: 'Lost',
      text: 'Words that are no longer there',
    };
    const seed = docs(LONG, { 'muse_projects/p_book/bookmarks/bm1': bookmark });
    const { page } = await launch('/p/p_book/ms/ms_road', seed);
    await manuscriptShown(page);
    await page.waitForSelector('#muse-ms-bms .muse-bm-link');
    expect(await page.getAttribute('#muse-ms-bms .muse-bm-link', 'href')).toMatch(/\/ch_walk\/5$/);
    expect(await page.textContent('#muse-ms-bms .muse-bm-where')).toMatch(/words are gone/i);
  });

  each('a bookmark is renamed and removed while editing', async (launch) => {
    const bookmark = {
      manuscript: 'ms_road',
      chapter: 'ch_walk',
      line: 9,
      name: 'The fifth',
      text: 'Paragraph 5 of the long walk.',
    };
    const seed = docs(LONG, { 'muse_projects/p_book/bookmarks/bm1': bookmark });
    const { page } = await launch('/p/p_book/ms/ms_road', seed);
    await manuscriptShown(page);
    await page.waitForSelector('#muse-ms-bms .muse-bm-row');
    // Reading: no rename or remove to be seen.
    expect(await page.isVisible('#muse-ms-bms .muse-bm-tools button')).toBe(false);

    await page.locator('.muse-edit-toggle:visible').first().click();
    await page.click('#muse-ms-bms button[aria-label="Rename The fifth"]');
    await page.fill('#muse-ms-bms .muse-bm-rename input', 'Where the road turns');
    await page.press('#muse-ms-bms .muse-bm-rename input', 'Enter');
    await page.waitForFunction(
      () =>
        document.querySelector('#muse-ms-bms .muse-bm-link') &&
        document.querySelector('#muse-ms-bms .muse-bm-link').textContent === 'Where the road turns'
    );
    expect((await stored(page, 'muse_projects/p_book/bookmarks/bm1')).name).toBe(
      'Where the road turns'
    );

    await page.click('#muse-ms-bms button[aria-label="Remove Where the road turns"]');
    await page.waitForFunction(() =>
      document.getElementById('muse-ms-bms-card').classList.contains('hidden')
    );
    expect(await stored(page, 'muse_projects/p_book/bookmarks/bm1')).toBeUndefined();
  });
});

describe('where you left off (MS3)', () => {
  each(
    'Continue opens the manuscript at the last line read, on this device only',
    async (launch) => {
      const { page } = await launch(CHAPTER_HASH);
      await chapterShown(page);
      await readTo(page, 39);
      const line = await lineRead(page);
      await page.waitForFunction((n) => {
        const kept = JSON.parse(window.localStorage.getItem('muse.left.p_book.ms_road') || 'null');
        return kept && kept.line === n;
      }, line);
      expect(await leftOff(page)).toEqual({ chapter: 'ch_walk', line });

      // The list's row and the manuscript's page both offer it.
      await go(page, '/p/p_book/manuscripts');
      await page.waitForSelector('.muse-ms-row-continue');
      expect(await page.textContent('.muse-ms-row-continue')).toBe(`Continue: Ch. 1, line ${line}`);
      await go(page, '/p/p_book/ms/ms_road');
      await manuscriptShown(page);
      await page.waitForFunction(
        () => !document.getElementById('muse-ms-continue-wrap').classList.contains('hidden')
      );
      expect(await page.textContent('#muse-ms-continue')).toBe(`Continue: Ch. 1, line ${line}`);
      await page.click('#muse-ms-continue');
      await chapterShown(page);
      await page.waitForSelector('.muse-ch-here');
      expect(Number(await page.$eval('.muse-ch-here', (b) => b.dataset.line))).toBeLessThanOrEqual(
        line
      );

      // Another browser has read nothing here: no Continue.
      const other = await launch('/p/p_book/manuscripts');
      await other.page.waitForSelector('.muse-ms-row');
      expect(await other.page.$('.muse-ms-row-continue')).toBeNull();
      await go(other.page, '/p/p_book/ms/ms_road');
      await manuscriptShown(other.page);
      expect(await other.page.isVisible('#muse-ms-continue')).toBe(false);
    }
  );

  each('writing keeps the line being written', async (launch) => {
    const { page } = await launch(CHAPTER_HASH);
    await chapterShown(page);
    await page.locator('.muse-edit-toggle:visible').first().click();
    await page.waitForSelector('#muse-ch-editor .cm-content');
    await page.waitForFunction(() => !!window.Muse.chapterPage.writer());
    await page.evaluate(() => window.Muse.chapterPage.writer().goToLine(21));
    await page.locator('#muse-ch-editor .cm-content').click();
    await page.keyboard.type('x');
    await page.waitForFunction(() => {
      const kept = JSON.parse(window.localStorage.getItem('muse.left.p_book.ms_road') || 'null');
      return kept && kept.line >= 1 && kept.chapter === 'ch_walk';
    });
    const kept = await leftOff(page);
    expect(kept.chapter).toBe('ch_walk');
    expect(kept.line).toBeGreaterThan(1);
  });
});
