'use strict';

/**
 * The paging test's page (planning/the-muse.md §7; M-701 / #1166), in headless
 * Chrome at a phone's and an iPad's size: each layout shows every word of the
 * sample once, none cut at an edge, its pages turn, and a move the page didn't
 * make (as a device's reader would) lands on a whole page and is logged.
 * Whether Speak Screen makes such moves is tried by hand. M-702 deletes this
 * with the page.
 *
 * Run: cd tests && npx jest muse-paging-test --verbose
 */

const { serveFixtures } = require('./helpers/fixture-server');

let chromium = null;
let devices = {};
try {
  ({ chromium, devices } = require('playwright'));
} catch {
  chromium = null;
}

jest.setTimeout(60000);

const PATH = '/apps/muse/paging-test/index.html';
const touch = (width, height) => ({ viewport: { width, height }, hasTouch: true });
const SCREENS = {
  phone: devices['iPhone 13'] || touch(390, 844),
  ipad: devices['iPad (gen 7)'] || touch(810, 1080),
  'ipad on its side': devices['iPad (gen 7) landscape'] || touch(1080, 810),
};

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

async function withPage(screen, fn) {
  if (!browser) {
    console.warn('No Chromium: skipped.');
    return;
  }
  const context = await browser.newContext(SCREENS[screen]);
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(origin + PATH);
    await fn(page);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
}

const open = (page, id) => page.click(`[data-open="${id}"]`);
const where = (page) => page.textContent('#where');
const logged = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('muse.paging-test')).log.join('\n'));

// The words in sight, in order, and those only partly in the view.
const inSight = (page) =>
  page.evaluate(() => {
    const view = document.getElementById('view');
    const box = view.getBoundingClientRect();
    const range = document.createRange();
    const words = [];
    const cut = [];
    view.querySelectorAll('[data-id]').forEach((block) => {
      const node = block.firstChild;
      for (const m of node.data.matchAll(/\S+/g)) {
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        for (const r of range.getClientRects()) {
          const touches =
            r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom;
          const whole =
            r.left >= box.left - 0.5 &&
            r.right <= box.right + 0.5 &&
            r.top >= box.top - 0.5 &&
            r.bottom <= box.bottom + 0.5;
          if (touches) words.push(m[0]);
          if (touches && !whole) cut.push(m[0]);
        }
      }
    });
    return { words, cut };
  });

const sample = (page) =>
  page.evaluate(() =>
    window.PAGING_SAMPLE.map((ch) => [ch.title, ...ch.paragraphs].join(' '))
      .join(' ')
      .split(/\s+/)
  );

describe.each(Object.keys(SCREENS))('on a %s', (screen) => {
  test.each(['A', 'A2', 'B'])('%s shows every word once, on pages that turn', (id) =>
    withPage(screen, async (page) => {
      await open(page, id);
      const seen = [];
      let turns = 0;
      for (;;) {
        const { words, cut } = await inSight(page);
        expect(cut).toEqual([]);
        seen.push(...words);
        const before = await where(page);
        await page.click('#next');
        // On the last page nothing turns. A's count grows as chapters join.
        if ((await where(page)) === before) break;
        turns += 1;
        expect(turns).toBeLessThan(60);
      }
      expect(turns).toBeGreaterThan(2);
      expect(seen).toEqual(await sample(page));
      await page.click('#back');
      expect(await where(page)).toMatch(new RegExp(`^page ${turns} of ${turns + 1} `));
    })
  );

  test('C holds every word in one scroll, and scrolls to its end', () =>
    withPage(screen, async (page) => {
      await open(page, 'C');
      const all = await page.$$eval('#view [data-id]', (blocks) =>
        blocks
          .map((b) => b.textContent)
          .join(' ')
          .split(/\s+/)
      );
      const words = await sample(page);
      expect(all).toEqual(words);
      await page.$eval('#view', (view) => (view.scrollTop = view.scrollHeight));
      expect((await inSight(page)).words.slice(-8)).toEqual(words.slice(-8));
    }));
});

describe('turning', () => {
  test('by a tap at a side, a swipe and a key', () =>
    withPage('phone', async (page) => {
      const box = SCREENS.phone.viewport;
      for (const id of ['A', 'B']) {
        await open(page, id);
        await page.mouse.click(box.width * 0.9, 300);
        expect(await where(page)).toMatch(/^page 2 /);
        await page.mouse.click(box.width * 0.5, 300);
        expect(await where(page)).toMatch(/^page 2 /);
        await page.mouse.click(box.width * 0.1, 300);
        expect(await where(page)).toMatch(/^page 1 /);
        await page.mouse.move(300, 300);
        await page.mouse.down();
        await page.mouse.move(120, 310, { steps: 4 });
        await page.mouse.up();
        expect(await where(page)).toMatch(/^page 2 /);
        await page.keyboard.press('ArrowLeft');
        expect(await where(page)).toMatch(/^page 1 /);
        await page.click('#close');
      }
      // None of these are the device's reader's.
      expect(await logged(page)).not.toMatch(/by itself/);
    }));

  test('a move from outside lands on a whole page, and is logged', () =>
    withPage('phone', async (page) => {
      await open(page, 'A2');
      await page.$eval('[data-id="2.9"]', (p) => p.scrollIntoView());
      await page.waitForFunction(
        () => !/^page 1 /.test(document.getElementById('where').textContent)
      );
      const at = await page.$eval('#view', (view) => view.scrollLeft / view.clientWidth);
      expect(at).toBeCloseTo(Math.round(at), 2);
      expect((await inSight(page)).cut).toEqual([]);
      expect(await logged(page)).toMatch(/A2 {2}turned by itself to page \d+ of/);
      await page.click('#close');

      await open(page, 'B');
      await page.$eval('.marker', (p) => p.scrollIntoView());
      await page.waitForFunction(() =>
        /^page 2 /.test(document.getElementById('where').textContent)
      );
      expect(await logged(page)).toMatch(/B {2}turned by itself to page 2 of/);
    }));

  test('turning the device keeps the paragraph in sight', () =>
    withPage('phone', async (page) => {
      for (const id of ['A', 'A2', 'B', 'C']) {
        await open(page, id);
        for (let i = 0; i < 4; i++) await page.click('#next');
        const at = (await where(page)).split('paragraph ')[1];
        const { width, height } = SCREENS.phone.viewport;
        await page.setViewportSize({ width: height, height: width });
        await page.waitForTimeout(200);
        const words = (await inSight(page)).words.join(' ');
        const start = await page.evaluate((key) => {
          const [ch, p] = key.split('.').map(Number);
          const chapter = window.PAGING_SAMPLE[ch - 1];
          return (p ? chapter.paragraphs[p - 1] : chapter.title).split(' ').slice(0, 4).join(' ');
        }, at);
        expect(words).toContain(start);
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(200);
        await page.click('#close');
      }
    }));
});

test('the answers and the log are kept, and copied as text', () =>
  withPage('phone', async (page) => {
    await page.fill('#device', 'iPhone, iOS 27.3');
    await page.selectOption('#answers select >> nth=0', 'Yes');
    await open(page, 'A');
    await page.click('#close');
    await page.reload();
    expect(await page.inputValue('#device')).toBe('iPhone, iOS 27.3');
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    );
    await page.click('#copy');
    await page.waitForSelector('#out:not([hidden])');
    const out = await page.inputValue('#out');
    expect(out).toContain('Device: iPhone, iOS 27.3');
    expect(out).toContain('Does it read past the page in sight? Yes');
    expect(out).toMatch(/A {2}closed at page 1 of/);
  }));
