'use strict';

/**
 * The GM and items (planning/inventory.md §4.6, IV5, IV8, RI14; L-776 /
 * #1110): functions/loom-turn/item-changes.js, under both built-in systems
 * (MD2), on the stocked vault (./helpers/stocked.js):
 *
 *   - NARRATE's `itemChanges` as given, well formed;
 *   - an addition: a catalog item, a soft one with no numbers, something lying
 *     in sight taken from where it lies and never doubled; a one-of-a-kind
 *     thing that is elsewhere refused, wherever it is;
 *   - past twice the carrying limit: left at their feet on a battle map, else
 *     refused with a line;
 *   - a removal: only what they carry, a bag with what is in it, or put down;
 *   - what the prompts say of the player's things, and never say.
 *
 * Pure; no emulator. Run: cd tests && npx jest loom-item-changes.test --verbose
 */

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const story = require('../functions/loom-turn/item-changes');
const { validateSave } = require('../functions/loom-models');
const { figures } = require('../functions/loom-modules/combat');
const { carried, placed } = require('../functions/loom-modules/items');
const { STOCKED, ITEMS, GEAR, STAT_BLOCKS, ODO } = require('./helpers/stocked');

const base = { description: '', value: 0, stackable: false, weight: 1 };
const MORE = {
  crown: { ...base, id: 'crown', name: 'Tide Crown', kind: 'treasure', unique: true },
  anvil: { ...base, id: 'anvil', name: 'Anvil', kind: 'other', weight: 500 },
};

describe('as the model gives them', () => {
  test('only what is well formed, clipped and at most eight', () => {
    expect(
      story.sanitize([
        {
          change: 'add',
          item: ' Rope ',
          reason: ' a gift ',
          kind: 'other',
          weight: 5,
          damage: '9d9',
        },
        { change: 'remove', item: 'i1', qty: '2', reason: 7, dropped: true },
        { change: 'steal', item: 'Rope' },
        { change: 'add', item: '' },
        { change: 'add', item: 'Rope', qty: 0 },
        { change: 'add', item: 'Rope', qty: 1.5 },
        { change: 'add', item: 'Coin', qty: 1e9, reason: 'x'.repeat(900) },
        'Rope',
        null,
      ])
    ).toEqual([
      { change: 'add', item: 'Rope', reason: 'a gift', kind: 'other', weight: 5 },
      { change: 'remove', item: 'i1', qty: 2, reason: '', dropped: true },
      { change: 'add', item: 'Coin', qty: 999, reason: 'x'.repeat(200) },
    ]);
    expect(story.sanitize('Rope')).toEqual([]);
    const many = Array.from({ length: 20 }, () => ({ change: 'add', item: 'Rope' }));
    expect(story.sanitize(many)).toHaveLength(story.MAX_CHANGES);
  });
});

describe.each(Object.keys(BUILT_IN))('the GM and items under %s', (id) => {
  const system = BUILT_IN[id];
  const FAR = {
    id: 'bm_far',
    name: 'The far hall',
    width: 4,
    height: 4,
    geometry: { items: [{ id: 'item-crown', itemId: 'crown', at: [2.5, 2.5] }] },
  };
  // The vault, with Odo the player's side of the wall. `odo` and `far` change them.
  const worldWith = ({ limit = null, odo = {}, far = FAR } = {}) => ({
    id: 'w',
    system,
    carry: { unit: 'lb', limit },
    items: { ...ITEMS, ...GEAR, ...MORE },
    statBlocks: STAT_BLOCKS,
    factions: {},
    places: {},
    locations: {
      loc_a: { id: 'loc_a', name: 'The Vaults', battleMap: { mapId: 'bm_vault' } },
      loc_b: { id: 'loc_b', name: 'The road' },
    },
    characters: { chr_odo: { ...ODO({ locationId: 'loc_a' }), ...odo } },
    battleMaps: { bm_vault: STOCKED(), bm_far: far },
  });
  const HAVE = [
    { id: 'i1', itemId: 'mail', qty: 1, where: 'body' },
    { id: 'i2', itemId: 'bow', qty: 1, where: 'main-hand' },
    { id: 'i3', itemId: 'arrow', qty: 6, where: 'pack' },
    { id: 'i4', itemId: 'sack', qty: 1, where: 'pack' },
    { id: 'i5', soft: carried.softItem({ name: 'a lantern', weight: 2 }), qty: 1, where: 'i4' },
  ];
  const saveWith = (fields = {}, things = HAVE) => ({
    ownerUid: 'u',
    worldId: 'w',
    name: 'Voyage',
    character: { name: 'Tam', items: things, sheet: sheets.defaultSheet(system) },
    location: 'loc_a',
    mapId: 'bm_vault',
    cell: { x: 2, y: 5 },
    turn: { n: 1, ap: 20, kept: 0, plan: null },
    ...fields,
  });
  const ROAD = { location: 'loc_b', mapId: null, cell: null };
  // Changes applied to a save, as COMMIT does, and the save after.
  const run = (changes, { world = worldWith(), save = saveWith(), ...options } = {}) => {
    const now = JSON.parse(JSON.stringify(save));
    const seen = figures.withFigures(world, now);
    const out = story.apply(
      seen,
      now,
      story.sanitize([].concat(changes).map((c) => ({ reason: 'the story', ...c }))),
      options
    );
    const things = Object.fromEntries(
      carried.itemsOf(now).map((e) => [carried.thingOf(world, e).name, e.qty])
    );
    return { ...out, save: now, things, world: seen };
  };
  const add = (item, more) => ({ change: 'add', item, ...more });
  const remove = (item, more) => ({ change: 'remove', item, ...more });

  test('a catalog item by id or name, numbers and all, with its reason on record', () => {
    for (const name of ['shield', 'the Shield']) {
      const got = run(add(name, { reason: 'for saving his ship', kind: 'other', weight: 99 }));
      expect(got.save.character.items.at(-1)).toEqual({
        id: 'i6',
        itemId: 'shield',
        qty: 1,
        where: 'pack',
      });
      expect(got.accepted).toEqual([
        {
          change: 'add',
          item: 'Shield',
          itemId: 'shield',
          qty: 1,
          reason: 'for saving his ship',
          to: 'pack',
        },
      ]);
      expect(got.lines).toEqual(['You now have the Shield.']);
      expect(got.invented).toEqual([]);
    }
    // More arrows join the stack.
    expect(run(add('arrow', { qty: 4 }), { save: saveWith(ROAD) }).things.Arrow).toBe(10);
  });

  test('a soft item: a name and what it is like, and no numbers', () => {
    const got = run([
      add('Pearl comb', {
        qty: 2,
        kind: 'treasure',
        value: 40,
        weight: 0.1,
        description: 'Carved with gulls.',
        attack: { damage: '4d6' },
        modifiers: [{ target: 'ac', add: 5 }],
      }),
      add('Odd lump', { kind: 'nonsense', value: -5 }),
    ]);
    const comb = {
      name: 'Pearl comb',
      kind: 'treasure',
      value: 40,
      weight: 0.1,
      description: 'Carved with gulls.',
    };
    const lump = { name: 'Odd lump', kind: 'other', value: 0, weight: 0, description: '' };
    expect(got.save.character.items.slice(-2)).toEqual([
      { id: 'i6', soft: comb, qty: 2, where: 'pack' },
      { id: 'i7', soft: lump, qty: 1, where: 'pack' },
    ]);
    expect(got.invented).toEqual([comb, lump]);
    expect(validateSave(got.save).errors.filter((e) => /items/.test(e))).toEqual([]);
    // The same again joins it.
    const again = run(add('pearl comb', { ...comb, qty: 1 }), { save: got.save });
    expect(again.things['Pearl comb']).toBe(3);
  });

  test('what lies in sight is taken from there, and never doubled', () => {
    for (const name of ['item:item-key', 'key', 'the brass key']) {
      const got = run(add(name));
      expect(got.things['Brass Key']).toBe(1);
      expect(got.save.mapItems.bm_vault.taken).toEqual({ 'item-key': 1 });
      // Gone from the map: a second is not that one, but a new one of the kind.
      expect(story.atHand(got.world, got.save).map((h) => h.ref)).toEqual(['item:item-arrows']);
    }
    // Some of a stack, and all of it when no number is given.
    expect(run(add('item:item-arrows', { qty: 5 })).things.Arrow).toBe(11);
    expect(run(add('item:item-arrows')).things.Arrow).toBe(26);
    // An open chest's, and a searched man's.
    const open = saveWith({ objects: { bm_vault: { chest: 'open' } } });
    const got = run(add('Short Sword'), { save: open });
    expect(got.things['Short Sword']).toBe(1);
    expect(got.save.mapItems.bm_vault.held).toEqual({ chest: [] });
    const down = saveWith({
      figures: { chr_odo: { down: true, dead: true } },
      searched: { chr_odo: true },
    });
    expect(run(add('person:chr_odo/c1'), { save: down }).save.carried).toEqual({ chr_odo: [] });
  });

  test('what is out of sight or hidden can’t be reached for by its id', () => {
    for (const ref of [
      'item:item-gem',
      'item:item-letter',
      'object:chest/1',
      'person:chr_odo/c1',
    ]) {
      const got = run(add(ref));
      expect(got.refused).toEqual([{ change: expect.anything(), why: 'not in sight' }]);
      expect(got.save).toEqual(saveWith());
    }
  });

  test('a one-of-a-kind thing that is elsewhere can’t be handed over', () => {
    const elsewhere = 'there is one, and it is elsewhere';
    const refused = (item, options) => {
      const got = run(add(item), options);
      expect(got.accepted).toEqual([]);
      expect(carried.itemsOf(got.save)).toEqual(HAVE);
      return got.refused[0].why;
    };
    // Behind the vault's wall; on another map; there or not, by its name.
    expect(refused('gem')).toBe(elsewhere);
    expect(refused('crown')).toBe(elsewhere);
    expect(refused('the Tide Crown')).toBe(elsewhere);
    // On someone who isn't here, or in a chest somewhere this save put it.
    const bare = { ...FAR, geometry: {} };
    const odo = { carries: [{ id: 'c1', itemId: 'crown' }] };
    expect(refused('crown', { world: worldWith({ far: bare, odo }) })).toBe(elsewhere);
    const put = saveWith({
      mapItems: { bm_vault: { held: { chest: [{ id: 'left:1', itemId: 'crown', qty: 1 }] } } },
    });
    expect(refused('crown', { world: worldWith({ far: bare }), save: put })).toBe(elsewhere);
    // Nowhere in the world, it can be; and then they have it.
    const got = run([add('crown'), add('crown')], { world: worldWith({ far: bare }) });
    expect(got.things['Tide Crown']).toBe(1);
    expect(got.refused[0].why).toBe('they have it');
    // Taken from its place and since lost, it can come back.
    const lost = saveWith({ mapItems: { bm_far: { taken: { 'item-crown': 1 } } } });
    expect(run(add('crown'), { save: lost }).things['Tide Crown']).toBe(1);
  });

  test('someone present hands over the one they have, and has it no more', () => {
    const world = worldWith({
      far: { ...FAR, geometry: {} },
      odo: {
        carries: [
          { id: 'c1', itemId: 'crown' },
          { id: 'c2', itemId: 'ring' },
        ],
      },
    });
    const got = run(add('crown'), { world, present: ['chr_odo'] });
    expect(got.things['Tide Crown']).toBe(1);
    expect(got.save.carried.chr_odo.map((e) => e.itemId)).toEqual(['ring']);
  });

  test('past twice the limit: at their feet on a battle map, else refused with a line', () => {
    const world = worldWith({ limit: 100 });
    const got = run(add('anvil'), { world });
    expect(got.things.Anvil).toBeUndefined();
    expect(got.accepted[0]).toMatchObject({ item: 'Anvil', to: 'feet' });
    expect(got.lines).toEqual(["You can't carry the Anvil as well: it is left at your feet."]);
    expect(placed.lyingOn(world.battleMaps.bm_vault, got.save).at(-1)).toMatchObject({
      itemId: 'anvil',
      at: [12.5, 27.5],
    });
    expect(story.atHand(got.world, got.save).map((h) => h.entry.itemId)).toContain('anvil');
    // A soft one as well.
    expect(run(add('Millstone', { weight: 900 }), { world }).accepted[0].to).toBe('feet');
    const off = run(add('anvil'), { world, save: saveWith(ROAD) });
    expect(off.accepted).toEqual([]);
    expect(off.refused[0].why).toBe('too much to carry');
    expect(off.lines[0]).toMatch(/^You can't carry any more: .* The Anvil stays behind\.$/);
    expect(off.save).toEqual(saveWith(ROAD));
    // What lies there already stays where it lies.
    const heavy = saveWith({
      mapItems: { bm_vault: { left: [{ id: 'left:1', itemId: 'anvil', qty: 1, at: [12, 27] }] } },
    });
    const lifted = run(add('item:left:1'), { world, save: heavy });
    expect(lifted.save).toEqual(heavy);
    expect(lifted.lines[0]).toMatch(/The Anvil stays where it is\.$/);
  });

  test('removed: what they carry, by id or name; what they don’t is refused', () => {
    const got = run([remove('i3', { qty: 2 }), remove('Long Bow', { reason: 'it snapped' })]);
    expect(got.things).toMatchObject({ Arrow: 4, 'Mail Shirt': 1 });
    expect(got.things['Long Bow']).toBeUndefined();
    expect(got.accepted[1]).toEqual({
      change: 'remove',
      item: 'Long Bow',
      itemId: 'bow',
      qty: 1,
      reason: 'it snapped',
    });
    expect(got.lines).toEqual([
      'You no longer have Arrow × 2.',
      'You no longer have the Long Bow.',
    ]);
    // More than there are is all there are.
    expect(run(remove('arrow', { qty: 50 })).accepted[0].qty).toBe(6);
    for (const name of ['shield', 'Golden Fleece', 'i99']) {
      const none = run(remove(name));
      expect(none).toMatchObject({ accepted: [], lines: [] });
      expect(none.refused).toEqual([
        {
          change: { change: 'remove', item: name, reason: 'the story' },
          why: "they don't carry it",
        },
      ]);
      expect(none.save).toEqual(saveWith());
    }
  });

  test('a bag goes with what is in it; put down, it all lies there', () => {
    const got = run(remove('sack'));
    expect(got.things).toEqual({ 'Mail Shirt': 1, 'Long Bow': 1, Arrow: 6 });
    expect(got.lines).toEqual(['You no longer have the Sack and the lantern.']);
    const down = run(remove('sack', { dropped: true }));
    expect(down.lines).toEqual(['You put down the Sack and the lantern.']);
    expect(down.save.mapItems.bm_vault.left).toMatchObject([
      { itemId: 'sack', at: [12.5, 27.5] },
      { soft: { name: 'a lantern' }, at: [12.5, 27.5] },
    ]);
  });

  test('what the rules moved this turn isn’t added again; an ended story changes nothing', () => {
    const ruled = run([add('key'), remove('bow')], { ruled: true });
    expect(ruled.refused[0].why).toBe('the rules moved it already');
    expect(ruled.accepted).toHaveLength(1);
    const ended = run(add('shield'), { save: saveWith({ ended: { how: 'died' } }) });
    expect(ended.accepted).toEqual([]);
  });

  test('a system with no items module still carries things', () => {
    const world = { ...worldWith({ limit: 1 }), system: { ...system, modules: { items: false } } };
    expect(run(add('anvil'), { world }).things.Anvil).toBe(1);
    expect(story.narrateSection(world, saveWith())).toContain('Wielding: nothing.');
  });

  test('what NARRATE is told: worn, wielded, carried, lying in sight and to hand over', () => {
    const world = worldWith({ limit: 5 });
    const said = story.narrateSection(figures.withFigures(world, saveWith()), saveWith(), {
      present: ['chr_odo'],
    });
    expect(said).toContain('Wearing: the Mail Shirt [i1].');
    expect(said).toContain('Wielding: the Long Bow [i2].');
    expect(said).toContain(
      'Carrying: Arrow × 6 [i3]; the Sack [i4]; in the Sack: the lantern [i5].'
    );
    expect(said).toContain('They carry more than they can well manage.');
    expect(said).toContain(
      "Lying in sight: the Brass Key [item:item-key] at (2, 6), which is Odo's (Worn smooth.); " +
        'Arrow × 20 [item:item-arrows] at (3, 5).'
    );
    expect(said).toContain('shield (Shield)');
    expect(said).toContain('"itemChanges"');
    // A free look can't change any of it, so isn't told how.
    const look = story.narrateSection(figures.withFigures(world, saveWith()), saveWith(), {
      looking: true,
    });
    expect(look).toContain('Lying in sight:');
    expect(look).not.toMatch(/itemChanges|\(Shield\)/);
    // Never what is hidden, behind the wall, in a shut chest or on someone, nor
    // a one-of-a-kind thing that is elsewhere, or what a letter says.
    expect(said).not.toMatch(/item-letter|item-gem|object:chest|person:|Tide Crown|Sea Gem|mill/);
    const has = worldWith({
      far: { ...FAR, geometry: {} },
      odo: { carries: [{ id: 'c1', itemId: 'crown' }] },
    });
    expect(story.narrateSection(has, saveWith(), { present: ['chr_odo'] })).toContain(
      'crown (Tide Crown, one of a kind: Odo has it)'
    );
  });

  test('what INTERPRET is told, and what it can aim at', () => {
    const seen = figures.withFigures(worldWith(), saveWith());
    const said = story.interpretSection(seen, saveWith());
    expect(said).toContain('Wielding: the Long Bow [i2].');
    expect(said).toContain("[item:item-key] at (2, 6), which is Odo's");
    expect(said).not.toContain('itemChanges');
    expect(story.lyingEntities(seen, saveWith())).toEqual([
      { id: 'item:item-key', name: 'Brass Key', kind: 'thing lying here' },
      { id: 'item:item-arrows', name: 'Arrow', kind: 'thing lying here' },
    ]);
    expect(story.lyingEntities(seen, saveWith(ROAD))).toEqual([]);
  });
});
