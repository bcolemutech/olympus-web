'use strict';

/**
 * The reader (planning/the-muse.md §3 "M-700 details": RD1, RD5–RD8; M-702 /
 * #1167), in headless Chrome on the real page with Firebase stubbed, on a
 * phone, an iPad both ways and a desktop:
 *   - at the smallest, middle and largest text every word is shown once, in
 *     order, and none is cut at a page's edge; two pages only where they fit;
 *   - a turn crosses chapters and acts both ways, by tap, swipe and key;
 *   - another size of text or screen keeps the passage in sight;
 *   - the chapters after the one being read are in the page before they are
 *     turned to, for a device's reader to go on into (M-701);
 *   - what is before the page in sight is hidden from a device's reader, so it
 *     begins there, and is back before the page is turned back to;
 *   - the bars, contents, look, Edit and Close.
 *
 * Run: cd tests && npx jest muse-reader-page --verbose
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

const touch = (width, height) => ({ viewport: { width, height }, hasTouch: true });
const SCREENS = {
  phone: devices['iPhone 13'] || touch(390, 664),
  ipad: devices['iPad (gen 7)'] || touch(810, 1080),
  'ipad on its side': devices['iPad (gen 7) landscape'] || touch(1080, 810),
  desktop: { viewport: { width: 1440, height: 900 } },
};

const para = (name, n) =>
  Array.from({ length: n }, (_, i) => `${name}${i + 1} went on along the river`).join(', ') + '.';
const paras = (name, n) =>
  Array.from({ length: n }, (_, i) => para(`${name}${i + 1}x`, 3 + (i % 4))).join('\n\n');

const TEXTS = {
  ch_gate: 'It was *cold* at the gate.\n\n***\n\nMara waited there.',
  ch_fields: [
    paras('field', 9),
    para('long', 90), // longer than a page on any screen
    '- a loaf\n- a knife\n- a length of rope',
    '> Nobody goes that way twice.',
    '## By night',
    '```\nthe map said   nothing\n```',
    '![The ford](muse:im/img_ford)',
    paras('night', 6),
  ].join('\n\n'),
  ch_empty: '',
  ch_town: paras('town', 8),
};
const LINES = {
  ch_gate: { act: 'aleave', place: 0, title: 'The Gate', status: 'done' },
  ch_fields: { act: 'aleave', place: 1, title: 'The Fields', status: 'draft' },
  ch_empty: { act: 'aarrive', place: 0, title: 'Not Written', status: 'idea' },
  ch_town: { act: 'aarrive', place: 1, title: 'The Town', status: 'revised' },
};
const count = (text) => text.split(/\s+/).filter(Boolean).length;

function docsOf(texts, lines, acts) {
  const project = 'muse_projects/p_book';
  const docs = {
    [project]: {
      owner: 'ann',
      title: 'The Long Road',
      short: '',
      summary: '',
      cover: null,
      updatedAt: 9,
      lanes: [],
      fields: {},
    },
    [`${project}/index/0`]: { entries: {}, last: null },
    [`${project}/manuscripts/ms_road`]: {
      title: 'The Long Road',
      peek: '',
      order: 0,
      acts,
      contents: Object.fromEntries(
        Object.entries(lines).map(([id, line]) => [id, { ...line, words: count(texts[id]) }])
      ),
      createdAt: 5,
      updatedAt: 5,
    },
    [`${project}/manuscripts/ms_bare`]: {
      title: 'Nothing Yet',
      peek: '',
      order: 1,
      acts: [],
      contents: {},
      createdAt: 5,
      updatedAt: 5,
    },
    'studio_images/img_ford': {
      id: 'img_ford',
      title: 'The ford',
      kind: 'scene',
      labels: [],
      link:
        'data:image/svg+xml,' +
        encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="2400"><rect width="600" height="2400" fill="teal"/></svg>'
        ),
      createdAt: 50,
    },
  };
  Object.entries(texts).forEach(([id, text]) => {
    docs[`${project}/chapters/${id}`] = {
      manuscript: 'ms_road',
      title: lines[id].title,
      status: lines[id].status,
      text,
      notes: 'A note, never read.',
      words: count(text),
      mentions: [],
      images: [],
      retired: false,
      createdAt: 5,
      updatedAt: 5,
    };
  });
  return docs;
}
const ACTS = [
  { id: 'aleave', title: 'Leaving' },
  { id: 'aarrive', title: 'Arriving' },
];
const DOCS = docsOf(TEXTS, LINES, ACTS);

const READ = '#/p/p_book/read/ms_road';

async function withPage(screen, hash, fn, { docs = DOCS, look = null, motion = 'reduce' } = {}) {
  if (!browser) {
    console.warn('Skipped: Playwright’s Chromium isn’t installed here.');
    return;
  }
  const context = await browser.newContext({ ...SCREENS[screen], reducedMotion: motion });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.route('**/__/firebase/**', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: '' })
    );
    await routeUnpkg(page);
    await page.addInitScript(stub, { apps: ['muse'], docs });
    if (look) {
      await page.addInitScript((kept) => {
        if (!localStorage.getItem('muse.reader')) {
          localStorage.setItem('muse.reader', JSON.stringify(kept));
        }
      }, look);
    }
    await page.goto(`${origin}/apps/muse/index.html${hash}`);
    if (hash.startsWith(READ)) await ready(page);
    await fn(page);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
}

// Open, with every chapter within reach laid out and the picture come in.
const ready = async (page) => {
  await page.waitForSelector('#muse-reader:not(.hidden) .muse-rd-chapter');
  await page.waitForFunction(() => {
    const pictures = [...document.querySelectorAll('#muse-rd-view .muse-figure-img')];
    return pictures.every((img) => img.complete && img.naturalHeight);
  });
  await page.waitForTimeout(150);
};
const where = (page) => page.textContent('#muse-rd-where');
const chapterName = (page) => page.textContent('#muse-rd-chapter');
const quiet = (page) =>
  page.$eval('#muse-reader', (node) => node.classList.contains('muse-rd-quiet'));
const at = (page) => page.evaluate(() => window.location.hash);

// The words drawn on the screen, in order, and those cut at its edges or hidden.
const inSight = (page) =>
  page.evaluate(() => {
    const view = document.getElementById('muse-rd-view');
    const box = view.getBoundingClientRect();
    const range = document.createRange();
    const words = [];
    const cut = [];
    const walk = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const node = walk.currentNode;
      for (const m of node.data.matchAll(/\S+/g)) {
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        for (const r of range.getClientRects()) {
          if (r.right <= box.left || r.left >= box.right) continue;
          words.push(m[0]);
          if (
            getComputedStyle(node.parentElement).visibility === 'hidden' ||
            r.left < box.left - 0.5 ||
            r.right > box.right + 0.5 ||
            r.top < box.top - 0.5 ||
            r.bottom > box.bottom + 0.5
          ) {
            cut.push(m[0]);
          }
        }
      }
    }
    return { words, cut };
  });

const everyWord = (page) =>
  page.evaluate(() => {
    const words = [];
    const view = document.getElementById('muse-rd-view');
    const walk = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) words.push(...(walk.currentNode.data.match(/\S+/g) || []));
    return words;
  });

describe.each(Object.keys(SCREENS))('on a %s', (screen) => {
  test.each([0, 2, 5])('every word is shown once and none is cut, at text size %i', (size) =>
    withPage(
      screen,
      READ,
      async (page) => {
        const all = await everyWord(page);
        expect(all.length).toBeGreaterThan(1000);
        expect(all.join(' ')).not.toMatch(/never read/);
        const seen = [];
        let turns = 0;
        for (;;) {
          const { words, cut } = await inSight(page);
          expect(cut).toEqual([]);
          seen.push(...words);
          const before = await page.$eval('#muse-rd-view', (view) => view.scrollLeft);
          await page.keyboard.press('ArrowRight');
          const after = await page.$eval('#muse-rd-view', (view) => view.scrollLeft);
          if (after === before) break;
          turns += 1;
          expect(turns).toBeLessThan(200);
        }
        expect(seen).toEqual(all);
        expect(await where(page)).toMatch(/· 100% of the manuscript$/);
        expect(await chapterName(page)).toBe('4. The Town');
      },
      { look: { theme: 'dark', size } }
    )
  );

  test('two pages show only where there is room for them', () =>
    withPage(screen, `${READ}/ch_fields`, async (page) => {
      const two = screen === 'ipad on its side' || screen === 'desktop';
      expect(await where(page)).toMatch(two ? /^Pages 1–2 of \d+ · / : /^Page 1 of \d+ · /);
      const columns = await page.evaluate(() => {
        const box = document.getElementById('muse-rd-view').getBoundingClientRect();
        const lefts = new Set();
        document.querySelectorAll('[data-id="ch_fields"] .muse-ch-block').forEach((block) => {
          for (const r of block.getClientRects()) {
            if (r.left >= box.left && r.right <= box.right) lefts.add(Math.round(r.left));
          }
        });
        return lefts.size;
      });
      expect(columns).toBe(two ? 2 : 1);
    }));

  test('a picture fits within a page, with its caption', () =>
    withPage(screen, READ, async (page) => {
      const fits = await page.evaluate(() => {
        const stage = document.getElementById('muse-rd-stage').getBoundingClientRect();
        const figure = document.querySelector('#muse-rd-view .muse-figure');
        const rects = figure.getClientRects();
        return { pieces: rects.length, room: stage.height - rects[0].height };
      });
      expect(fits.pieces).toBe(1);
      expect(fits.room).toBeGreaterThanOrEqual(0);
    }));
});

describe('turning', () => {
  test('crosses chapters and acts, on and back, and past a chapter opened in the middle', () =>
    withPage('phone', `${READ}/ch_empty`, async (page) => {
      expect(await chapterName(page)).toBe('3. Not Written');
      await page.keyboard.press('PageDown');
      expect(await chapterName(page)).toBe('4. The Town');
      await page.keyboard.press('PageUp');
      // Back over the act to the last page of the chapter before, which wasn't
      // in the strip when it opened.
      await page.keyboard.press('ArrowLeft');
      expect(await chapterName(page)).toBe('2. The Fields');
      // Still its last page once its picture has come in and taken room.
      await ready(page);
      expect(await where(page)).toMatch(/^Page (\d+) of \1 · /);
      expect((await inSight(page)).cut).toEqual([]);
      expect((await inSight(page)).words.join(' ')).toMatch(/night6x\d/);
      await page.keyboard.press('Space');
      expect(await chapterName(page)).toBe('3. Not Written');
      await page.keyboard.press('Shift+Space');
      expect(await chapterName(page)).toBe('2. The Fields');
    }));

  test('by a tap at a side; a tap in the middle shows and hides the bars', () =>
    withPage('phone', `${READ}/ch_fields`, async (page) => {
      expect(await quiet(page)).toBe(false);
      await page.touchscreen.tap(360, 300);
      expect(await where(page)).toMatch(/^Page 2 /);
      expect(await quiet(page)).toBe(true);
      await page.touchscreen.tap(195, 300);
      expect(await quiet(page)).toBe(false);
      expect(await page.isVisible('#muse-rd-where')).toBe(true);
      await page.touchscreen.tap(195, 300);
      expect(await quiet(page)).toBe(true);
      expect(await page.isVisible('#muse-rd-close')).toBe(false);
      await page.touchscreen.tap(20, 300);
      expect(await where(page)).toMatch(/^Page 1 /);
      // Before the first page there is only the chapter before.
      await page.touchscreen.tap(20, 300);
      expect(await chapterName(page)).toBe('1. The Gate');
      await page.touchscreen.tap(20, 300);
      expect(await chapterName(page)).toBe('1. The Gate');
      expect(await quiet(page)).toBe(false);
    }));

  test('by a swipe, with the page sliding, and never by a drag up or down', () =>
    withPage(
      'phone',
      `${READ}/ch_fields`,
      async (page) => {
        const client = await page.context().newCDPSession(page);
        const swipe = async (from, to) => {
          const point = ([x, y]) => [{ x, y }];
          await client.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: point(from),
          });
          for (let i = 1; i <= 4; i++) {
            const mid = from.map((v, n) => v + ((to[n] - v) * i) / 4);
            await client.send('Input.dispatchTouchEvent', {
              type: 'touchMove',
              touchPoints: point(mid),
            });
          }
          await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        };
        const still = () =>
          page.waitForFunction(
            () => {
              const view = document.getElementById('muse-rd-view');
              const was = window.__left;
              window.__left = view.scrollLeft;
              return was === view.scrollLeft && view.scrollLeft % view.clientWidth === 0;
            },
            null,
            { polling: 200 }
          );
        await swipe([320, 300], [120, 310]);
        expect(await where(page)).toMatch(/^Page 2 /);
        await still();
        expect((await inSight(page)).cut).toEqual([]);
        await swipe([120, 300], [320, 310]);
        expect(await where(page)).toMatch(/^Page 1 /);
        await swipe([200, 400], [215, 150]);
        expect(await where(page)).toMatch(/^Page 1 /);
        // Turned quickly, it ends where it was turned to.
        for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
        await still();
        expect(await where(page)).toMatch(/^Page 5 /);
        expect(await page.$eval('#muse-rd-view', (v) => v.scrollLeft / v.clientWidth)).toBe(4);
      },
      { motion: 'no-preference' }
    ));

  test('something else scrolling the strip leaves it at a whole page, and says so', () =>
    withPage('phone', READ, async (page) => {
      await page.$eval('[data-id="ch_town"] .muse-ch-block:nth-of-type(5)', (p) =>
        p.scrollIntoView({ inline: 'center' })
      );
      await page.waitForFunction(() => /ch_town/.test(window.location.hash));
      expect(await chapterName(page)).toBe('4. The Town');
      expect((await inSight(page)).cut).toEqual([]);
      const part = await page.$eval('#muse-rd-view', (v) => v.scrollLeft / v.clientWidth);
      expect(part).toBe(Math.round(part));
    }));
});

describe('the passage in sight', () => {
  // The first words on the page, in the middle of the paragraph longer than a
  // page, are still on it after each change.
  test('is kept at another size of text, and with the device turned', () =>
    withPage('phone', `${READ}/ch_fields`, async (page) => {
      for (let i = 0; i < 200; i++) {
        const words = (await inSight(page)).words;
        if (
          /^long\d/.test(words[0]) ||
          (words.length && words.every((w) => !/field|night/.test(w)))
        )
          break;
        await page.keyboard.press('ArrowRight');
      }
      const first = (await inSight(page)).words.find((w) => /^long\d/.test(w));
      expect(first).toBeTruthy();
      const still = async () => expect((await inSight(page)).words).toContain(first);
      await page.touchscreen.tap(195, 300);
      await page.click('#muse-rd-look-open');
      for (let i = 0; i < 3; i++) {
        await page.click('#muse-rd-larger');
        await still();
      }
      expect(await page.isDisabled('#muse-rd-larger')).toBe(true);
      for (let i = 0; i < 5; i++) await page.click('#muse-rd-smaller');
      await still();
      const { width, height } = SCREENS.phone.viewport;
      await page.setViewportSize({ width: height, height: width });
      await page.waitForTimeout(250);
      await still();
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(250);
      await still();
    }));

  test('is in the address, so a reload comes back to it', () =>
    withPage('phone', `${READ}/ch_fields`, async (page) => {
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
      const hash = await at(page);
      expect(hash).toMatch(/^#\/p\/p_book\/read\/ms_road\/ch_fields\/\d+(\.\d+)?$/);
      const words = (await inSight(page)).words;
      await page.reload();
      await ready(page);
      expect((await inSight(page)).words).toEqual(words);
      expect(await at(page)).toBe(hash);
    }));
});

test('the chapters ahead are in the page from the start, in the order read', () =>
  withPage('phone', READ, async (page) => {
    const ids = await page.$$eval('.muse-rd-chapter', (nodes) => nodes.map((n) => n.dataset.id));
    expect(ids).toEqual(['ch_gate', 'ch_fields', 'ch_empty', 'ch_town']);
    // The text comes before the bars, and none of it is hidden from a reader.
    const order = await page.evaluate(() => {
      const view = document.getElementById('muse-rd-view');
      const close = document.getElementById('muse-rd-close');
      return {
        first: !!(view.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING),
        hidden: view.querySelectorAll(
          '.muse-rd-chapter [aria-hidden], .muse-rd-chapter[aria-hidden]'
        ).length,
      };
    });
    expect(order).toEqual({ first: true, hidden: 0 });
    // Nothing under the reader is shown to a device's reader, or reached by Tab.
    const under = await page.evaluate(() => {
      const reader = document.getElementById('muse-reader');
      return [...document.querySelectorAll('a, button, input, p, h1, h2, span')].filter(
        (n) =>
          !reader.contains(n) &&
          n.getClientRects().length &&
          getComputedStyle(n).visibility !== 'hidden'
      ).length;
    });
    expect(under).toBe(0);
    expect(await page.isVisible('#muse-rd-close')).toBe(true);
  }));

describe('where a voice begins', () => {
  // The words a device's reader would find in the strip, in order.
  const spoken = (page) =>
    page.evaluate(() => {
      const words = [];
      const walk = document.createTreeWalker(
        document.getElementById('muse-rd-view'),
        NodeFilter.SHOW_TEXT
      );
      while (walk.nextNode()) {
        const node = walk.currentNode;
        if (getComputedStyle(node.parentElement).visibility === 'hidden') continue;
        words.push(...(node.data.match(/\S+/g) || []));
      }
      return words;
    });
  // The paragraph on top of the page, from its first word.
  const topParagraph = (page) =>
    page.evaluate(() => {
      const [id, at] = window.location.hash.split('/').slice(-2);
      return document
        .querySelector(`[data-id="${id}"] > [data-line="${parseInt(at, 10)}"]`)
        .textContent.match(/\S+/g);
    });

  test.each(['phone', 'ipad on its side'])(
    'at the paragraph on top of the page it is opened at, and on to the end (%s)',
    (screen) =>
      withPage(screen, `${READ}/ch_fields`, async (page) => {
        const all = await spoken(page);
        for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
        await page.reload();
        await ready(page);
        const top = await topParagraph(page);
        const heard = await spoken(page);
        expect(heard.slice(0, top.length)).toEqual(top);
        expect(heard.length).toBeLessThan(all.length);
        expect(all.slice(-heard.length)).toEqual(heard);
        // Another size of text: still from the passage in sight.
        await page.click('#muse-rd-look-open');
        await page.click('#muse-rd-larger');
        expect((await inSight(page)).cut).toEqual([]);
        expect((await spoken(page)).length).toBeLessThan(all.length);
      })
  );

  test('a while after a turn, the page left is hidden; turned back, it is there at once', () =>
    withPage('phone', `${READ}/ch_fields`, async (page) => {
      const all = await spoken(page);
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      // The voice may still be finishing the page before.
      expect(await spoken(page)).toEqual(all);
      await page.waitForFunction(() => document.querySelector('.muse-rd-before'), null, {
        timeout: 8000,
      });
      const top = await topParagraph(page);
      expect((await spoken(page)).slice(0, top.length)).toEqual(top);
      expect((await inSight(page)).cut).toEqual([]);
      await page.keyboard.press('ArrowLeft');
      expect((await inSight(page)).cut).toEqual([]);
      expect(await spoken(page)).toEqual(all);
    }));

  test('something else moving the strip back shows what was hidden', () =>
    withPage('phone', `${READ}/ch_town`, async (page) => {
      for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => document.querySelector('.muse-rd-before'), null, {
        timeout: 8000,
      });
      await page.$eval('#muse-rd-view', (view) => (view.scrollLeft -= view.clientWidth));
      await page.waitForFunction(() => !document.querySelector('.muse-rd-before'));
      await page.waitForFunction(() =>
        /^Page 2 /.test(document.getElementById('muse-rd-where').textContent)
      );
      expect((await inSight(page)).cut).toEqual([]);
    }));
});

describe('opening and leaving', () => {
  test('Read on the manuscript’s page opens its first page; Close goes back there', () =>
    withPage('desktop', '#/p/p_book/ms/ms_road', async (page) => {
      await page.click('#muse-ms-read');
      await ready(page);
      expect(await chapterName(page)).toBe('1. The Gate');
      expect(await page.textContent('.muse-rd-act')).toBe('Act 1 · Leaving');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#muse-manuscript:not(.hidden)');
      expect(await page.isVisible('#muse-reader')).toBe(false);
      expect(await page.isVisible('#muse-ms-read')).toBe(true);
      // The arrow keys are the page's again.
      const hash = await at(page);
      await page.keyboard.press('ArrowRight');
      expect(await at(page)).toBe(hash);
    }));

  test('Read on a chapter opens at the line being read; Close goes to the chapter', () =>
    withPage('phone', '#/p/p_book/ms/ms_road/ch_town/7', async (page) => {
      await page.waitForSelector('#muse-chapter:not(.hidden) .muse-ch-block');
      const line = await page.evaluate(() => {
        const top = document.getElementById('muse-ch-readbar').getBoundingClientRect().bottom;
        return [...document.querySelectorAll('#muse-ch-text .muse-ch-block')].find(
          (b) => b.getBoundingClientRect().bottom > top
        ).textContent;
      });
      // The chapter's bar is still one row, with Read in it.
      expect(await page.$eval('#muse-ch-readbar', (bar) => bar.offsetHeight)).toBeLessThan(70);
      await page.click('#muse-ch-read');
      await ready(page);
      expect(await chapterName(page)).toBe('4. The Town');
      expect((await inSight(page)).words.join(' ')).toContain(line.split(' ')[0]);
      await page.click('#muse-rd-close');
      await page.waitForSelector('#muse-chapter:not(.hidden)');
      expect(await at(page)).toMatch(/\/ms\/ms_road\/ch_town\/\d+$/);
    }));

  test('Edit opens the chapter’s editor at the paragraph being read', () =>
    withPage('desktop', `${READ}/ch_fields`, async (page) => {
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      const hash = await at(page);
      const line = parseInt(hash.split('/').pop(), 10);
      expect(line).toBeGreaterThan(5);
      await page.click('#muse-rd-stage', { position: { x: 720, y: 300 } });
      await page.click('#muse-rd-edit');
      await page.waitForFunction(() => window.Muse.chapterPage.writer());
      expect(await page.evaluate(() => window.Muse.chapterPage.writer().line())).toBe(line);
      await page.goBack();
      await ready(page);
      expect(await at(page)).toBe(hash);
    }));

  test('a manuscript with no chapters says so, and offers no Read', () =>
    withPage('phone', '#/p/p_book/ms/ms_bare', async (page) => {
      await page.waitForSelector('#muse-manuscript:not(.hidden)');
      expect(await page.isVisible('#muse-ms-read')).toBe(false);
      await page.evaluate(() => (window.location.hash = '#/p/p_book/read/ms_bare'));
      await page.waitForSelector('#muse-rd-empty:not(.hidden)');
      await page.keyboard.press('ArrowRight');
      await page.click('#muse-rd-close');
      await page.waitForSelector('#muse-manuscript:not(.hidden)');
    }));
});

test('the contents open a chapter; the look is kept when it is opened again', () =>
  withPage('phone', READ, async (page) => {
    await page.click('#muse-rd-contents-open');
    expect(await page.textContent('#muse-rd-contents [aria-current]')).toBe('1. The Gate');
    await page.click('#muse-rd-contents [data-id="ch_town"]');
    expect(await chapterName(page)).toBe('4. The Town');
    expect(await where(page)).toMatch(/^Page 1 of /);
    await page.touchscreen.tap(195, 300);
    await page.click('#muse-rd-look-open');
    const ground = () =>
      page.$eval('#muse-reader', (node) => getComputedStyle(node).backgroundColor);
    expect(await ground()).toBe('rgb(11, 17, 32)');
    await page.click('#muse-rd-sepia');
    expect(await ground()).toBe('rgb(244, 236, 216)');
    await page.click('#muse-rd-larger');
    // A tap outside the panel closes it, and turns nothing.
    const hash = await at(page);
    await page.touchscreen.tap(30, 500);
    expect(await page.isVisible('#muse-rd-look')).toBe(false);
    expect(await at(page)).toBe(hash);
    await page.reload();
    await ready(page);
    expect(await ground()).toBe('rgb(244, 236, 216)');
    expect(await page.$eval('.muse-rd-chapter', (node) => getComputedStyle(node).fontSize)).toBe(
      '21px'
    );
    await page.click('#muse-rd-look-open');
    expect(await page.getAttribute('#muse-rd-sepia', 'aria-pressed')).toBe('true');
  }));

test('a novel opens at once, with about two hours of it laid out ahead', async () => {
  const texts = {};
  const lines = {};
  for (let i = 0; i < 40; i++) {
    const id = `ch_${i}`;
    texts[id] = paras(`c${i}p`, 90);
    lines[id] = { act: null, place: i, title: `Chapter ${i}`, status: 'draft' };
  }
  await withPage(
    'phone',
    '#/',
    async (page) => {
      await page.waitForSelector('#muse-home:not(.hidden)');
      const took = await page.evaluate(
        (hash) =>
          new Promise((resolve) => {
            const from = performance.now();
            const look = () =>
              /^Page/.test(document.getElementById('muse-rd-where').textContent)
                ? resolve(performance.now() - from)
                : setTimeout(look, 5);
            window.location.hash = hash;
            look();
          }),
        `${READ}/ch_5`
      );
      await page.waitForTimeout(1500);
      const ahead = await page.evaluate(
        () =>
          [...document.querySelectorAll('.muse-rd-chapter')]
            .slice(1)
            .map((n) => n.textContent)
            .join(' ')
            .split(/\s+/).length
      );
      const words = Object.values(texts).reduce((n, t) => n + count(t), 0);
      console.info(`${words} words: first page in ${Math.round(took)} ms, ${ahead} words ahead`);
      expect(words).toBeGreaterThan(90000);
      expect(took).toBeLessThan(3000);
      expect(ahead).toBeGreaterThan(20000);
      expect(ahead).toBeLessThan(30000);
      const turn = await page.evaluate(() => {
        const from = performance.now();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
        return performance.now() - from;
      });
      console.info(`a turn: ${Math.round(turn)} ms`);
      expect(turn).toBeLessThan(500);
    },
    { docs: docsOf(texts, lines, []) }
  );
});
