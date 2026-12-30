'use strict';

/**
 * What a player does with items (planning/inventory.md §4.4, §4.6; L-774 /
 * #1108): functions/loom-turn/item-actions.js and functions/loom-modules/
 * items/moves.js, through ADJUDICATE's evaluate, under both built-in systems
 * (MD2) with AP on and off, on the stocked vault (./helpers/stocked.js):
 *
 *   - picking up, taking from an open chest, putting in it and searching the
 *     fallen: beside it, in sight, at the `object` cost, with a line of the
 *     rules' own; refused past twice the carrying limit;
 *   - picking up: each thing at the `take` cost, a stack as one; everything at
 *     once, five at most paid for, what is too heavy left (L-778);
 *   - from further off, the walk there is worked out (reachPlan);
 *   - wielding, wearing, putting away, stowing and dropping: free out of a
 *     fight; in one, the `equip` cost, body armour refused; what is in the way
 *     goes to the pack; bags one deep and no more than they hold;
 *   - the price the page is sent is the price charged;
 *   - taking what is someone's, or robbing the fallen, in a guard's sight is
 *     challenged; out of sight, or from a bandit, it isn't;
 *   - what the page sends is checked, field by field.
 *
 * Pure; no emulator. Run: cd tests && npx jest loom-item-actions.test --verbose
 */

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const apRules = require('../functions/loom-canon/ap');
const { evaluate, priceOf, ACTED } = require('../functions/loom-turn/adjudicate');
const { reachPlan } = require('../functions/loom-turn/reach');
const { battleView, turnView } = require('../functions/loom-turn/map-view');
const itemActions = require('../functions/loom-turn/item-actions');
const { applyStateMutations } = require('../functions/loom-models');
const { figures } = require('../functions/loom-modules/combat');
const { moves } = require('../functions/loom-modules/items');
const { STOCKED, ITEMS, GEAR, STAT_BLOCKS, ODO } = require('./helpers/stocked');

const freeze = (value) => {
  if (value && typeof value === 'object') Object.values(value).forEach(freeze);
  return Object.freeze(value);
};
const HIGH = 20; // every die's face, capped by its sides in the engine's own rolls

// The vault with its guards of the law, and a bandit canon has as hostile, by
// the west wall. `guards` false leaves the guards out: nobody sees.
const vault = (guards) => {
  const map = STOCKED();
  return {
    ...map,
    figures: (guards
      ? map.figures.map((g) => ({ ...g, types: ['guard'], side: 'neutral' }))
      : []
    ).concat({
      id: 'bandits',
      name: 'Bandit',
      cells: [{ x: 1, y: 5 }],
      statBlock: 'guard',
      side: 'hostile',
    }),
  };
};

describe.each(
  Object.keys(BUILT_IN).flatMap((id) => [
    [id, 'AP on'],
    [id, 'AP off'],
  ])
)('item actions under %s, %s', (id, points) => {
  const off = points === 'AP off';
  const system = off ? { ...BUILT_IN[id], ap: false } : BUILT_IN[id];
  const costs = apRules.settingsOf(system).costs;
  const worldWith = ({ guards = false, limit } = {}) =>
    freeze({
      id: 'w',
      system,
      items: { ...ITEMS, ...GEAR },
      battleMaps: { bm_vault: vault(guards) },
      locations: { vault: { id: 'vault', name: 'Vault', battleMap: { mapId: 'bm_vault' } } },
      places: {},
      characters: { chr_odo: ODO({ locationId: 'vault' }) },
      statBlocks: STAT_BLOCKS,
      factions: {},
      regions: {},
      lore: {},
      ...(limit ? { carry: { limit, unit: 'lb' } } : {}),
    });
  // Beside the key's square, the arrows' and Odo's, the chest's and the bandit's.
  const saveWith = (items = [], fields = {}) => ({
    location: 'vault',
    mapId: 'bm_vault',
    cell: { x: 2, y: 5 },
    character: {
      name: 'Tam',
      sheet: sheets.defaultSheet(system),
      items: items.map((e, i) => ({ id: 'i' + (i + 1), qty: 1, where: 'pack', ...e })),
    },
    turn: { n: 1, ap: 20, kept: 0, plan: null },
    figures: { 'fig-bandits': { down: 'dead' } },
    ...fields,
  });
  const FIGHT = {
    fight: {
      round: 1,
      turn: 'you',
      order: ['you', 'chr_odo'],
      combatants: { you: {}, chr_odo: {} },
    },
  };
  const OPEN = { objects: { bm_vault: { chest: 'open' } } };

  // An action done: its resolution, and the save after.
  const act = (save, action, world = worldWith()) => {
    const { verb, ...params } = itemActions.read({ verb: 'item', ...action });
    const seen = figures.withFigures(world, save);
    const resolution = evaluate(
      { verb, targets: itemActions.targetsOf(params), params },
      {},
      freeze(JSON.parse(JSON.stringify(save))),
      HIGH,
      seen
    );
    const after = JSON.parse(JSON.stringify(save));
    applyStateMutations(after, resolution.mutations);
    return { resolution, after, line: resolution.constraints[0] };
  };
  const has = (save) => save.character.items.map((e) => [e.itemId, e.qty, e.where]);
  const spent = (after) => (off ? Boolean(after.turn.acted) : 20 - after.turn.ap);
  const handled = off ? true : costs.object;
  const took = (count) => (off ? true : count * costs.take);

  test('picking up: it is theirs, gone from the map, a stack for the price of one thing', () => {
    const { resolution, after, line } = act(saveWith(), {
      act: 'take',
      item: 'item-arrows',
      from: 'map',
    });
    expect(resolution).toMatchObject({ outcome: 'success', ruled: true });
    expect(line).toBe('You pick up Arrow × 20.');
    expect(has(after)).toEqual([['arrow', 20, 'pack']]);
    expect(after.mapItems.bm_vault.taken).toEqual({ 'item-arrows': 20 });
    expect(spent(after)).toBe(took(1));
    // It isn't there twice; nor is something still hidden, nor behind the wall.
    for (const item of ['item-arrows', 'item-gem', 'nothing']) {
      const again = act(after, { act: 'take', item, from: 'map' });
      expect(again.resolution).toMatchObject({ outcome: 'blocked', plain: true });
      expect(again.after).toEqual(after);
    }
    expect(act(saveWith(), { act: 'take', item: 'item-letter', from: 'map' }).line).toMatch(
      /isn't there/
    );
  });

  test('some of a stack, and what joins a stack they have', () => {
    const { after } = act(saveWith([{ itemId: 'arrow', qty: 3 }]), {
      act: 'take',
      item: 'item-arrows',
      from: 'map',
      qty: 5,
    });
    expect(has(after)).toEqual([['arrow', 8, 'pack']]);
    expect(after.mapItems.bm_vault.taken).toEqual({ 'item-arrows': 5 });
  });

  test('out of reach it is refused, and the walk there is worked out', () => {
    const far = saveWith([], { cell: { x: 0, y: 1 } });
    const world = figures.withFigures(worldWith(), far);
    const params = { act: 'take', item: 'item-key', from: 'map' };
    expect(act(far, params).line).toBe('You need to be beside the Brass Key.');
    expect(itemActions.plan(world, far, params).outOfReach).toBe(true);
    const walk = reachPlan(world, far, {
      verb: 'item',
      targets: itemActions.targetsOf(params),
      params,
    });
    expect(walk).toMatchObject({ kind: 'map', name: 'the Brass Key' });
    // A square beside it, and there it can be done.
    const there = { ...far, cell: walk.cell };
    expect(act(there, params).resolution.outcome).toBe('success');
  });

  test('an open chest: taken from and put in; a shut one is not', () => {
    const taking = { act: 'take', item: 'i1', from: 'object:chest' };
    expect(act(saveWith(), taking).line).toBe("The chest isn't open.");
    const chest = figures.withFigures(worldWith(), saveWith());
    const held = battleView(chest, saveWith([], OPEN), null).objects.find((o) => o.id === 'chest');
    const { after, line } = act(saveWith([], OPEN), { ...taking, item: held.items[0].id });
    expect(line).toBe('You take the Short Sword from the chest.');
    expect(has(after)).toEqual([['sword', 1, 'pack']]);
    expect(spent(after)).toBe(took(1));
    const back = act(
      { ...after, turn: { n: 2, ap: 20, kept: 0, plan: null } },
      {
        act: 'put',
        item: 'i1',
        to: 'object:chest',
      }
    );
    expect(back.line).toBe('You put the Short Sword in the chest.');
    expect(has(back.after)).toEqual([]);
    expect(back.after.mapItems.bm_vault.held.chest).toMatchObject([{ itemId: 'sword', qty: 1 }]);
    expect(spent(back.after)).toBe(handled);
  });

  // Several at once (L-778). Left where they stand: each a thing of its own.
  const LEFT = ['sword', 'bow', 'shield', 'hood', 'pouch', 'sack', 'mail'].map((itemId, i) => ({
    id: 'left:' + (i + 1),
    itemId,
    qty: 1,
    at: [12.5, 27.5],
  }));
  const strewn = (count, fields = {}) =>
    saveWith([], { mapItems: { bm_vault: { left: LEFT.slice(0, count) } }, ...fields });
  const allOf = (count, from = 'map') => ({
    act: 'take-all',
    things: LEFT.slice(0, count).map((e) => ({ item: e.id, from })),
  });

  test('everything at once: each thing its price, and no more than five of them', () => {
    const three = act(strewn(3), allOf(3));
    expect(three.resolution).toMatchObject({ outcome: 'success', ruled: true });
    expect(three.line).toBe('You pick up the Short Sword, the Long Bow and the Shield.');
    expect(has(three.after)).toEqual([
      ['sword', 1, 'pack'],
      ['bow', 1, 'pack'],
      ['shield', 1, 'pack'],
    ]);
    expect(three.after.mapItems.bm_vault.left).toEqual([]);
    expect(spent(three.after)).toBe(took(3));
    const seven = act(strewn(7), allOf(7));
    expect(has(seven.after)).toHaveLength(7);
    expect(spent(seven.after)).toBe(took(5));
    // Too little left for all of them: nothing is taken.
    const low = strewn(7, {
      turn: { ...saveWith().turn, ...(off ? { acted: true } : { ap: 4 }) },
    });
    const refused = act(low, allOf(7));
    expect(refused.line).toBe(off ? ACTED : 'Taking that costs 5 AP; you have 4.');
    expect(refused.after).toEqual(low);
  });

  test('everything: from where each lies, what has gone passed over, what is too heavy left', () => {
    // The sword in the chest, the arrows on the floor, and something not there.
    const chest = figures.withFigures(worldWith(), saveWith());
    const held = battleView(chest, saveWith([], OPEN), null).objects.find((o) => o.id === 'chest');
    const things = [
      { item: 'item-arrows', from: 'map' },
      { item: held.items[0].id, from: 'object:chest' },
      { item: 'nothing', from: 'map' },
    ];
    const both = act(saveWith([], OPEN), { act: 'take-all', things });
    expect(both.resolution.constraints.slice(0, 2)).toEqual([
      'You pick up Arrow × 20.',
      'You take the Short Sword from the chest.',
    ]);
    expect(both.after.mapItems.bm_vault).toMatchObject({
      taken: { 'item-arrows': 20 },
      held: { chest: [] },
    });
    expect(spent(both.after)).toBe(took(2));
    // 10 lb at most: the sword (3) and the bow (2), not the shield (6), and the hood (1).
    const some = act(strewn(4), allOf(4), worldWith({ limit: 5 }));
    expect(some.resolution.constraints.slice(0, 2)).toEqual([
      'You pick up the Short Sword, the Long Bow and the Hood.',
      "You can't carry the Shield as well.",
    ]);
    expect(some.after.mapItems.bm_vault.left.map((e) => e.itemId)).toEqual(['shield']);
    expect(spent(some.after)).toBe(took(3));
    // Nothing there to take, or none of it to be lifted: refused, and free.
    const gone = act(saveWith(), allOf(2));
    expect(gone.line).toMatch(/isn't there/);
    expect(gone.after).toEqual(saveWith());
    const none = act(strewn(2), allOf(2), worldWith({ limit: 0.5 }));
    expect(none.line).toMatch(/can't carry any more/);
  });

  test('everything out of reach: the walk there is worked out, at the same price', () => {
    const far = strewn(7, { cell: { x: 0, y: 1 } });
    const world = figures.withFigures(worldWith(), far);
    const params = allOf(7);
    expect(itemActions.plan(world, far, params).outOfReach).toBe(true);
    const proposed = { verb: 'item', targets: itemActions.targetsOf(params), params };
    expect(reachPlan(world, far, proposed)).toMatchObject({ kind: 'map' });
    expect(priceOf(proposed, far, world)).toEqual({ cost: off ? expect.any(Number) : took(5) });
    expect(itemActions.saysOf(world, far, params)).toBe('pick up everything');
    // Typed at what lies there, the same; at anything else, an object's.
    const typed = (verb, targets) => priceOf({ verb, targets, params: {} }, far, world);
    if (off) return;
    expect(typed('take', ['item:left:1'])).toEqual({ cost: 1 });
    expect(typed('pick up', ['item:left:1', 'item:left:2'])).toEqual({ cost: 2 });
    expect(typed('take', ['chr_odo'])).toEqual({ cost: costs.object });
  });

  test('more than twice the limit is refused, and costs nothing', () => {
    const heavy = worldWith({ limit: 10 });
    const save = saveWith([{ itemId: 'mail' }], OPEN);
    const { after, line } = act(save, { act: 'take', item: 'item-key', from: 'map' }, heavy);
    expect(line).toMatch(/can't carry any more/);
    expect(after).toEqual(save);
  });

  test('the fallen are searched, then taken from; nobody standing is', () => {
    const search = { act: 'search', from: 'person:chr_odo' };
    expect(act(saveWith(), search).line).toBe("Odo isn't down.");
    const save = saveWith([], { figures: { chr_odo: { down: 'out' } } });
    const taking = { act: 'take', item: 'c1', from: 'person:chr_odo' };
    expect(act(save, taking).line).toBe('Search Odo first.');
    const seen = (s) =>
      battleView(figures.withFigures(worldWith(), s), s, null).people.find(
        (p) => p.id === 'chr_odo'
      ).items;
    expect(seen(save)).toBeUndefined();
    const { after, line } = act(save, search);
    expect(line).toBe('You search Odo, and find the Signet Ring.');
    expect(spent(after)).toBe(handled);
    expect(seen(after).map((i) => i.name)).toEqual(['Signet Ring']);
    const robbed = act({ ...after, turn: save.turn }, taking);
    expect(robbed.line).toBe('You take the Signet Ring from Odo.');
    expect(has(robbed.after)).toEqual([['ring', 1, 'pack']]);
    expect(seen(robbed.after)).toEqual([]);
  });

  test('a sword swapped for a bow: free, and in a fight at its price', () => {
    const items = [
      { itemId: 'sword', where: 'main-hand' },
      { itemId: 'shield', where: 'off-hand' },
      { itemId: 'bow' },
    ];
    const swap = { act: 'equip', item: 'i3' };
    const out = act(saveWith(items), swap);
    expect(out.line).toBe(
      'You take the Long Bow in hand, and put away the Short Sword and the Shield.'
    );
    expect(has(out.after)).toEqual([
      ['sword', 1, 'pack'],
      ['shield', 1, 'pack'],
      ['bow', 1, 'main-hand'],
    ]);
    expect(out.after.turn).toEqual(saveWith().turn);
    const fought = act(saveWith(items, FIGHT), swap);
    expect(fought.resolution.outcome).toBe('success');
    expect(spent(fought.after)).toBe(off ? true : 3);
    // With too little left, or the turn's action used, it is refused.
    const spentTurn = off ? { ...saveWith().turn, acted: true } : { ...saveWith().turn, ap: 2 };
    const refused = act(saveWith(items, { ...FIGHT, turn: spentTurn }), swap);
    expect(refused.line).toBe(off ? ACTED : 'Changing what you wield costs 3 AP; you have 2.');
    expect(act(saveWith(items, { turn: spentTurn }), swap).resolution.outcome).toBe('success');
  });

  test('body armour waits in a fight, on or off, dropped or stowed; free out of one', () => {
    const on = [{ itemId: 'mail', where: 'body' }, { itemId: 'sack' }];
    const actions = [
      { act: 'unequip', item: 'i1' },
      { act: 'drop', item: 'i1' },
      { act: 'stow', item: 'i1', to: 'i2' },
      { act: 'put', item: 'i1', to: 'object:chest' },
    ];
    for (const action of actions) {
      expect(act(saveWith(on, { ...FIGHT, ...OPEN }), action).line).toBe(
        "You can't change body armour in a fight."
      );
      expect(act(saveWith(on, OPEN), action).resolution.outcome).toBe('success');
    }
    const wear = { act: 'equip', item: 'i1' };
    expect(act(saveWith([{ itemId: 'mail' }], FIGHT), wear).line).toMatch(/body armour/);
    const worn = act(saveWith([{ itemId: 'mail' }]), wear);
    expect(worn.line).toBe('You put on the Mail Shirt.');
    expect(worn.after.turn).toEqual(saveWith().turn);
    // A hood is no body armour: at its price.
    expect(spent(act(saveWith([{ itemId: 'hood' }], FIGHT), wear).after)).toBe(off ? true : 3);
  });

  test('dropped on the square stood on, to be picked up again; off a map, gone for good', () => {
    const items = [
      { itemId: 'arrow', qty: 10 },
      { itemId: 'sword', where: 'main-hand' },
    ];
    const { after, line } = act(saveWith(items, FIGHT), { act: 'drop', item: 'i1', qty: 4 });
    expect(line).toBe('You drop Arrow × 4.');
    expect(after.turn).toEqual(saveWith().turn); // free, in a fight too
    expect(has(after)[0]).toEqual(['arrow', 6, 'pack']);
    const world = figures.withFigures(worldWith(), after);
    const lies = battleView(world, after, null).items.find((i) => i.id.startsWith('left:'));
    expect(lies).toMatchObject({ name: 'Arrow', qty: 4, x: 2, y: 5 });
    expect(has(act(after, { act: 'take', item: lies.id, from: 'map' }).after)[0]).toEqual([
      'arrow',
      10,
      'pack',
    ]);
    const away = saveWith(items, { mapId: null, cell: null });
    expect(act(away, { act: 'drop', item: 'i2' }).line).toMatch(/left behind for good/);
    const gone = act(away, { act: 'drop', item: 'i2', forGood: true });
    expect(gone.line).toBe('You leave the Short Sword behind.');
    expect(gone.after.mapItems).toBeUndefined();
    expect(has(gone.after)).toEqual([['arrow', 10, 'pack']]);
  });

  test('bags: in and out free, one deep, and no more than they hold', () => {
    const items = [
      { itemId: 'pouch' },
      { itemId: 'arrow', qty: 20 },
      { itemId: 'sword' },
      { itemId: 'sack' },
      { itemId: 'key', where: 'i1' },
    ];
    const save = saveWith(items, FIGHT);
    const go = (action) => act(save, action);
    expect(go({ act: 'stow', item: 'i2', to: 'i1' }).line).toBe(
      "Arrow × 20 won't fit in the Pouch."
    );
    const some = go({ act: 'stow', item: 'i2', to: 'i1', qty: 10 });
    expect(some.line).toBe('You put Arrow × 10 in the Pouch.');
    expect(some.after.turn).toEqual(save.turn);
    expect(has(some.after)).toContainEqual(['arrow', 10, 'i1']);
    expect(has(some.after)).toContainEqual(['arrow', 10, 'pack']);
    expect(go({ act: 'stow', item: 'i5', to: 'pack' }).line).toBe(
      'You take the Brass Key out of the Pouch.'
    );
    expect(go({ act: 'stow', item: 'i1', to: 'i4' }).line).toMatch(/won't go in another/);
    expect(go({ act: 'stow', item: 'i2', to: 'i3' }).line).toBe("You can't put things in that.");
    expect(go({ act: 'drop', item: 'i1' }).line).toBe('Empty the Pouch first.');
  });

  test('the page is told the price that is charged', () => {
    if (off) {
      // Nothing is priced: what costs takes the turn's action.
      expect(turnView(saveWith(), worldWith()).prices).toBeUndefined();
      return;
    }
    const priced = (save) => turnView(save, worldWith()).prices.actions;
    const items = [{ itemId: 'sword' }];
    const calm = saveWith(items);
    const fighting = saveWith(items, FIGHT);
    expect(priced(calm).equip).toBe(0);
    expect(priced(fighting).equip).toBe(
      20 - act(fighting, { act: 'equip', item: 'i1' }).after.turn.ap
    );
    expect(priced(calm).take).toBe(
      20 - act(calm, { act: 'take', item: 'item-key', from: 'map' }).after.turn.ap
    );
  });

  describe('the law', () => {
    const watched = worldWith({ guards: true });
    const KEY = { act: 'take', item: 'item-key', from: 'map' }; // Odo's
    const respond = (save, action, world) => act(save, action, world).resolution.lawResponse;

    test('everything at once is a theft when any of it is someone’s (L-778)', () => {
      const all = {
        act: 'take-all',
        things: [
          { item: 'item-arrows', from: 'map' },
          { item: 'item-key', from: 'map' },
        ],
      };
      expect(respond(saveWith(), all, watched)).toMatchObject({ law: 'theft' });
      const arrows = { ...all, things: all.things.slice(0, 1) };
      expect(respond(saveWith(), arrows, watched)).toBeUndefined();
    });

    test('taking what is someone’s in a guard’s sight is challenged, and narrated', () => {
      const { resolution, after } = act(saveWith(), KEY, watched);
      expect(resolution.lawResponse).toMatchObject({ kind: 'challenge', law: 'theft' });
      expect(resolution.ruled).toBeUndefined();
      expect(after.sides['fig-fig_guards-1']).toBe('wary');
      expect(has(after)).toEqual([['key', 1, 'pack']]);
      // What is nobody's is nobody's business, nor is what no guard sees.
      expect(respond(saveWith(), { ...KEY, item: 'item-arrows' }, watched)).toBeUndefined();
      expect(respond(saveWith(), KEY, worldWith())).toBeUndefined();
      const asleep = { 'fig-fig_guards-1': { down: 'out' }, 'fig-fig_guards-2': { down: 'out' } };
      expect(respond(saveWith([], { figures: asleep }), KEY, watched)).toBeUndefined();
    });

    test('so is taking from someone’s chest', () => {
      const sword = figures.withFigures(watched, saveWith());
      const held = battleView(sword, saveWith([], OPEN), null).objects.find((o) => o.id === 'chest')
        .items[0];
      expect(
        respond(saveWith([], OPEN), { act: 'take', item: held.id, from: 'object:chest' }, watched)
      ).toMatchObject({ law: 'theft' });
    });

    test('a fallen bandit is searched with no crime; a fallen townsman isn’t', () => {
      const fallen = saveWith([], {
        figures: { 'fig-bandits': { down: 'dead' }, chr_odo: { down: 'dead' } },
      });
      const bandit = act(fallen, { act: 'search', from: 'person:fig-bandits' }, watched);
      expect(bandit.line).toBe('You search Bandit, and find Arrow × 5.');
      expect(bandit.resolution).toMatchObject({ ruled: true });
      expect(bandit.resolution.lawResponse).toBeUndefined();
      expect(
        respond(
          { ...bandit.after, turn: fallen.turn },
          {
            act: 'take',
            item: 'c1',
            from: 'person:fig-bandits',
          },
          watched
        )
      ).toBeUndefined();
      const search = { act: 'search', from: 'person:chr_odo' };
      expect(respond(fallen, search, watched)).toMatchObject({ law: 'robbing the fallen' });
      // The player turning him hostile doesn't make him one canon has as such.
      const turned = { ...fallen, sides: { chr_odo: 'hostile' } };
      expect(respond(turned, search, watched)).toMatchObject({ law: 'robbing the fallen' });
    });
  });
});

test('hands: a one-handed thing goes in either, and what is there makes way', () => {
  const world = { system: BUILT_IN['d20-fantasy'], items: { ...ITEMS, ...GEAR } };
  const list = [
    { id: 'i1', itemId: 'sword', qty: 1, where: 'main-hand' },
    { id: 'i2', itemId: 'sword', qty: 1, where: 'pack' },
    { id: 'i3', itemId: 'bow', qty: 1, where: 'pack' },
    { id: 'i4', itemId: 'arrow', qty: 5, where: 'pack' },
  ];
  const where = (got) => got.list.map((e) => e.where);
  expect(where(moves.equip(world, list, 'i2'))).toEqual(['pack', 'main-hand', 'pack', 'pack']);
  const both = moves.equip(world, list, 'i2', 'off-hand');
  expect(where(both)).toEqual(['main-hand', 'off-hand', 'pack', 'pack']);
  expect(moves.equip(world, both.list, 'i3').put.map((e) => e.id)).toEqual(['i1', 'i2']);
  expect(moves.equip(world, list, 'i1').refused).toMatch(/already have/);
  expect(moves.equip(world, list, 'i1', 'head').refused).toMatch(/doesn't go there/);
  expect(moves.equip(world, list, 'i4').refused).toMatch(/isn't something to wear/);
  expect(moves.equip(world, list, 'i9').refused).toBe(moves.NOT_YOURS);
  // A system with the module off has nowhere to wear anything.
  const off = { ...world, system: { ...world.system, modules: { items: false } } };
  expect(moves.equip(off, list, 'i2').refused).toMatch(/isn't something to wear/);
});

test('what the page sends is checked, and only what its act is told is kept', () => {
  const read = (action) => itemActions.read({ verb: 'item', ...action });
  expect(read({ act: 'take', item: 'left:1', from: 'map', slot: 'body' })).toEqual({
    verb: 'item',
    act: 'take',
    item: 'left:1',
    from: 'map',
  });
  expect(read({ act: 'drop', item: 'i1', forGood: true })).toMatchObject({ forGood: true });
  for (const bad of [
    {},
    { act: 'constructor', item: 'i1' },
    { act: 'take', item: 'i1' },
    { act: 'take', item: 'i1', from: 'map', qty: 0 },
    { act: 'take', item: 'i1', from: 'map', qty: 1.5 },
    { act: 'take', item: 'a.b', from: 'map' },
    { act: 'take', item: 'i1', from: 'object:a.b' },
    { act: 'take-all' },
    { act: 'take-all', things: [] },
    { act: 'take-all', things: [{ item: 'i1' }] },
    { act: 'take-all', things: [{ item: 'i1', from: 'map', qty: 2 }] },
    { act: 'take-all', things: Array(61).fill({ item: 'i1', from: 'map' }) },
    { act: 'search', from: 'odo' },
    { act: 'put', item: 'i1' },
    { act: 'stow', item: 'i1' },
    { act: 'drop', item: 'i1', forGood: 'yes' },
    { act: 'equip', item: 'i1', slot: 3 },
  ]) {
    expect(read(bad)).toBeNull();
  }
  expect(itemActions.read({ verb: 'object', act: 'take' })).toBeNull();
  // A typed action the model happens to call "item" is one like any other.
  const world = { system: BUILT_IN['d20-fantasy'], items: {}, characters: {}, battleMaps: {} };
  const save = { character: { name: 'Tam', items: [] } };
  const typed = evaluate(
    { verb: 'item', targets: [], params: { act: 'juggle' } },
    {},
    save,
    20,
    world
  );
  expect(typed.outcome).not.toBe('blocked');
  expect(typed.ruled).toBeUndefined();
});
