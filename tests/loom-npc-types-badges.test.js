'use strict';

/**
 * Showing NPC types (planning/npc-types.md §4.6, DI1, RF6; L-755 / #1074), in
 * headless Chrome on the real map engine (fixtures/paint/drawers.html) and
 * the real People panel (fixtures/people/), given people as loomGetMap sends
 * them (the server's own views, functions/loom-turn/people.js):
 *
 *   - the server sends a person's types, primary first, and those the save
 *     set aside with their reasons; an untyped person has none;
 *   - a guard's token on a battle map carries the shield badge, an untyped
 *     person's none; a world's own type picks one of the icons; the badge is
 *     drawn at the rim, on a phone, an iPad and a desktop;
 *   - every icon the server allows has a drawing, in code, and draws something;
 *   - the People panel lists a person's types in order under their name, each
 *     with its icon, a set-aside one struck through with its reason, and an
 *     untyped person's line is left out; the card shows them too.
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest loom-npc-types-badges --verbose
 */

const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const pixelmatch = require('pixelmatch');
const geo = require('../functions/loom-canon/map-geometry');
const sight = require('../functions/loom-canon/sight');
const seen = require('../functions/loom-turn/seen');
const npcTypes = require('../functions/loom-canon/npc-types');
const people = require('../functions/loom-turn/people');
const { dungeon } = require('./fixtures/paint/dungeon');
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

// ── The world: a guard, a merchant, a commoner without types, and a person
// of a world's own type that picks the star ────────────────────────────────

const WORLD = {
  npcTypes: {
    moonkeeper: { custom: true, label: 'Moonkeeper', icon: 'star', rules: 'Keeps the moon.' },
  },
  characters: {
    brann: { id: 'brann', name: 'Brann', types: ['guard', 'commoner'] },
    hale: { id: 'hale', name: 'Hale', types: ['merchant'] },
    mira: { id: 'mira', name: 'Mira', types: ['moonkeeper'] },
    pell: { id: 'pell', name: 'Pell' },
  },
};

describe('what the server sends of a person’s types', () => {
  test('their types, primary first, with the icon of each; an untyped person none', () => {
    const view = (id) => people.typesView(WORLD, {}, WORLD.characters[id]);
    expect(view('brann').types.map((t) => [t.id, t.icon])).toEqual([
      ['guard', 'shield'],
      ['commoner', 'person'],
    ]);
    expect(view('hale').types[0]).toMatchObject({ id: 'merchant', icon: 'coin' });
    expect(view('mira').types).toEqual([{ id: 'moonkeeper', label: 'Moonkeeper', icon: 'star' }]);
    expect(view('pell')).toEqual({});
  });

  test('a type the save set aside is sent with its reason, after the others', () => {
    const save = {
      typesSetAside: { brann: { guard: { reason: 'He has deserted.', atTurn: 4 } } },
    };
    const view = people.typesView(WORLD, save, WORLD.characters.brann);
    expect(view.types.map((t) => t.id)).toEqual(['commoner']);
    expect(view.setAside).toEqual([
      { id: 'guard', label: 'Guard', icon: 'shield', reason: 'He has deserted.' },
    ]);
  });

  test('every icon the server allows has a drawing in code', async () => {
    // The icons, by name, are the ones the client draws.
    expect(npcTypes.ICONS.length).toBe(16);
    if (!browser) return;
    const page = await browser.newPage();
    await page.goto(origin + '/fixtures/paint/drawers.html');
    const missing = await page.evaluate(
      (icons) => icons.filter((i) => !Loom.badges.has(i)),
      npcTypes.ICONS
    );
    expect(missing).toEqual([]);
    await page.close();
  });
});

// ── The badge on a token ────────────────────────────────────────────────────

const TURN = {
  n: 1,
  ap: 20,
  pool: 20,
  prices: { move: 1, difficult: 2, door: 2, doors: {}, actions: {}, features: {} },
  plan: null,
};

function battleData(people_) {
  const geometry = geo.normalize(dungeon());
  const viewer = { x: 72.5, y: 22.5 };
  const map = { id: 'dungeon', width: 24, height: 16, geometry, entries: [], exits: [] };
  const cell = { x: Math.floor(viewer.x / 5), y: Math.floor(viewer.y / 5) };
  const at = { cell, point: viewer };
  const inSight = sight.inSight(map, at, {});
  return {
    id: 'dungeon',
    name: 'dungeon',
    width: 24,
    height: 16,
    image: null,
    here: cell,
    herePoint: viewer,
    size: { id: 'medium', width: 2.5 },
    host: null,
    entries: [],
    exits: [],
    features: [],
    areas: [],
    hereArea: null,
    walls: [],
    doors: [],
    obstacles: [],
    geometry,
    hazards: [],
    people: people_,
    fog: {
      seen: seen.pack(inSight, 24, 16),
      inSight: seen.pack(inSight, 24, 16),
      view: sight.outline(map, at, {}),
    },
    artSet: 'classic',
  };
}

// Someone in sight at a point in feet; their types as the server sends them.
function person(id, name, x, y, character, save = {}) {
  return {
    id,
    name,
    x: Math.floor(x / 5),
    y: Math.floor(y / 5),
    point: { x, y },
    width: 2.5,
    side: 'neutral',
    ...people.typesView(WORLD, save, { ...character, id }),
  };
}

const SCREENS = {
  phone: { width: 390, height: 640 },
  ipad: { width: 1024, height: 768 },
  desktop: { width: 1200, height: 800 },
};

async function page(viewport = { width: 960, height: 640 }) {
  const p = await browser.newPage({ viewport });
  p.errors = [];
  p.on('pageerror', (e) => p.errors.push(e.message));
  await p.goto(origin + '/fixtures/paint/drawers.html?view=tq');
  // The map panel fills the screen, so the map is fitted to a phone's or an iPad's.
  await p.evaluate((v) => {
    const panel = document.getElementById('panel');
    panel.style.width = v.width + 'px';
    panel.style.height = v.height + 'px';
  }, viewport);
  return p;
}
const show = (p, data) => p.evaluate(([d, t]) => window.__show(d, t), [data, TURN]);
const shoot = async (p) => PNG.sync.read(await p.screenshot());

// How many pixels differ between two screenshots, and the box they lie in.
function changed(a, b) {
  const out = new PNG({ width: a.width, height: a.height });
  const n = pixelmatch(a.data, b.data, out.data, a.width, a.height, { threshold: 0.1 });
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4;
      // pixelmatch paints a difference red (255, 0, 0).
      if (out.data[i] === 255 && out.data[i + 1] === 0 && out.data[i + 2] === 0) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
  }
  return { n, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

describe('the badge on a token', () => {
  withBrowser('a guard’s token carries the shield; an untyped person’s none', async () => {
    const p = await page();
    await show(
      p,
      battleData([
        person('brann', 'Brann', 85, 25, WORLD.characters.brann),
        person('pell', 'Pell', 100, 25, WORLD.characters.pell),
        person('hale', 'Hale', 92, 32, WORLD.characters.hale),
        person('mira', 'Mira', 78, 32, WORLD.characters.mira),
      ])
    );
    const badges = Object.fromEntries(
      (await p.evaluate(() => Loom.battle.tokens())).map((t) => [t.id, t.badge])
    );
    // The primary type's icon; none for someone with no types; a world's own
    // type picks its own.
    expect(badges).toEqual({ brann: 'shield', pell: null, hale: 'coin', mira: 'star' });
    expect(p.errors).toEqual([]);
    await p.close();
  });

  withBrowser('a type set aside gives no badge; the next one in play shows', async () => {
    const save = { typesSetAside: { brann: { guard: { reason: 'Deserted.', atTurn: 2 } } } };
    const p = await page();
    await show(p, battleData([person('brann', 'Brann', 85, 25, WORLD.characters.brann, save)]));
    expect((await p.evaluate(() => Loom.battle.tokens()))[0].badge).toBe('person');
    const all = {
      typesSetAside: {
        brann: { guard: { reason: 'x', atTurn: 2 }, commoner: { reason: 'y', atTurn: 2 } },
      },
    };
    await show(p, battleData([person('brann', 'Brann', 85, 25, WORLD.characters.brann, all)]));
    expect((await p.evaluate(() => Loom.battle.tokens()))[0].badge).toBe(null);
    await p.close();
  });

  Object.entries(SCREENS).forEach(([screen, viewport]) =>
    withBrowser(`it is drawn on the rim, small and readable (${screen})`, async () => {
      const p = await page(viewport);
      const one = (character) => battleData([person('who', 'Who', 78, 32, character)]);
      await show(p, one(WORLD.characters.pell));
      const without = await shoot(p);
      await show(p, one(WORLD.characters.brann));
      const withBadge = await shoot(p);
      const token = (await p.evaluate(() => Loom.battle.tokens()))[0];
      const diff = changed(without, withBadge);
      // A badge was drawn, and nothing but a badge: a few hundred pixels at
      // most, in a box smaller than the token's disc.
      expect(diff.n).toBeGreaterThan(30);
      expect(diff.w).toBeLessThan(40);
      expect(diff.h).toBeLessThan(40);
      // At least 12 px across, so it reads on a phone.
      expect(Math.max(diff.w, diff.h)).toBeGreaterThanOrEqual(12);
      expect(token.badge).toBe('shield');
      expect(p.errors).toEqual([]);
      await p.close();
    })
  );

  withBrowser('each icon draws something, and differs from the others', async () => {
    const p = await page();
    await show(p, battleData([]));
    const shapes = await p.evaluate((icons) => {
      return icons.map((icon) => {
        const g = new PIXI.Graphics();
        Loom.badges.draw(g, icon, 12, 12, 24, 0xffffff);
        const b = g.getLocalBounds();
        return {
          icon,
          w: Math.round(b.width),
          h: Math.round(b.height),
          path: Loom.badges.pathOf(icon),
        };
      });
    }, npcTypes.ICONS);
    for (const s of shapes) {
      // Within its 24 px square and not empty.
      expect(s.w).toBeGreaterThan(8);
      expect(s.w).toBeLessThanOrEqual(24);
      expect(s.h).toBeGreaterThan(8);
      expect(s.h).toBeLessThanOrEqual(24);
    }
    expect(new Set(shapes.map((s) => s.path)).size).toBe(16);
    await p.close();
  });

  withBrowser('all sixteen badges, in a screenshot kept to look at', async () => {
    const p = await page({ width: 960, height: 200 });
    // A strip of every icon on the badge's own disc, drawn large, on a canvas of its own,
    // kept for a person to look at.
    await p.evaluate(async (icons) => {
      const app = new PIXI.Application();
      await app.init({ width: 960, height: 200, background: 0x101318, antialias: true });
      Object.assign(app.canvas.style, { position: 'fixed', left: 0, top: 0, zIndex: 99 });
      document.body.appendChild(app.canvas);
      const g = new PIXI.Graphics();
      icons.forEach((icon, i) => {
        const cx = 40 + i * 56;
        g.circle(cx, 100, 24).fill({ color: 0x1c2230 }).stroke({ width: 3, color: 0xe9edf5 });
        Loom.badges.draw(g, icon, cx, 100, 30, 0xffffff);
      });
      app.stage.addChild(g);
      app.render();
    }, npcTypes.ICONS);
    const shot = await p.screenshot();
    // Sixteen discs, each with a pale icon on it: lots of pale pixels.
    const png = PNG.sync.read(shot);
    let pale = 0;
    for (let i = 0; i < png.data.length; i += 4) {
      if (png.data[i] > 235 && png.data[i + 1] > 235 && png.data[i + 2] > 235) pale++;
    }
    expect(pale).toBeGreaterThan(16 * 60);
    // Kept beside the painter's screenshots; made again by UPDATE_PAINT=1.
    const file = path.join(__dirname, 'fixtures/paint/badges-all.png');
    if (process.env.UPDATE_PAINT || !fs.existsSync(file)) fs.writeFileSync(file, shot);
    await p.close();
  });
});

// ── The People panel ─────────────────────────────────────────────────────────

const PANEL = {
  characters: {
    ...WORLD.characters,
  },
  npcTypes: WORLD.npcTypes,
};
const PANEL_SAVE = {
  typesSetAside: { brann: { guard: { reason: 'He has deserted.', atTurn: 4 } } },
  met: {
    brann: { firstAtTurn: 1, lastAtTurn: 9, placeId: null, locationId: null },
    hale: { firstAtTurn: 1, lastAtTurn: 8, placeId: null, locationId: null },
    mira: { firstAtTurn: 1, lastAtTurn: 7, placeId: null, locationId: null },
    pell: { firstAtTurn: 1, lastAtTurn: 6, placeId: null, locationId: null },
  },
};
// Brann has two types, the first set aside; Hale a merchant; Pell none.
const PANEL_PEOPLE = people.viewOf(PANEL, PANEL_SAVE);

const PANEL_SCREENS = {
  desktop: { viewport: { width: 1200, height: 800 } },
  phone: { viewport: { width: 390, height: 800 }, hasTouch: true },
  ipad: { viewport: { width: 1024, height: 768 }, hasTouch: true },
};

const each = (name, fn) =>
  Object.entries(PANEL_SCREENS).forEach(([screen, options]) =>
    test(`${name} (${screen})`, async () => {
      if (!browser) {
        console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
        return;
      }
      const context = await browser.newContext(options);
      const p = await context.newPage();
      const errors = [];
      p.on('pageerror', (err) => errors.push(err.message));
      await p.goto(`${origin}/fixtures/people/index.html`);
      await p.waitForFunction(() => Boolean(window.Loom && window.Loom.ui));
      await p.evaluate((list) => {
        Loom.store.set({ map: { met: list } });
        Loom.people.mount();
      }, PANEL_PEOPLE);
      try {
        await fn(p);
        expect(errors).toEqual([]);
      } finally {
        await context.close();
      }
    })
  );

const open = async (p) => {
  await p.evaluate(() => document.getElementById('loom-menu-people').click());
  await p.waitForSelector('#loom-people-list .loom-person');
};

describe('the People panel shows types', () => {
  each('types sit under the name, in order, each with its icon', async (p) => {
    await open(p);
    const rows = await p.$$eval('#loom-people-list .loom-person', (items) =>
      Object.fromEntries(
        items.map((el) => [
          el.dataset.person,
          [...el.querySelectorAll('.loom-person-type')].map((t) => ({
            id: t.dataset.type,
            text: t.textContent.replace(/\s+/g, ' ').trim(),
            aside: t.classList.contains('is-aside'),
            icon: Boolean(t.querySelector('svg.loom-type-icon path[d]')),
          })),
        ])
      )
    );
    // Brann's first type is set aside: his commoner shows first, then the
    // guard, struck through, with the reason.
    expect(rows.brann).toEqual([
      { id: 'commoner', text: 'Commoner', aside: false, icon: true },
      { id: 'guard', text: 'GuardHe has deserted.', aside: true, icon: true },
    ]);
    expect(rows.hale).toEqual([{ id: 'merchant', text: 'Merchant', aside: false, icon: true }]);
    expect(rows.mira).toEqual([{ id: 'moonkeeper', text: 'Moonkeeper', aside: false, icon: true }]);
    // No types: no line at all.
    expect(rows.pell).toEqual([]);
    expect(await p.locator('[data-person="pell"] .loom-person-types').count()).toBe(0);
  });

  each('a set-aside type is struck through, with its reason beside it', async (p) => {
    await open(p);
    const aside = p.locator('[data-person="brann"] .loom-person-type.is-aside');
    expect(await aside.locator('s').textContent()).toBe('Guard');
    expect(await aside.locator('s').evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe(
      'line-through'
    );
    expect(await aside.locator('.loom-person-type-reason').textContent()).toBe('He has deserted.');
    // A type in play is not struck through.
    const live = p.locator('[data-person="brann"] .loom-person-type:not(.is-aside)');
    expect(await live.locator('s').count()).toBe(0);
  });

  each('the card shows them too, and stays within the screen', async (p) => {
    await open(p);
    await p.click('.loom-person[data-person="brann"]');
    await p.waitForSelector('#loom-person-card');
    const types = await p.$$eval('#loom-person-card .loom-person-type', (els) =>
      els.map((t) => [t.dataset.type, t.classList.contains('is-aside')])
    );
    expect(types).toEqual([
      ['commoner', false],
      ['guard', true],
    ]);
    // Readable: nothing runs off the panel sideways.
    const overflow = await p.evaluate(() => {
      const box = document.querySelector('#loom-people').getBoundingClientRect();
      return [...document.querySelectorAll('#loom-person-card *')].some(
        (el) => el.getBoundingClientRect().right > box.right + 1
      );
    });
    expect(overflow).toBe(false);
  });

  each('its icon is the badge’s own, at a readable size', async (p) => {
    await open(p);
    const same = await p.evaluate(() => {
      const d = document
        .querySelector('[data-person="hale"] .loom-type-icon path')
        .getAttribute('d');
      return d === Loom.badges.pathOf('coin');
    });
    expect(same).toBe(true);
    const size = await p.locator('[data-person="hale"] .loom-type-icon').boundingBox();
    expect(size.width).toBeGreaterThanOrEqual(14);
    const font = await p
      .locator('[data-person="hale"] .loom-person-type')
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(font).toBeGreaterThanOrEqual(12);
  });
});
