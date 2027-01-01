'use strict';

/**
 * The Inventory panel (public/apps/loom/js/inventory.js; planning/inventory.md
 * §4.7, IV10; L-775 / #1109) in headless Chrome, on a desktop, an iPad and a
 * phone, on the real store, click actions, turn and battle map
 * (fixtures/inventory/), its Cloud Functions answered here by the server's own
 * rules (functions/loom-turn/item-actions.js, map-view.js) on the stocked
 * vault (./helpers/stocked.js), no Firestore:
 *
 *   - it opens from the menu bar with the slots of the world's own system, the
 *     pack and a tab for each bag, and the weight against the limit;
 *   - a thing's card says what it is, weighs and is worth, with its actions;
 *     wearing, stowing, dropping, taking and putting are all done from it by a
 *     press or a tap, and by keys alone;
 *   - dragging does the same between pack, slots, bags and an open chest;
 *   - a refused move says why, in the server's words or before it is sent, and
 *     nothing has moved, nor looks to have while it is under way;
 *   - an open chest or someone searched within reach is beside the pack; a
 *     theft someone answers shuts the panel, for the story;
 *   - in town, leaving something for good asks again;
 *   - in a world with money, what all their coins come to stands above the
 *     pack, those in bags too, and is right after a payment; a card says what
 *     a thing is worth in coins (L-764); a world with none shows no money;
 *   - each kind has an icon, a world's own kinds the ordinary one, and an item
 *     with a picture its picture; a letter is read over the panel;
 *   - nothing overflows, and on a touch screen the actions are big enough.
 *
 * Everything the panel moves is tested with both built-in systems (MD2). It
 * needs Playwright and its Chromium; where the browser is missing the suite is
 * skipped, with a note.
 *
 * Run: cd tests && npx jest loom-inventory-page --verbose
 */

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const { KINDS } = require('../functions/loom-canon/items');
const { battleView, turnView } = require('../functions/loom-turn/map-view');
const itemActions = require('../functions/loom-turn/item-actions');
const { rests } = require('../functions/loom-modules/combat');
const { carried, purse } = require('../functions/loom-modules/items');
const { STOCKED, ITEMS, GEAR, STAT_BLOCKS, ODO } = require('./helpers/stocked');
const weapons = require('./helpers/weapons');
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

const SCREENS = {
  desktop: { viewport: { width: 1200, height: 800 } },
  iPad: { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true },
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
};
const SYSTEMS = Object.keys(BUILT_IN);

const THINGS = [
  { id: 'i1', itemId: 'sword', qty: 1, where: 'main-hand' },
  { id: 'i2', itemId: 'bow', qty: 1, where: 'pack' },
  { id: 'i3', itemId: 'mail', qty: 1, where: 'pack' },
  { id: 'i4', itemId: 'sack', qty: 1, where: 'pack' },
  { id: 'i5', itemId: 'pouch', qty: 1, where: 'pack' },
  { id: 'i6', itemId: 'arrow', qty: 20, where: 'i4' },
  { id: 'i7', itemId: 'letter', qty: 1, where: 'pack' },
];
const clone = (value) => JSON.parse(JSON.stringify(value));

/**
 * The game behind the page: a save on the vault beside the chest, changed by
 * the server's own rules. `hold` keeps an answer back until `release` is
 * called; `town` has the player in a town's streets instead.
 */
function gameOf(
  system,
  { items = THINGS, open = true, town = false, fallen = false, more = {}, currency = null } = {}
) {
  const world = {
    system,
    carry: { unit: 'lb', limit: 60 },
    battleMaps: { bm_vault: { ...STOCKED(), figures: [] } },
    characters: fallen ? { chr_odo: ODO({ locationId: 'x' }) } : {},
    locations: fallen ? { x: { id: 'x', name: 'The keep', battleMap: { mapId: 'bm_vault' } } } : {},
    places: {},
    factions: {},
    regions: {},
    lore: {},
    items: { ...ITEMS, ...GEAR, ...more },
    ...(currency ? { currency } : {}),
    statBlocks: STAT_BLOCKS,
  };
  const save = {
    ...(town ? {} : { mapId: 'bm_vault', cell: { x: 2, y: 5 } }),
    location: 'x',
    character: {
      name: 'Tam',
      inventory: [],
      items: clone(items),
      sheet: sheets.defaultSheet(system),
    },
    turn: { n: 1, ap: 20, kept: 0, plan: null },
    ...(fallen ? { figures: { chr_odo: { down: 'dead' } }, searched: { chr_odo: true } } : {}),
    ...(open ? { objects: { bm_vault: { chest: 'open' } } } : {}),
  };
  const game = { world, save, sent: [], hold: null };
  const apply = (mutations) =>
    mutations.forEach(({ path, value }) => {
      const keys = path.split('.');
      const last = keys.pop();
      const at = keys.reduce((o, k) => (o[k] = o[k] || {}), save);
      at[last] = value;
    });
  game.call = async (name, data) => {
    if (name === 'loomGetMap') {
      return clone({
        battleMap: town ? null : battleView(world, save, null),
        town: town ? { locationId: 'x' } : null,
        turn: turnView(save, world),
        carrying: carried.viewOf(world, save, { linkOf: (image) => ({ link: image.link }) }),
        character: sheets.characterView(system, sheets.withAp(save, system, world).character, 0, {
          world,
        }),
        rests: rests.viewOf(world, save),
        fight: save.fight || null,
      });
    }
    game.sent.push(data.action);
    if (game.hold) await game.hold;
    if (game.fails) throw new Error(game.fails);
    // Typed: the story takes a price (functions/loom-turn/money-changes.js).
    if (data.actionText) {
      const { mutations } = purse.pay(world, save, { amount: Number(data.actionText) });
      apply(mutations);
      return { narration: 'You pay.', itemLines: ['You paid.'] };
    }
    if (data.action.verb === 'rest') {
      const r = rests.rest(world, save, data.action.rest, { dice: () => 1 });
      if (r.refused) return { narration: r.refused, refused: true };
      Object.assign(save, { time: r.to, rested: r.rested });
      save.character.sheet = r.sheet;
      return { narration: r.lines.join(' ') };
    }
    const action = itemActions.read(data.action);
    const done = itemActions.resolve(world, save, action, { dice: () => 1 });
    const narration = done.constraints.join(' ');
    if (done.outcome === 'blocked') return { narration, refused: true };
    apply(done.mutations);
    // The law's answer to a theft (law.js), told by the GM.
    if (game.law && done.item.crime) return { narration: '"Stop!" the guard calls.' };
    return itemActions.isOwn(action.act)
      ? { narration, step: { lines: done.constraints } }
      : { narration, ruled: true };
  };
  game.where = (id) => (save.character.items.find((i) => i.id === id) || {}).where;
  return game;
}

async function opened(game, screen = 'desktop') {
  const context = await browser.newContext(SCREENS[screen]);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.errors = [];
  page.on('pageerror', (err) => page.errors.push(err.message));
  await page.exposeFunction('__call', game.call);
  await page.goto(`${origin}/fixtures/inventory/index.html`);
  await page.evaluate(async () => {
    Loom.inventory.mount();
    Loom.character.mount();
    await Loom.map.load();
  });
  await page.click('#loom-menu-inventory');
  await page.waitForSelector('#loom-inventory');
  return page;
}

// A test on a page with the panel open; skipped, with a note, with no browser.
const onPage = (name, make, fn, screen) =>
  test(name, async () => {
    if (!browser) {
      console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
      return;
    }
    const game = make();
    const page = await opened(game, screen);
    try {
      await fn(page, game);
      expect(page.errors).toEqual([]);
    } finally {
      await page.context().close();
    }
  });

const thing = (id) => `.loom-inv-thing[data-item="${id}"]`;
const inGrid = (page) =>
  page.$$eval('#loom-inventory-grid .loom-inv-thing', (all) =>
    all.map((el) => el.getAttribute('data-item'))
  );
const slotOf = (page, id) =>
  page.$$eval(
    '.loom-inv-slot',
    (all, item) => {
      const slot = all.find((el) => el.querySelector(`[data-item="${item}"]`));
      return slot ? slot.getAttribute('data-slot') : null;
    },
    id
  );
const actions = (page) =>
  page.$$eval('#loom-inventory-card .loom-inv-action', (all) =>
    all.map((el) => el.querySelector('span').textContent)
  );
const press = (page, screen, selector) =>
  SCREENS[screen].hasTouch ? page.tap(selector) : page.click(selector);
const doing = (label) => `#loom-inventory-card .loom-inv-action:has-text("${label}")`;
const said = async (page, text) => {
  await page.waitForFunction(
    (t) => document.getElementById('loom-inventory-message').textContent.includes(t),
    text
  );
  return page.$eval('#loom-inventory-message', (el) => el.classList.contains('is-refused'));
};

describe.each(SYSTEMS)('the Inventory panel under %s', (id) => {
  const system = BUILT_IN[id];
  const make = (options) => () => gameOf(system, options);

  describe.each(Object.keys(SCREENS))('on a %s', (screen) => {
    onPage(
      'shows the slots, the pack, the bags and the weight, and nothing overflows',
      make(),
      async (page, game) => {
        const slots = await page.$$eval('.loom-inv-slot', (all) =>
          all.map((el) => el.getAttribute('data-slot'))
        );
        const own = carried.viewOf(game.world, game.save).slots;
        expect(slots).toEqual(own.flatMap((s) => Array(s.count).fill(s.id)));
        expect(await slotOf(page, 'i1')).toBe('main-hand');
        expect(await inGrid(page)).toEqual(['i2', 'i3', 'i4', 'i5', 'i7']);
        const tabs = await page.$$eval('.loom-inv-tab', (all) => all.map((el) => el.textContent));
        expect(tabs).toEqual(['Pack', 'Sack 1/40', 'Pouch 0/1']);
        const { weight, limit, unit } = carried.viewOf(game.world, game.save);
        expect(await page.textContent('#loom-inventory-weight')).toContain(
          `${weight} of ${limit} ${unit}`
        );
        // The arrows are in the sack.
        await press(page, screen, '[data-tab="i4"]');
        expect(await inGrid(page)).toEqual(['i6']);
        expect(await page.textContent(thing('i6') + ' .loom-inv-count')).toBe('20');

        await press(page, screen, thing('i6'));
        const fits = await page.evaluate(() => {
          const box = document.getElementById('loom-inventory').getBoundingClientRect();
          const body = document.querySelector('.loom-inv-body');
          const buttons = [...document.querySelectorAll('.loom-inv-action')];
          return {
            wide: box.left >= 0 && box.right <= window.innerWidth,
            tall: box.top >= 0 && box.bottom <= window.innerHeight,
            sideways: body.scrollWidth > body.clientWidth,
            room: body.clientHeight,
            width: Math.round(box.width),
            shown: buttons.every((b) => b.getBoundingClientRect().bottom <= box.bottom),
            least: Math.min(...buttons.map((b) => b.getBoundingClientRect().height)),
          };
        });
        expect(fits).toMatchObject({ wide: true, tall: true, sideways: false, shown: true });
        expect(fits.room).toBeGreaterThan(250);
        // As wide as the screen gives it, with the chest beside the pack.
        if (screen !== 'desktop') expect(fits.width).toBe(SCREENS[screen].viewport.width - 16);
        if (SCREENS[screen].hasTouch) expect(fits.least).toBeGreaterThanOrEqual(44);
      },
      screen
    );

    onPage(
      'wears, stows, puts and takes from the card, without dragging',
      make(),
      async (page, game) => {
        await press(page, screen, thing('i3'));
        expect(await page.textContent('.loom-inv-card-name')).toBe('Mail Shirt');
        const body = carried.viewOf(game.world, game.save).slots.find((s) => s.id === 'body').name;
        expect(await page.textContent('.loom-inv-facts')).toMatch(
          new RegExp(`^Armour · ${body} · 20 `)
        );
        await press(page, screen, doing('Wear'));
        expect(await said(page, 'You put on the Mail Shirt.')).toBe(false);
        expect(await slotOf(page, 'i3')).toBe('body');
        expect(game.where('i3')).toBe('body');

        await press(page, screen, thing('i7'));
        await press(page, screen, doing('Put in the Pouch'));
        await said(page, 'You put the Sealed Letter in the Pouch.');
        expect(game.where('i7')).toBe('i5');

        // The open chest beside them, and back out of it.
        expect(await page.$$eval('#loom-inventory-near .loom-inv-thing', (a) => a.length)).toBe(1);
        await press(page, screen, thing('i2'));
        await press(page, screen, doing('Put in the chest'));
        await said(page, 'You put the Long Bow in');
        expect(game.where('i2')).toBeUndefined();
        const inChest = await page.$$eval('#loom-inventory-near .loom-inv-thing', (all) =>
          all.map((el) => el.getAttribute('aria-label'))
        );
        expect(inChest.sort()).toEqual(['Long Bow', 'Short Sword']);
        await press(page, screen, '#loom-inventory-near [aria-label="Long Bow"]');
        expect(await actions(page)).toEqual([expect.stringMatching(/^Take/)]);
        await press(page, screen, doing('Take'));
        await said(page, 'You take the Long Bow');
        expect(game.save.character.items.some((i) => i.itemId === 'bow')).toBe(true);
      },
      screen
    );
  });

  onPage('is worked by keys alone', make(), async (page, game) => {
    const focused = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        return el.getAttribute('data-item') || el.id || el.textContent.trim();
      });
    const tabTo = async (want) => {
      for (let n = 0; n < 40; n++) {
        if ((await focused()) === want) return;
        await page.keyboard.press('Tab');
      }
      throw new Error('never reached ' + want);
    };
    expect(await focused()).toBe('loom-inventory-close');
    // No key pressed here reaches the page's own shortcuts.
    await page.evaluate(() => {
      window.__keys = [];
      document.addEventListener('keydown', (event) => window.__keys.push(event.key));
    });
    await page.keyboard.press('e');
    // Along the tabs by the arrows, into the sack and back.
    await tabTo('loom-inventory-tab-pack');
    await page.keyboard.press('ArrowRight');
    expect(await inGrid(page)).toEqual(['i6']);
    await page.keyboard.press('ArrowLeft');
    await tabTo('i2');
    await page.keyboard.press('ArrowRight');
    expect(await focused()).toBe('i3');
    // Chosen, the first of its actions has the focus.
    await page.keyboard.press('Enter');
    expect(await focused()).toMatch(/^Wear/);
    await page.keyboard.press('Enter');
    await said(page, 'You put on the Mail Shirt.');
    expect(game.where('i3')).toBe('body');
    // The focus stays in the panel; Escape shuts it, back on its button.
    expect(
      await page.evaluate(() =>
        document.getElementById('loom-inventory').contains(document.activeElement)
      )
    ).toBe(true);
    await page.keyboard.press('Escape');
    expect(await page.locator('#loom-inventory').count()).toBe(0);
    expect(await focused()).toBe('loom-menu-inventory');
    expect(await page.evaluate(() => window.__keys)).toEqual([]);
  });

  onPage('says why a move is refused, and moves nothing', make(), async (page, game) => {
    // The server's Sack is smaller than the page was told: only it knows.
    game.world.items = { ...game.world.items, sack: { ...GEAR.sack, capacity: 5 } };
    let release;
    game.hold = new Promise((resolve) => (release = resolve));
    await page.click(thing('i3'));
    await page.click(doing('Put in the Sack'));
    // Under way, everything is where it was.
    expect(await page.getAttribute('#loom-inventory', 'aria-busy')).toBe('true');
    expect(await inGrid(page)).toEqual(['i2', 'i3', 'i4', 'i5', 'i7']);
    release();
    await page.waitForSelector('#loom-inventory-message.is-refused');
    const why = itemActions.resolve(game.world, game.save, {
      verb: 'item',
      act: 'stow',
      item: 'i3',
      to: 'i4',
    }).constraints[0];
    expect(await page.textContent('#loom-inventory-message')).toContain(why);
    expect(await inGrid(page)).toEqual(['i2', 'i3', 'i4', 'i5', 'i7']);
    expect(game.where('i3')).toBe('pack');

    // The call itself failing says so, too.
    game.hold = null;
    // What the page knows can't be done is said without asking.
    const asked = game.sent.length;
    await page.click(doing('Put in the Pouch'), { force: true }); // greyed out
    expect(await said(page, "It won't fit.")).toBe(true);
    expect(game.sent.length).toBe(asked);
    game.fails = 'no connection';
    await page.click(doing('Wear'));
    await said(page, 'no connection');
    expect(await slotOf(page, 'i3')).toBeNull();
    expect(game.where('i3')).toBe('pack');
  });

  onPage('drags between pack, slots, bags and the chest', make(), async (page, game) => {
    await page.dragAndDrop(thing('i3'), '[data-slot="body"]');
    await said(page, 'You put on the Mail Shirt.');
    expect(await slotOf(page, 'i3')).toBe('body');
    await page.dragAndDrop(thing('i3'), '#loom-inventory-grid');
    await said(page, 'You take off the Mail Shirt.');
    expect(game.where('i3')).toBe('pack');
    // Onto a bag's tab, and from the bag onto the pack's.
    await page.dragAndDrop(thing('i7'), '[data-tab="i4"]');
    await said(page, 'You put the Sealed Letter in the Sack.');
    expect(game.where('i7')).toBe('i4');
    await page.click('[data-tab="i4"]');
    await page.dragAndDrop(thing('i7'), '[data-tab="pack"]');
    await said(page, 'You take the Sealed Letter out of the Sack.');
    await page.click('[data-tab="pack"]');
    // For both hands, dropped on either.
    await page.dragAndDrop(thing('i2'), '[data-slot="off-hand"]');
    await said(page, 'You take the Long Bow in hand, and put away the Short Sword.');
    expect(await slotOf(page, 'i2')).toBe('main-hand');
    // The chest's, to the pack, and theirs into it.
    await page.dragAndDrop('#loom-inventory-near .loom-inv-thing', '#loom-inventory-grid');
    await said(page, 'You take the Short Sword from');
    // Emptied, the chest still shows, and takes things.
    await page.dragAndDrop(thing('i7'), '#loom-inventory-near .loom-inv-grid');
    await said(page, 'You put the Sealed Letter in');
    expect(game.where('i7')).toBeUndefined();

    // Where it doesn't go, it says so and nothing is sent.
    const sent = game.sent.length;
    await page.dragAndDrop(thing('i3'), '[data-slot="head"]');
    expect(await said(page, "Mail Shirt doesn't go there.")).toBe(true);
    await page.dragAndDrop(thing('i4'), '[data-tab="i5"]');
    expect(await said(page, "A bag won't go in another.")).toBe(true);
    expect(game.sent.length).toBe(sent);
    expect(game.where('i3')).toBe('pack');
  });

  onPage(
    'someone searched is beside the pack: taken from, never put in',
    make({ open: false, fallen: true }),
    async (page, game) => {
      expect(await page.textContent('#loom-inventory-near')).toContain('Odo');
      await page.dragAndDrop(thing('i7'), '#loom-inventory-near .loom-inv-grid');
      expect(await said(page, "You can't put things on Odo.")).toBe(true);
      expect(game.sent).toEqual([]);
      await page.click('#loom-inventory-near .loom-inv-thing');
      await page.click(doing('Take'));
      await said(page, 'You take the Signet Ring from Odo.');
      expect(game.save.character.items.some((i) => i.itemId === 'ring')).toBe(true);
    }
  );

  onPage('a theft that is answered shuts the panel for the story', make(), async (page, game) => {
    game.law = true;
    await page.click('#loom-inventory-near .loom-inv-thing');
    await page.click(doing('Take'));
    await page.waitForSelector('#loom-inventory', { state: 'detached' });
    const journal = await page.evaluate(() => window.__journal);
    expect(journal[journal.length - 1].text).toContain('the guard calls');
  });

  onPage(
    'in town, leaving something for good asks again',
    make({ town: true }),
    async (page, game) => {
      expect(await page.locator('#loom-inventory-near').count()).toBe(0);
      await page.click(thing('i7'));
      expect(await actions(page)).toEqual(
        expect.arrayContaining([expect.stringMatching(/^Read/), expect.stringMatching(/^Leave/)])
      );
      await page.click(doing('Leave'));
      expect(game.sent).toEqual([]);
      await page.click('#loom-inventory-card .is-sure');
      await said(page, 'You leave the Sealed Letter behind.');
      expect(game.where('i7')).toBeUndefined();
      expect(await page.locator('#loom-inventory-card').count()).toBe(0);
    }
  );
});

const D20 = BUILT_IN['d20-fantasy'];

onPage(
  "the slots are the system's own, however many",
  () =>
    gameOf(
      {
        ...D20,
        modules: {
          ...D20.modules,
          items: {
            slots: [
              { id: 'implant', name: 'Implant', count: 3 },
              { id: 'grip', name: 'Grip', hand: true },
            ],
          },
        },
      },
      { items: [{ id: 'i1', itemId: 'chip', qty: 1, where: 'pack' }], more: { chip: CHIP } }
    ),
  async (page, game) => {
    const names = await page.$$eval('.loom-inv-slot', (all) =>
      all.map((el) => el.getAttribute('data-slot'))
    );
    expect(names).toEqual(['implant', 'implant', 'implant', 'grip']);
    await page.click(thing('i1'));
    await page.click('#loom-inventory-card .loom-inv-action');
    await page.waitForSelector('[data-slot="implant"] .loom-inv-thing');
    expect(game.where('i1')).toBe('implant');
  }
);
const CHIP = {
  id: 'chip',
  name: 'Chip',
  kind: 'cyberware',
  description: 'Hums.',
  value: 40,
  weight: 0,
  stackable: false,
  slot: 'implant',
};

onPage(
  'with no slots there is the pack alone',
  () => gameOf({ ...D20, modules: { ...D20.modules, items: false } }, { items: [THINGS[1]] }),
  async (page) => {
    expect(await page.locator('#loom-inventory-slots').count()).toBe(0);
    expect(await inGrid(page)).toEqual(['i2']);
  }
);

onPage(
  'each kind has an icon, an item with a picture its picture',
  () =>
    gameOf(D20, {
      items: [
        { id: 'i1', itemId: 'key', qty: 1, where: 'pack' },
        { id: 'i2', itemId: 'chip', qty: 1, where: 'pack' },
      ],
      more: { chip: CHIP },
    }),
  async (page) => {
    const icons = await page.evaluate(() => Loom.inventory.ICONS);
    expect(Object.keys(icons).sort()).toEqual(KINDS.map((k) => k.id).sort());
    expect(new Set(Object.values(icons)).size).toBe(KINDS.length);
    // Its picture, or the icon while there is none to be had.
    await page.waitForSelector(thing('i1') + ' svg');
    expect(await page.getAttribute(thing('i1') + ' path', 'd')).toBe(icons.key);
    const picture = await page.evaluate(async () => {
      const key = window.Loom.store.get().map.carrying.items[0];
      const link = '/fixtures/tokens/chief.png';
      const carrying = { ...window.Loom.store.get().map.carrying };
      carrying.items = [{ ...key, image: { link } }, ...carrying.items.slice(1)];
      window.Loom.store.set({ map: { ...window.Loom.store.get().map, carrying } });
      return link;
    });
    expect(await page.getAttribute(thing('i1') + ' img', 'src')).toBe(picture);
    expect(await page.getAttribute(thing('i2') + ' path', 'd')).toBe(icons.other);
    await page.click(thing('i2'));
    expect(await page.textContent('.loom-inv-facts')).toBe('Cyberware · Worth 40');
    expect(await page.textContent('.loom-inv-about')).toBe('Hums.');
  }
);

// ── Money (L-764; planning/currency.md §4.6) ────────────────────────────

const coin = (id, name, value) => ({
  id,
  name,
  kind: 'coin',
  description: '',
  value,
  weight: 0,
  stackable: true,
});
const MONEY = {
  more: {
    copper: coin('copper', 'Copper piece', 1),
    penny: coin('penny', 'Silver penny', 10),
    crown: coin('crown', 'Gold crown', 200),
    shield: { ...GEAR.shield, value: 32 },
    chip: { ...CHIP, slot: undefined, value: 0 },
  },
  currency: {
    denominations: [
      { itemId: 'crown', name: 'gold crown', plural: 'gold crowns' },
      { itemId: 'penny', name: 'silver penny', plural: 'silver pennies' },
      { itemId: 'copper', name: 'copper', plural: 'coppers' },
    ],
    starting: 0,
  },
  items: [
    { id: 'i1', itemId: 'crown', qty: 2, where: 'pack' },
    { id: 'i2', itemId: 'pouch', qty: 1, where: 'pack' },
    { id: 'i3', itemId: 'penny', qty: 3, where: 'i2' },
    { id: 'i4', itemId: 'copper', qty: 4, where: 'i2' },
    { id: 'i5', itemId: 'shield', qty: 1, where: 'pack' },
    { id: 'i6', itemId: 'chip', qty: 1, where: 'pack' },
  ],
};

describe.each(SYSTEMS)('money in the panel under %s', (id) => {
  const rich = () => gameOf(BUILT_IN[id], MONEY);
  const purseOf = (page) => page.textContent('#loom-inventory-purse');
  const facts = (page) => page.textContent('.loom-inv-facts');

  describe.each(Object.keys(SCREENS))('on a %s', (screen) => {
    onPage(
      'the total is above the pack, bags counted, and a thing’s worth is in coins',
      rich,
      async (page) => {
        expect(await purseOf(page)).toBe('Money: 2 gold crowns, 3 silver pennies, 4 coppers');
        const laid = await page.evaluate(() => {
          const box = (s) => document.querySelector(s).getBoundingClientRect();
          const purse = box('#loom-inventory-purse');
          const body = document.querySelector('.loom-inv-body');
          return {
            above: purse.bottom <= box('#loom-inventory-grid').top,
            within: purse.right <= box('.loom-inv-body').right,
            sideways: body.scrollWidth > body.clientWidth,
          };
        });
        expect(laid).toEqual({ above: true, within: true, sideways: false });
        await press(page, screen, thing('i5'));
        expect(await facts(page)).toMatch(/ · Worth 3 silver pennies, 2 coppers$/);
        // A coin in the next smaller, and nothing for what is worth nothing.
        await press(page, screen, thing('i1'));
        expect(await facts(page)).toBe('Coin · Worth 20 silver pennies each');
        await press(page, screen, thing('i6'));
        expect(await facts(page)).not.toContain('Worth');
      },
      screen
    );
  });

  onPage('the total is right after a payment, and when coins are left', rich, async (page) => {
    await page.evaluate(() => Loom.play.submitTurn('35'));
    await page.waitForFunction(() =>
      document.getElementById('loom-inventory-purse').textContent.includes('1 gold crown,')
    );
    // 434 less 35.
    expect(await purseOf(page)).toBe('Money: 1 gold crown, 19 silver pennies, 9 coppers');
    // By the keyboard: the crowns, their card, and left where they stand.
    await page.focus(thing('i1'));
    await page.keyboard.press('Enter');
    const labels = await actions(page);
    const drop = labels.findIndex((l) => /^Drop/.test(l));
    expect(drop).toBeGreaterThanOrEqual(0);
    await page.focus(`#loom-inventory-card .loom-inv-action:nth-child(${drop + 1})`);
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => !document.getElementById('loom-inventory-purse').textContent.includes('crown')
    );
  });

  onPage(
    'an empty purse says so, and a world with no currency shows none',
    () => gameOf(BUILT_IN[id], { ...MONEY, items: MONEY.items.slice(4) }),
    async (page, game) => {
      expect(await purseOf(page)).toBe('Money: 0 coppers');
      delete game.world.currency;
      await page.evaluate(() => Loom.map.load());
      await page.waitForFunction(() => !document.getElementById('loom-inventory-purse'));
    }
  );
});

onPage(
  'a letter is read over the panel, and Escape shuts only the letter',
  () => gameOf(D20),
  async (page, game) => {
    await page.click(thing('i7'));
    await page.click(doing('Read'));
    expect(await page.textContent('.loom-reader-text')).toBe('Meet me at the mill.');
    const over = await page.evaluate(() => {
      const box = document.querySelector('.loom-reader-close').getBoundingClientRect();
      const top = document.elementFromPoint(box.x + 5, box.y + 5);
      return Boolean(top.closest('#loom-reader'));
    });
    expect(over).toBe(true);
    await page.keyboard.press('Escape');
    expect(await page.locator('#loom-reader').count()).toBe(0);
    expect(await page.locator('#loom-inventory').count()).toBe(1);
    expect(game.sent).toEqual([]);
  }
);

onPage(
  'over the limit it says what that costs, and full that no more can be carried',
  () => gameOf(D20, { items: [{ id: 'i1', itemId: 'mail', qty: 1, where: 'pack' }] }),
  async (page, game) => {
    const { limit } = carried.viewOf(game.world, game.save);
    const load = async (weight) => {
      game.world.items = { ...game.world.items, mail: { ...GEAR.mail, weight } };
      await page.evaluate(() => Loom.map.load());
      return page.textContent('#loom-inventory-weight');
    };
    expect(await load(limit + 1)).toContain('moving costs double');
    expect(await load(limit * 2)).toContain("can't carry any more");
  }
);

// Gear that counts (L-777): its numbers on the card, a consumable used from it,
// and what is worn on the Character panel.
describe.each(SYSTEMS)('gear on the page under %s', (id) => {
  const system = BUILT_IN[id];
  const G = weapons.GEAR[id];
  const make = () =>
    gameOf(system, {
      items: weapons.carry(id, { melee: 'pack', armour: 'pack', potion: ['pack', 2] }),
      more: weapons.catalogOf(id),
    });

  onPage(
    'a potion says what it does, is used, and then would do nothing',
    make,
    async (page, game) => {
      const { health } = game.save.character.sheet.resources;
      const full = health.current;
      await page.click(thing('i3'));
      expect(await page.textContent('.loom-inv-numbers')).toMatch(/^Restores \d+–\d+ /);
      expect(await page.isDisabled(doing('Use'))).toBe(true);
      game.save.character.sheet.resources.health = { ...health, current: full - 1 };
      await page.evaluate(() => Loom.map.load());
      await page.click(doing('Use'));
      await said(page, `You use the ${G.potion.name}.`);
      expect(game.save.character.sheet.resources.health.current).toBe(full);
      expect(game.save.character.items.find((i) => i.id === 'i3').qty).toBe(1);
      expect(game.sent).toEqual([{ verb: 'item', act: 'use', item: 'i3' }]);
    }
  );

  onPage('what is wielded and worn is on the Character panel', make, async (page) => {
    const panel = async () => {
      await page.click('#loom-inventory-close');
      await page.click('#loom-menu-character');
      const text = await page.textContent('#loom-character');
      await page.click('#loom-character .loom-rules-close');
      await page.click('#loom-menu-inventory');
      return text;
    };
    expect(await panel()).not.toContain('From what you wear');
    await page.click(thing('i1'));
    await page.click(doing('Wield'));
    await said(page, `You take the ${G.melee.name} in hand.`);
    await page.click(thing('i2'));
    await page.click(doing('Wear'));
    await said(page, `You put on the ${G.armour.name}.`);
    const text = await panel();
    expect(text).toContain('From what you wear');
    expect(text).toContain(
      `${G.armour.name} · ${id === 'd20-fantasy' ? 'Armour +4' : 'Defence +1'}`
    );
    expect(text).toContain(`${G.melee.name} · reach 1`);
  });
});

// Everything out of an open chest at a press (L-778).
describe.each(SYSTEMS)('taking everything under %s', (id) => {
  const system = BUILT_IN[id];
  const HELD = ['bow', 'shield', 'hood', 'sack', 'sword', 'pouch', 'ring'];
  const all = '#loom-inventory-near .loom-inv-all';
  const make = () => {
    const game = gameOf(system, { items: [] });
    game.save.mapItems = {
      bm_vault: { held: { chest: HELD.map((itemId, i) => ({ id: 'left:' + i, itemId, qty: 1 })) } },
    };
    return game;
  };

  onPage(
    'an open chest emptied for five AP, and no button for what is left',
    make,
    async (page, game) => {
      expect(await page.textContent(all)).toMatch(/Take everything\s*5 AP/);
      expect((await page.$eval(all, (el) => el.getBoundingClientRect().height)) >= 40).toBe(true);
      await page.tap(all);
      await said(page, 'You take the Long Bow, the Shield');
      expect(game.sent).toEqual([
        {
          verb: 'item',
          act: 'take-all',
          things: HELD.map((_, i) => ({ item: 'left:' + i, from: 'object:chest' })),
        },
      ]);
      expect(game.save.character.items.map((i) => i.itemId)).toEqual(HELD);
      expect(game.save.turn.ap).toBe(15);
      await page.waitForSelector(all, { state: 'detached' });
    },
    'phone'
  );
});

// The rests on the Character panel (L-778; combat DF5).
describe.each(SYSTEMS)('resting from the Character panel under %s', (id) => {
  const system = BUILT_IN[id];
  const make = () => gameOf(system);
  const toCharacter = async (page) => {
    if (await page.$('#loom-inventory')) await page.click('#loom-inventory-close');
    await page.click('#loom-menu-character');
    await page.waitForSelector('#loom-character-rests');
  };

  describe.each(Object.keys(SCREENS))('on a %s', (screen) => {
    onPage(
      'a long rest at a press: the panel shuts, health is back, and not twice in a day',
      make,
      async (page, game) => {
        const { health } = game.save.character.sheet.resources;
        const full = health.current;
        game.save.character.sheet.resources.health = { ...health, current: 1 };
        await toCharacter(page);
        expect(await page.textContent('#loom-character-rest-short-says')).toContain('1 hour · ');
        expect(await page.textContent('#loom-character-rest-long-says')).toContain(
          '8 hours · all '
        );
        const fits = await page.$eval('#loom-character .loom-rules-body', (el) => ({
          sideways: el.scrollWidth > el.clientWidth,
          tall: Math.min(
            ...[...el.querySelectorAll('.loom-character-rests button')].map(
              (b) => b.getBoundingClientRect().height
            )
          ),
        }));
        expect(fits.sideways).toBe(false);
        if (SCREENS[screen].hasTouch) expect(fits.tall).toBeGreaterThanOrEqual(40);

        await press(page, screen, '#loom-character-rest-long');
        await page.waitForFunction(() => window.__journal.length === 1);
        expect(await page.$('#loom-character')).toBeNull();
        expect(game.sent).toEqual([{ verb: 'rest', rest: 'long' }]);
        const [entry] = await page.evaluate(() => window.__journal);
        expect(entry.label).toBe('take a long rest');
        expect(entry.text).toContain('You rest for 8 hours.');
        expect(game.save.character.sheet.resources.health.current).toBe(full);

        await page.waitForFunction(() => Loom.store.get().map.rests[1].from);
        await toCharacter(page);
        expect(await page.isDisabled('#loom-character-rest-long')).toBe(true);
        expect(await page.textContent('#loom-character-rest-long-says')).toContain(
          "You've had one today. Again from "
        );
        expect(await page.isDisabled('#loom-character-rest-short')).toBe(false);
      },
      screen
    );
  });

  onPage('without a bed where one is needed, it says who has rooms', make, async (page) => {
    const say = (long) =>
      page.evaluate((more) => {
        const { map } = Loom.store.get();
        const rests = [map.rests[0], Object.assign({}, map.rests[1], more)];
        Loom.store.set({ map: Object.assign({}, map, { rests }) });
      }, long);
    await toCharacter(page);
    const no = 'You need a bed to rest long in Millbrook. Big Rennick has a room for 5 coppers.';
    await say({ no });
    await page.waitForSelector('#loom-character-rest-long:disabled');
    expect(await page.textContent('#loom-character-rest-long-says')).toContain(no);
    expect(await page.isDisabled('#loom-character-rest-short')).toBe(false);
    await say({ no: undefined, bed: 'The Drowned Rat', until: 'morning' });
    await page.waitForSelector('#loom-character-rest-long:enabled');
    expect(await page.textContent('#loom-character-rest-long-says')).toMatch(
      /^\s*until morning · .* · in The Drowned Rat\s*$/
    );
  });

  onPage('none in a fight, and none once the story has ended', make, async (page) => {
    await toCharacter(page);
    const set = (patch) =>
      page.evaluate((p) => {
        Loom.store.set({ map: Object.assign({}, Loom.store.get().map, p) });
      }, patch);
    await set({ fight: { round: 1, order: [] } });
    await page.waitForSelector('#loom-character-rest-short:disabled');
    expect(await page.isDisabled('#loom-character-rest-long')).toBe(true);
    expect(await page.textContent('#loom-character-rests')).toContain(
      "You can't rest in the middle of a fight."
    );
    await set({ fight: null, ended: { how: 'died' } });
    await page.waitForSelector('#loom-character-rests', { state: 'detached' });
  });
});
