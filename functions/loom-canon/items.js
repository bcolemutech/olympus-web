'use strict';

/**
 * A world's catalog of items (planning/inventory.md §4.1; L-771 / #1105): what
 * can be carried, worn, wielded, found and used in it, kept at
 * `loom_worlds/{worldId}/items/{id}`, written over MCP. Items are content, as
 * characters are: a system defines none (RI2), so an item's numbers are
 * checked against the world's system.
 *
 *   Item
 *     id, name       the name unique in the world: a lock's key may name it
 *     kind           one of KINDS, or one of the world's own (`world.itemKinds`);
 *                    `coin` only as one of its currency's
 *     description
 *     value          in the world's smallest coin (L-760), a whole number
 *     weight         in the world's unit (`world.carry.unit`)
 *     stackable      many are one entry (arrows, rope)
 *     unique?        there is one: never made twice, so never stackable
 *     slot?          where it is worn or wielded, one of the system's slots
 *                    (../loom-modules/items/settings.js); one for a hand fits
 *                    any hand
 *     hands?         2: it fills two hands
 *     capacity?      a container, holding this weight
 *     attack?        what wielding it strikes with, an attack as sheets have
 *                    them (../loom-modules/combat/attacks.js), its id and name
 *                    the item's own
 *     ammo?          the id of the stackable item each shot uses up
 *     modifiers?     { [target]: formula } added while it is worn or wielded:
 *                    what a condition may change (./conditions.js), a derived
 *                    value (Armour), or `defence`, whatever the system's
 *                    attacks roll against
 *     use?           what using one up does: { restore?: { [resource]: formula },
 *                    effect? (./effects.js), clears?: [conditionId], ap? }
 *     text?          what a document says: never sent to a player who hasn't
 *                    got it (L-772)
 *     image?         its picture, a library image reference (studio target item)
 *     retired?       taken out of a published world, kept for its saves
 *
 *   World
 *     carry          { unit: 'lb' | 'kg', limit: number | formula | null }  what
 *                    a character can carry (RI7); null, no limit
 *     itemKinds      [{ id, name }]  kinds of its own, beside KINDS
 *     rules.startingItems  [{ itemId, qty, slot? }]  a new character's gear
 *
 *     currency       its money (L-761; ./currency.js): which items are its coins
 *
 * An item that once fitted its system and no longer does is a misfit (SY2):
 * it stays, is listed as one, and gives no numbers until it is fixed.
 *
 * Pure.
 */

const formula = require('./formula');
const conditions = require('./conditions');
const effects = require('./effects');
const apRules = require('./ap');
const attacks = require('../loom-modules/combat/attacks');
const { slotsOf } = require('../loom-modules/items/settings');

const KINDS = Object.freeze(
  [
    ['weapon', 'Weapon'],
    ['armour', 'Armour and clothing'],
    ['tool', 'Tool'],
    ['consumable', 'Consumable'],
    ['key', 'Key'],
    ['document', 'Document'],
    ['treasure', 'Treasure'],
    ['trade-goods', 'Trade goods'],
    ['coin', 'Coin'],
    ['other', 'Other'],
  ].map(([id, name]) => Object.freeze({ id, name }))
);
// What a coin can't have: it is only money, many to a stack.
const NOT_COINS = ['unique', 'slot', 'hands', 'capacity', 'attack', 'ammo', 'modifiers', 'use'];
const COIN = 'coin';
const UNITS = Object.freeze(['lb', 'kg']);
// It starts with a letter, since a weapon's attack takes it as its own id.
const ID = /^[a-z][a-z0-9-]{0,39}$/;
const FIELDS = Object.freeze([
  'id',
  'name',
  'kind',
  'description',
  'value',
  'weight',
  'stackable',
  'unique',
  'slot',
  'hands',
  'capacity',
  'attack',
  'ammo',
  'modifiers',
  'use',
  'text',
]);
// What the server keeps on an item besides.
const KEPT = ['image', 'retired'];
const USE_KEYS = ['restore', 'effect', 'clears', 'ap'];
const MAX_NAME = 60;
const MAX_DESCRIPTION = 1000;
const MAX_TEXT = 8000;
const MAX_VALUE = 1e9;
const MAX_WEIGHT = 1e6;
const MAX_KINDS = 20;
const MAX_STARTING = 30;
const MAX_QTY = 999;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/** Every kind an item of the world may be: the built-in ones, then its own. */
function kindsOf(world) {
  const own = world && Array.isArray(world.itemKinds) ? world.itemKinds : [];
  return KINDS.concat(own);
}

/** The kinds a soft item may be: not a coin, since money is the catalog's. */
const softKindsOf = (world) => kindsOf(world).filter((k) => k.id !== COIN);

/** A world's items that aren't retired, by name. */
function liveItems(world) {
  return Object.values((world && world.items) || {})
    .filter((item) => !item.retired)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** One of a world's items by id, retired ones not, or null. */
function itemOf(world, id) {
  const items = (world && world.items) || {};
  return typeof id === 'string' && has(items, id) && !items[id].retired ? items[id] : null;
}

/** A name as names are compared: "The brass key" and "Brass Key" are one. */
function nameKey(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/^(a|an|the) /, '');
}

/** The attack an item gives, with the item's id and name, or null. */
function attackOf(item) {
  return item && isObject(item.attack) ? { ...item.attack, id: item.id, name: item.name } : null;
}

// A formula that must come to a number: its errors, `dice` whether it may roll.
function formulaErrors(system, value, where, { dice = false } = {}) {
  if (typeof value === 'number')
    return Number.isFinite(value) ? [] : [`${where} must be a number.`];
  if (typeof value !== 'string' || !value.trim() || value.length > 300) {
    return [`${where} must be a number or a formula (at most 300 characters).`];
  }
  const checked = formula.check(value, { system });
  const errors = checked.errors.map((e) => `${where}: ${e}`);
  if (!errors.length && checked.type === 'bool') {
    errors.push(`${where} must come to a number, not a comparison.`);
  }
  if (!errors.length && !dice && require('./systems').rollsDice(value)) {
    errors.push(`${where} can't roll dice: it holds all the time.`);
  }
  return errors;
}

/** What an item's modifiers may change in this system, by id. */
function modifierTargets(system) {
  const sheet = (system && system.sheet) || {};
  const on = new Set(sheet.optional || []);
  const ids = (list) => (list || []).map((x) => x.id);
  return conditions.MODIFIER_KINDS.concat(
    isObject(((system && system.modules) || {}).combat) ? ['defence'] : [],
    ids(sheet.attributes),
    on.has('skills') ? ids(sheet.skills) : [],
    ids(sheet.resources),
    on.has('derived') ? ids(sheet.derived) : []
  );
}

function modifierErrors(system, modifiers) {
  if (!isObject(modifiers) || !Object.keys(modifiers).length) {
    return ["modifiers must map what it changes to a formula ({ Armour: '4' })."];
  }
  const targets = modifierTargets(system);
  const pool = /\bcount\s*\(/.test(String((system.checks || {}).formula));
  const errors = [];
  for (const [target, value] of Object.entries(modifiers)) {
    if (!targets.includes(target)) {
      errors.push(
        `modifiers: "${target}" isn't something an item changes here (${targets.join(', ')}).`
      );
    } else if (target === 'dice' && !pool) {
      errors.push("modifiers.dice changes a pool's dice, and this world's checks roll no pool.");
    } else errors.push(...formulaErrors(system, value, `modifiers.${target}`));
  }
  return errors;
}

/** What's wrong with what using something up does; a trader's healing is checked by it too. */
function useErrors(system, use) {
  if (!isObject(use)) return ['use must be { restore?, effect?, clears?, ap? }.'];
  const errors = [];
  const extra = Object.keys(use).filter((k) => !USE_KEYS.includes(k));
  if (extra.length) errors.push(`use: "${extra[0]}" isn't part of it (${USE_KEYS.join(', ')}).`);
  if (use.restore === undefined && use.effect === undefined && use.clears === undefined) {
    errors.push('use must do something: restore, effect or clears.');
  }
  if (use.restore !== undefined) {
    const resources = ((system.sheet || {}).resources || []).map((r) => r.id);
    if (!isObject(use.restore) || !Object.keys(use.restore).length) {
      errors.push("use.restore must map a resource to a formula ({ health: '2d4 + 2' }).");
    } else {
      for (const [id, value] of Object.entries(use.restore)) {
        if (!resources.includes(id)) {
          errors.push(
            `use.restore: "${id}" isn't one of the system's resources (${resources.join(', ')}).`
          );
        } else errors.push(...formulaErrors(system, value, `use.restore.${id}`, { dice: true }));
      }
    }
  }
  if (use.effect !== undefined) {
    errors.push(...effects.validateEffect(system, use.effect).map((e) => `use.effect: ${e}`));
  }
  if (use.clears !== undefined) {
    if (!Array.isArray(use.clears) || !use.clears.length) {
      errors.push('use.clears must be a list of conditions.');
    } else {
      for (const id of use.clears) {
        if (!conditions.conditionOf(system, id)) {
          errors.push(`use.clears: there is no condition "${id}" in this world's rules.`);
        }
      }
    }
  }
  if (!apRules.ownCostOk(use.ap)) {
    errors.push(`use.ap must be a whole number of AP from 1 to ${apRules.MAX_COST}.`);
  }
  return errors;
}

/**
 * What's wrong with an item for this world and system, each named; empty
 * when it fits. `items` is the catalog it is in (by id), for the ammunition
 * it names, and `kinds` the world's.
 */
function validateItem(system, item, { items = {}, kinds = KINDS } = {}) {
  if (!isObject(item)) return ['An item must be an object.'];
  const errors = [];
  for (const key of Object.keys(item)) {
    if (!FIELDS.includes(key) && !KEPT.includes(key)) {
      errors.push(`"${key}" isn't part of an item (${FIELDS.join(', ')}).`);
    }
  }
  if (typeof item.id !== 'string' || !ID.test(item.id)) {
    errors.push(
      'id must start with a letter and use lowercase letters, digits and dashes ("brass-key").'
    );
  }
  if (typeof item.name !== 'string' || !item.name.trim() || item.name.length > MAX_NAME) {
    errors.push(`name is required (at most ${MAX_NAME} characters).`);
  }
  if (!kinds.some((k) => k.id === item.kind)) {
    errors.push(`kind must be one of ${kinds.map((k) => k.id).join(', ')}.`);
  }
  const long = (key, max) => {
    if (item[key] !== undefined && (typeof item[key] !== 'string' || item[key].length > max)) {
      errors.push(`${key} must be text of at most ${max} characters.`);
    }
  };
  long('description', MAX_DESCRIPTION);
  long('text', MAX_TEXT);
  if (!Number.isInteger(item.value) || item.value < 0 || item.value > MAX_VALUE) {
    errors.push("value must be a whole number, 0 or more, of the world's smallest coin.");
  }
  if (!Number.isFinite(item.weight) || item.weight < 0 || item.weight > MAX_WEIGHT) {
    errors.push('weight must be a number, 0 or more.');
  }
  if (typeof item.stackable !== 'boolean') errors.push('stackable must be true or false.');
  if (item.unique !== undefined && typeof item.unique !== 'boolean') {
    errors.push('unique must be true or false.');
  }
  if (item.kind === COIN) {
    const extra = NOT_COINS.filter((key) => item[key]);
    if (extra.length) errors.push(`A coin is only money: it has no ${extra.join(', ')}.`);
    if (item.stackable === false) errors.push('A coin must be stackable.');
    if (item.value === 0) errors.push('A coin must be worth 1 or more.');
  }
  if (item.unique && item.stackable) errors.push("A unique item can't be stackable: there is one.");

  // Where it is worn.
  const slots = slotsOf(system);
  const slot = slots.find((s) => s.id === item.slot);
  if (item.slot !== undefined && !slot) {
    errors.push(
      slots.length
        ? `slot must be one of the system's (${slots.map((s) => s.id).join(', ')}).`
        : "slot: this world's rules leave items off, so nothing is worn."
    );
  }
  if (slot && item.stackable) errors.push("Something worn or wielded can't be stackable.");
  if (item.hands !== undefined) {
    const hands = slots.filter((s) => s.hand).reduce((n, s) => n + s.count, 0);
    if (item.hands !== 1 && item.hands !== 2) errors.push('hands must be 1 or 2.');
    else if (slot && !slot.hand)
      errors.push(`hands is for something held; ${slot.name} isn't a hand.`);
    else if (item.slot === undefined) errors.push('hands needs a slot: the hand it is held in.');
    else if (slot && item.hands > hands) errors.push("hands: this world's rules give one hand.");
  }

  // A container.
  if (item.capacity !== undefined) {
    if (!Number.isFinite(item.capacity) || item.capacity <= 0 || item.capacity > MAX_WEIGHT) {
      errors.push('capacity must be the weight it holds, above 0.');
    }
    if (item.stackable) errors.push("A container can't be stackable: each holds its own things.");
  }

  // Its numbers.
  if (item.attack !== undefined) {
    if (!isObject(item.attack)) errors.push('attack must be an object.');
    else {
      if (item.attack.id !== undefined || item.attack.name !== undefined) {
        errors.push("attack: leave out id and name; they are the item's.");
      }
      if (item.attack.ammo !== undefined) {
        errors.push("attack: ammunition is the item's ammo, the id of the item it uses up.");
      }
      const attack = { ...item.attack, id: 'item', name: 'Item' };
      delete attack.ammo;
      errors.push(...attacks.validateAttack(system, attack, 'attack'));
      if (item.id === attacks.unarmedOf(system).id) {
        errors.push(`id "${item.id}" is this world's unarmed attack; give the weapon another.`);
      }
    }
  }
  if (item.modifiers !== undefined) errors.push(...modifierErrors(system, item.modifiers));
  for (const part of ['attack', 'modifiers']) {
    if (item[part] !== undefined && item.slot === undefined) {
      errors.push(`${part} needs a slot: it counts while the item is worn or wielded.`);
    }
  }
  if (item.ammo !== undefined) {
    const uses = has(items, item.ammo) ? items[item.ammo] : null;
    if (item.attack === undefined) errors.push('ammo is for a weapon: it needs an attack.');
    if (!uses || uses.retired) errors.push(`ammo: there is no item "${item.ammo}" in this world.`);
    else if (!uses.stackable) errors.push(`ammo: ${uses.name} must be stackable to be used up.`);
  }
  if (item.use !== undefined) errors.push(...useErrors(system, item.use));
  return errors;
}

/** What of a world's item no longer fits its system (SY2); none for one that does. */
function misfitsOf(world, system, item) {
  return validateItem(system, item, { items: (world && world.items) || {}, kinds: kindsOf(world) });
}

/** What's wrong with a world's `carry`, for this system. */
function validateCarry(system, carry) {
  if (!isObject(carry)) return ['carry must be { unit, limit }.'];
  const errors = [];
  const extra = Object.keys(carry).filter((k) => !['unit', 'limit'].includes(k));
  if (extra.length) errors.push(`carry: "${extra[0]}" isn't part of it (unit, limit).`);
  if (!UNITS.includes(carry.unit)) errors.push(`carry.unit must be ${UNITS.join(' or ')}.`);
  if (typeof carry.limit === 'number') {
    if (!(carry.limit > 0 && carry.limit <= MAX_WEIGHT)) {
      errors.push('carry.limit must be above 0; null is no limit.');
    }
  } else if (typeof carry.limit === 'string') {
    errors.push(...formulaErrors(system, carry.limit, 'carry.limit'));
  } else if (carry.limit !== null) {
    errors.push('carry.limit must be a number, a formula over the sheet, or null for no limit.');
  }
  return errors;
}

/** What's wrong with a world's own kinds. */
function validateKinds(kinds) {
  if (!Array.isArray(kinds) || kinds.length > MAX_KINDS) {
    return [`itemKinds must be a list of at most ${MAX_KINDS} { id, name }.`];
  }
  const errors = [];
  const ids = new Set(KINDS.map((k) => k.id));
  kinds.forEach((kind, i) => {
    const at = `itemKinds[${i}]`;
    if (!isObject(kind) || typeof kind.id !== 'string' || !ID.test(kind.id)) {
      errors.push(`${at}.id must be lowercase letters, digits and dashes.`);
    } else if (ids.has(kind.id)) errors.push(`${at}.id "${kind.id}" is already a kind.`);
    else ids.add(kind.id);
    if (!isObject(kind) || typeof kind.name !== 'string' || !kind.name.trim()) {
      errors.push(`${at}.name is required.`);
    }
  });
  return errors;
}

/**
 * What's wrong with a character's starting gear, `[{ itemId, qty, slot? }]`:
 * items of the world, as many as there can be, each worn where it fits, and
 * no more worn anywhere than fits there.
 */
function validateStarting(world, system, list) {
  if (!Array.isArray(list) || list.length > MAX_STARTING) {
    return [`startingItems must be a list of at most ${MAX_STARTING} { itemId, qty, slot? }.`];
  }
  const errors = [];
  const slots = slotsOf(system);
  const worn = {}; // slot id → how many are there
  const uniques = new Set();
  let held = 0; // hands filled
  list.forEach((row, i) => {
    const at = `startingItems[${i}]`;
    const item = isObject(row) ? itemOf(world, row.itemId) : null;
    if (!item) {
      errors.push(
        `${at}: no item "${isObject(row) ? row.itemId : row}" in this world (list_items).`
      );
      return;
    }
    if (!Number.isInteger(row.qty) || row.qty < 1 || row.qty > MAX_QTY) {
      errors.push(`${at}.qty must be a whole number from 1 to ${MAX_QTY}.`);
    } else if (item.unique && (row.qty > 1 || uniques.has(item.id))) {
      errors.push(`${at}: there is one ${item.name}.`);
    }
    if (item.unique) uniques.add(item.id);
    if (row.slot === undefined) return;
    const slot = slots.find((s) => s.id === row.slot);
    const own = slots.find((s) => s.id === item.slot);
    if (!slot) {
      errors.push(`${at}.slot must be one of ${slots.map((s) => s.id).join(', ') || 'none'}.`);
      return;
    }
    if (!own || (own.id !== slot.id && !(own.hand && slot.hand))) {
      errors.push(`${at}: ${item.name} isn't worn there${own ? ` (${own.id})` : ''}.`);
      return;
    }
    if (row.qty > 1) errors.push(`${at}: only one can be worn there; list the rest apart.`);
    worn[slot.id] = (worn[slot.id] || 0) + 1;
    if (worn[slot.id] === slot.count + 1) {
      errors.push(`${at}: ${slot.name} has room for ${slot.count}.`);
    }
    if (slot.hand) held += item.hands || 1;
  });
  const hands = slots.filter((s) => s.hand).reduce((n, s) => n + s.count, 0);
  if (held > hands) {
    errors.push(`startingItems: what is held takes ${held} hands, and there are ${hands}.`);
  }
  return errors;
}

/** What in a world names an item: the weapons that use it up, and starting gear. */
function usersOf(world, id) {
  return {
    ammoOf: liveItems(world)
      .filter((item) => item.ammo === id)
      .map((item) => ({ id: item.id, name: item.name })),
    startingGear: (((world && world.rules) || {}).startingItems || []).some((r) => r.itemId === id),
  };
}

module.exports = {
  KINDS,
  COIN,
  UNITS,
  ID,
  FIELDS,
  MAX_NAME,
  MAX_DESCRIPTION,
  MAX_TEXT,
  MAX_VALUE,
  MAX_WEIGHT,
  MAX_QTY,
  kindsOf,
  softKindsOf,
  liveItems,
  itemOf,
  nameKey,
  attackOf,
  modifierTargets,
  useErrors,
  validateItem,
  misfitsOf,
  validateCarry,
  validateKinds,
  validateStarting,
  usersOf,
};
