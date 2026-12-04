'use strict';

/**
 * Your token in the town view (bug #969; planning/portraits-and-tokens.md PT5;
 * L-733), in headless Chrome: the town view (public/apps/loom/js/town.js) on
 * the real map engine (fixtures/paint/drawers.html), with the portraits of
 * fixtures/tokens/:
 *
 *   - on the street of a town with ground, your token is your picture in its
 *     framed ring, standing on your spot, where it was your initials;
 *   - the picture is loomGetMap's `token`, from the store's map;
 *   - without a picture it is your initials in the same ring, and one that
 *     fails to load stays initials;
 *   - it is sized for the zoom, as on the world map;
 *   - a town you aren't walking draws no token.
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest loom-town-token --verbose
 */

const { PNG } = require('pngjs');
const geo = require('../functions/loom-canon/map-geometry');
const { serveFixtures } = require('./helpers/fixture-server');

let chromium = null;
try {
  ({ chromium } = require('playwright'));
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

const withBrowser = (name, fn) =>
  test(name, async () => {
    if (!browser) {
      console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
      return;
    }
    await fn();
  });

// The portrait as the page is sent it: a link and a crop (tokens.forPlayer).
const PORTRAIT = { link: '/fixtures/tokens/villain.png', crop: { x: 0.5, y: 0.4, zoom: 1.5 } };

// A town with ground, the player on its street, as loomGetMap sends it.
const town = (more = {}) => ({
  locationId: 'loc_1',
  name: 'Burdendal',
  here: null,
  at: { x: 500, y: 500 },
  next: [],
  places: [],
  links: [],
  exits: [],
  image: null,
  // Its area map, so the painter has something to draw (and report) first.
  geometry: geo.normalize({
    ground: [
      { id: 'yard', material: 'cobble', shape: { rect: { x: 100, y: 100, w: 800, h: 800 } } },
    ],
  }),
  space: { width: 1000, height: 1000 },
  ground: { buildings: [], water: [], walls: [], crossings: [] },
  size: 2500,
  walks: true,
  fog: null,
  ...more,
});

async function newPage() {
  const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.errors = errors;
  await page.goto(origin + '/fixtures/paint/drawers.html');
  return page;
}

// Shows the town, with the map the store holds (its `token`) as the page has it.
async function show(page, data, token) {
  await page.evaluate(
    async ([d, t]) => {
      await window.__show(d, { n: 1, ap: 20, pool: 20 }, 'town');
      window.__store.map.token = t;
      Loom.engine.draw();
    },
    [data, token]
  );
}

// Waits until the picture has loaded and been drawn (or not, for initials).
async function settled(page, pictured) {
  await page.waitForFunction(
    (want) => Loom.town.youDrawn() && Loom.town.youDrawn().pictured === want,
    pictured
  );
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  );
}

const shot = async (page) => PNG.sync.read(await page.locator('#panel').screenshot());
const youOf = (page) => page.evaluate(() => Loom.town.youDrawn());
const screenOf = (page, x, y) =>
  page.evaluate(
    ([px, py]) => Loom.mapMath.toScreen(Loom.engine.camera.view, px + 140, py + 140),
    [x, y]
  );

// How many pixels differ in a box.
function differ(a, b, [x0, y0, x1, y1]) {
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * a.width + x) * 4;
      if (
        Math.abs(a.data[i] - b.data[i]) +
          Math.abs(a.data[i + 1] - b.data[i + 1]) +
          Math.abs(a.data[i + 2] - b.data[i + 2]) >
        6
      ) {
        count++;
      }
    }
  }
  return count;
}

// The box around a standing token's disc.
const discBox = (you) => {
  const r = Math.round(you.radius);
  const cy = you.y - you.radius * (2.35 - 1);
  return [Math.round(you.x) - r, Math.round(cy) - r, Math.round(you.x) + r, Math.round(cy) + r];
};

describe('your token in town', () => {
  withBrowser('is your picture in its ring, standing on your spot', async () => {
    const page = await newPage();
    await show(page, town(), PORTRAIT);
    await settled(page, true);
    const you = await youOf(page);
    expect(you.pictured).toBe(true);
    const pictured = await shot(page);

    // The same town with no picture: initials, a different disc.
    await show(page, town(), null);
    await settled(page, false);
    const initials = await shot(page);
    expect(differ(pictured, initials, discBox(you))).toBeGreaterThan(150);
    expect(page.errors).toEqual([]);
    await page.close();
  });

  withBrowser(
    'without a picture it is your initials; a failed picture stays initials',
    async () => {
      const page = await newPage();
      await show(page, town(), null);
      await settled(page, false);
      expect((await youOf(page)).pictured).toBe(false);
      await show(page, town(), { link: '/fixtures/tokens/missing.png', crop: {} });
      await page.waitForTimeout(400);
      expect((await youOf(page)).pictured).toBe(false);
      await page.close();
    }
  );

  withBrowser('stands where the player does, on the street', async () => {
    const page = await newPage();
    await show(page, town(), PORTRAIT);
    await settled(page, true);
    const you = await youOf(page);
    const at = await screenOf(page, 500, 500);
    expect(you.x).toBeCloseTo(at.x, 3);
    expect(you.y).toBeCloseTo(at.y, 3);
    await page.close();
  });

  withBrowser('is sized for the zoom, 11 px to 20 px', async () => {
    const page = await newPage();
    await show(page, town(), PORTRAIT);
    await settled(page, true);
    const whole = await page.evaluate(() =>
      Loom.mapMath.minScale(Loom.engine.size(), Loom.town.BOUNDS)
    );
    const radii = [];
    for (const zoom of [1, 2, 4, 8]) {
      await page.evaluate(
        ([scale]) => {
          const v = Loom.engine.camera.view;
          Loom.engine.setView({ ...v, scale });
          Loom.engine.draw();
        },
        [whole * zoom]
      );
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
      radii.push((await youOf(page)).radius);
    }
    expect(radii[0]).toBeCloseTo(11, 5);
    expect(radii[1]).toBeCloseTo(14, 5);
    expect(radii[2]).toBeCloseTo(17, 5);
    expect(radii[3]).toBe(20);
    expect(page.errors).toEqual([]);
    await page.close();
  });

  withBrowser('a town you are not walking has none', async () => {
    const page = await newPage();
    await show(page, town({ walks: false }), PORTRAIT);
    await page.waitForTimeout(200);
    expect(await youOf(page)).toBeNull();
    await page.close();
  });
});
