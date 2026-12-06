'use strict';

/**
 * Suggestions on the map (planning/click-actions.md §3.1 CK5, §4.6; L-744 /
 * #943), in headless Chrome: the GM's suggested actions as the real journal
 * draws them (public/apps/loom/js/journal.js), beside the real map engine and
 * its drawers (fixtures/paint/suggestions.html), given a turn's suggestions as
 * the server sends them (`light`, from tests/loom-suggestion-targets.test.js):
 *
 *   - hovering a suggestion lights its target on a battle map (a person, an
 *     object, a door), in town (a place) and on the world map (a place), and
 *     leaving it puts the light out; focusing it does the same;
 *   - a suggestion without a `light` lights nothing, nor one for a thing the
 *     map showing doesn't have (a town's place on the battle map);
 *   - on touch, a long press lights it for as long as it is held and does not
 *     take the action; a tap takes it;
 *   - choosing one, or new suggestions coming, puts the light out.
 *
 * It needs Playwright and its Chromium (in the tests' dependencies; CI
 * installs the browser): where the browser is missing the suite is skipped,
 * with a note.
 *
 * Run: cd tests && npx jest loom-suggestion-lights --verbose
 */

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const geo = require('../functions/loom-canon/map-geometry');
const { battleView, turnView } = require('../functions/loom-turn/map-view');
const { VAULT } = require('./helpers/vault');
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

let opened = [];
afterEach(async () => {
  await Promise.all(opened.map((p) => p.close().catch(() => {})));
  opened = [];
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

// ── The page ──────────────────────────────────────────────────────────

async function newPage({ query = '', touch = false } = {}) {
  const page = await browser.newPage({
    viewport: { width: 960, height: 760 },
    ...(touch ? { hasTouch: true, isMobile: false } : {}),
  });
  opened.push(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.errors = errors;
  await page.goto(origin + '/fixtures/paint/suggestions.html' + query);
  await page.waitForFunction(() => Boolean(window.Loom && window.Loom.journal));
  return page;
}

// Suggestions as the server sends them: a person, an object, a door, one with
// no light and one lit for a thing in town.
const SUGGESTIONS = [
  { text: 'ask Grub', verb: 'talk', target: 'grub', light: 'grub' },
  { text: 'open the chest', verb: 'open', target: 'object:chest', light: 'object:chest' },
  { text: 'try the gate', verb: 'use', target: 'door:gate', light: 'door:gate' },
  { text: 'wait a while' },
  { text: 'go to the inn', verb: 'move', target: 'pl_inn', light: 'pl_inn' },
];

const setSuggestions = (page, list = SUGGESTIONS) =>
  page.evaluate((l) => Loom.journal.setSuggestions(l), list);
const chip = (page, i) => page.locator('.loom-suggested-action-chip').nth(i);
const settle = (page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

// ── A battle map ──────────────────────────────────────────────────────

const GRUB = { id: 'grub', name: 'Grub', x: 4, y: 6, side: 'foe' };

function vaultSent() {
  const system = BUILT_IN['d20-fantasy'];
  const world = {
    system,
    battleMaps: { bm_vault: VAULT() },
    characters: {},
    locations: {},
    places: {},
    factions: {},
    regions: {},
    lore: {},
  };
  const save = {
    mapId: 'bm_vault',
    cell: { x: 2, y: 4 },
    location: 'x',
    character: { name: 'Tam', inventory: [], sheet: sheets.defaultSheet(system) },
    turn: { n: 1, ap: 20, kept: 0, plan: null },
  };
  const sent = JSON.parse(
    JSON.stringify({ data: battleView(world, save, null), turn: turnView(save, world) })
  );
  sent.data.people = (sent.data.people || []).concat([GRUB]);
  sent.data.artSet = 'classic'; // as the server sends it: objects are drawn with pictures
  return sent;
}

async function showBattle(page) {
  const sent = vaultSent();
  await page.evaluate(([d, t]) => window.__show(d, t), [sent.data, sent.turn]);
}

describe.each([
  ['isometric', ''],
  ['three-quarter', '?view=tq'],
])('on a battle map, in the %s view', (_name, query) => {
  withBrowser('hovering a suggestion lights its target; leaving puts it out', async () => {
    const page = await newPage({ query });
    await showBattle(page);
    await setSuggestions(page);
    expect(await page.evaluate(() => Loom.battle.suggested())).toBeNull();

    // A person: their square, lit strong.
    await chip(page, 0).hover();
    await settle(page);
    expect(await page.evaluate(() => Loom.battle.suggested())).toEqual({
      cell: { x: GRUB.x, y: GRUB.y },
      strong: true,
    });
    expect(await page.evaluate(() => Loom.battle.drawn().lit)).toBe(true);
    await page.mouse.move(5, 5);
    await settle(page);
    expect(await page.evaluate(() => Loom.battle.suggested())).toBeNull();
    expect(await page.evaluate(() => Loom.battle.drawn().lit)).toBe(false);

    // An object, then a door.
    await chip(page, 1).hover();
    await settle(page);
    expect(await page.evaluate(() => Loom.battle.suggested())).toEqual({ hit: 'chest' });
    expect(await page.evaluate(() => Loom.battle.drawn().lit)).toBe(true);
    await chip(page, 2).hover();
    await settle(page);
    expect(await page.evaluate(() => Loom.battle.suggested())).toEqual({ hit: 'door:gate' });
    expect(await page.evaluate(() => Loom.battle.drawn().lit)).toBe(true);
    expect(page.errors).toEqual([]);
  });

  withBrowser('a suggestion with no light, or a light this map lacks, lights nothing', async () => {
    const page = await newPage({ query });
    await showBattle(page);
    await setSuggestions(page);
    await chip(page, 3).hover();
    await settle(page);
    expect(await page.evaluate(() => Loom.battle.suggested())).toBeNull();
    expect(await page.evaluate(() => Loom.battle.drawn().lit)).toBe(false);
    // A town's place, on a battle map: nothing to light.
    await chip(page, 4).hover();
    await settle(page);
    expect(await page.evaluate(() => Loom.battle.suggested())).toBeNull();
    expect(await page.evaluate(() => Loom.battle.drawn().lit)).toBe(false);
  });

  withBrowser('focusing one lights it too; choosing one puts the light out', async () => {
    const page = await newPage({ query });
    await showBattle(page);
    await setSuggestions(page);
    await chip(page, 1).focus();
    await settle(page);
    expect(await page.evaluate(() => Loom.battle.suggested())).toEqual({ hit: 'chest' });
    await chip(page, 1).click();
    await settle(page);
    expect(await page.evaluate(() => Loom.battle.suggested())).toBeNull();
    expect(await page.evaluate(() => window.__calls)).toEqual([['suggest', SUGGESTIONS[1]]]);
  });

  withBrowser('new suggestions put the old light out', async () => {
    const page = await newPage({ query });
    await showBattle(page);
    await setSuggestions(page);
    await chip(page, 1).hover();
    await settle(page);
    expect(await page.evaluate(() => Loom.battle.suggested())).toEqual({ hit: 'chest' });
    await setSuggestions(page, [{ text: 'rest' }]);
    await settle(page);
    expect(await page.evaluate(() => Loom.battle.suggested())).toBeNull();
  });
});

// ── A town and the world map ──────────────────────────────────────────

const TOWN = () => ({
  locationId: 'loc_1',
  name: 'Burdendal',
  here: 'pl_square',
  next: ['pl_inn'],
  places: [
    {
      id: 'pl_square',
      name: 'The square',
      kind: 'square',
      open: true,
      position: { x: 500, y: 500 },
    },
    {
      id: 'pl_inn',
      name: 'The Drowned Rat',
      kind: 'inn',
      open: true,
      position: { x: 700, y: 520 },
    },
  ],
  links: [{ from: 'pl_square', to: 'pl_inn' }],
  exits: [],
  image: null,
  geometry: geo.normalize({
    ground: [
      { id: 'yard', material: 'cobble', shape: { rect: { x: 100, y: 100, w: 800, h: 800 } } },
    ],
  }),
  space: { width: 1000, height: 1000 },
  ground: null,
  size: 2500,
  walks: false,
  fog: null,
});

const WORLD = () => ({
  mapId: 'top',
  here: 'a',
  places: [
    { id: 'a', name: 'Alder', kind: 'settlement', x: 200, y: 200, open: true },
    { id: 'b', name: 'Birch', kind: 'settlement', x: 800, y: 200, open: true },
  ],
  links: [{ from: 'a', to: 'b', via: 'road', travel: { label: 'about 6 hours by road' } }],
  map: {
    width: 1000,
    height: 1000,
    image: null,
    backdrop: '#1c2a44',
    geometry: geo.normalize({
      ground: [
        { id: 'land', material: 'grassland', shape: { rect: { x: 0, y: 0, w: 1000, h: 1000 } } },
      ],
    }),
    space: { width: 1000, height: 1000 },
  },
});

describe('in town', () => {
  withBrowser('hovering a suggestion lights its place; leaving puts it out', async () => {
    const page = await newPage();
    await page.evaluate(([d]) => window.__show(d, { n: 1, ap: 20, pool: 20 }, 'town'), [TOWN()]);
    await setSuggestions(page);
    expect(await page.evaluate(() => Loom.town.lit())).toBeNull();
    await chip(page, 4).hover();
    await settle(page);
    expect(await page.evaluate(() => Loom.town.lit())).toBe('pl_inn');
    // The ring is drawn: the place's pins graphic holds more than without it.
    const lit = await page.screenshot({ clip: { x: 0, y: 0, width: 960, height: 560 } });
    await page.mouse.move(5, 5);
    await settle(page);
    expect(await page.evaluate(() => Loom.town.lit())).toBeNull();
    const out = await page.screenshot({ clip: { x: 0, y: 0, width: 960, height: 560 } });
    expect(Buffer.compare(lit, out)).not.toBe(0);
    // Battle things, on a town: nothing to light.
    await chip(page, 1).hover();
    await settle(page);
    expect(await page.evaluate(() => Loom.town.lit())).toBeNull();
    expect(page.errors).toEqual([]);
  });
});

describe('on the world map', () => {
  withBrowser('hovering a suggestion lights its place; leaving puts it out', async () => {
    const page = await newPage();
    await page.evaluate(([d]) => window.__show(d, null, 'world'), [WORLD()]);
    await setSuggestions(page, [
      { text: 'go to Birch', verb: 'travel', target: 'b', light: 'b' },
      { text: 'go home' },
    ]);
    await chip(page, 0).hover();
    await settle(page);
    expect(await page.evaluate(() => Loom.world.lit())).toBe('b');
    await chip(page, 1).hover();
    await settle(page);
    expect(await page.evaluate(() => Loom.world.lit())).toBeNull();
    expect(page.errors).toEqual([]);
  });
});

// ── Touch ─────────────────────────────────────────────────────────────

describe('on touch', () => {
  withBrowser('a long press lights its target while held, and takes no action', async () => {
    const page = await newPage({ touch: true });
    await showBattle(page);
    await setSuggestions(page);
    const box = await chip(page, 1).boundingBox();
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const touch = (type, points) =>
      page.evaluate(
        ([t, ps]) => {
          const el = document.querySelectorAll('.loom-suggested-action-chip')[1];
          const touches = ps.map(
            (p, i) => new Touch({ identifier: i, target: el, clientX: p.x, clientY: p.y })
          );
          el.dispatchEvent(
            new TouchEvent(t, {
              bubbles: true,
              cancelable: true,
              touches: t === 'touchend' || t === 'touchcancel' ? [] : touches,
              changedTouches: touches,
            })
          );
        },
        [type, points]
      );
    await touch('touchstart', [at]);
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => Loom.battle.suggested())).toEqual({ hit: 'chest' });
    await touch('touchend', [at]);
    await settle(page);
    expect(await page.evaluate(() => Loom.battle.suggested())).toBeNull();
    // It was a press to look, not a choice.
    expect(await page.evaluate(() => window.__calls)).toEqual([]);
  });

  withBrowser('a tap takes the action, and lights nothing', async () => {
    const page = await newPage({ touch: true });
    await showBattle(page);
    await setSuggestions(page);
    await chip(page, 1).tap();
    await settle(page);
    expect(await page.evaluate(() => Loom.battle.suggested())).toBeNull();
    expect(await page.evaluate(() => window.__calls)).toEqual([['suggest', SUGGESTIONS[1]]]);
  });
});
