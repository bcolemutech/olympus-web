'use strict';

/**
 * Weapons and gear for the built-in systems (planning/inventory.md §4.2;
 * L-777 / #1111), whose own starting attacks are retired:
 *
 *   ATTACKS[systemId]      a melee and a ranged attack, as a sheet lists them:
 *                          a sword and a bow, a knife and a pistol
 *   armed(system, sheet)   a sheet that lists them, for a test of fighting that
 *                          isn't about what is carried
 *   GEAR[systemId]         the same as items of a world's catalog, `melee`,
 *                          `ranged` and the `ammo` it uses up, with armour
 *                          (`armour`), a charm that raises health (`charm`), a
 *                          `potion` that restores it, a `tonic` that ends one
 *                          condition and an `ale` that puts one on, and a
 *                          `misfit` that no longer fits
 *   catalogOf(systemId)    that gear by id, as a world has it
 *   carry(systemId, things) a save's entries of it: { melee: 'main-hand', ammo:
 *                          ['pack', 5] }
 */

const ATTACKS = {
  'd20-fantasy': [
    {
      id: 'sword',
      name: 'Sword',
      reach: 1,
      attack: '1d20 + mod(STR) + 2',
      damage: '1d8 + mod(STR)',
      type: 'slashing',
    },
    {
      id: 'bow',
      name: 'Bow',
      range: { normal: 16, long: 64 },
      attack: '1d20 + mod(DEX) + 2',
      damage: '1d6 + mod(DEX)',
      type: 'piercing',
    },
  ],
  'pool-scifi': [
    {
      id: 'knife',
      name: 'Knife',
      reach: 1,
      attack: 'count((Body + Melee)d10, >= 7)',
      damage: '1d2',
      type: 'kinetic',
    },
    {
      id: 'pistol',
      name: 'Pistol',
      range: { normal: 10, long: 30 },
      attack: 'count((Reflex + Shooting)d10, >= 7)',
      damage: '1d3',
      type: 'energy',
    },
  ],
};

const copy = (v) => JSON.parse(JSON.stringify(v));
// A copy of a built-in under another id has its own.
const listOf = (system) =>
  ATTACKS[system.checks.formula.startsWith('1d20') ? 'd20-fantasy' : 'pool-scifi'];
const armed = (system, sheet) => ({ ...sheet, attacks: copy(listOf(system)) });

const item = (id, name, kind, more) => ({
  id,
  name,
  kind,
  description: '',
  value: 0,
  weight: 1,
  stackable: false,
  ...more,
});
// A weapon that strikes with one of the attacks above.
const weapon = ({ id, name, ...attack }, more) =>
  item(id, name, 'weapon', { slot: 'main-hand', attack, ...more });

const GEAR = {
  'd20-fantasy': {
    melee: weapon(ATTACKS['d20-fantasy'][0]),
    ranged: weapon(ATTACKS['d20-fantasy'][1], { hands: 2, ammo: 'arrow' }),
    ammo: item('arrow', 'Arrow', 'other', { stackable: true, weight: 0.1 }),
    armour: item('leather', 'Leather Armour', 'armour', {
      slot: 'body',
      modifiers: { Armour: '4' },
    }),
    charm: item('amulet', 'Amulet of Vigour', 'treasure', {
      slot: 'neck',
      modifiers: { health: '3' },
    }),
    potion: item('potion', 'Healing Potion', 'consumable', {
      stackable: true,
      use: { restore: { health: '2d4 + 2' } },
    }),
    tonic: item('tonic', 'Antidote', 'consumable', {
      stackable: true,
      use: { clears: ['poisoned'], ap: 2 },
    }),
    ale: item('ale', 'Strong Ale', 'consumable', {
      stackable: true,
      use: { effect: { condition: 'slowed', duration: { turns: 2 } } },
    }),
    misfit: item('odd', 'Odd Hat', 'armour', { slot: 'head', modifiers: { Grit: '9' } }),
  },
  'pool-scifi': {
    melee: weapon(ATTACKS['pool-scifi'][0]),
    ranged: weapon(ATTACKS['pool-scifi'][1], { ammo: 'cell' }),
    ammo: item('cell', 'Power Cell', 'other', { stackable: true, weight: 0.1 }),
    armour: item('vest', 'Flak Vest', 'armour', { slot: 'body', modifiers: { defence: '1' } }),
    charm: item('implant', 'Med Collar', 'tool', { slot: 'neck', modifiers: { health: '3' } }),
    potion: item('medpatch', 'Med Patch', 'consumable', {
      stackable: true,
      use: { restore: { health: '1d3' } },
    }),
    tonic: item('clotter', 'Clotting Gel', 'consumable', {
      stackable: true,
      use: { clears: ['bleeding'], ap: 2 },
    }),
    ale: item('stims', 'Bad Stims', 'consumable', {
      stackable: true,
      use: { effect: { condition: 'slowed', duration: { turns: 2 } } },
    }),
    misfit: item('odd', 'Odd Hat', 'armour', { slot: 'head', modifiers: { Grit: '9' } }),
  },
};

// The catalog of a system's gear, by id, as a world has it.
const catalogOf = (systemId) =>
  Object.fromEntries(Object.values(GEAR[systemId]).map((i) => [i.id, i]));

// A save's entries: `{ melee: 'main-hand', ammo: ['pack', 5] }`, ids i1, i2… in order.
const carry = (systemId, things) =>
  Object.entries(things).map(([key, where], i) => {
    const [to, qty] = Array.isArray(where) ? where : [where, 1];
    return { id: 'i' + (i + 1), itemId: GEAR[systemId][key].id, qty, where: to };
  });

module.exports = { ATTACKS, armed, GEAR, catalogOf, carry };
