'use strict';

/**
 * Gear that counts (planning/inventory.md §4.2, §4.6; L-777 / #1111):
 * functions/loom-modules/items/gear.js and what reads it, under both built-in
 * systems (MD2), with AP on and off where it matters:
 *
 *   - attacks are the sheet's own, then the wielded weapons', then unarmed; put
 *     away, a weapon gives none, and a system's starting attacks aren't read;
 *   - what is worn raises Armour under the d20 and the defence under the dice
 *     pool, named in the breakdown; soft items, misfits and a system with the
 *     items module off give nothing;
 *   - shots use up arrows, and with none left a bow is refused with no AP spent,
 *     and isn't readied;
 *   - a consumable restores, ends or puts on a condition and is used up; one that
 *     would do nothing, or isn't there, is refused and kept;
 *   - reactions and the fight menu offer only the attacks they now have;
 *   - foes fight as they did, whatever they carry.
 *
 * Pure; no emulator. Run: cd tests && npx jest loom-gear.test --verbose
 */

const { BUILT_IN, validateSystem } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const checks = require('../functions/loom-canon/checks');
const apRules = require('../functions/loom-canon/ap');
const { evaluate } = require('../functions/loom-turn/adjudicate');
const { combatView } = require('../functions/loom-turn/map-view');
const itemActions = require('../functions/loom-turn/item-actions');
const { applyStateMutations } = require('../functions/loom-models');
const { attacks, strike, reactions, figures } = require('../functions/loom-modules/combat');
const levelUp = require('../functions/loom-modules/advancement/level-up');
const { gear, carried } = require('../functions/loom-modules/items');
const { ATTACKS, GEAR, catalogOf, carry } = require('./helpers/weapons');

const copy = (v) => JSON.parse(JSON.stringify(v));
const freeze = (value) => {
  if (value && typeof value === 'object') Object.values(value).forEach(freeze);
  return Object.freeze(value);
};
const ROOM = {
  id: 'bm',
  name: 'The yard',
  width: 12,
  height: 5,
  entries: [{ id: 'in', x: 0, y: 2 }],
  exits: [],
  features: [],
  walls: [],
  doors: [],
  obstacles: [],
  hazards: [],
};
const FOE = { x: 6, y: 2 };

describe.each(
  Object.keys(BUILT_IN).flatMap((id) => [
    [id, 'AP on'],
    [id, 'AP off'],
  ])
)('gear under %s, %s', (id, points) => {
  const off = points === 'AP off';
  const system = off ? { ...BUILT_IN[id], ap: false } : BUILT_IN[id];
  const G = GEAR[id];
  const costs = apRules.settingsOf(system).costs;
  const d20 = id === 'd20-fantasy';

  const worldWith = (over = {}) =>
    freeze({
      id: 'w',
      system,
      items: catalogOf(id),
      locations: { yard: { id: 'yard', name: 'The yard', battleMap: { mapId: 'bm' } } },
      battleMaps: { bm: ROOM },
      places: {},
      factions: {},
      regions: {},
      lore: {},
      characters: {
        ash: {
          id: 'ash',
          name: 'Ash',
          description: '',
          side: 'hostile',
          locationId: 'yard',
          cell: FOE,
          sheet: sheets.defaultSheet(system),
          carries: [{ id: 'c1', itemId: G.armour.id }],
        },
      },
      ...over,
    });
  // A save as every reader of it sees it: with its gear worked out.
  const saveWith = (things, { sheet = {}, world = worldWith(), ...fields } = {}) => {
    const items = Array.isArray(things) ? things : carry(id, things);
    const save = {
      location: 'yard',
      mapId: 'bm',
      cell: { x: 5, y: 2 },
      character: { name: 'Tam', items, sheet: { ...sheets.defaultSheet(system), ...sheet } },
      turn: { n: 1, ap: 20, kept: 0, plan: null },
      ...fields,
    };
    return sheets.withAp(save, system, world);
  };
  const sheetWith = (things, options) => saveWith(things, options).character.sheet;
  const ids = (sheet) => attacks.attacksOf(system, sheet).map((a) => a.id);
  const unarmed = attacks.unarmedOf(system).id;
  const [melee, ranged] = ATTACKS[id].map((a) => a.id);

  // An action done on a save: its resolution, and the save after COMMIT.
  const act = (save, action, { world = worldWith(), dice = 10 } = {}) => {
    const { verb, targets = [], ...params } = action;
    const resolution = evaluate(
      { verb, targets, params },
      {},
      freeze(copy(save)),
      dice,
      figures.withFigures(world, save)
    );
    const after = copy(save);
    applyStateMutations(
      after,
      resolution.mutations.filter((m) => m.target === 'save')
    );
    Object.assign(after.character, gear.settle(after.character));
    return { resolution, line: resolution.constraints.join(' '), after };
  };
  const use = (save, item, options) => act(save, { verb: 'item', act: 'use', item }, options);
  const shoot = (save, options) =>
    act(save, { verb: 'attack', targets: ['ash'], attack: ranged }, options);
  const have = (save, key) =>
    carried.itemsOf(save).reduce((n, e) => n + (e.itemId === G[key].id ? e.qty : 0), 0);
  const unspent = (save) => (off ? !save.turn.acted : save.turn.ap === 20);

  test('attacks: the sheet’s own, then what is wielded, then unarmed', () => {
    expect(ids(sheetWith({}))).toEqual([unarmed]);
    expect(ids(sheetWith({ melee: 'main-hand' }))).toEqual([melee, unarmed]);
    // Put away, there is no sword attack.
    expect(ids(sheetWith({ melee: 'pack' }))).toEqual([unarmed]);
    const claw = { ...ATTACKS[id][0], id: 'claw', name: 'Claw' };
    expect(ids(sheetWith({ melee: 'main-hand' }, { sheet: { attacks: [claw] } }))).toEqual([
      'claw',
      melee,
      unarmed,
    ]);
    expect(ids(sheetWith({ melee: 'pack' }, { sheet: { attacks: [claw] } }))).toEqual([
      'claw',
      unarmed,
    ]);
    // Two of the same are one attack; its rank is the sheet's.
    const two = [...carry(id, { melee: 'main-hand' }), { ...carry(id, { melee: 'off-hand' })[0] }];
    two[1].id = 'i9';
    const sheet = sheetWith(two, { sheet: { attackRanks: { [melee]: 2 } } });
    expect(ids(sheet)).toEqual([melee, unarmed]);
    expect(attacks.attackOf(system, sheet, melee)).toMatchObject({ rank: 2, lethal: true });
  });

  test('a system’s starting attacks are accepted, with a warning, and not read', () => {
    const old = copy(system);
    old.modules.combat.attacks = ATTACKS[id];
    const { errors, warnings } = validateSystem(old);
    expect(errors).toEqual([]);
    expect(warnings.join(' ')).toContain('modules.combat.attacks is retired (L-777)');
    expect(attacks.attacksOf(old, sheets.defaultSheet(old)).map((a) => a.id)).toEqual([unarmed]);
    expect(BUILT_IN[id].modules.combat).not.toHaveProperty('attacks');
    expect(validateSystem(copy(system)).warnings.join(' ')).not.toContain('retired');
    old.modules.combat.attacks = [{ id: 'x' }];
    expect(validateSystem(old).errors.length).toBeGreaterThan(0);
  });

  test('armour raises what a blow must reach, named in the roll', () => {
    const attack = attacks.attackOf(system, null, unarmed);
    // The same dice at the player bare, in armour, and with it in the pack.
    const at = (sheet) =>
      strike.strike(system, {
        attacker: { name: 'Ash', sheet: sheets.defaultSheet(system) },
        attack,
        targets: [{ id: 'player', name: 'you', sheet }],
        dice: () => 5,
      }).results[0];
    const bare = at(sheetWith({}));
    const worn = at(sheetWith({ armour: 'body' }));
    const packed = at(sheetWith({ armour: 'pack' }));
    expect(packed.difficulty).toBe(bare.difficulty);
    expect(worn.difficulty).toBe(bare.difficulty + (d20 ? 4 : 1));
    const line = d20 ? worn.defenceLine : worn.opposed.line;
    expect(line).toContain(G.armour.name);
    expect(d20 ? bare.defenceLine : bare.opposed.line).not.toContain(G.armour.name);
  });

  test('worn things change the sheet’s scores, ranks and maxima, and a check names them', () => {
    const attribute = system.sheet.attributes[0];
    const skill = system.sheet.skills[0];
    const items = {
      ...catalogOf(id),
      gloves: {
        ...G.armour,
        id: 'gloves',
        name: 'Grip Gloves',
        slot: 'head',
        modifiers: { [skill.id]: '1', checks: '1' },
      },
    };
    const world = worldWith({ items });
    const list = [{ id: 'i1', itemId: 'gloves', qty: 1, where: 'head' }];
    const save = saveWith(list, { world });
    const view = sheets.characterView(system, save.character, 0, { world });
    expect(view.skills.find((k) => k.id === skill.id).rank).toBe(1);
    expect(view.gear).toEqual([
      { id: 'i1', name: 'Grip Gloves', changes: [`${skill.name} +1`, 'Every check +1'] },
    ]);
    const roll = checks.rollCheck(system, {
      check: { skill: skill.id },
      character: save.character,
      dice: () => 5,
    });
    expect(roll.breakdown.named).toContain(`${skill.name} with Grip Gloves (1)`);
    expect(roll.breakdown.named).toContain('Grip Gloves (1)');
    expect(roll.breakdown.named).not.toContain(`${attribute.name} with`);
    // A charm raises the most they can have; taken off, what they have goes with it.
    const full = sheets.maxima(system, sheetWith({})).health;
    const charmed = saveWith(
      { charm: 'neck' },
      { sheet: { resources: { ...sheetWith({}).resources, health: { current: full + 3 } } } }
    );
    expect(sheets.maxima(system, charmed.character.sheet).health).toBe(full + 3);
    expect(charmed.character.sheet.resources.health.current).toBe(full + 3);
    expect(sheets.validateSheet(system, charmed.character.sheet)).toEqual([]);
    const off2 = {
      ...charmed,
      character: { ...charmed.character, items: carry(id, { charm: 'pack' }) },
    };
    const bare = sheets.withAp(off2, system, worldWith()).character.sheet;
    expect(bare.resources.health.current).toBe(full);
    expect(bare).not.toHaveProperty('gear');
  });

  test('derived values and the defence on the Character panel', () => {
    const view = (things) => {
      const save = saveWith(things);
      return sheets.characterView(system, save.character, 0, { world: worldWith() });
    };
    const armour = (v) => (v.derived.find((d) => d.id === 'Armour') || {}).value;
    if (d20) expect(armour(view({ armour: 'body' }))).toBe(armour(view({})) + 4);
    expect(view({ armour: 'body' }).gear).toEqual([
      { id: 'i1', name: G.armour.name, changes: [d20 ? 'Armour +4' : 'Defence +1'] },
    ]);
    expect(view({ armour: 'pack' }).gear).toEqual([]);
    const shown = view({ ranged: 'main-hand', ammo: ['pack', 3] }).attacks;
    expect(shown[0]).toMatchObject({ id: ranged, uses: { name: G.ammo.name, left: 3 } });
  });

  test('a soft item, a misfit, and a system with items off give nothing', () => {
    const soft = {
      id: 'i1',
      soft: carried.softItem({ name: 'Sword' }),
      qty: 1,
      where: 'main-hand',
    };
    expect(gear.gearOf(worldWith(), saveWith([soft]))).toBeNull();
    expect(gear.gearOf(worldWith(), saveWith({ misfit: 'head' }))).toBeNull();
    expect(gear.linesOf(worldWith(), saveWith({}), G.misfit)).toEqual([]);
    const none = { ...system, modules: { ...system.modules, items: false } };
    const world = worldWith({ system: none });
    const save = saveWith({ melee: 'main-hand', armour: 'body', potion: 'pack' });
    expect(gear.gearOf(world, save)).toBeNull();
    expect(gear.useOf(world, save.character.items[2])).toBeNull();
  });

  test('a shot uses one up, from the pack first and then a bag', () => {
    const save = saveWith({ ranged: 'main-hand', ammo: ['pack', 2] });
    const { resolution, after } = shoot(save);
    expect(['success', 'failure']).toContain(resolution.outcome);
    expect(have(after, 'ammo')).toBe(1);
    expect(after.character.sheet.gear).not.toHaveProperty('spent');
    const list = [
      { id: 'i1', itemId: G.ammo.id, qty: 2, where: 'i9' },
      { id: 'i2', itemId: G.ammo.id, qty: 1, where: 'pack' },
    ];
    expect(gear.usedUp(list, G.ammo.id, 2)).toEqual([{ ...list[0], qty: 1 }]);
  });

  test('with none left it is refused, before any AP is spent, and isn’t readied', () => {
    const save = saveWith({ ranged: 'main-hand' });
    const { resolution, line, after } = shoot(save);
    expect(resolution).toMatchObject({ outcome: 'blocked', plain: true });
    expect(line).toBe(`You're out of ${G.ammo.name.toLowerCase()}s.`);
    expect(unspent(after)).toBe(true);
    const fight = {
      round: 1,
      turn: 'player',
      order: ['player', 'ash'],
      combatants: {
        player: { kind: 'player', side: 'party', name: 'You', initiative: 9 },
        ash: { kind: 'character', side: 'hostile', name: 'Ash', initiative: 1 },
      },
    };
    const ready = act({ ...save, fight }, { verb: 'ready', attack: ranged });
    expect(ready.resolution.outcome).toBe('blocked');
    expect(ready.line).toContain("You're out of");
  });

  test('the fight menu and reactions offer only what they now have', () => {
    const offered = (things) => combatView(worldWith(), saveWith(things)).attacks;
    expect(offered({ melee: 'main-hand', ranged: 'pack' }).map((a) => a.id)).toEqual([
      melee,
      unarmed,
    ]);
    const bow = offered({ melee: 'pack', ranged: 'main-hand', ammo: ['pack', 4] });
    expect(bow.map((a) => a.id)).toEqual([ranged, unarmed]);
    expect(bow[0].uses).toEqual({ name: G.ammo.name, left: 4 });
    expect(reactions.meleeOf(system, sheetWith({ melee: 'main-hand' })).id).toBe(melee);
    expect(reactions.meleeOf(system, sheetWith({ melee: 'pack' })).id).toBe(unarmed);
    // A readied attack whose weapon has been put away doesn't go off.
    const walk = (sheet) =>
      reactions.reactToWalk(system, {
        map: ROOM,
        doors: {},
        fight: {
          round: 2,
          combatants: {
            player: { side: 'party', kept: 20, readied: { attack: melee } },
            ash: { side: 'hostile', kept: 0 },
          },
        },
        mover: { id: 'ash', side: 'hostile', name: 'Ash', sheet: sheets.defaultSheet(system) },
        from: { x: 8, y: 2 },
        path: [{ x: 7, y: 2 }, FOE],
        fighters: [{ id: 'player', side: 'party', name: 'You', cell: { x: 5, y: 2 }, sheet }],
        dice: (sides) => sides,
      }).struck;
    expect(walk(sheetWith({ melee: 'main-hand' }))).toHaveLength(1);
    expect(walk(sheetWith({ melee: 'pack' }))).toEqual([]);
  });

  const hurt = (n) => ({
    resources: { ...sheets.defaultSheet(system).resources, health: { current: n } },
  });

  test('a potion restores, at its price, and is used up', () => {
    const save = saveWith({ potion: ['pack', 2] }, { sheet: hurt(1) });
    const { resolution, line, after } = use(save, 'i1', { dice: 1 });
    expect(resolution).toMatchObject({ outcome: 'success', ruled: true, item: { act: 'use' } });
    const got = after.character.sheet.resources.health.current;
    expect(got).toBeGreaterThan(1);
    expect(line).toMatch(new RegExp(`^You use the ${G.potion.name}\\. .+: 1 → ${got}\\.`));
    expect(have(after, 'potion')).toBe(1);
    if (off) expect(after.turn.acted).toBe(true);
    else expect(after.turn.ap).toBe(20 - costs.object);
    // Never past the most they can have.
    const full = sheets.maxima(system, save.character.sheet).health;
    const near = saveWith({ potion: 'pack' }, { sheet: hurt(full - 1) });
    const drunk = use(near, 'i1', { dice: 4 }).after;
    expect(drunk.character.sheet.resources.health.current).toBe(full);
    // The last one is gone, and then there is none to use.
    expect(have(drunk, 'potion')).toBe(0);
    const none = use({ ...drunk, turn: save.turn }, 'i1');
    expect(none.resolution).toMatchObject({ outcome: 'blocked', plain: true });
    expect(unspent(none.after)).toBe(true);
  });

  test('one that would do nothing is kept, and so is what can’t be used', () => {
    const save = saveWith({ potion: 'pack', tonic: 'pack', melee: 'pack' });
    for (const [item, key] of [
      ['i1', 'potion'],
      ['i2', 'tonic'],
    ]) {
      const { resolution, line, after } = use(save, item);
      expect(resolution.outcome).toBe('blocked');
      expect(line).toBe(`The ${G[key].name} would do nothing for you now.`);
      expect(have(after, key)).toBe(1);
      expect(unspent(after)).toBe(true);
    }
    expect(use(save, 'i3').line).toContain("isn't something to use up");
  });

  test('a tonic ends its condition at its own cost; an ale puts one on', () => {
    const [ends] = G.tonic.use.clears;
    const ill = [{ condition: ends, duration: { turns: 9 }, since: 0 }];
    const save = saveWith({ tonic: 'pack', ale: 'pack' }, { sheet: { conditions: ill } });
    const better = use(save, 'i1').after;
    expect(better.character.sheet.conditions).toEqual([]);
    if (!off) expect(better.turn.ap).toBe(18);
    const { line, after } = use(save, 'i2');
    expect(after.character.sheet.conditions.map((c) => c.condition)).toEqual([ends, 'slowed']);
    expect(line).toContain("You're Slowed");
  });

  test('a typed "drink the potion" is Use, at the thing alone', () => {
    const save = saveWith({ potion: 'pack', melee: 'pack' }, { sheet: hurt(1) });
    const read = (verb, targets, params) =>
      itemActions.typed(worldWith(), save, { verb, targets, params });
    const used = { verb: 'item', targets: [], params: { act: 'use', item: 'i1' } };
    expect(read('drink', ['i1'])).toEqual(used);
    expect(read('use', [`the ${G.potion.name.toLowerCase()}`])).toEqual(used);
    expect(read('use', ['i1', 'ash'])).toBeNull();
    expect(read('throw', ['i1'])).toBeNull();
    expect(read('use', ['i2'])).toBeNull();
    expect(read('drink', ['i1'], { plausibility: 'impossible' })).toBeNull();
  });

  test('the item card has its numbers in words, and what using it costs', () => {
    const save = saveWith(
      { melee: 'main-hand', ranged: 'pack', ammo: ['pack', 5], potion: 'pack', armour: 'pack' },
      { sheet: hurt(1) }
    );
    const view = carried.viewOf(worldWith(), save);
    const card = (key) => view.items.find((i) => i.itemId === G[key].id);
    expect(card('melee').numbers).toEqual([expect.stringMatching(/^\d+–\d+ \w+$/), 'Reach 5 ft']);
    expect(card('ranged').numbers).toContain(`Uses ${G.ammo.name} (you have 5)`);
    expect(card('armour').numbers).toEqual([d20 ? 'Armour +4' : 'Defence +1']);
    expect(card('potion').numbers[0]).toMatch(/^Restores \d+–\d+ /);
    expect(card('potion').use).toEqual(off ? {} : { cost: costs.object });
    expect(card('ammo')).not.toHaveProperty('numbers');
    expect(JSON.stringify(view)).not.toMatch(/mod\(|\dd\d/);
    const well = carried.viewOf(worldWith(), saveWith({ potion: 'pack' })).items[0];
    expect(well.use.no).toBe('It would do nothing for you now.');
  });

  test('foes fight by their stat blocks, whatever they carry', () => {
    const world = worldWith();
    const ash = figures.withFigures(world, saveWith({})).characters.ash;
    expect(attacks.attacksOf(system, ash.sheet).map((a) => a.id)).toEqual([unarmed]);
    expect(ash.sheet).not.toHaveProperty('gear');
    const { after } = act(saveWith({ melee: 'main-hand' }), {
      verb: 'attack',
      targets: ['ash'],
      attack: melee,
    });
    expect(after.figures.ash.sheet).not.toHaveProperty('gear');
  });

  test('a level’s new attack joins the sheet’s own, not what is wielded', () => {
    const growing = copy(system);
    const swing = { ...ATTACKS[id][0], id: 'sweep', name: 'Sweep' };
    growing.advancement = {
      ...growing.advancement,
      experience: {
        ...growing.advancement.experience,
        grants: { every: {}, at: { 2: { attacks: { choose: 1, from: [swing] } } } },
      },
    };
    const { errors } = validateSystem(growing);
    const sheet = { ...sheetWith({ melee: 'main-hand' }), xp: 1e6 };
    const world = worldWith({ system: growing });
    const choices = { attacks: ['sweep'] };
    const taken = errors.length ? null : levelUp.take(growing, sheet, choices, world);
    expect(errors).toEqual([]);
    expect(taken.errors).toEqual([]);
    expect(taken.sheet.attacks.map((a) => a.id)).toEqual(['sweep']);
    expect(ids(taken.sheet)).toEqual(['sweep', melee, unarmed]);
  });
});
