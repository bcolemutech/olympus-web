'use strict';

/**
 * Your token on the world and region maps (planning/portraits-and-tokens.md
 * §3.1 PT5, §4.4; L-733 / #939), in headless Chrome: the world view
 * (public/apps/loom/js/world.js) on the real map engine
 * (fixtures/paint/drawers.html), given a region map as loomGetMap sends it
 * (the server's mapView, on The Weald, ./fixtures/wilds-world.js), with the
 * portraits of fixtures/tokens/:
 *
 *   - at a place, the marker is your token: your picture in its framed ring,
 *     standing on the place, else your initials in it;
 *   - in the wilds, at a camp or in the open, the same, standing on the point;
 *   - it is sized for the map's zoom, between a smallest and a largest;
 *   - a click on it opens its card: at a place the place's, in the wilds its
 *     own, with Continue and Stop on a journey (and they ask for the next leg
 *     and a stop);
 *   - on a journey the token moves along as the marker did, a map coming
 *     again from the server drawing the same.
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest loom-world-token --verbose
 */

const { PNG } = require('pngjs');
const { BUILT_IN } = require('../functions/loom-canon/systems');
const { wildsWorld } = require('./fixtures/wilds-world');
const frames = require('../functions/loom-canon/frames');
const checks = require('../functions/loom-canon/checks');
const sheets = require('../functions/loom-canon/sheets');
const clock = require('../functions/loom-canon/clock');
const combat = require('../functions/loom-modules/combat');
const { makeSave } = require('../functions/loom-models');
const { mapView } = require('../functions/loom-turn/map-view');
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

// ── The map as loomGetMap sends it ────────────────────────────────────

const ASHBY = [{ mapId: 'weald', placeId: 'pl_ashby' }];
const CAMP = { x: 8, y: 10 };
const OPEN = { x: 14, y: 6 };
// The portrait as the page is sent it: a link and a crop (tokens.forPlayer).
const PORTRAIT = { link: '/fixtures/tokens/villain.png', crop: { x: 0.5, y: 0.4, zoom: 1.5 } };

const JOURNEY = {
  mapId: 'weald',
  to: { point: { x: 22, y: 10 }, placeId: 'pl_carrow', name: 'Carrow' },
  path: [
    { x: 8, y: 10 },
    { x: 22, y: 10 },
  ],
  times: [0, 14],
  routes: [],
  hours: 14,
  done: 0,
  leg: 1,
  by: 'wild',
  distance: 14,
  camps: [CAMP],
};

// What loomGetMap returns for a save on The Weald: the server's own mapView,
// with the player's token as the server sends it (map-view.js `token`).
function loaded({ at = ASHBY, journey = null, token = PORTRAIT } = {}) {
  const world = wildsWorld('weald', { system: BUILT_IN['d20-fantasy'] });
  const made = makeSave({
    ownerUid: 'u',
    worldId: 'weald',
    name: 'Weald',
    character: { name: 'Tam' },
    at,
    discovered: ['pl_ashby', 'pl_carrow', 'pl_dunsmouth'],
    visited: ['pl_ashby'],
    waysKnown: {},
    time: clock.START,
  });
  const save = journey ? { ...made, journey } : made;
  const play = frames.playWorld(world);
  const framed = frames.frameOf(play, save);
  const canon = combat.figures.withFigures(framed.view, framed.save);
  const there = sheets.withAp(framed.save, checks.systemOf(canon), canon);
  const data = { ...mapView(canon, there, null, null), mapId: 'weald' };
  // The server sends the token the save has (null with none).
  return { ...data, token };
}

// ── The page ──────────────────────────────────────────────────────────

async function newPage() {
  const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.errors = errors;
  await page.goto(origin + '/fixtures/paint/drawers.html');
  await page.evaluate(() => {
    window.__calls = [];
    Loom.play.journeyOn = () => window.__calls.push({ verb: 'on' });
    Loom.play.journeyStop = () => window.__calls.push({ verb: 'stop' });
  });
  return page;
}

async function show(page, data) {
  await page.evaluate(([d]) => window.__show(d, null, 'world'), [data]);
}

// Waits until the picture has loaded and been drawn (or not, for initials).
async function settled(page, pictured) {
  await page.waitForFunction(
    (want) => Loom.world.youDrawn() && Loom.world.youDrawn().pictured === want,
    pictured
  );
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  );
}

const shot = async (page) => PNG.sync.read(await page.locator('#panel').screenshot());
const youOf = (page) => page.evaluate(() => Loom.world.youDrawn());
const screenOf = (page, x, y) =>
  page.evaluate(([px, py]) => Loom.mapMath.toScreen(Loom.engine.camera.view, px, py), [x, y]);

// A click at a point in the panel, as the engine sends it.
const tapPx = (page, point) =>
  page.evaluate((p) => Loom.world.tap(p, Loom.engine.camera.view), point);

const menuOf = (page) =>
  page.evaluate(() => {
    const menu = document.querySelector('.loom-map-menu');
    if (!menu) return null;
    const text = (sel) => (menu.querySelector(sel) || {}).textContent || '';
    return {
      title: text('.loom-map-menu-title'),
      subtitle: text('.loom-map-menu-subtitle'),
      items: Array.from(menu.querySelectorAll('.loom-map-menu-item')).map((b) => ({
        label: b.querySelector('.loom-map-menu-label').textContent,
        disabled: b.disabled,
      })),
    };
  });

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

// The box around a token's disc.
const discBox = (you) => {
  const r = Math.round(you.radius);
  return [
    Math.round(you.centre.x) - r,
    Math.round(you.centre.y) - r,
    Math.round(you.centre.x) + r,
    Math.round(you.centre.y) + r,
  ];
};

// ── At a place ────────────────────────────────────────────────────────

describe('your token at a place', () => {
  withBrowser('is your picture in its ring, standing on the place', async () => {
    const page = await newPage();
    await show(page, loaded());
    await settled(page, true);
    const you = await youOf(page);
    const ashby = await screenOf(page, 2, 10);
    expect(you.at).toBe('place');
    expect(you.x).toBeCloseTo(ashby.x, 3);
    expect(you.y).toBeCloseTo(ashby.y, 3);
    // Standing: its disc is above the place, on a stem.
    expect(you.centre.x).toBeCloseTo(ashby.x, 3);
    expect(you.centre.y).toBeLessThan(ashby.y - you.radius);
    expect(you.pictured).toBe(true);

    // The picture is drawn, not initials: it differs from the initials's
    // disc, and the portrait's own colours are in it.
    const pictured = await shot(page);
    await show(page, loaded({ token: null }));
    await settled(page, false);
    const initials = await shot(page);
    expect(await youOf(page)).toMatchObject({ at: 'place', pictured: false });
    expect(differ(pictured, initials, discBox(you))).toBeGreaterThan(150);
    expect(page.errors).toEqual([]);
    await page.close();
  });

  withBrowser('without a picture shows your initials in the same ring', async () => {
    const page = await newPage();
    await show(page, loaded({ token: null }));
    await settled(page, false);
    const you = await youOf(page);
    expect(you.at).toBe('place');
    expect(you.pictured).toBe(false);
    // Tam's initial in dark on the white disc: dark pixels inside the disc.
    const png = await shot(page);
    let dark = 0;
    let light = 0;
    const [x0, y0, x1, y1] = discBox(you);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * png.width + x) * 4;
        const sum = png.data[i] + png.data[i + 1] + png.data[i + 2];
        if (sum < 200) dark++;
        if (sum > 700) light++;
      }
    }
    expect(dark).toBeGreaterThan(8);
    expect(light).toBeGreaterThan(60);
    expect(page.errors).toEqual([]);
    await page.close();
  });

  withBrowser('a picture that fails to load stays initials', async () => {
    const page = await newPage();
    await show(page, loaded({ token: { link: '/fixtures/tokens/missing.png', crop: {} } }));
    await page.waitForTimeout(400);
    expect(await youOf(page)).toMatchObject({ at: 'place', pictured: false });
    await page.close();
  });

  withBrowser('a click on it is a click on the place: its menu and card', async () => {
    const page = await newPage();
    await show(page, loaded());
    await settled(page, true);
    const you = await youOf(page);
    await tapPx(page, you.centre);
    const menu = await menuOf(page);
    expect(menu.title).toBe('Ashby');
    expect(menu.items.map((i) => i.label.split(' · ')[0])).toContain('Move');
    // The place itself is still hit away from the token.
    expect(await page.evaluate(() => Loom.world.selected())).toBe('pl_ashby');
    expect(page.errors).toEqual([]);
    await page.close();
  });
});

// ── In the wilds ──────────────────────────────────────────────────────

describe('your token in the wilds', () => {
  const camped = () => loaded({ at: [{ mapId: 'weald', point: CAMP }], journey: JOURNEY });

  withBrowser(
    'stands on the point, over the tent at a camp, and moves with the journey',
    async () => {
      const page = await newPage();
      const data = camped();
      expect(data.wild).toEqual(CAMP);
      expect(data.here).toBeNull();
      await show(page, data);
      await settled(page, true);
      let you = await youOf(page);
      const camp = await screenOf(page, CAMP.x, CAMP.y);
      expect(you.at).toBe('wild');
      expect(you.x).toBeCloseTo(camp.x, 3);
      expect(you.y).toBeCloseTo(camp.y, 3);
      // The marker of the journey drawing is the same point, and the tent is there.
      const drawn = await page.evaluate(() => Loom.world.trekDrawn());
      expect(drawn.marker.x).toBeCloseTo(camp.x, 3);
      expect(drawn.journey.camps).toHaveLength(1);

      // Out in the open: on the point.
      const open = loaded({ at: [{ mapId: 'weald', point: OPEN }] });
      expect(open.wild).toEqual(OPEN);
      await show(page, open);
      await settled(page, true);
      you = await youOf(page);
      const there = await screenOf(page, OPEN.x, OPEN.y);
      expect(you.at).toBe('wild');
      expect(you.x).toBeCloseTo(there.x, 3);
      expect(you.y).toBeCloseTo(there.y, 3);

      // A map sent again (a reload) draws the same.
      const first = await shot(page);
      await show(page, JSON.parse(JSON.stringify(open)));
      await settled(page, true);
      expect(await youOf(page)).toEqual(you);
      expect(differ(first, await shot(page), [0, 0, 960, 640])).toBe(0);
      expect(page.errors).toEqual([]);
      await page.close();
    }
  );

  withBrowser('without a picture it is your initials', async () => {
    const page = await newPage();
    await show(page, loaded({ at: [{ mapId: 'weald', point: OPEN }], token: null }));
    await settled(page, false);
    expect(await youOf(page)).toMatchObject({ at: 'wild', pictured: false });
    await page.close();
  });

  withBrowser('a click on it opens its card, with Continue and Stop on a journey', async () => {
    const page = await newPage();
    await show(page, camped());
    await settled(page, true);
    const you = await youOf(page);
    await tapPx(page, you.centre);
    let menu = await menuOf(page);
    expect(menu.title).toBe('Tam');
    expect(menu.subtitle).toBe('In the wilds, in the forest');
    expect(menu.items.map((i) => i.label)).toEqual(['Continue', 'Stop']);
    expect(menu.items.every((i) => !i.disabled)).toBe(true);
    // Not a click on open ground: no way is previewed.
    expect(await page.evaluate(() => Loom.world.previewed())).toBeNull();

    // Its buttons ask for the next leg and for a stop.
    await page.evaluate(() => {
      const items = document.querySelectorAll('.loom-map-menu-item');
      items[0].click();
    });
    await tapPx(page, you.centre);
    await page.evaluate(() => {
      document.querySelectorAll('.loom-map-menu-item')[1].click();
    });
    expect(await page.evaluate(() => window.__calls)).toEqual([{ verb: 'on' }, { verb: 'stop' }]);

    // While a turn runs they wait.
    await page.evaluate(() => {
      Loom.state.turnInProgress = true;
    });
    await tapPx(page, you.centre);
    menu = await menuOf(page);
    expect(menu.items.every((i) => i.disabled)).toBe(true);
    await page.close();
  });

  withBrowser('with no journey its card is its own, with nothing to continue', async () => {
    const page = await newPage();
    await show(page, loaded({ at: [{ mapId: 'weald', point: OPEN }] }));
    await settled(page, true);
    const you = await youOf(page);
    await tapPx(page, you.centre);
    const menu = await menuOf(page);
    expect(menu).toMatchObject({ title: 'Tam', items: [] });
    expect(menu.subtitle).toMatch(/^In the wilds, in the /);
    // The card under the map is the wilds' hint.
    const card = await page.evaluate(() => {
      const info = document.createElement('div');
      Loom.world.renderInfo(info);
      return info.textContent;
    });
    expect(card).toContain('You are in the wilds');
    await page.close();
  });
});

// ── Sized for the map's zoom ──────────────────────────────────────────

describe('its size', () => {
  withBrowser('grows with the zoom from the whole map to the largest', async () => {
    const page = await newPage();
    // A map the size of a real world's, so the camera has a range to zoom in.
    const data = loaded();
    data.map = { ...data.map, width: 1200, height: 800 };
    await show(page, data);
    await settled(page, true);
    const whole = await page.evaluate(() =>
      Loom.mapMath.minScale(Loom.engine.size(), { width: 1200, height: 800 })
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
    expect(radii[0]).toBe(11); // the whole map: the smallest
    expect(radii[1]).toBeCloseTo(14, 5);
    expect(radii[2]).toBeCloseTo(17, 5);
    expect(radii[3]).toBe(20); // far in: the largest
    expect(page.errors).toEqual([]);
    await page.close();
  });
});
