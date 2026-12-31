'use strict';

/**
 * The GM moving money (planning/currency.md §4.5, RC2, RC4, RC5; L-763 /
 * #1136), as COMMIT checks it, under the d20 and the dice-pool built-ins, on
 * the stocked vault (./helpers/stocked.js) with a world's coins:
 *
 *   - a price is taken only once the player's action agreed to it, and only
 *     when they have it; a fine or a robbery needs neither, and takes no more
 *     than they have;
 *   - a reward always arrives, whatever the giver has; what is stolen is only
 *     what someone really has; coins lying in sight are taken, never doubled;
 *   - an item change that names a coin becomes a money change, told once;
 *   - what each prompt is told, and what INTERPRET's mark and a suggestion's
 *     words count for.
 *
 * Pure. Played through the pipeline in loom-money-changes-play.
 *
 * Run: cd tests && npx jest loom-money-changes.test
 */

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const figures = require('../functions/loom-modules/combat/figures');
const { purse } = require('../functions/loom-modules/items');
const adjudicate = require('../functions/loom-turn/adjudicate');
const money = require('../functions/loom-turn/money-changes');
const story = require('../functions/loom-turn/item-changes');
const { COAST } = require('./helpers/coast');
const stocked = require('./helpers/stocked');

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
  denominations: [
    { itemId: 'penny', name: 'silver penny', plural: 'silver pennies' },
    { itemId: 'copper', name: 'copper', plural: 'coppers' },
  ],
  starting: 0,
};
const have = (coins) =>
  Object.entries(coins).map(([itemId, qty], i) => ({
    id: `i${i + 1}`,
    itemId,
    qty,
    where: 'pack',
  }));
const byId = (list) => Object.fromEntries(list.map((e) => [e.itemId, e.qty]));

describe.each(['d20-fantasy', 'pool-scifi'])('money in the story under %s', (id) => {
  const system = BUILT_IN[id];
  // Odo stands on the vault; 5 coppers lie beside the player at (3, 5).
  function worldWith(more = {}) {
    const map = stocked.STOCKED();
    const geometry = {
      ...map.geometry,
      items: [
        ...(map.geometry.items || []),
        { id: 'spill', itemId: 'copper', qty: 5, at: [17, 27] },
      ],
    };
    return {
      ...COAST,
      system,
      locations: {
        ...COAST.locations,
        'widows-reach': { ...COAST.locations['widows-reach'], battleMap: { mapId: 'bm_vault' } },
      },
      items: {
        ...stocked.ITEMS,
        ...stocked.GEAR,
        copper: coin('copper', 'Copper', 1),
        penny: coin('penny', 'Silver penny', 10),
      },
      currency: MONEY,
      statBlocks: stocked.STAT_BLOCKS,
      characters: {
        ...COAST.characters,
        chr_odo: stocked.ODO({
          locationId: 'widows-reach',
          carries: [{ itemId: 'copper', qty: 7 }],
        }),
      },
      battleMaps: { bm_vault: { ...map, geometry, figures: [] } },
      ...more,
    };
  }
  const saveWith = (coins, more = {}) => ({
    worldId: COAST.id,
    location: 'widows-reach',
    placeId: null,
    mapId: 'bm_vault',
    cell: { x: 2, y: 5 },
    character: { name: 'Tam', items: have(coins), sheet: sheets.defaultSheet(system) },
    ...more,
  });
  // The changes NARRATE gave, as COMMIT takes them, and what the two then have.
  function run(changes, { coins = {}, world: w = worldWith(), save, items = [], ...options } = {}) {
    const mine = save || saveWith(coins);
    const world = figures.withFigures(w, mine);
    const asked = money.split(world, mine, money.sanitize(changes), story.sanitize(items));
    const done = money.apply(world, mine, asked.money, { present: ['chr_odo'], ...options });
    return {
      ...done,
      asked,
      why: done.refused.map((r) => r.why),
      save: mine,
      mine: byId(purse.purseOf(world, mine)),
      odo: purse.amountIn(world, mine, world.characters.chr_odo),
    };
  }
  const price = (more) => ({
    from: 'player',
    to: 'chr_odo',
    coins: { copper: 4 },
    by: 'agreed',
    reason: 'the fare',
    ...more,
  });

  test('a price is taken only once agreed: naming one takes nothing', () => {
    for (const asked of [price(), price({ by: undefined }), price({ by: 'because' })]) {
      const named = run([asked], { coins: { copper: 9 } });
      expect(named).toMatchObject({
        payments: [],
        why: ["they haven't agreed to pay"],
        lines: ["You keep your money: you haven't agreed to pay."],
        unpaid: true,
        mine: { copper: 9 },
        odo: 7,
      });
    }
    const paid = run([price()], { coins: { copper: 9 }, mark: true });
    expect(paid).toMatchObject({
      why: [],
      unpaid: false,
      lines: ['You paid 4 coppers to Odo.'],
      mine: { copper: 5 },
      odo: 11,
    });
    expect(paid.payments).toEqual([
      {
        from: 'player',
        to: 'chr_odo',
        amount: 4,
        gave: [{ itemId: 'copper', qty: 4 }],
        back: [],
        why: 'the fare',
        by: 'agreed',
      },
    ]);
  });

  test('more than they have is refused, with a line, and what it was for stays', () => {
    const short = run([price({ coins: { penny: 1, copper: 2 } })], {
      coins: { copper: 9 },
      mark: true,
    });
    expect(short).toMatchObject({
      why: ["they can't pay it"],
      lines: ["You can't pay 1 silver penny, 2 coppers: you are 3 coppers short."],
      unpaid: true,
      mine: { copper: 9 },
    });
    expect(run([price()], { mark: true }).lines).toEqual([
      "You can't pay 4 coppers: you have no money.",
    ]);
    const given = story.apply(worldWith(), short.save, [{ change: 'add', item: 'shield' }], {
      unpaid: short.unpaid,
    });
    expect(given.accepted).toEqual([]);
    expect(given.refused[0].why).toBe("it wasn't paid for");
    expect(given.lines).toEqual(["Nothing is handed over: it wasn't paid for."]);
  });

  test('a fine and a robbery need no agreement, and take no more than they have', () => {
    const fined = run([price({ by: 'law', coins: { penny: 1 } })], {
      coins: { penny: 1, copper: 3 },
    });
    expect(fined).toMatchObject({
      lines: ['You paid 1 silver penny to Odo.'],
      mine: { copper: 3 },
    });
    const robbed = run([price({ by: 'force', coins: { penny: 9 } })], { coins: { copper: 3 } });
    expect(robbed).toMatchObject({ lines: ['Odo took 3 coppers from you.'], mine: {}, odo: 10 });
    expect(robbed.payments[0]).toMatchObject({ amount: 3, by: 'force' });
    const bare = run([price({ by: 'force' })]);
    expect(bare).toMatchObject({ why: ['they have no money'], lines: [], unpaid: false });
    // By nobody in particular.
    const lost = run([{ from: 'player', coins: { copper: 1 }, by: 'force' }], {
      coins: { copper: 3 },
    });
    expect(lost).toMatchObject({ lines: ['You lost 1 copper.'], mine: { copper: 2 } });
  });

  test('someone the world doesn’t know is paid, and recorded by name', () => {
    const paid = run([price({ to: 'the ferryman' })], { coins: { penny: 1 }, mark: true });
    expect(paid).toMatchObject({
      lines: ['You paid 4 coppers to the ferryman.'],
      mine: { copper: 6 },
    });
    expect(paid.payments[0]).toMatchObject({ to: null, name: 'the ferryman', amount: 4 });
  });

  test('a reward always arrives, the giver’s own coins first', () => {
    const reward = (coins, from = 'chr_odo') =>
      run([{ from, to: 'player', coins, reason: 'for the ring' }]);
    expect(reward({ copper: 6 })).toMatchObject({
      lines: ['Odo gave you 6 coppers.'],
      mine: { copper: 6 },
      odo: 1,
    });
    const more = reward({ penny: 2 });
    expect(more).toMatchObject({ mine: { penny: 1, copper: 10 }, odo: 0 });
    expect(more.payments[0]).toMatchObject({
      amount: 20,
      made: [
        { itemId: 'penny', qty: 1 },
        { itemId: 'copper', qty: 3 },
      ],
    });
    // From someone the world doesn't know, and found, as the story named them.
    expect(reward({ copper: 30 }, 'a grateful widow')).toMatchObject({
      lines: ['A grateful widow gave you 30 coppers.'],
      mine: { copper: 30 },
    });
  });

  test('a coin is broken for a giver whose own don’t make the amount', () => {
    const world = worldWith();
    world.characters.chr_odo.carries = [{ itemId: 'penny', qty: 1 }];
    const given = run([{ from: 'chr_odo', to: 'player', coins: { copper: 4 } }], { world });
    expect(given).toMatchObject({ mine: { copper: 4 }, odo: 6 });
    expect(given.payments[0]).not.toHaveProperty('made');
  });

  test('stealing yields only what someone really has', () => {
    const steal = (from, coins) => run([{ from, to: 'player', coins, by: 'force' }]);
    expect(steal('chr_odo', { penny: 3 })).toMatchObject({
      lines: ['You took 7 coppers from Odo.'],
      mine: { copper: 7 },
      odo: 0,
    });
    expect(steal('chr_odo', { copper: 2 })).toMatchObject({ mine: { copper: 2 }, odo: 5 });
    expect(steal('a passer-by', { copper: 2 })).toMatchObject({
      why: ['nobody here of that name has any'],
      mine: {},
    });
    const world = worldWith();
    world.characters.chr_odo.carries = [];
    const none = run([{ from: 'chr_odo', to: 'player', coins: { copper: 2 }, by: 'force' }], {
      world,
    });
    expect(none).toMatchObject({
      why: ['they have no money'],
      lines: ['Odo had no money to take.'],
    });
  });

  test('coins lying in sight are taken from where they lie, and never doubled', () => {
    for (const from of ['item:spill', undefined]) {
      const taken = run([{ from, to: 'player', coins: { copper: 50 } }]);
      expect(taken).toMatchObject({ lines: ['You picked up 5 coppers.'], mine: { copper: 5 } });
      const again = run([{ from: 'item:spill', to: 'player', coins: { copper: 5 } }], {
        save: taken.save,
      });
      expect(again).toMatchObject({ why: ['not in sight'], mine: { copper: 5 } });
    }
    // A kind that doesn't lie here is found by the story's own word.
    expect(run([{ to: 'player', coins: { penny: 1 } }])).toMatchObject({
      lines: ['You gained 1 silver penny.'],
      mine: { penny: 1 },
    });
  });

  test('coins put down lie where the player stands, or where they fell', () => {
    const down = (options) =>
      run([{ from: 'player', to: 'ground', coins: { copper: 2 } }], {
        coins: { copper: 3 },
        ...options,
      });
    expect(down().why).toEqual(["they haven't put it down"]);
    const put = down({ mark: true });
    expect(put).toMatchObject({ lines: ['You put down 2 coppers.'], mine: { copper: 1 } });
    expect(put.save.mapItems.bm_vault.left).toEqual([
      { id: 'left:1', itemId: 'copper', qty: 2, at: [12.5, 27.5] },
    ]);
    const fell = down({ fell: { mapId: 'bm_vault', point: [2.5, 2.5] } });
    expect(fell.lines).toEqual(['You left 2 coppers where you fell.']);
    expect(fell.save.mapItems.bm_vault.left[0].at).toEqual([2.5, 2.5]);
  });

  test('an item change that names a coin is a money change, and told once', () => {
    const items = [
      { change: 'add', item: 'shield', reason: 'bought' },
      { change: 'remove', item: '3 coppers', reason: 'the price' },
    ];
    const paid = run([], { items, coins: { copper: 9 }, mark: true });
    expect(paid.asked.items.map((c) => c.item)).toEqual(['shield']);
    expect(paid).toMatchObject({ lines: ['You paid 3 coppers.'], mine: { copper: 6 } });
    // Without agreement it is refused as any price is.
    expect(run([], { items, coins: { copper: 9 } }).why).toEqual(["they haven't agreed to pay"]);
    // The same price in both is one price.
    const twice = run([price({ coins: { copper: 3 } })], {
      items,
      coins: { copper: 9 },
      mark: true,
    });
    expect(twice).toMatchObject({ mine: { copper: 6 }, odo: 10 });
    // One lying in sight, and one of their own by its entry, all of it.
    const got = run([], { items: [{ change: 'add', item: 'item:spill', reason: 'found' }] });
    expect(got).toMatchObject({ mine: { copper: 5 }, lines: ['You picked up 5 coppers.'] });
    const all = [{ change: 'remove', item: 'i1', dropped: true, reason: 'left' }];
    expect(run([], { items: all, coins: { copper: 9 }, mark: true })).toMatchObject({
      mine: {},
      lines: ['You put down 9 coppers.'],
    });
    // In a world with no money nothing is made of either.
    const none = run([price()], { items, world: worldWith({ currency: undefined }), mark: true });
    expect(none).toMatchObject({ payments: [], refused: [] });
    expect(none.asked.items).toHaveLength(2);
  });

  test('what the rules did isn’t done again, and what isn’t the player’s isn’t moved', () => {
    const coins = { copper: 9 };
    const reward = { from: 'chr_odo', to: 'player', coins: { copper: 1 } };
    expect(run([price(), reward], { coins, mark: true, paid: true }).why).toEqual([
      'it is paid already',
      'it is paid already',
    ]);
    expect(run([reward], { ruled: true }).why).toEqual(['the rules moved it already']);
    expect(run([price({ from: 'chr_odo', to: 'captain-orla-vance' })]).why).toEqual([
      "it isn't the player's",
    ]);
    expect(run([price({ coins: { doubloon: 1 } })], { coins, mark: true }).why).toEqual([
      'that is no coin of this world',
    ]);
    const ended = saveWith(coins, { ended: { how: 'died' } });
    expect(run([reward], { save: ended }).why).toEqual(['their story has ended']);
  });

  test('as given: well formed, each side worked out, and not too many', () => {
    expect(money.sanitize('3 coppers')).toEqual([]);
    expect(
      money.sanitize([
        { coins: { copper: 0 } },
        { coins: [3] },
        { coins: { __proto: 1 } },
        { to: 'chr_odo', by: 'agreed', coins: { copper: '2', penny: 1.5 }, reason: ' a fare ' },
        { from: 'chr_odo', coins: { 'silver pennies': 5000 } },
        { from: 'You', to: 'chr_odo', coins: { copper: 1 }, by: 'luck' },
        { coins: { copper: 1 } },
      ])
    ).toEqual([
      { from: 'player', to: 'chr_odo', by: 'agreed', coins: { copper: 2 }, reason: 'a fare' },
      { from: 'chr_odo', to: 'player', coins: { 'silver pennies': 999 }, reason: '' },
      { from: 'player', to: 'chr_odo', coins: { copper: 1 }, reason: '' },
      { to: 'player', coins: { copper: 1 }, reason: '' },
    ]);
    expect(money.sanitize(Array(20).fill(price()))).toHaveLength(money.MAX_CHANGES);
  });

  test('NARRATE is told the money, the coins, how it moves, and whether they agreed', () => {
    const save = saveWith({ penny: 2, copper: 1 });
    const world = figures.withFigures(worldWith(), save);
    const told = (options) => money.narrateSection(world, save, options);
    expect(told()).toContain('the player has 2 silver pennies, 1 copper');
    expect(told()).toContain('silver penny [penny], worth 10 coppers; copper [copper]');
    expect(told()).toContain('HAS NOT AGREED TO PAY');
    // Work someone asked for is paid when it is told of (#1146), and once.
    expect(told()).toMatch(/WORK DONE IS PAID:.*then and there.*never twice/s);
    expect(told({ looking: true })).not.toContain('WORK DONE');
    expect(told({ mark: true })).toContain('THE PLAYER AGREES TO PAY');
    expect(told({ mark: true, paid: true })).toContain('PAID already');
    expect(told({ looking: true })).not.toContain('moneyChanges');
    expect(money.narrateSection(worldWith({ currency: undefined }), save)).toBe('');
    // Coins are told here alone, but for those that lie in sight; and what may
    // be handed over has its worth.
    const things = story.narrateSection(world, save);
    expect(things).toContain('Carrying: nothing.');
    expect(things).toContain('[item:spill]');
    expect(things).not.toContain('penny (Silver penny');
    const valued = worldWith();
    valued.items = { ...valued.items, shield: { ...valued.items.shield, value: 32 } };
    expect(story.narrateSection(figures.withFigures(valued, save), save)).toContain(
      'shield (Shield, worth 3 silver pennies, 2 coppers)'
    );
  });

  test('INTERPRET is told how to mark paying; a suggestion that might pay is its to read', () => {
    const save = saveWith({ copper: 1 });
    const world = worldWith();
    expect(money.interpretSection(world, save)).toMatch(/1 copper\..*params\.pays: true/s);
    expect(money.interpretSection(worldWith({ currency: undefined }), save)).toBe('');
    const might = (text, w = world) => money.mayPay(w, text);
    expect(
      ['Agree to his price', 'Give Odo two silver pennies', 'Buy the shield'].map((t) => might(t))
    ).toEqual([true, true, true]);
    expect(['Ask Odo about the ring', 'Look at the door'].map((t) => might(t))).toEqual([
      false,
      false,
    ]);
    expect(might('Buy the shield', worldWith({ currency: undefined }))).toBe(false);
    const does = (params, outcome) => money.agreed({ params }, { outcome });
    expect(does({ pays: true }, 'success')).toBe(true);
    expect(does({ pays: true }, 'failure')).toBe(true);
    expect(does({ pays: true }, 'blocked')).toBe(false);
    expect(does({ pays: 'yes' }, 'success')).toBe(false);
  });

  test('paying needs no roll, within talking distance; persuading with coins still does', async () => {
    const save = saveWith({ copper: 9 });
    const world = figures.withFigures(worldWith(), save);
    const act = (verb, params, more = {}) =>
      adjudicate.adjudicateAction(
        {
          proposedAction: { verb, targets: ['chr_odo'], params },
          canonWorld: world,
          save: { ...save, ...more },
          worldState: {},
          decide: null,
        },
        () => 1
      );
    for (const [verb, params] of [
      ['pay', { pays: true }],
      ['buy', {}],
    ]) {
      const done = await act(verb, params);
      expect(done).toMatchObject({ outcome: 'success' });
      expect(done.roll).toBeUndefined();
    }
    const rung = system.checks.ladder[1].name;
    const skill = system.sheet.skills[0].id;
    expect((await act('persuade', { pays: true, check: { skill, rung } })).roll).toBeTruthy();
  });
});
