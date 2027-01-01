'use strict';

/**
 * The trade window (public/apps/loom/js/trade.js; planning/businesses.md §4.4,
 * BU8; L-783 / #1151) in headless Chrome, on a desktop, an iPad and a phone, on
 * the real store, click actions, turn and Inventory panel (fixtures/inventory/),
 * its Cloud Functions answered here by the server's own rules
 * (functions/loom-turn/trading.js, map-view.js), no Firestore:
 *
 *   - it opens from Trade in a trader's menu, greyed out from too far off, in a
 *     fight, or shut, with when they open;
 *   - their goods and the player's things, each with its price, are chosen by a
 *     press or a tap, by typing how many, and by keys alone; on a phone the two
 *     sides are tabs;
 *   - the total, in coins, and the weight after follow what is chosen, and why a
 *     deal can't be done is on its button before it is asked;
 *   - done, the window shuts; a changed price is shown for a new yes, and
 *     nothing has moved; without change in the till the nearest sum is offered;
 *   - haggled with, once, every price comes down with the old one struck through
 *     and the window stays open (L-784);
 *   - what they do for money is under their goods and in their menu, paid for by a
 *     press of its own; a room paid for is slept in from either (L-785);
 *   - nothing overflows, and on a touch screen everything is big enough.
 *
 * It needs Playwright and its Chromium; where the browser is missing the suite
 * is skipped, with a note.
 *
 * Run: cd tests && npx jest loom-trade-page --verbose
 */

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const currency = require('../functions/loom-canon/currency');
const clock = require('../functions/loom-canon/clock');
const { battleView, turnView } = require('../functions/loom-turn/map-view');
const { evaluate } = require('../functions/loom-turn/adjudicate');
const trading = require('../functions/loom-turn/trading');
const services = require('../functions/loom-turn/services');
const { carried } = require('../functions/loom-modules/items');
const { applyStateMutations } = require('../functions/loom-models');
const { gridMap } = require('./helpers/grid');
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
const clone = (value) => JSON.parse(JSON.stringify(value));

const item = (id, name, kind, value, more = {}) => ({
  id,
  name,
  kind,
  description: '',
  value,
  weight: 0,
  stackable: true,
  ...more,
});
const ITEMS = {
  copper: item('copper', 'Copper', 'coin', 1),
  penny: item('penny', 'Silver penny', 'coin', 10),
  sword: item('sword', 'Short Sword', 'weapon', 60, {
    stackable: false,
    weight: 3,
    slot: 'main-hand',
    description: 'Plain and well kept.',
  }),
  anvil: item('anvil', 'Anvil', 'tool', 20, { stackable: false, weight: 90 }),
  arrow: item('arrow', 'Arrow', 'weapon', 2, { weight: 0.1 }),
  rope: item('rope', 'Rope', 'tool', 5, { weight: 5 }),
  pebble: item('pebble', 'Pebble', 'other', 0),
};
const THINGS = [
  { itemId: 'penny', qty: 8 },
  { itemId: 'sword', where: 'main-hand' },
  { itemId: 'arrow', qty: 20 },
  { itemId: 'pebble' },
];

/** The game behind the page: Mag at the gate, two squares off, changed by the server's rules. */
function gameOf({
  things = THINGS,
  shop = {},
  at = 12,
  cell = { x: 3, y: 2 },
  id = 'd20-fantasy',
} = {}) {
  const system = BUILT_IN[id];
  const world = {
    system,
    carry: { unit: 'lb', limit: 40 },
    items: ITEMS,
    currency: {
      denominations: [
        { itemId: 'penny', name: 'silver penny', plural: 'silver pennies' },
        { itemId: 'copper', name: 'copper', plural: 'coppers' },
      ],
    },
    battleMaps: {
      bm: gridMap({
        id: 'bm',
        name: 'The gate',
        width: 14,
        height: 5,
        entries: [{ id: 'in', x: 0, y: 0 }],
        exits: [],
        features: [],
        figures: [],
      }),
    },
    locations: {
      fort: {
        id: 'fort',
        name: 'The fort',
        geo: { kind: 'settlement', x: 10, y: 10, links: { isle: 'sea' } },
        connections: ['isle'],
        battleMap: { mapId: 'bm' },
      },
      isle: {
        id: 'isle',
        name: 'The Isle',
        geo: { kind: 'settlement', x: 10, y: 20, links: { fort: 'sea' } },
        connections: ['fort'],
      },
    },
    places: {},
    factions: {},
    regions: {},
    lore: {},
    characters: {
      mag: {
        id: 'mag',
        name: 'Mag Arden',
        locationId: 'fort',
        cell: { x: 5, y: 2 },
        business: {
          kind: 'smithy',
          name: 'The Gate Forge',
          stock: [
            { itemId: 'sword', qty: 2, restock: 'weekly' },
            { itemId: 'rope', qty: 10, restock: 'weekly' },
            { itemId: 'anvil', qty: 1, restock: 'weekly' },
          ],
          till: 100,
          services: [],
          ...shop,
        },
      },
    },
  };
  const save = {
    location: 'fort',
    mapId: 'bm',
    cell,
    time: at * clock.HOUR,
    turn: { n: 1, ap: 0, kept: 0, plan: null },
    character: {
      name: 'Tam',
      sheet: sheets.defaultSheet(system),
      items: things.map((e, i) => ({ id: `i${i + 1}`, qty: 1, where: 'pack', ...e })),
    },
  };
  const game = { world, save, sent: [], dice: () => 1 };
  game.call = async (name, data) => {
    if (name === 'loomGetMap') {
      return clone({
        battleMap: battleView(world, save, null),
        town: null,
        turn: turnView(save, world),
        carrying: carried.viewOf(world, save),
        character: sheets.characterView(system, save.character, 0, { world }),
        fight: save.fight || null,
      });
    }
    game.sent.push(data.action);
    if (game.before) game.before();
    game.before = null;
    const {
      verb,
      with: who,
      ...params
    } = trading.read(data.action) ||
      services.read(data.action) || { verb: data.action.verb, rest: data.action.rest };
    const r = evaluate(
      { verb, targets: who ? [who] : [], params: { ...(who ? { with: who } : {}), ...params } },
      {},
      save,
      game.dice,
      world
    );
    const narration = r.constraints.join(' ');
    if (r.outcome === 'blocked') return { narration, refused: true, trade: r.trade };
    applyStateMutations(save, r.mutations);
    return { narration, itemLines: (r.trade || {}).lines, trade: r.trade, roll: r.roll };
  };
  game.has = (itemId) =>
    save.character.items.reduce((n, e) => n + (e.itemId === itemId ? e.qty : 0), 0);
  game.money = () => currency.amountOf(world, save.character.items);
  return game;
}

// Mag's menu entry, as a click on her would list it.
const entry = (page) =>
  page.evaluate(() => {
    const { battleMap } = Loom.store.get().map;
    const person = battleMap.people.find((p) => p.id === 'mag');
    const thing = {
      kind: 'person',
      person,
      cell: { x: person.x, y: person.y },
      here: battleMap.here,
      about: { title: person.name, go: 'Go to ' + person.name },
      preview: { none: true },
      bands: {},
    };
    const ctx = Object.assign({}, Loom.map.actionCtx(), { fight: window.__fight || null });
    const found = Loom.actions.entries(ctx, thing).find((e) => e.id === 'battle.trade');
    window.__trade = found && (() => Loom.actions.perform(ctx, found.build()));
    return found ? { label: found.label, note: found.note, disabled: found.disabled } : null;
  });

async function loaded(game, screen = 'desktop') {
  const context = await browser.newContext(SCREENS[screen]);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.errors = [];
  page.on('pageerror', (err) => page.errors.push(err.message));
  await page.exposeFunction('__call', game.call);
  await page.goto(`${origin}/fixtures/inventory/index.html`);
  await page.evaluate(async () => {
    Loom.inventory.mount();
    Loom.trade.mount();
    await Loom.map.load();
  });
  return page;
}

const onPage = (name, make, fn, { screen, open = true } = {}) =>
  test(name, async () => {
    if (!browser) {
      console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
      return;
    }
    const game = make();
    const page = await loaded(game, screen);
    try {
      if (open) {
        expect(await entry(page)).toMatchObject({ disabled: false });
        await page.evaluate(() => window.__trade());
        await page.waitForSelector('#loom-trade');
      }
      await fn(page, game);
      expect(page.errors).toEqual([]);
    } finally {
      await page.context().close();
    }
  });

const press = (page, screen, selector) =>
  SCREENS[screen].hasTouch ? page.tap(selector) : page.click(selector);
const row = (side, id) => `#loom-trade-${side} [data-row="${id}"]`;
const text = (page, selector) =>
  page.$eval(selector, (el) => el.textContent.replace(/\s+/g, ' ').trim());
const shut = (page) => page.waitForSelector('#loom-trade', { state: 'detached' });
const journal = (page) => page.evaluate(() => window.__journal);

describe.each(Object.keys(SCREENS))('on a %s', (screen) => {
  const isPhone = screen === 'phone';

  onPage(
    'their goods and yours, priced, and everything fits',
    () => gameOf(),
    async (page) => {
      expect(await text(page, '#loom-trade-title')).toBe('The Gate Forge');
      expect(await text(page, `${row('buy', 'sword')} .loom-trade-price`)).toBe(
        '6 silver pennies each'
      );
      expect(await page.isVisible('#loom-trade-sell')).toBe(!isPhone);
      await press(page, screen, `${row('buy', 'sword')} .loom-trade-more`);
      if (isPhone) await press(page, screen, '[data-side="sell"]');
      // Money isn't for sale; what is worth nothing, they won't buy.
      const mine = await page.$$eval('#loom-trade-sell .loom-trade-row', (all) =>
        all.map((el) =>
          el.querySelector('.loom-trade-name').textContent.replace(/\s+/g, ' ').trim()
        )
      );
      expect(mine).toEqual([
        'Short Sword (in hand) 3 silver pennies',
        'Arrow × 20 1 copper each',
        "Pebble They won't buy this.",
      ]);
      expect(await page.$(`${row('sell', 'i4')} .loom-trade-step`)).toBeNull();
      const fits = await page.evaluate(() => {
        const box = document.getElementById('loom-trade').getBoundingClientRect();
        const body = document.querySelector('.loom-trade-body');
        const shown = (el) => el.offsetParent !== null;
        const all = [...document.querySelectorAll('#loom-trade button, #loom-trade input')];
        const button = document.getElementById('loom-trade-do').getBoundingClientRect();
        return {
          inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0,
          tall: box.bottom <= innerHeight,
          sideways: body.scrollWidth > body.clientWidth,
          button: button.bottom <= box.bottom && button.right <= box.right,
          room: body.clientHeight,
          least: Math.min(
            ...all
              .filter((el) => shown(el) && el.id !== 'loom-trade-close')
              .map((el) => Math.round(el.getBoundingClientRect().height))
          ),
        };
      });
      expect(fits).toMatchObject({ inside: true, tall: true, sideways: false, button: true });
      expect(fits.room).toBeGreaterThan(250);
      if (SCREENS[screen].hasTouch) expect(fits.least).toBeGreaterThanOrEqual(44);
      if (process.env.TRADE_SHOTS) {
        if (isPhone) await press(page, screen, '[data-side="buy"]');
        await press(page, screen, `${row('buy', 'sword')} .loom-trade-what`);
        await page.screenshot({ path: `${process.env.TRADE_SHOTS}/${screen}.png` });
      }
    },
    { screen }
  );

  onPage(
    'bought and sold in one deal, by presses; the window shuts for the story',
    () => gameOf(),
    async (page, game) => {
      expect(await text(page, '#loom-trade-do')).toBe('Buy Choose what to buy or sell.');
      await press(page, screen, `${row('buy', 'sword')} .loom-trade-more`);
      expect(await text(page, '#loom-trade-total')).toBe('You pay 6 silver pennies');
      if (isPhone) await press(page, screen, '[data-side="sell"]');
      await page.fill(`${row('sell', 'i3')} input`, '99');
      await page.press(`${row('sell', 'i3')} input`, 'Tab');
      // No more than there are.
      expect(await page.inputValue(`${row('sell', 'i3')} input`)).toBe('20');
      expect(await text(page, '#loom-trade-selling')).toBe('Selling: Arrow × 20');
      expect(await text(page, '#loom-trade-total')).toBe('You pay 4 silver pennies');
      expect(await text(page, '#loom-trade-weight')).toBe('Carrying 6 of 40 lb after');
      expect(await text(page, '#loom-trade-do')).toBe('Buy and sell');
      await press(page, screen, '#loom-trade-do');
      await shut(page);
      expect(game.sent).toEqual([
        {
          verb: 'trade',
          with: 'mag',
          buy: [{ item: 'sword', qty: 1 }],
          sell: [{ entry: 'i3', qty: 20 }],
          total: 40,
        },
      ]);
      expect([game.has('sword'), game.has('arrow'), game.money()]).toEqual([2, 0, 40]);
      expect((await journal(page)).pop().text).toMatch(/^You sell Arrow × 20 and buy/);
    },
    { screen }
  );
});

describe.each(Object.keys(BUILT_IN))('under %s', (id) => {
  onPage(
    'by keys alone, Escape shuts it, and the map hears none of it',
    () => gameOf({ id }),
    async (page, game) => {
      await page.evaluate(() => {
        window.__heard = [];
        document.addEventListener('keydown', (e) => window.__heard.push(e.key));
      });
      expect(await page.evaluate(() => document.activeElement.id)).toBe('loom-trade-close');
      // Past the first thing, to one more of it.
      const focused = () => page.evaluate(() => document.activeElement.getAttribute('aria-label'));
      for (let i = 0; i < 10 && (await focused()) !== 'One more Short Sword'; i++) {
        await page.keyboard.press('Tab');
      }
      await page.keyboard.press('Enter');
      expect(await text(page, '#loom-trade-buying')).toBe('Buying: Short Sword');
      await page.focus('#loom-trade-do');
      await page.keyboard.press('Enter');
      await shut(page);
      expect(game.has('sword')).toBe(2);
      await entry(page);
      await page.evaluate(() => window.__trade());
      await page.waitForSelector('#loom-trade');
      // Nothing is left chosen from the last time.
      expect(await text(page, '#loom-trade-total')).toBe('Nothing chosen yet.');
      await page.keyboard.press('Escape');
      await shut(page);
      expect(await page.evaluate(() => window.__heard)).toEqual([]);
    }
  );
});

describe('what can’t be done is said, and nothing moves', () => {
  onPage(
    'on the button, before it is asked: short of money, their till, the weight',
    () => gameOf({ shop: { till: 25 } }),
    async (page, game) => {
      const no = () => text(page, '#loom-trade-do .loom-inv-note');
      const more = (side, id) => page.click(`${row(side, id)} .loom-trade-more`);
      const less = (side, id) => page.click(`${row(side, id)} .loom-trade-less`);
      await more('buy', 'sword');
      await more('buy', 'sword');
      expect(await no()).toBe('You are 4 silver pennies short.');
      await less('buy', 'sword');
      await less('buy', 'sword');
      await more('sell', 'i2');
      expect(await no()).toBe('They have only 2 silver pennies, 5 coppers to pay with.');
      await less('sell', 'i2');
      await more('buy', 'anvil');
      expect(await no()).toBe("You can't carry that much.");
      // Pressed all the same, it says so and asks nothing.
      await page.click('#loom-trade-do', { force: true });
      expect(await text(page, '#loom-trade-message')).toBe("You can't carry that much.");
      expect(game.sent).toEqual([]);
    }
  );

  onPage(
    'a price that has changed is shown for a new yes, then taken',
    () => gameOf(),
    async (page, game) => {
      await page.click(`${row('buy', 'sword')} .loom-trade-more`);
      game.before = () => {
        game.world.characters.mag.business.markup = 0.5;
      };
      await page.click('#loom-trade-do');
      await page.waitForFunction(() =>
        document.getElementById('loom-trade-total').textContent.includes('3 silver')
      );
      expect(await text(page, '#loom-trade-message')).toBe(
        'The price has changed. It comes to 3 silver pennies now.'
      );
      expect([game.has('sword'), game.money()]).toEqual([1, 80]);
      await page.click('#loom-trade-do');
      await shut(page);
      expect([game.has('sword'), game.money()]).toEqual([2, 50]);
    }
  );

  onPage(
    'without change in the till the nearest sum is offered on the button',
    () => gameOf({ shop: { till: 2 }, things: [{ itemId: 'penny', qty: 2 }] }),
    async (page, game) => {
      await page.click(`${row('buy', 'rope')} .loom-trade-more`);
      await page.click('#loom-trade-do');
      await page.waitForFunction(() =>
        document.getElementById('loom-trade-do').textContent.includes('Pay 8 coppers')
      );
      expect(await text(page, '#loom-trade-message')).toMatch(/hasn't the change for 5 coppers/);
      expect(game.money()).toBe(20);
      // Choosing something else takes the offer away.
      await page.click(`${row('buy', 'rope')} .loom-trade-more`);
      expect(await text(page, '#loom-trade-do')).toBe('Buy');
      await page.click(`${row('buy', 'rope')} .loom-trade-less`);
      await page.click('#loom-trade-do');
      await page.waitForFunction(() =>
        document.getElementById('loom-trade-do').textContent.includes('Pay 8 coppers')
      );
      await page.click('#loom-trade-do');
      await shut(page);
      expect(game.sent.pop()).toMatchObject({ total: 5, pay: 8 });
      expect([game.has('rope'), game.money()]).toEqual([1, 12]);
    }
  );
});

describe.each(Object.keys(SCREENS))('haggling on a %s', (screen) => {
  onPage(
    'won, every price comes down, the old one struck through, and it buys at that',
    () => {
      const game = gameOf();
      game.dice = (sides) => sides;
      return game;
    },
    async (page, game) => {
      expect(await text(page, '#loom-trade-haggle')).toBe('Haggle Roll Persuasion, once a day');
      if (SCREENS[screen].hasTouch) {
        const { height } = await (await page.$('#loom-trade-haggle')).boundingBox();
        expect(height).toBeGreaterThanOrEqual(44);
      }
      // What was chosen stays chosen, at the new price.
      await press(page, screen, `${row('buy', 'sword')} .loom-trade-more`);
      await press(page, screen, '#loom-trade-haggle');
      await page.waitForSelector('#loom-trade-haggled');
      expect(await text(page, '#loom-trade-haggled')).toBe(
        'Haggled: 20% off what they sell until midnight.'
      );
      expect(await page.$('#loom-trade-haggle')).toBeNull();
      expect(await text(page, '#loom-trade-message')).toBe(
        'Mag Arden takes 20% off everything they sell you until midnight.'
      );
      expect(await page.$('#loom-trade-message.is-refused')).toBeNull();
      expect(await text(page, `${row('buy', 'sword')} .loom-trade-price`)).toBe(
        'was 6 silver pennies 4 silver pennies, 8 coppers each'
      );
      expect(await text(page, '#loom-trade-total')).toBe('You pay 4 silver pennies, 8 coppers');
      if (process.env.TRADE_SHOTS) {
        await page.screenshot({ path: `${process.env.TRADE_SHOTS}/haggled-${screen}.png` });
      }
      await press(page, screen, '#loom-trade-do');
      await shut(page);
      expect(game.sent.map((a) => a.verb)).toEqual(['haggle', 'trade']);
      expect(game.money()).toBe(32);
    },
    { screen }
  );
});

describe('haggling', () => {
  onPage(
    'lost, the prices stand and there is no second try',
    () => gameOf(),
    async (page) => {
      await page.click('#loom-trade-haggle');
      await page.waitForSelector('#loom-trade-haggled');
      expect(await text(page, '#loom-trade-haggled')).toBe(
        'Haggled today: their prices stand until midnight.'
      );
      expect(await text(page, '#loom-trade-message')).toMatch(/won't bring the prices down today/);
      expect(await page.$('#loom-trade s')).toBeNull();
      expect(await page.$('#loom-trade-haggle')).toBeNull();
    }
  );
});

const SERVICES = [
  { id: 'room', kind: 'room', label: 'A bed in the loft', price: 12 },
  { id: 'physic', kind: 'healing', label: 'Healing', price: 20, use: { restore: { health: '3' } } },
  { id: 'edge', kind: 'job', label: 'Sharpen a blade', price: 1, rule: 'It gleams.' },
];
const service = (id) => `#loom-trade-services [data-service="${id}"]`;
const hurt = (game) => {
  game.save.character.sheet.resources.health.current = 1;
  return game;
};

describe.each(Object.keys(SCREENS))('services on a %s', (screen) => {
  onPage(
    'each with its price and what it does; a room paid for, then slept in from the window',
    () => hurt(gameOf({ shop: { services: SERVICES }, at: 17 })),
    async (page, game) => {
      expect(await text(page, `${service('room')} .loom-trade-name`)).toBe(
        'A bed in the loft 1 silver penny, 2 coppers'
      );
      expect(await text(page, `${service('physic')} .loom-trade-name`)).toBe(
        'Healing 2 silver pennies Restores 3 Hit points'
      );
      const fits = await page.evaluate(() => {
        const body = document.querySelector('.loom-trade-body');
        const tall = [...document.querySelectorAll('.loom-trade-pay')].map((b) =>
          Math.round(b.getBoundingClientRect().height)
        );
        return { sideways: body.scrollWidth > body.clientWidth, least: Math.min(...tall) };
      });
      expect(fits.sideways).toBe(false);
      if (SCREENS[screen].hasTouch) expect(fits.least).toBeGreaterThanOrEqual(44);
      const shot = async (name) => {
        if (!process.env.TRADE_SHOTS) return;
        await page.$eval('#loom-trade-services', (el) => el.scrollIntoView({ block: 'end' }));
        await page.screenshot({ path: `${process.env.TRADE_SHOTS}/${name}-${screen}.png` });
      };
      await shot('services');
      await press(page, screen, `${service('room')} button`);
      await shut(page);
      expect(game.sent).toEqual([{ verb: 'service', with: 'mag', id: 'room', price: 12 }]);
      expect(game.money()).toBe(68);

      await entry(page);
      await page.evaluate(() => window.__trade());
      await page.waitForSelector('#loom-trade');
      expect(await text(page, `${service('room')} .loom-trade-name`)).toBe(
        'A bed in the loft Yours until midday tomorrow'
      );
      expect(await text(page, `${service('room')} button`)).toBe('Sleep now');
      await shot('room');
      await press(page, screen, `${service('room')} button`);
      await shut(page);
      expect(game.sent.pop()).toEqual({ verb: 'rest', rest: 'long' });
      expect(game.save.bed).toBeNull();
      expect(game.save.character.sheet.resources.health.current).toBeGreaterThan(1);
    },
    { screen }
  );
});

describe.each(Object.keys(SCREENS))('passage on a %s', (screen) => {
  const SAIL = [
    { id: 'isle', kind: 'passage', label: 'Passage to the Isle', price: 12, to: 'isle' },
  ];
  onPage(
    'its time beside its price; paid for, they sail, and the window shuts',
    () => gameOf({ shop: { services: SAIL } }),
    async (page, game) => {
      expect(await text(page, `${service('isle')} .loom-trade-name`)).toMatch(
        /^Passage to the Isle 1 silver penny, 2 coppers To The Isle: about .* hours$/
      );
      const button = `${service('isle')} button`;
      expect(await text(page, button)).toBe('Pay and sail');
      expect(await page.getAttribute(button, 'aria-label')).toBe(
        'Pay 1 silver penny, 2 coppers and sail: Passage to the Isle'
      );
      const box = await (await page.$(button)).boundingBox();
      expect(box.x + box.width).toBeLessThanOrEqual(SCREENS[screen].viewport.width);
      await page.click(button);
      await shut(page);
      expect(game.sent.pop()).toMatchObject({ verb: 'service', id: 'isle', price: 12 });
      expect([game.save.location, game.money()]).toEqual(['isle', 68]);
    },
    { screen }
  );
});

describe('services', () => {
  // What her menu has for each, as a click on her would list them.
  const menu = (page) =>
    page.evaluate(() => {
      const { battleMap } = Loom.store.get().map;
      const person = battleMap.people.find((p) => p.id === 'mag');
      const thing = {
        kind: 'person',
        person,
        cell: { x: person.x, y: person.y },
        here: battleMap.here,
        about: { title: person.name, go: 'Go to ' + person.name },
        preview: { none: true },
        bands: {},
      };
      const ctx = Object.assign({}, Loom.map.actionCtx(), { fight: null });
      const found = Loom.actions.entries(ctx, thing).filter((e) => e.id === 'battle.service');
      window.__serve = (i) => Loom.actions.perform(ctx, found[i].build());
      return found.map((e) => [e.label, e.note, Boolean(e.disabled)]);
    });

  onPage(
    'healing that would do nothing has no button, and says why',
    () => gameOf({ shop: { services: SERVICES } }),
    async (page) => {
      expect(await text(page, service('physic'))).toMatch(/It would do nothing for you now\.$/);
      expect(await page.$(`${service('physic')} button`)).toBeNull();
    }
  );

  onPage(
    'in her menu: priced, paid for at a press, and the room slept in from there',
    () => gameOf({ shop: { services: SERVICES }, at: 17 }),
    async (page, game) => {
      expect(await menu(page)).toEqual([
        ['A bed in the loft', '1 silver penny, 2 coppers', false],
        ['Healing', 'It would do nothing for you now.', true],
        ['Sharpen a blade', '1 copper', false],
      ]);
      await page.evaluate(() => window.__serve(0));
      await page.waitForFunction(() => window.__journal.length === 1);
      expect((await journal(page))[0]).toMatchObject({
        label: 'a bed in the loft, from Mag Arden',
        text: expect.stringContaining('You have a room until midday tomorrow.'),
      });
      await page.waitForFunction(
        () =>
          Loom.store.get().map.battleMap.people.find((p) => p.id === 'mag').shop.services[0].yours
      );
      expect((await menu(page))[0]).toEqual([
        'Sleep: a long rest in your room',
        'until midday tomorrow',
        false,
      ]);
      await page.evaluate(() => window.__serve(0));
      await page.waitForFunction(() => window.__journal.length === 2);
      expect(game.sent.pop()).toEqual({ verb: 'rest', rest: 'long' });
      // Shut by then, or from too far off: greyed out, the prices still hers to know.
      game.save.time = 20 * clock.HOUR;
      await page.evaluate(() => Loom.map.load());
      expect((await menu(page))[2]).toEqual([
        'Sharpen a blade',
        expect.stringMatching(/^Shut: opens /),
        true,
      ]);
    },
    { open: false }
  );

  onPage(
    'from her menu, a till without change opens the window with the offer',
    () => gameOf({ shop: { till: 0, services: SERVICES }, things: [{ itemId: 'penny', qty: 3 }] }),
    async (page, game) => {
      await menu(page);
      await page.evaluate(() => window.__serve(0));
      await page.waitForSelector('#loom-trade');
      expect(await text(page, '#loom-trade-message')).toMatch(/hasn't the change/);
      expect(await text(page, `${service('room')} button`)).toBe('Pay 2 silver pennies');
      expect(await text(page, '#loom-trade-do')).toBe('Buy Choose what to buy or sell.');
      await page.click(`${service('room')} button`);
      await shut(page);
      expect(game.sent.pop()).toMatchObject({ id: 'room', price: 12, pay: 20 });
      expect(game.money()).toBe(10);
    },
    { open: false }
  );
});

describe('Trade in the menu', () => {
  onPage(
    'greyed out when shut, with when they open',
    () => gameOf({ at: 4 }),
    async (page) => {
      expect(await entry(page)).toEqual({
        label: 'Trade with Mag Arden',
        note: 'Shut: opens in the morning, in about 4 hours.',
        disabled: true,
      });
    },
    { open: false }
  );

  onPage(
    'greyed out from too far off and in a fight; not there for someone with no shop',
    () => gameOf({ cell: { x: 12, y: 2 } }),
    async (page, game) => {
      expect(await entry(page)).toMatchObject({
        note: 'Get closer: within 6 squares.',
        disabled: true,
      });
      await page.evaluate(() => {
        window.__fight = { round: 1 };
      });
      expect(await entry(page)).toMatchObject({ note: 'Not in a fight.', disabled: true });
      delete game.world.characters.mag.business;
      await page.evaluate(() => Loom.map.load());
      expect(await entry(page)).toBeNull();
    },
    { open: false }
  );
});
