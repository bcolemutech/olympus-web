'use strict';

/**
 * The chapter editor on the page (planning/the-muse.md §3 MS1, MS2, "M-500
 * details": ED1–ED6, MN4; M-502 / #1005), in headless Chrome on the real page
 * with Firebase stubbed and CodeMirror served from the tests' own copy at the
 * versions the page's import map names, at a desktop's and a phone's size:
 *   - reading never loads the editor; Edit loads it at the line being read;
 *   - typing saves after a pause, and the text reads back after Done, at the
 *     line written;
 *   - @ offers elements and inserts a link, shown as its name;
 *   - an image by link is brought into the studio and shown, in the editor
 *     and in reading;
 *   - the toolbar's buttons; full screen opens and closes;
 *   - a change written elsewhere is taken in while nothing is unsaved, and
 *     with typing unsaved, this save wins.
 *
 * Run: cd tests && npx jest muse-editor-page --verbose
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

// Thirty paragraphs, each a line of its own with a blank line between: the
// paragraph n is on line 2n − 1.
const LONG = Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1} of the long walk.`).join(
  '\n\n'
);
const CHAPTER = 'muse_projects/p_book/chapters/ch_walk';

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
    aliases: [],
    bio: 'A girl from the hills.',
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
    type: 'character',
    name: 'Mara',
  },
  'muse_projects/p_book/index/0': {
    entries: { el_mara: line('character', 'Mara') },
    last: 'el_mara',
  },
  'muse_projects/p_book/manuscripts/ms_road': {
    title: 'The Long Road',
    peek: '',
    order: 0,
    acts: [],
    contents: {
      ch_walk: { act: null, place: 0, title: 'The Walk', status: 'draft', words: 180 },
    },
    createdAt: 5,
    updatedAt: 5,
  },
  [CHAPTER]: chapter('The Walk', LONG),
};

async function open(options) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];
  const cdn = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('request', (req) => {
    if (req.url().startsWith('https://unpkg.com/')) cdn.push(req.url());
  });
  await page.route('**/__/firebase/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' })
  );
  await routeUnpkg(page);
  await page.addInitScript(stub, { apps: ['muse'], docs: DOCS });
  await page.goto(`${origin}/apps/muse/index.html#/p/p_book/ms/ms_road/ch_walk`);
  await page.waitForFunction(
    () =>
      !document.getElementById('muse-chapter').classList.contains('hidden') &&
      document.getElementById('muse-ch-title').textContent === 'The Walk'
  );
  return { context, page, errors, cdn };
}

const each = (name, fn) =>
  Object.entries(SCREENS).forEach(([screen, options]) =>
    test(`${name} (${screen})`, async () => {
      if (!browser) {
        console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
        return;
      }
      const { context, page, errors, cdn } = await open(options);
      try {
        await fn(page, { screen, cdn });
        expect(errors).toEqual([]);
      } finally {
        await context.close();
      }
    })
  );

const edit = (page) => page.locator('.muse-edit-toggle:visible').first().click();
const stored = (page, path) => page.evaluate((p) => window.__store.get(p), path);
const editorText = (page) => page.evaluate(() => window.Muse.chapterPage.writer().text());
const cursorLine = (page) => page.evaluate(() => window.Muse.chapterPage.writer().line());
const savedSays = (page, words) =>
  page.waitForFunction((w) => document.getElementById('muse-ch-saved').textContent === w, words, {
    timeout: 10000,
  });

// Edit, and the editor ready.
async function startWriting(page) {
  await edit(page);
  await page.waitForSelector('#muse-ch-editor .cm-content');
  await page.waitForFunction(() => !!window.Muse.chapterPage.writer());
}

// The cursor at the end of the text.
async function toEnd(page) {
  await page.locator('#muse-ch-editor .cm-content').click();
  await page.keyboard.press('Control+End');
}

describe('opening and saving (MS1, ED1, ED2)', () => {
  each('reading never loads the editor; Edit opens it at the line read', async (page, { cdn }) => {
    // Reading: no CodeMirror asked for.
    await expect(page.locator('#muse-ch-text .muse-ch-block').count()).resolves.toBe(30);
    expect(cdn).toEqual([]);
    await expect(page.evaluate(() => !!window.Muse.editor)).resolves.toBe(false);

    // Read down to the twentieth paragraph (line 39), then Edit.
    await page.evaluate(() =>
      document.querySelector('.muse-ch-block[data-line="39"]').scrollIntoView({ block: 'start' })
    );
    await page.evaluate(() => window.scrollBy(0, -80));
    const read = await page.evaluate(() => {
      const blocks = [...document.querySelectorAll('#muse-ch-text .muse-ch-block')];
      const under = document.getElementById('muse-ch-readbar').getBoundingClientRect().bottom;
      return Number(blocks.find((b) => b.getBoundingClientRect().bottom > under).dataset.line);
    });
    expect(read).toBeGreaterThan(20);
    await startWriting(page);
    expect(cdn.length).toBeGreaterThan(0);
    // One copy of each package, every one at the import map's version.
    expect(new Set(cdn).size).toBe(cdn.length);
    expect(cdn.filter((u) => u.includes('@codemirror/state@'))).toHaveLength(1);
    await expect(cursorLine(page)).resolves.toBe(read);
    // That line is in sight.
    const seen = await page.evaluate((n) => {
      const view = window.Muse.chapterPage.writer().view;
      const at = view.coordsAtPos(view.state.doc.line(n).from);
      return at && at.top >= 0 && at.bottom <= window.innerHeight;
    }, read);
    expect(seen).toBe(true);
    // Written in the reading's serif face.
    await expect(
      page.evaluate(() => getComputedStyle(document.querySelector('.cm-content')).fontFamily)
    ).resolves.toMatch(/Georgia|serif/);
  });

  each('typing saves after a pause; Done reads it back at the line written', async (page) => {
    await startWriting(page);
    await toEnd(page);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('The road ended at a door.');
    // Not at once: after the pause.
    await expect(
      page.evaluate(() => document.getElementById('muse-ch-saved').textContent)
    ).resolves.not.toBe('Saved');
    await savedSays(page, 'Saved');
    const saved = await stored(page, CHAPTER);
    expect(saved.text.endsWith('\n\nThe road ended at a door.')).toBe(true);
    expect(saved.words).toBe(186);
    const m = await stored(page, 'muse_projects/p_book/manuscripts/ms_road');
    expect(m.contents.ch_walk.words).toBe(186);
    await expect(page.locator('#muse-ch-meta').innerText()).resolves.toMatch(/186 words/);

    // Done: reading, with the new paragraph, scrolled to it.
    await edit(page);
    await page.waitForSelector('#muse-ch-text:not(.hidden)');
    const last = page.locator('#muse-ch-text .muse-ch-block').last();
    await expect(last.innerText()).resolves.toBe('The road ended at a door.');
    await page.waitForFunction(() => {
      const b = [...document.querySelectorAll('#muse-ch-text .muse-ch-block')].pop();
      const r = b.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= window.innerHeight;
    });
  });

  each('Done saves what is typed at once, without waiting for the pause', async (page) => {
    await startWriting(page);
    await toEnd(page);
    await page.keyboard.type(' Quickly.');
    await edit(page);
    await page.waitForSelector('#muse-ch-text:not(.hidden)');
    await page.waitForFunction(() =>
      document.getElementById('muse-ch-text').innerText.includes('long walk. Quickly.')
    );
    const saved = await stored(page, CHAPTER);
    expect(saved.text.endsWith('Paragraph 30 of the long walk. Quickly.')).toBe(true);
  });
});

describe('the bars kept in sight (ED1)', () => {
  // The shared header scrolls away with the page, so nothing is left above
  // the bars: they stop at the top of the screen, not a header's height down.
  each('the reading bar stops at the top, with the toolbar under it', async (page) => {
    const box = (id) =>
      page.evaluate((i) => {
        const r = document.getElementById(i).getBoundingClientRect();
        return { top: r.top, bottom: r.bottom };
      }, id);
    const down = () =>
      page.evaluate(() =>
        window.scrollTo(0, document.documentElement.scrollHeight - window.innerHeight * 1.5)
      );
    // The header is there to scroll past.
    await expect(
      page.evaluate(() => document.getElementById('appHeader').offsetHeight)
    ).resolves.toBeGreaterThan(40);

    await down();
    expect((await box('appHeader')).bottom).toBeLessThanOrEqual(0);
    expect((await box('muse-ch-readbar')).top).toBeCloseTo(0, 0);

    // Writing: the toolbar right under it, neither covering the other, and
    // the line Edit opens at under them both.
    await startWriting(page);
    const reading = await box('muse-ch-readbar');
    const toolbar = await box('muse-ch-bar');
    expect(reading.top).toBeCloseTo(0, 0);
    expect(toolbar.top).toBeCloseTo(reading.bottom, 0);
    const lineTop = await page.evaluate(() => {
      const view = window.Muse.chapterPage.writer().view;
      return view.coordsAtPos(view.state.selection.main.head).top;
    });
    expect(lineTop).toBeGreaterThanOrEqual(toolbar.bottom);
  });
});

describe('links and images (ED4, ED5, MN4)', () => {
  each('@ offers elements, and the link shows as its name', async (page) => {
    await startWriting(page);
    await toEnd(page);
    await page.keyboard.type(' She met @Ma');
    await page.waitForSelector('.muse-suggest:not(.hidden) .muse-suggest-row');
    await expect(page.locator('.muse-suggest-row .muse-suggest-name').innerText()).resolves.toBe(
      'Mara'
    );
    await page.keyboard.press('Enter');
    await page.keyboard.type(' at the ford.');
    await expect(editorText(page)).resolves.toMatch(
      /She met \[Mara\]\(muse:el\/el_mara\) at the ford\.$/
    );
    // Its name, styled as a link; its Markdown out of sight while the cursor
    // is elsewhere.
    await expect(page.locator('.muse-ed-link[data-el="el_mara"]').innerText()).resolves.toBe(
      'Mara'
    );
    const shown = await page.locator('#muse-ch-editor .cm-content').innerText();
    expect(shown).toContain('She met Mara at the ford.');
    expect(shown).not.toContain('muse:el');
    // The cursor in it: its Markdown shows.
    await page.keyboard.press('Control+End');
    for (let i = 0; i < ' at the ford.'.length + 2; i++) await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#muse-ch-editor .cm-content').innerText()).resolves.toContain(
      '[Mara](muse:el/el_mara)'
    );
    await savedSays(page, 'Saved');
    await expect(stored(page, CHAPTER)).resolves.toMatchObject({ mentions: ['el_mara'] });
  });

  each('an image by link is brought into the studio and shown', async (page) => {
    await startWriting(page);
    await toEnd(page);
    await page.locator('#muse-ch-image').click();
    await page.waitForSelector('#muse-ch-images:not(.hidden)');
    // A link that doesn't answer says so.
    await page.fill('#muse-ch-im-url', 'https://images.example.com/missing');
    await page.locator('#muse-ch-im-fetch').click();
    await page.waitForSelector('#muse-ch-url-error:not(.hidden)');
    await expect(page.locator('#muse-ch-url-error').innerText()).resolves.toMatch(/404/);

    await page.fill('#muse-ch-im-url', 'https://images.example.com/door.png');
    await page.locator('#muse-ch-im-fetch').click();
    await page.waitForSelector('#muse-ch-images.hidden', { state: 'attached' });
    const call = await page.evaluate(() =>
      window.__calls.find((c) => c.name === 'museImportImage' && /door/.test(c.data.url))
    );
    expect(call.data).toEqual({
      url: 'https://images.example.com/door.png',
      title: 'The Walk',
      kind: 'scene',
      labels: ['the long road'],
    });
    const id = 'img_link1';
    await expect(editorText(page)).resolves.toMatch(
      new RegExp(`\\n\\n!\\[The Walk\\]\\(muse:im/${id}\\)\\n$`)
    );
    // Under its line in the editor, its picture from the studio.
    await page.waitForSelector(`.muse-ed-figure[data-im="${id}"] img[src^="data:image"]`);
    await expect(page.locator('.muse-ed-figure figcaption').innerText()).resolves.toBe('The Walk');
    await savedSays(page, 'Saved');
    await expect(stored(page, CHAPTER)).resolves.toMatchObject({ images: [id] });

    // And in reading, with its caption.
    await edit(page);
    await page.waitForSelector(`#muse-ch-text .muse-figure[data-im="${id}"] img[src^="data:"]`);
    await expect(page.locator('#muse-ch-text .muse-figcaption').innerText()).resolves.toBe(
      'The Walk'
    );
  });
});

describe('the toolbar and full screen (ED6, MU5)', () => {
  each('bold, italic, heading, scene break, @, undo and redo', async (page, { screen }) => {
    await startWriting(page);
    // Type a word on a new line and select it.
    await toEnd(page);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('door');
    await page.keyboard.press('Shift+Home');
    const tail = async () => (await editorText(page)).split('\n').slice(-5).join('\n');

    await page.locator('#muse-ch-bold').click();
    await expect(tail()).resolves.toMatch(/\n\*\*door\*\*$/);
    await page.locator('#muse-ch-bold').click();
    await expect(tail()).resolves.toMatch(/\ndoor$/);
    await page.locator('#muse-ch-italic').click();
    await expect(tail()).resolves.toMatch(/\n\*door\*$/);
    await expect(page.locator('.muse-ed-em').last().innerText()).resolves.toBe('*door*');
    await page.locator('#muse-ch-heading').click();
    await expect(tail()).resolves.toMatch(/\n## \*door\*$/);
    await expect(page.locator('.cm-line.muse-ed-h2').count()).resolves.toBe(1);
    await page.locator('#muse-ch-break').click();
    await expect(tail()).resolves.toMatch(/## \*door\*\n\n\*\*\*\n$/);
    await expect(page.locator('.cm-line.muse-ed-break').count()).resolves.toBe(1);
    await page.locator('#muse-ch-undo').click();
    await expect(tail()).resolves.toMatch(/\n## \*door\*$/);
    await page.locator('#muse-ch-redo').click();
    await expect(tail()).resolves.toMatch(/\*\*\*\n$/);
    await page.locator('#muse-ch-link').click();
    await page.waitForSelector('.muse-suggest:not(.hidden) .muse-suggest-row');
    await page.keyboard.press('Escape');
    await expect(page.locator('.muse-suggest:not(.hidden)').count()).resolves.toBe(0);

    // On a phone the toolbar is one row that scrolls.
    if (screen === 'phone') {
      const bar = await page.evaluate(() => {
        const b = document.getElementById('muse-ch-bar');
        const buttons = [...b.querySelectorAll('button')].filter((x) => x.offsetParent);
        return {
          tops: new Set(buttons.map((x) => Math.round(x.getBoundingClientRect().top))).size,
          scrolls: b.scrollWidth > b.clientWidth,
        };
      });
      expect(bar.tops).toBe(1);
      expect(bar.scrolls).toBe(true);
    }
  });

  each('full screen hides the header and trail; Escape or Close leaves it', async (page) => {
    await startWriting(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('#muse-ch-full').click();
    await expect(
      page.evaluate(() =>
        document.getElementById('muse-chapter').classList.contains('muse-ch-full')
      )
    ).resolves.toBe(true);
    // The writing covers the page: the header and trail are under it.
    const covered = await page.evaluate(() => {
      const form = document.getElementById('muse-ch-form');
      const box = form.getBoundingClientRect();
      const header = document.getElementById('appHeader').getBoundingClientRect();
      const top = document.elementFromPoint(window.innerWidth / 2, Math.max(1, header.top + 5));
      return {
        fills: box.top === 0 && Math.abs(box.height - window.innerHeight) < 2,
        headerUnder: form.contains(top),
        trail:
          document.getElementById('muse-ch-trail').getBoundingClientRect().height === 0 ||
          form.contains(
            document.elementFromPoint(
              10,
              Math.max(1, document.getElementById('muse-ch-trail').getBoundingClientRect().top)
            )
          ),
      };
    });
    expect(covered).toEqual({ fills: true, headerUnder: true, trail: true });
    await expect(page.locator('#muse-ch-close-full').isVisible()).resolves.toBe(true);
    await page.locator('#muse-ch-editor .cm-content').click();
    await page.keyboard.press('Escape');
    await expect(
      page.evaluate(() =>
        document.getElementById('muse-chapter').classList.contains('muse-ch-full')
      )
    ).resolves.toBe(false);
    await page.locator('#muse-ch-full').click();
    await page.locator('#muse-ch-close-full').click();
    await expect(
      page.evaluate(() =>
        document.getElementById('muse-chapter').classList.contains('muse-ch-full')
      )
    ).resolves.toBe(false);
    await expect(page.locator('#muse-ch-close-full').isVisible()).resolves.toBe(false);
  });
});

describe('a change made elsewhere (ED3)', () => {
  each('is taken in while nothing is unsaved, the cursor kept', async (page) => {
    await startWriting(page);
    // The cursor in paragraph 20, after "Paragraph 20".
    await page.evaluate(() => {
      const w = window.Muse.chapterPage.writer();
      const at = w.view.state.doc.line(39).from + 'Paragraph 20'.length;
      w.view.dispatch({ selection: { anchor: at } });
    });
    // Claude rewrites the first paragraph.
    const fresh = LONG.replace('Paragraph 1 of the long walk.', 'It began with a long walk.');
    await page.evaluate(([path, text]) => window.__write(path, { text }), [CHAPTER, fresh]);
    await page.waitForFunction(() =>
      window.Muse.chapterPage.writer().text().startsWith('It began with a long walk.')
    );
    const where = await page.evaluate(() => {
      const w = window.Muse.chapterPage.writer();
      const head = w.view.state.selection.main.head;
      const l = w.view.state.doc.lineAt(head);
      return { line: l.number, before: l.text.slice(0, head - l.from) };
    });
    expect(where).toEqual({ line: 39, before: 'Paragraph 20' });
    // Taken in, not saved back.
    await expect(
      page.evaluate(() => document.getElementById('muse-ch-saved').textContent)
    ).resolves.toBe('');
  });

  each('with typing unsaved, this save wins', async (page) => {
    await startWriting(page);
    await toEnd(page);
    await page.keyboard.type(' Mine.');
    await page.evaluate(
      ([path, text]) => window.__write(path, { text }),
      [CHAPTER, 'Theirs, all of it.']
    );
    await savedSays(page, 'Saved');
    const saved = await stored(page, CHAPTER);
    expect(saved.text.endsWith('Paragraph 30 of the long walk. Mine.')).toBe(true);
    await expect(editorText(page)).resolves.not.toContain('Theirs');
  });
});
