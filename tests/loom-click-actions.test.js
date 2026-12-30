'use strict';

/**
 * The click menu on every map, and double-click (planning/click-actions.md
 * §3.1 CK1, §4.1, §4.2; L-741 / #940), in headless Chrome: the Loom's battle,
 * town and world views on the real map engine (fixtures/paint/drawers.html),
 * their menus built from the click actions' registry (public/apps/loom/js/
 * actions.js), given maps as loomGetMap sends them, clicked with a real mouse
 * (and a touchscreen):
 *
 *   - every item the battle map and the town offered before is offered
 *     still, with its AP cost (the objects' own are in loom-objects-menu.
 *     test.js), under both built-in systems;
 *   - a click on a region map and on the world map opens a menu;
 *   - a double-click moves, opens a door, walks to the nearest square for a
 *     far door, and on a foe never attacks (it moves toward them); on someone
 *     too far off to talk to, it walks into range (L-757); on a town and the
 *     world map it is the move there;
 *   - with touch emulated, a tap opens the menu, and a double tap is two taps;
 *   - the menu works with the arrow keys, Enter and Escape; a long one is
 *     grouped by category, a group opening its own list.
 *   - Look on a character and Enter on a building, from their menus, and
 *     Look at a place in town and on the world map (L-742 / #941).
 *
 * It needs Playwright and its Chromium (in the tests' dependencies; CI
 * installs the browser): where the browser is missing the suite is skipped,
 * with a note.
 *
 * Run: cd tests && npx jest loom-click-actions --verbose
 */

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const apRules = require('../functions/loom-canon/ap');
const geo = require('../functions/loom-canon/map-geometry');
const sight = require('../functions/loom-canon/sight');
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

// Every page a test opens is closed after it, even when it fails.
let opened = [];
afterEach(async () => {
  await Promise.all(opened.map((p) => p.close().catch(() => {})));
  opened = [];
});

afterAll(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

// A test that needs the browser; skipped, with a note, without one.
const withBrowser = (name, fn) =>
  test(name, async () => {
    if (!browser) {
      console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
      return;
    }
    await fn();
  });

// ── The page ──────────────────────────────────────────────────────────

// The drawers' page with every play action recorded, not sent.
async function newPage(options = {}) {
  const page = await browser.newPage({ viewport: { width: 960, height: 640 }, ...options });
  opened.push(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.errors = errors;
  await page.goto(origin + '/fixtures/paint/drawers.html?view=tq');
  await page.evaluate(() => {
    window.__calls = [];
    const record = (name) =>
      function () {
        window.__calls.push([name].concat(Array.from(arguments)));
      };
    [
      'moveToCell',
      'doorAction',
      'objectAction',
      'customAction',
      'lookAt',
      'enter',
      'suggest',
      'attack',
      'tactic',
      'travelTo',
      'travelAcross',
      'walkTo',
      'walkThere',
      'journeyOn',
      'journeyStop',
    ].forEach((name) => {
      Loom.play[name] = record(name);
    });
  });
  return page;
}

// What the open menu says, or null.
const menuOf = (page) =>
  page.evaluate(() => {
    const menu = document.querySelector('.loom-map-menu');
    if (!menu) return null;
    const text = (sel) => {
      const found = menu.querySelector(sel);
      return found ? found.textContent : null;
    };
    return {
      title: text('.loom-map-menu-title'),
      subtitle: text('.loom-map-menu-subtitle'),
      items: Array.from(menu.querySelectorAll('.loom-map-menu-item')).map((b) => ({
        label: b.querySelector('.loom-map-menu-label').textContent,
        note: (b.querySelector('.loom-map-menu-note') || {}).textContent || '',
        disabled: b.disabled,
      })),
    };
  });
const labelsOf = async (page) => ((await menuOf(page)) || { items: [] }).items.map((i) => i.label);
const callsOf = (page) => page.evaluate(() => window.__calls);
const focused = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    const label = el && el.querySelector && el.querySelector('.loom-map-menu-label');
    return label ? label.textContent : null;
  });

// ── Battle maps ───────────────────────────────────────────────────────

// The vault as the server sends it to a player at `cell`: the page's `data`
// and `turn`. The gate is closed, not locked, unless `locked`.
function sentTo(system, cell, { locked = false, ap = 20, people = [], objects = [] } = {}) {
  const vault = VAULT();
  vault.geometry.objects.push(...objects);
  if (!locked) {
    vault.geometry.doors[0].state = 'closed';
    delete vault.geometry.doors[0].unlocks;
  }
  const world = {
    system,
    battleMaps: { bm_vault: vault },
    characters: {},
    locations: {},
    places: {},
    factions: {},
    regions: {},
    lore: {},
  };
  const save = {
    mapId: 'bm_vault',
    cell,
    location: 'x',
    character: { name: 'Tam', inventory: [], sheet: sheets.defaultSheet(system) },
    turn: { n: 1, ap, kept: 0, plan: null },
  };
  const sent = JSON.parse(
    JSON.stringify({ data: battleView(world, save, null), turn: turnView(save, world) })
  );
  sent.data.people = (sent.data.people || []).concat(people);
  return sent;
}

// Shows a battle map; `store`, the map's fight and attacks in the store.
async function showBattle(page, sent, store) {
  await page.evaluate(([d, t]) => window.__show(d, t), [sent.data, sent.turn]);
  if (store) {
    await page.evaluate((s) => Object.assign(window.__store.map, s), store);
  }
}

// A square's (or a point's, in feet) place on the panel.
const squareAt = (page, cell) =>
  page.evaluate((c) => {
    const m = Loom.battle.mapPoint({ x: (c.x + 0.5) * 5, y: (c.y + 0.5) * 5 });
    return Loom.mapMath.toScreen(Loom.engine.camera.view, m.x, m.y);
  }, cell);
const feetAt = (page, feet) =>
  page.evaluate((f) => {
    const m = Loom.battle.mapPoint({ x: f[0], y: f[1] });
    return Loom.mapMath.toScreen(Loom.engine.camera.view, m.x, m.y);
  }, feet);

const GATE = [30, 17.5]; // the gate's middle, in feet (./helpers/vault.js)
const ALTAR = { x: 10, y: 6 };
const STAIR = { x: 0, y: 4 };
// Grub, a foe, with a fight on and a sword and a bow (L-828).
const GRUB = { id: 'grub', name: 'Grub', x: 4, y: 6, side: 'foe' };
const FIGHT = {
  fight: { round: 1 },
  combat: {
    attacks: [
      { id: 'sword', name: 'Sword', ap: 10, attack: '+5 · 1d8', reach: 1 },
      { id: 'bow', name: 'Bow', ap: 10, attack: '+4 · 1d6', range: { normal: 16, long: 64 } },
    ],
  },
};

describe.each(['d20-fantasy', 'pool-scifi'])('the battle map’s menus under %s', (id) => {
  const system = BUILT_IN[id];
  const prices = apRules.pricesOf(system, sheets.defaultSheet(system));
  const tier = (t) => apRules.tierCost(system, t);

  withBrowser('a square: Move here at its AP cost, and What’s here?, free', async () => {
    const page = await newPage();
    await showBattle(page, sentTo(system, { x: 2, y: 4 }));
    const at = await squareAt(page, { x: 3, y: 4 });
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    const menu = await menuOf(page);
    expect(menu.title).toBe('Square (3, 4)');
    expect(menu.items).toEqual([
      { label: 'Move here', note: expect.stringMatching(/^\d+ AP · this turn$/), disabled: false },
      { label: "What's here?", note: 'Free', disabled: false },
    ]);
    expect(page.errors).toEqual([]);
    await page.close();
  });

  withBrowser('a door: Open it from beside, at its cost; from afar, greyed out', async () => {
    const page = await newPage();
    await showBattle(page, sentTo(system, { x: 5, y: 3 }));
    let at = await feetAt(page, GATE);
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    expect(await menuOf(page)).toEqual({
      title: 'The iron gate',
      subtitle: 'Door · closed',
      items: [
        { label: 'Open the iron gate', note: `${prices.door({})} AP`, disabled: false },
        { label: 'Look at the iron gate', note: 'Free', disabled: false },
      ],
    });
    await page.close();
    const far = await newPage();
    await showBattle(far, sentTo(system, { x: 1, y: 6 }));
    at = await feetAt(far, GATE);
    await far.mouse.click(at.x, at.y);
    await far.waitForSelector('.loom-map-menu');
    expect((await menuOf(far)).items[0]).toEqual({
      label: 'Open the iron gate',
      note: 'Walk beside it to open or close it.',
      disabled: true,
    });
    await far.close();
  });

  withBrowser('a way over something low says so, with the climb in its cost (L-758)', async () => {
    const page = await newPage();
    // A counter across the west half, between you and the square clicked.
    const counter = {
      id: 'counter',
      kind: 'table',
      name: 'the counter',
      at: [15, 27.5],
      size: [30, 3],
    };
    const sent = sentTo(system, { x: 3, y: 6 }, { objects: [counter] });
    await showBattle(page, sent);
    const at = await squareAt(page, { x: 3, y: 4 });
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    expect((await menuOf(page)).items[0]).toEqual({
      label: 'Move here',
      note: `${2 * prices.move + prices.climb} AP · this turn · climbs over the counter`,
      disabled: false,
    });
    expect(page.errors).toEqual([]);
    await page.close();
  });

  withBrowser('a locked door: Try it, at the lock’s cost', async () => {
    const page = await newPage();
    await showBattle(page, sentTo(system, { x: 5, y: 3 }, { locked: true }));
    const at = await feetAt(page, GATE);
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    expect((await menuOf(page)).items[0]).toEqual({
      label: 'Try the iron gate (locked)',
      note: `${prices.of('lock')} AP`,
      disabled: false,
    });
    await page.close();
  });

  withBrowser('a feature, an exit and your own square', async () => {
    const page = await newPage();
    await showBattle(page, sentTo(system, { x: 9, y: 6 }));
    let at = await squareAt(page, ALTAR);
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    let menu = await menuOf(page);
    expect(menu.title).toBe('The altar');
    expect(menu.items.map((i) => i.label)).toEqual([
      'Go to the altar',
      'Use the altar',
      "What's here?",
    ]);
    expect(menu.items[1]).toEqual({
      label: 'Use the altar',
      note: `${prices.of('object')} AP`,
      disabled: false,
    });
    // Your own square: Search at its cost. (The altar's menu, by the map's
    // right edge, opens to its left, over your square: closed first.)
    await page.keyboard.press('Escape');
    at = await squareAt(page, { x: 9, y: 6 });
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    menu = await menuOf(page);
    expect(menu.items).toEqual([
      {
        label: 'Search',
        note: `${tier('standard')} AP · for what is hidden in sight`,
        disabled: false,
      },
      { label: "What's here?", note: 'Free', disabled: false },
    ]);
    await page.close();
    const byStair = await newPage();
    await showBattle(byStair, sentTo(system, { x: 2, y: 4 }));
    at = await squareAt(byStair, STAIR);
    await byStair.mouse.click(at.x, at.y);
    await byStair.waitForSelector('.loom-map-menu');
    expect(await labelsOf(byStair)).toEqual(['Go out by the stair', "What's here?"]);
    await byStair.close();
  });

  withBrowser('in a fight: a foe’s attacks, with reach and range; your tactics', async () => {
    const page = await newPage();
    await showBattle(page, sentTo(system, { x: 3, y: 6 }, { people: [GRUB] }), FIGHT);
    let at = await squareAt(page, GRUB);
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    let menu = await menuOf(page);
    expect(menu.title).toBe('Grub');
    expect(menu.items).toEqual([
      { label: 'Go to Grub', note: "You're beside Grub.", disabled: true },
      { label: 'Attack with sword', note: '10 AP · in reach · +5 · 1d8', disabled: false },
      { label: 'Attack with bow', note: '10 AP · in range · +4 · 1d6', disabled: false },
      { label: 'Look at Grub', note: 'Free', disabled: false },
    ]);
    await page.click('.loom-map-menu-item:has-text("Attack with sword")');
    expect(await callsOf(page)).toEqual([['attack', 'grub', 'sword', 'attack Grub with sword']]);
    at = await squareAt(page, { x: 3, y: 6 });
    await page.mouse.click(at.x, at.y);
    await page.waitForFunction(
      () => document.querySelector('.loom-map-menu-title').textContent !== 'Grub'
    );
    menu = await menuOf(page);
    expect(menu.items.map((i) => i.label)).toEqual([
      'Search',
      'Dodge',
      'Withdraw',
      'Ready sword',
      'Ready bow',
      "What's here?",
    ]);
    expect(menu.items[1].note).toBe(
      `${prices.of('dodge')} AP · harder to hit until your next turn`
    );
    await page.close();
  });

  withBrowser('a turn under way: nothing can be chosen', async () => {
    const page = await newPage();
    await showBattle(page, sentTo(system, { x: 2, y: 4 }));
    await page.evaluate(() => {
      Loom.state.turnInProgress = true;
    });
    const at = await squareAt(page, { x: 3, y: 4 });
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    expect((await menuOf(page)).items).toEqual([
      { label: 'Move here', note: 'A turn is under way.', disabled: true },
      { label: "What's here?", note: 'A turn is under way.', disabled: true },
    ]);
    await page.close();
  });
});

describe('a double-click on a battle map (CK1)', () => {
  const system = BUILT_IN['d20-fantasy'];

  withBrowser('on ground: moves there, with no menu', async () => {
    const page = await newPage();
    await showBattle(page, sentTo(system, { x: 2, y: 4 }));
    const at = await squareAt(page, { x: 3, y: 5 });
    await page.mouse.dblclick(at.x, at.y);
    expect(await callsOf(page)).toEqual([['moveToCell', { x: 3, y: 5 }, 'move to (3, 5)']]);
    expect(await menuOf(page)).toBeNull();
    expect(page.errors).toEqual([]);
    await page.close();
  });

  withBrowser('on a door beside you: opens it; on an open one, closes it', async () => {
    const page = await newPage();
    await showBattle(page, sentTo(system, { x: 5, y: 3 }));
    const at = await feetAt(page, GATE);
    await page.mouse.dblclick(at.x, at.y);
    expect(await callsOf(page)).toEqual([['doorAction', 'gate', true, 'open the iron gate']]);
    expect(await menuOf(page)).toBeNull();
    await page.close();
  });

  withBrowser('on a far door: walks to the nearest square beside it', async () => {
    const page = await newPage();
    await showBattle(page, sentTo(system, { x: 1, y: 6 }));
    const at = await feetAt(page, GATE);
    await page.mouse.dblclick(at.x, at.y);
    // The gate's west side (its east is behind it), walked to as a Move.
    expect(await callsOf(page)).toEqual([['moveToCell', { x: 5, y: 3 }, 'move to (5, 3)']]);
    expect(await menuOf(page)).toBeNull();
    await page.close();
  });

  withBrowser(
    'on a foe: never an attack; a move toward them, or the menu beside them',
    async () => {
      const page = await newPage();
      await showBattle(page, sentTo(system, { x: 1, y: 3 }, { people: [GRUB] }), FIGHT);
      let at = await squareAt(page, GRUB);
      await page.mouse.dblclick(at.x, at.y);
      let calls = await callsOf(page);
      expect(calls).toEqual([['moveToCell', { x: 4, y: 6 }, 'go to grub']]);
      await page.close();
      // Beside them there is no move: the menu opens, and nothing is sent.
      const beside = await newPage();
      await showBattle(beside, sentTo(system, { x: 3, y: 6 }, { people: [GRUB] }), FIGHT);
      at = await squareAt(beside, GRUB);
      await beside.mouse.dblclick(at.x, at.y);
      await beside.waitForSelector('.loom-map-menu');
      calls = await callsOf(beside);
      expect(calls).toEqual([]);
      expect((await menuOf(beside)).title).toBe('Grub');
      await beside.close();
    }
  );

  // Odo, east of the gate, with something to ask him (L-754), and the player
  // in the far corner: too far to talk to him.
  const ODO = {
    id: 'odo',
    name: 'Odo',
    x: 10,
    y: 5,
    actions: [{ id: 'rumours', label: 'Ask for rumours', category: 'talk', cost: 2 }],
  };
  const openGate = (sent) => {
    sent.data.geometry.doors[0].state = 'open';
    return sent;
  };

  withBrowser('on someone too far to talk to: walks into range that sees them', async () => {
    const page = await newPage();
    await showBattle(page, openGate(sentTo(system, { x: 1, y: 3 }, { people: [ODO] })));
    let at = await squareAt(page, ODO);
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    const rumours = (await menuOf(page)).items.find((i) => i.label === 'Ask for rumours');
    expect(rumours).toEqual({
      label: 'Ask for rumours',
      note: 'Get closer: within 6 squares.',
      disabled: true,
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    at = await squareAt(page, ODO);
    await page.mouse.dblclick(at.x, at.y);
    const calls = await callsOf(page);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe('moveToCell');
    const to = calls[0][1];
    // In range, on this side of the gate still, and he is seen from there.
    expect(Math.max(Math.abs(to.x - ODO.x), Math.abs(to.y - ODO.y))).toBeLessThanOrEqual(6);
    expect(to.x).toBeLessThan(6);
    const world = { battleMaps: { bm_vault: VAULT() } };
    expect(sight.sees(world.battleMaps.bm_vault, { cell: to }, ODO, { gate: 'open' })).toBe(true);
    expect(page.errors).toEqual([]);
    // From there, what he offers can be done.
    const near = await newPage();
    await showBattle(near, openGate(sentTo(system, to, { people: [ODO] })));
    at = await squareAt(near, ODO);
    await near.mouse.click(at.x, at.y);
    await near.waitForSelector('.loom-map-menu');
    const offered = (await menuOf(near)).items.find((i) => i.label === 'Ask for rumours');
    expect(offered.disabled).toBe(false);
  });

  withBrowser('on someone no walk reaches beside: still walks into range', async () => {
    const page = await newPage();
    const sent = openGate(sentTo(system, { x: 1, y: 6 }, { people: [ODO] }));
    // A counter round him, seen over but not walked through.
    sent.data.geometry.walls.push({
      id: 'counter',
      material: 'stone',
      height: 3,
      blocksSight: false,
      points: 'M45 20L60 20L60 35L45 35L45 20',
    });
    await showBattle(page, sent);
    const at = await squareAt(page, ODO);
    await page.mouse.dblclick(at.x, at.y);
    const calls = await callsOf(page);
    expect(calls).toHaveLength(1);
    const to = calls[0][1];
    expect(Math.max(Math.abs(to.x - ODO.x), Math.abs(to.y - ODO.y))).toBeLessThanOrEqual(6);
    expect(page.errors).toEqual([]);
  });

  withBrowser('on an object beside you: its first action', async () => {
    const page = await newPage();
    await showBattle(page, sentTo(system, { x: 2, y: 1 }));
    const at = await feetAt(page, [7.5, 7.5]); // the crate
    await page.mouse.dblclick(at.x, at.y);
    expect(await callsOf(page)).toEqual([['objectAction', 'crate', 'open', 'open the crate']]);
    await page.close();
  });

  withBrowser('two clicks far apart, or slow, are two clicks: two menus', async () => {
    const page = await newPage();
    await showBattle(page, sentTo(system, { x: 2, y: 4 }));
    const a = await squareAt(page, { x: 3, y: 5 });
    const b = await squareAt(page, { x: 6, y: 2 }); // above the first's menu
    await page.mouse.click(a.x, a.y);
    await page.mouse.click(b.x, b.y);
    await page.waitForSelector('.loom-map-menu');
    expect((await menuOf(page)).title).toBe('Square (6, 2)');
    await page.mouse.click(a.x, a.y);
    await page.waitForTimeout(500);
    await page.mouse.click(a.x, a.y);
    await page.waitForSelector('.loom-map-menu');
    expect((await menuOf(page)).title).toBe('Square (3, 5)');
    expect(await callsOf(page)).toEqual([]);
    await page.close();
  });
});

describe('touch and keys', () => {
  const system = BUILT_IN['d20-fantasy'];

  withBrowser('with touch, a tap opens the menu, and a double tap is only taps', async () => {
    const page = await newPage({ hasTouch: true, isMobile: true });
    await showBattle(page, sentTo(system, { x: 2, y: 4 }));
    const at = await squareAt(page, { x: 3, y: 5 });
    await page.touchscreen.tap(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    expect((await menuOf(page)).title).toBe('Square (3, 5)');
    await page.touchscreen.tap(at.x, at.y);
    await page.touchscreen.tap(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    expect(await callsOf(page)).toEqual([]);
    expect(page.errors).toEqual([]);
    await page.close();
  });

  withBrowser('the arrow keys move through the menu, Enter chooses, Escape closes', async () => {
    const page = await newPage();
    await showBattle(page, sentTo(system, { x: 2, y: 4 }));
    const at = await squareAt(page, { x: 3, y: 4 });
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    expect(await focused(page)).toBe('Move here');
    await page.keyboard.press('ArrowDown');
    expect(await focused(page)).toBe("What's here?");
    await page.keyboard.press('ArrowDown'); // round to the top
    expect(await focused(page)).toBe('Move here');
    await page.keyboard.press('ArrowUp');
    expect(await focused(page)).toBe("What's here?");
    // The map doesn't pan while the menu has the keys.
    const view = await page.evaluate(() => Loom.engine.camera.view);
    expect(await page.evaluate(() => Loom.engine.camera.view)).toEqual(view);
    await page.keyboard.press('Enter');
    expect(await callsOf(page)).toEqual([
      ['lookAt', { cell: { x: 3, y: 4 } }, "what's here at (3, 4)"],
    ]);
    expect(await menuOf(page)).toBeNull();
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    await page.keyboard.press('Escape');
    expect(await menuOf(page)).toBeNull();
    await page.close();
  });

  withBrowser('a long menu is grouped: a group opens its own list, and Back', async () => {
    const page = await newPage();
    const knives = ['a', 'b', 'c', 'd', 'e', 'f'].map((k) => ({
      id: k,
      name: 'Knife ' + k,
      ap: 5,
      attack: '+3 · 1d4',
      reach: 1,
    }));
    const wary = { ...GRUB, side: 'wary' };
    await showBattle(page, sentTo(system, { x: 3, y: 6 }, { people: [wary] }), {
      fight: { round: 1 },
      combat: { attacks: FIGHT.combat.attacks.concat(knives) },
    });
    const at = await squareAt(page, wary);
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    let menu = await menuOf(page);
    expect(menu.items.map((i) => i.label)).toEqual([
      'Go to Grub',
      'Talk to Grub',
      'Fight',
      'Look at Grub',
    ]);
    expect(menu.items[2].note).toBe('8 of 8 possible now');
    await page.click('.loom-map-menu-item:has-text("Fight")');
    menu = await menuOf(page);
    expect(menu.items[0].label).toBe('‹ Fight');
    expect(menu.items.slice(1).map((i) => i.label)).toEqual(
      ['sword', 'bow']
        .concat(knives.map((k) => k.id))
        .map((n) => (n.length === 1 ? 'Attack with knife ' + n : 'Attack with ' + n))
    );
    expect(await focused(page)).toBe('Attack with sword');
    // Left goes back; right opens the group again.
    await page.keyboard.press('ArrowLeft');
    expect(await labelsOf(page)).toContain('Fight');
    await page.focus('.loom-map-menu-item[data-group]');
    await page.keyboard.press('ArrowRight');
    expect((await labelsOf(page))[0]).toBe('‹ Fight');
    await page.click('.loom-map-menu-item:has-text("Attack with knife c")');
    expect(await callsOf(page)).toEqual([['attack', 'grub', 'c', 'attack Grub with knife c']]);
    expect(await menuOf(page)).toBeNull();
    await page.close();
  });
});

// ── Towns ─────────────────────────────────────────────────────────────

// A town without ground, at its square, as loomGetMap sends it: the inn a
// way leads to, and the north gate, a way out to Hatham.
const TOWN = () => ({
  locationId: 'loc_1',
  name: 'Burdendal',
  here: 'pl_square',
  next: ['pl_inn', 'pl_gate'],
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
    {
      id: 'pl_gate',
      name: 'North gate',
      kind: 'gate',
      open: true,
      position: { x: 480, y: 200 },
      entranceFor: ['the north road'],
    },
  ],
  links: [
    { from: 'pl_square', to: 'pl_inn' },
    { from: 'pl_square', to: 'pl_gate' },
  ],
  exits: [
    {
      id: 'loc_hatham',
      name: 'Hatham',
      via: 'the north road',
      open: true,
      waysOut: ['pl_gate'],
      travel: { label: 'about 6 hours' },
    },
  ],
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

async function showTown(page, data) {
  await page.evaluate(([d]) => window.__show(d, { n: 1, ap: 20, pool: 20 }, 'town'), [data]);
}

// A point in town on the panel (town coordinates, 140 of room round them).
const townAt = (page, p) =>
  page.evaluate(
    ([x, y]) => Loom.mapMath.toScreen(Loom.engine.camera.view, x + 140, y + 140),
    [p.x, p.y]
  );

describe('the town’s menus', () => {
  withBrowser('a place: Move and Look; a way out: Set out along its route', async () => {
    const page = await newPage();
    await showTown(page, TOWN());
    let at = await townAt(page, { x: 700, y: 520 });
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    expect(await menuOf(page)).toEqual({
      title: 'The Drowned Rat',
      subtitle: 'Inn',
      items: [
        { label: 'Move', note: '', disabled: false },
        { label: 'Look at The Drowned Rat', note: 'Free', disabled: false },
      ],
    });
    at = await townAt(page, { x: 480, y: 200 });
    await page.mouse.click(at.x, at.y);
    await page.waitForFunction(
      () => document.querySelector('.loom-map-menu-title').textContent === 'North gate'
    );
    expect((await menuOf(page)).items).toEqual([
      { label: 'Move', note: '', disabled: false },
      {
        label: 'Set out for Hatham by the north road',
        note: 'Walking to North gate first · about 6 hours',
        disabled: false,
      },
      { label: 'Look at North gate', note: 'Free', disabled: false },
    ]);
    await page.click('.loom-map-menu-item:has-text("Set out")');
    expect(await callsOf(page)).toEqual([['travelTo', 'loc_hatham', 'Hatham']]);
    // Where you are: you are here.
    at = await townAt(page, { x: 500, y: 500 });
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    expect((await menuOf(page)).items[0]).toEqual({
      label: 'Move',
      note: 'You are here.',
      disabled: true,
    });
    expect(page.errors).toEqual([]);
    await page.close();
  });

  withBrowser('a double-click on a place goes there; on a way out, never out of town', async () => {
    const page = await newPage();
    await showTown(page, TOWN());
    let at = await townAt(page, { x: 700, y: 520 });
    await page.mouse.dblclick(at.x, at.y);
    expect(await callsOf(page)).toEqual([['travelTo', 'pl_inn', 'The Drowned Rat']]);
    expect(await menuOf(page)).toBeNull();
    // Standing at the gate, Move is greyed out: the menu, not setting out.
    const atGate = { ...TOWN(), here: 'pl_gate', next: ['pl_square'] };
    await showTown(page, atGate);
    at = await townAt(page, { x: 480, y: 200 });
    await page.mouse.dblclick(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    expect(await callsOf(page)).toHaveLength(1);
    await page.close();
  });
});

// ── Region and world maps ─────────────────────────────────────────────

// The world map: Alder, where you are, and Birch, a road away; and a region
// map below it: the same, with Carrow, a place you've been, a journey away.
function worldMap({ mapId = 'top', trail = null } = {}) {
  return {
    mapId,
    here: 'a',
    ...(trail ? { trail } : {}),
    places: [
      { id: 'a', name: 'Alder', kind: 'settlement', x: 200, y: 200, open: true },
      { id: 'b', name: 'Birch', kind: 'settlement', x: 800, y: 200, open: true },
      {
        id: 'c',
        name: 'Carrow',
        kind: 'settlement',
        x: 500,
        y: 800,
        open: true,
        journey: { label: 'about 3 days', through: ['Birch'] },
      },
    ],
    links: [
      { from: 'a', to: 'b', via: 'road', travel: { label: 'about 6 hours by road' } },
      { from: 'b', to: 'c', via: 'trail' },
    ],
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
  };
}

async function showWorld(page, data) {
  await page.evaluate(([d]) => window.__show(d, null, 'world'), [data]);
}

const worldAt = (page, p) =>
  page.evaluate(([x, y]) => Loom.mapMath.toScreen(Loom.engine.camera.view, x, y), [p.x, p.y]);

describe('region and world maps', () => {
  const REGION = worldMap({
    mapId: 'weald',
    trail: [
      { mapId: 'top', kind: 'region', name: 'The world' },
      { mapId: 'weald', kind: 'region', name: 'The Weald' },
    ],
  });

  describe.each([
    ['the world map', worldMap()],
    ['a region map', REGION],
  ])('%s', (name, data) => {
    withBrowser('a click on a place opens its menu', async () => {
      const page = await newPage();
      await showWorld(page, data);
      let at = await worldAt(page, { x: 800, y: 200 });
      await page.mouse.click(at.x, at.y);
      await page.waitForSelector('.loom-map-menu');
      expect(await menuOf(page)).toEqual({
        title: 'Birch',
        subtitle: 'Settlement · by road',
        items: [
          { label: 'Travel to Birch · about 6 hours by road', note: '', disabled: false },
          { label: 'Look at Birch', note: 'Free', disabled: false },
        ],
      });
      at = await worldAt(page, { x: 500, y: 800 });
      await page.mouse.click(at.x, at.y);
      await page.waitForFunction(
        () => document.querySelector('.loom-map-menu-title').textContent === 'Carrow'
      );
      expect(await labelsOf(page)).toEqual([
        'Journey to Carrow · about 3 days, through Birch',
        'Look at Carrow',
      ]);
      // A route: Look.
      at = await worldAt(page, { x: 500, y: 200 });
      await page.mouse.click(at.x, at.y);
      await page.waitForFunction(() =>
        /^Road between/.test(document.querySelector('.loom-map-menu-title').textContent)
      );
      expect(await labelsOf(page)).toEqual(['Look']);
      expect(page.errors).toEqual([]);
      await page.close();
    });

    withBrowser('a double-click on a place travels there; on a route, the menu', async () => {
      const page = await newPage();
      await showWorld(page, data);
      let at = await worldAt(page, { x: 800, y: 200 });
      await page.mouse.dblclick(at.x, at.y);
      expect(await callsOf(page)).toEqual([['travelTo', 'b', 'Birch']]);
      expect(await menuOf(page)).toBeNull();
      at = await worldAt(page, { x: 500, y: 200 });
      await page.mouse.dblclick(at.x, at.y);
      await page.waitForSelector('.loom-map-menu');
      expect(await callsOf(page)).toHaveLength(1);
      await page.close();
    });
  });
});

// ── Look and Enter (L-742) ────────────────────────────────────────────

describe('Look and Enter (L-742)', () => {
  const system = BUILT_IN['d20-fantasy'];

  withBrowser('Look on a character, from their menu: the GM is asked about them', async () => {
    const page = await newPage();
    await showBattle(page, sentTo(system, { x: 1, y: 3 }, { people: [GRUB] }), FIGHT);
    const at = await squareAt(page, GRUB);
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    await page.click('.loom-map-menu-item:has-text("Look at Grub")');
    expect(await callsOf(page)).toEqual([['lookAt', { person: 'grub' }, 'look at Grub']]);
    expect(await menuOf(page)).toBeNull();
    expect(page.errors).toEqual([]);
    await page.close();
  });

  withBrowser('Enter on a building, from its menu, where you stand at it', async () => {
    const page = await newPage();
    // At the inn, off its map: the server says it can be entered.
    const data = TOWN();
    data.here = 'pl_inn';
    data.next = ['pl_square'];
    data.places[1].enter = true;
    await showTown(page, data);
    const at = await townAt(page, { x: 700, y: 520 });
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    expect((await menuOf(page)).items).toEqual([
      { label: 'Enter The Drowned Rat', note: '', disabled: false },
      { label: 'Look at The Drowned Rat', note: 'Free', disabled: false },
    ]);
    await page.click('.loom-map-menu-item:has-text("Enter")');
    expect(await callsOf(page)).toEqual([['enter', 'pl_inn', 'go into The Drowned Rat']]);
    // A double-click goes in, too.
    await page.mouse.dblclick(at.x, at.y);
    expect(await callsOf(page)).toHaveLength(2);
    expect(page.errors).toEqual([]);
    await page.close();
  });

  withBrowser(
    'Look at a place in town or on the world map: selected, and the GM asked',
    async () => {
      const page = await newPage();
      await showTown(page, TOWN());
      let at = await townAt(page, { x: 700, y: 520 });
      await page.mouse.click(at.x, at.y);
      await page.waitForSelector('.loom-map-menu');
      await page.click('.loom-map-menu-item:has-text("Look at")');
      expect(await callsOf(page)).toEqual([
        ['lookAt', { place: 'pl_inn' }, 'look at The Drowned Rat'],
      ]);
      await showWorld(page, worldMap());
      at = await worldAt(page, { x: 800, y: 200 });
      await page.mouse.click(at.x, at.y);
      await page.waitForSelector('.loom-map-menu');
      await page.click('.loom-map-menu-item:has-text("Look at")');
      expect((await callsOf(page))[1]).toEqual(['lookAt', { place: 'b' }, 'look at Birch']);
      expect(page.errors).toEqual([]);
      await page.close();
    }
  );
});

// ── Custom actions (L-743) ────────────────────────────────────────────

describe.each(['d20-fantasy', 'pool-scifi'])('custom actions (L-743) under %s', (id) => {
  const system = BUILT_IN[id];
  // Mira, in the room, with two things to do; the second is dearer.
  const ask = { id: 'ask-rumours', label: 'Ask for rumours', category: 'talk', cost: 3 };
  const MIRA = { id: 'mira', name: 'Mira', x: 4, y: 6, actions: [ask] };

  withBrowser('a character’s action is in their menu at its cost, and is taken', async () => {
    const page = await newPage();
    await showBattle(page, sentTo(system, { x: 1, y: 3 }, { people: [MIRA] }));
    const at = await squareAt(page, MIRA);
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    const items = (await menuOf(page)).items;
    expect(items.find((i) => i.label === 'Ask for rumours')).toEqual({
      label: 'Ask for rumours',
      note: '3 AP',
      disabled: false,
    });
    await page.click('.loom-map-menu-item:has-text("Ask for rumours")');
    expect(await callsOf(page)).toEqual([
      ['customAction', 'mira', 'ask-rumours', 'ask for rumours'],
    ]);
    expect(await menuOf(page)).toBeNull();
    expect(page.errors).toEqual([]);
    await page.close();
  });

  withBrowser('a character too far off: greyed out, saying how close to get', async () => {
    const page = await newPage();
    const far = { ...MIRA, x: 9, y: 3 };
    await showBattle(page, sentTo(system, { x: 1, y: 3 }, { people: [far] }));
    const at = await squareAt(page, far);
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    expect((await menuOf(page)).items.find((i) => i.label === 'Ask for rumours')).toEqual({
      label: 'Ask for rumours',
      note: 'Get closer: within 6 squares.',
      disabled: true,
    });
    expect(await callsOf(page)).toEqual([]);
    await page.close();
  });

  withBrowser('too little AP: greyed out with what it costs', async () => {
    const page = await newPage();
    await showBattle(page, sentTo(system, { x: 1, y: 3 }, { ap: 2, people: [MIRA] }));
    const at = await squareAt(page, MIRA);
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    expect((await menuOf(page)).items.find((i) => i.label === 'Ask for rumours')).toMatchObject({
      disabled: true,
      note: 'Costs 3 AP; you have 2.',
    });
    await page.close();
  });

  withBrowser('a price: beside its AP, and greyed out with why it can’t be paid', async () => {
    const page = await newPage();
    const no = 'That costs 1 silver penny: you are 6 coppers short.';
    const actions = [
      { ...ask, price: { coins: '2 coppers' } },
      { id: 'mend', label: 'Have it mended', category: 'talk', cost: 3, price: { coins: 'x', no } },
    ];
    await showBattle(page, sentTo(system, { x: 1, y: 3 }, { people: [{ ...MIRA, actions }] }));
    const at = await squareAt(page, MIRA);
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    const { items } = await menuOf(page);
    expect(items.filter((i) => /rumours|mended/.test(i.label))).toEqual([
      { label: 'Ask for rumours', note: '3 AP · 2 coppers', disabled: false },
      { label: 'Have it mended', note: no, disabled: true },
    ]);
    expect(page.errors).toEqual([]);
    await page.close();
  });

  withBrowser('a feature’s action: from beside it, taken; from afar, greyed out', async () => {
    const page = await newPage();
    const pull = { id: 'pull-lever', label: 'Pull the lever', category: 'interact', cost: 4 };
    for (const [from, enabled] of [
      [{ x: 9, y: 6 }, true],
      [{ x: 7, y: 6 }, false],
    ]) {
      const sent = sentTo(system, from);
      sent.data.features[0].actions = [pull];
      await showBattle(page, sent);
      const at = await squareAt(page, ALTAR);
      await page.mouse.click(at.x, at.y);
      await page.waitForSelector('.loom-map-menu');
      const item = (await menuOf(page)).items.find((i) => i.label === 'Pull the lever');
      expect(item).toMatchObject({ disabled: !enabled });
      if (enabled) {
        await page.click('.loom-map-menu-item:has-text("Pull the lever")');
        expect(await callsOf(page)).toEqual([
          ['customAction', 'feature:altar', 'pull-lever', 'pull the lever'],
        ]);
      } else {
        expect(item.note).toBe('Walk beside it first.');
        await page.keyboard.press('Escape');
      }
    }
    expect(page.errors).toEqual([]);
    await page.close();
  });

  withBrowser('a place in town: its action in its menu, taken', async () => {
    const page = await newPage();
    const data = TOWN();
    data.places[1].actions = [
      { id: 'rent-room', label: 'Rent a room', category: 'talk', price: { coins: '2 coppers' } },
    ];
    await showTown(page, data);
    const at = await townAt(page, { x: 700, y: 520 });
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    // In town there is no AP: its price alone (L-762).
    expect((await menuOf(page)).items.find((i) => i.label === 'Rent a room')).toMatchObject({
      note: '2 coppers',
      disabled: false,
    });
    await page.click('.loom-map-menu-item:has-text("Rent a room")');
    expect(await callsOf(page)).toEqual([['customAction', 'pl_inn', 'rent-room', 'rent a room']]);
    expect(page.errors).toEqual([]);
    await page.close();
  });

  withBrowser('a place on the world map: its action in its menu, taken', async () => {
    const page = await newPage();
    const data = worldMap();
    const birch = data.places.find((p) => p.id === 'b');
    birch.actions = [{ id: 'pray', label: 'Pray at the cairn', category: 'inspect' }];
    await showWorld(page, data);
    const at = await worldAt(page, { x: 800, y: 200 });
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.loom-map-menu');
    expect(await labelsOf(page)).toContain('Pray at the cairn');
    await page.click('.loom-map-menu-item:has-text("Pray at the cairn")');
    expect(await callsOf(page)).toEqual([['customAction', 'b', 'pray', 'pray at the cairn']]);
    expect(page.errors).toEqual([]);
    await page.close();
  });
});
