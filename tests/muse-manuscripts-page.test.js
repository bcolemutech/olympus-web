'use strict';

/**
 * Manuscripts on the page (planning/the-muse.md §3 MS1–MS5, "M-500 details":
 * MN1–MN4, ED1, ME1; M-501 / #1004), in headless Chrome on the real page with
 * Firebase stubbed, at a desktop's and a phone's size:
 *   - the home's Manuscripts tile → the list → a manuscript's contents by act
 *     → a chapter, read with next and previous across an act;
 *   - nothing to change is in sight until Edit; then a chapter is written and
 *     saved with its line in the contents, moved, retired and brought back,
 *     and a manuscript, an act and a chapter are made;
 *   - an element's "Mentioned in" lists a chapter that links it, which opens
 *     at that paragraph.
 *
 * Run: cd tests && npx jest muse-manuscripts-page --verbose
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
const line = (type, name) => ({
  type,
  name,
  aliases: [],
  primary: null,
  classes: [],
  timeline: [],
  first: '',
});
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

const FIELDS = Array.from({ length: 12 }, (_, i) => `The fields went on, row ${i + 1}.`).join(
  '\n\n'
);
const TWO = `${FIELDS}\n\n[Mara](muse:el/el_mara) stopped at the ford.`;

const DOCS = {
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
  'muse_projects/p_book/elements/el_mara': {
    ...blank,
    type: 'character',
    name: 'Mara',
    bio: 'A girl from the hills.',
  },
  'muse_projects/p_book/index/0': {
    entries: { el_mara: line('character', 'Mara') },
    last: 'el_mara',
  },
  'muse_projects/p_book/manuscripts/ms_road': {
    title: 'The Long Road',
    peek: 'A road, a girl, a **long** walk.',
    order: 0,
    acts: [
      { id: 'aleave', title: 'Leaving' },
      { id: 'aarrive', title: 'Arriving' },
    ],
    contents: {
      ch_gate: { act: 'aleave', place: 0, title: 'The Gate', status: 'done', words: 6 },
      ch_fields: { act: 'aleave', place: 1, title: 'The Fields', status: 'draft', words: 82 },
      ch_town: { act: 'aarrive', place: 0, title: 'The Town', status: 'idea', words: 4 },
    },
    createdAt: 5,
    updatedAt: 5,
  },
  'muse_projects/p_book/chapters/ch_gate': chapter('The Gate', 'It was cold at the gate.', {
    status: 'done',
    notes: 'Open *colder*.',
  }),
  'muse_projects/p_book/chapters/ch_fields': chapter('The Fields', TWO, {
    words: 82,
    mentions: ['el_mara'],
  }),
  'muse_projects/p_book/chapters/ch_town': chapter('The Town', 'The town was loud.', {
    status: 'idea',
  }),
};

async function open(options, hash) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('dialog', (dialog) => dialog.accept());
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
const visible = (page, selector) => page.locator(selector).isVisible();
const text = (page, selector) => page.locator(selector).innerText();
// What a node says, whatever its style does to the case.
const words = async (page, selector) =>
  (await page.locator(selector).textContent()).replace(/\s+/g, ' ').trim();
const edit = (page) => page.locator('.muse-edit-toggle:visible').first().click();
const stored = (page, path) => page.evaluate((p) => window.__store.get(p), path);
// Writes in the chapter editor (CodeMirror), as a writer types: everything
// selected and typed over, line by line.
const write = async (page, value) => {
  await page.waitForSelector('#muse-ch-editor .cm-content');
  await page.locator('#muse-ch-editor .cm-content').click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  const lines = value.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (i) await page.keyboard.press('Enter');
    if (lines[i]) await page.keyboard.type(lines[i]);
  }
};
const chapterShown = (page, title) =>
  page.waitForFunction(
    (t) =>
      !document.getElementById('muse-chapter').classList.contains('hidden') &&
      document.getElementById('muse-ch-title').textContent === t,
    title
  );

describe('reading (MN1, MN2, ED1)', () => {
  each('the tile, the list, a manuscript, then chapters across an act', async (page) => {
    await go(page, '#/p/p_book', '#muse-project:not(.hidden)');
    const tile = page.locator('.muse-section-tile[data-type="manuscripts"]');
    await page.waitForSelector('.muse-section-tile[data-type="manuscripts"] .muse-section-count');
    await expect(tile.locator('.muse-section-name').innerText()).resolves.toBe('Manuscripts');
    await expect(tile.locator('.muse-section-count').innerText()).resolves.toBe('1');
    await tile.click();

    await page.waitForSelector('#muse-manuscripts:not(.hidden) .muse-ms-row');
    await expect(text(page, '#muse-ml-trail')).resolves.toMatch(/The Long Road\s*›\s*Manuscripts/);
    await expect(text(page, '.muse-ms-row .muse-ms-row-meta')).resolves.toBe(
      '3 chapters · 92 words'
    );
    await expect(page.locator('.muse-ms-row .muse-ms-peek strong').innerText()).resolves.toBe(
      'long'
    );
    await expect(visible(page, '#muse-ml-new-open')).resolves.toBe(false);
    await page.locator('.muse-ms-row-title').click();

    await page.waitForSelector('#muse-manuscript:not(.hidden) .muse-ms-chapter');
    await expect(text(page, '#muse-ms-title')).resolves.toBe('The Long Road');
    await expect(page.locator('.muse-ms-act-title:visible').allInnerTexts()).resolves.toEqual([
      'Leaving',
      'Arriving',
    ]);
    await expect(
      page.locator('.muse-ms-chapter .muse-ms-chapter-number').allInnerTexts()
    ).resolves.toEqual(['1', '2', '3']);
    await expect(page.locator('.muse-ms-chapter .muse-ms-status').allInnerTexts()).resolves.toEqual(
      ['Done', 'Draft', 'Idea']
    );
    // Nothing to change in sight until Edit.
    await expect(visible(page, '#muse-ms-chapter-open')).resolves.toBe(false);
    await expect(page.locator('.muse-ms-tools:visible').count()).resolves.toBe(0);
    await expect(visible(page, '#muse-ms-versions')).resolves.toBe(false);

    await page.locator('.muse-ms-chapter[data-id="ch_fields"] .muse-ms-chapter-link').click();
    await chapterShown(page, 'The Fields');
    await expect(words(page, '#muse-ch-where')).resolves.toBe('Leaving · Chapter 2');
    await expect(text(page, '#muse-ch-trail')).resolves.toMatch(
      /The Long Road\s*›\s*Manuscripts\s*›\s*The Long Road\s*›\s*The Fields/
    );
    // Read in a serif face, at about 70 characters.
    const look = await page.evaluate(() => {
      const box = document.getElementById('muse-ch-text');
      const p = box.querySelector('.muse-ch-block');
      return {
        font: getComputedStyle(p).fontFamily,
        width: box.getBoundingClientRect().width,
        size: parseFloat(getComputedStyle(p).fontSize),
      };
    });
    expect(look.font).toMatch(/Georgia|serif/);
    expect(look.width / look.size).toBeLessThan(45);
    await expect(visible(page, '#muse-ch-form')).resolves.toBe(false);
    await expect(visible(page, '#muse-ch-retire')).resolves.toBe(false);

    // Next crosses into the second act; previous comes back.
    await expect(text(page, '#muse-ch-next .muse-ch-step-title')).resolves.toBe('3. The Town');
    await page.locator('#muse-ch-next').click();
    await chapterShown(page, 'The Town');
    await expect(words(page, '#muse-ch-where')).resolves.toBe('Arriving · Chapter 3');
    await expect(visible(page, '#muse-ch-next')).resolves.toBe(false);
    await page.locator('#muse-ch-prev').click();
    await chapterShown(page, 'The Fields');
    await page.locator('#muse-ch-prev').click();
    await chapterShown(page, 'The Gate');
    await expect(visible(page, '#muse-ch-prev')).resolves.toBe(false);
    // Its notes apart, after the text.
    await expect(page.locator('#muse-ch-notes em').innerText()).resolves.toBe('colder');
  });

  each('the text’s size and width are the reader’s, kept on this device', async (page) => {
    await go(page, '#/p/p_book/ms/ms_road/ch_gate', '#muse-chapter:not(.hidden)');
    await chapterShown(page, 'The Gate');
    const size = () =>
      page.evaluate(() =>
        parseFloat(
          getComputedStyle(document.querySelector('#muse-ch-text .muse-ch-block')).fontSize
        )
      );
    const before = await size();
    await page.locator('#muse-ch-larger').click();
    expect(await size()).toBeGreaterThan(before);
    await expect(
      page.evaluate(() => JSON.parse(window.localStorage.getItem('muse.reading')).size)
    ).resolves.toBe(3);
    await page.reload();
    await chapterShown(page, 'The Gate');
    expect(await size()).toBeGreaterThan(before);
  });
});

describe('editing (MN2, MN3, MS1)', () => {
  each('a chapter is written and saved with its line in the contents', async (page) => {
    await go(page, '#/p/p_book/ms/ms_road/ch_town', '#muse-chapter:not(.hidden)');
    await chapterShown(page, 'The Town');
    await edit(page);
    await page.waitForSelector('#muse-ch-form:not(.hidden)');
    await expect(visible(page, '#muse-ch-text')).resolves.toBe(false);
    await page.fill('#muse-ch-title-input', 'The Loud Town');
    await page.selectOption('#muse-ch-status', 'draft');
    await write(page, 'The town was loud.\n\n***\n\nIt was late, and well-known.');
    await expect(text(page, '#muse-ch-count')).resolves.toBe('9 words');
    await page.fill('#muse-ch-notes-input', 'Too short.');
    // It saves itself once typing stops (ED2).
    await page.waitForFunction(
      () =>
        document.getElementById('muse-ch-title').textContent === 'The Loud Town' &&
        document.getElementById('muse-ch-saved').textContent === 'Saved'
    );
    const c = await stored(page, 'muse_projects/p_book/chapters/ch_town');
    expect(c).toMatchObject({ title: 'The Loud Town', status: 'draft', words: 9 });
    const m = await stored(page, 'muse_projects/p_book/manuscripts/ms_road');
    expect(m.contents.ch_town).toEqual({
      act: 'aarrive',
      place: 0,
      title: 'The Loud Town',
      status: 'draft',
      words: 9,
    });
    // Done: the text as it reads, the scene break among it.
    await edit(page);
    await page.waitForSelector('#muse-ch-text:not(.hidden)');
    await expect(page.locator('.muse-ch-break').count()).resolves.toBe(1);
  });

  // The editor loads after Edit; typing begun in the title before it is ready
  // stays in the title, and the editor doesn't take the focus from it.
  each('typing in the title while the editor loads stays in the title', async (page) => {
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    await page.route('**/apps/muse/js/editor.js', async (route) => {
      await held;
      await route.continue();
    });
    await go(page, '#/p/p_book/ms/ms_road/ch_town', '#muse-chapter:not(.hidden)');
    await chapterShown(page, 'The Town');
    await edit(page);
    await page.waitForSelector('#muse-ch-form:not(.hidden)');
    await page.locator('#muse-ch-title-input').click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('The Loud');
    release();
    await page.waitForSelector('#muse-ch-editor .cm-content');
    await page.keyboard.type(' Town');
    await expect(page.inputValue('#muse-ch-title-input')).resolves.toBe('The Loud Town');
    await expect(
      page.evaluate(() => document.activeElement && document.activeElement.id)
    ).resolves.toBe('muse-ch-title-input');
    await expect(
      page.evaluate(() => Muse.chapterPage.writer() && Muse.chapterPage.writer().text())
    ).resolves.toBe('The town was loud.');
  });

  each('chapters move and retire; an act, a chapter and a manuscript are made', async (page) => {
    await go(page, '#/p/p_book/ms/ms_road', '#muse-manuscript:not(.hidden)');
    await page.waitForSelector('.muse-ms-chapter');
    await edit(page);
    await page.waitForSelector('#muse-ms-chapter-open:visible');
    const titles = () => page.locator('.muse-ms-chapter-title').allInnerTexts();

    // ↓ on the last of an act takes it over into the next.
    await page
      .locator('.muse-ms-chapter[data-id="ch_fields"] [aria-label^="Move The Fields down"]')
      .click();
    await page.waitForFunction(
      () =>
        document.querySelectorAll('.muse-ms-group')[1].querySelectorAll('.muse-ms-chapter')
          .length === 2
    );
    await expect(titles()).resolves.toEqual(['The Gate', 'The Fields', 'The Town']);
    let m = await stored(page, 'muse_projects/p_book/manuscripts/ms_road');
    expect(m.contents.ch_fields).toMatchObject({ act: 'aarrive', place: 0 });
    expect(m.contents.ch_town).toMatchObject({ act: 'aarrive', place: 1 });

    // An act holding chapters has no Delete; an empty one does.
    await expect(page.locator('[aria-label="Delete Leaving"]').count()).resolves.toBe(0);

    // Move to an act, by the picker.
    await page.locator('.muse-ms-chapter[data-id="ch_gate"] .muse-ms-move').selectOption('aarrive');
    await page.waitForFunction(
      () =>
        document.querySelectorAll('.muse-ms-group')[0].querySelectorAll('.muse-ms-chapter')
          .length === 0
    );
    await expect(page.locator('[aria-label="Delete Leaving"]').count()).resolves.toBe(1);

    // Retire one: out of the contents and counts, listed to bring back.
    await page.locator('[aria-label="Retire The Town"]').click();
    await page.waitForSelector('#muse-ms-retired:not(.hidden) .muse-ms-retired-row');
    await expect(titles()).resolves.toEqual(['The Fields', 'The Gate']);
    m = await stored(page, 'muse_projects/p_book/manuscripts/ms_road');
    expect(m.contents.ch_town).toBeUndefined();
    await expect(text(page, '#muse-ms-meta')).resolves.toBe('2 chapters · 88 words');
    await page.locator('[aria-label="Bring The Town back"]').click();
    await page.waitForFunction(() => !document.querySelector('.muse-ms-retired-row'));
    await expect(titles()).resolves.toEqual(['The Fields', 'The Gate', 'The Town']);

    // A new act, then a chapter in it.
    await page.locator('#muse-ms-act-open').click();
    await page.fill('#muse-ms-act-title', 'After');
    await page.locator('#muse-ms-act-btn').click();
    await page.waitForFunction(() => document.querySelectorAll('.muse-ms-group').length === 3);
    await page.locator('#muse-ms-chapter-open').click();
    await expect(page.locator('#muse-ms-chapter-act option:checked').innerText()).resolves.toBe(
      'After'
    );
    await page.fill('#muse-ms-chapter-title', 'Home Again');
    await page.locator('#muse-ms-chapter-btn').click();
    await page.waitForFunction(() => document.querySelectorAll('.muse-ms-chapter').length === 4);
    await expect(titles()).resolves.toEqual(['The Fields', 'The Gate', 'The Town', 'Home Again']);

    // A new manuscript, from the list.
    await go(page, '#/p/p_book/manuscripts', '#muse-manuscripts:not(.hidden)');
    await page.waitForSelector('.muse-ms-row');
    await edit(page);
    await page.locator('#muse-ml-new-open').click();
    await page.fill('#muse-ml-new-title', 'Short Stories');
    await page.locator('#muse-ml-new-btn').click();
    await page.waitForFunction(
      () => document.getElementById('muse-ms-title').textContent === 'Short Stories'
    );
    await expect(visible(page, '#muse-ms-empty')).resolves.toBe(true);
  });
});

describe('mentions (ME1)', () => {
  each('an element’s Mentioned in lists a chapter, opening at its paragraph', async (page) => {
    await go(page, '#/p/p_book/e/el_mara', '#muse-element:not(.hidden)');
    await page.waitForSelector('#muse-e-mentions:not(.hidden) .muse-el-row');
    await expect(text(page, '#muse-m-list .muse-el-row-name')).resolves.toBe('The Fields');
    await expect(text(page, '#muse-m-list .muse-el-row-aliases')).resolves.toBe(
      'Chapter 2 of The Long Road'
    );
    await page.locator('#muse-m-list .muse-el-row').click();
    await chapterShown(page, 'The Fields');
    await page.waitForSelector('.muse-ch-here');
    await expect(text(page, '.muse-ch-here')).resolves.toBe('Mara stopped at the ford.');
    // Scrolled to it.
    const box = await page.locator('.muse-ch-here').boundingBox();
    const height = await page.evaluate(() => window.innerHeight);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeLessThan(height);
  });
});
