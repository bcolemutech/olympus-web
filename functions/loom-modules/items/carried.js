'use strict';

/**
 * What a save's character carries (planning/inventory.md §4.3; L-772 /
 * #1106), at `save.character.items`:
 *
 *   [{ id, itemId? | soft?, qty, where }]
 *     id      its own on the save ("i3"): the same thing twice is two entries
 *     itemId  an item of the world's catalog (../../loom-canon/items.js), or
 *     soft    one the story made up: { name, kind, value, weight, description },
 *             with no numbers of its own (RI14)
 *     qty     how many, 1 or more
 *     where   'pack', a slot it is worn or wielded in, or the id of the
 *             carried container it is in
 *
 * A save from before this holds a list of names, `character.inventory`: each
 * reads as a soft item in the pack, weighing nothing (IV12), and is written
 * so on its next turn (`settle`), which is also when a save begun before its
 * world set any starting gear is given it, once (`character.geared`; RI10), and
 * its starting money the same (`character.funded`; L-761, RC6).
 *
 * What it weighs, against what the character can carry (RI7): their own
 * `carryLimit`, else the world's `carry.limit`, a number or a formula over
 * the sheet. Over it, a square costs double; at twice it nothing more can be
 * picked up. A world with no limit, or a system with the items module off
 * (`modules.items: false`), has neither.
 *
 *   itemsOf(save)                       its entries, an old list's names as soft items
 *   thingOf(world, entry)               the item an entry is, catalog or soft
 *   add(world, list, thing, where)      a list with something added
 *   canWear(world, list, item, slotId)  whether it fits in a slot now
 *   settle(world, save)                 the character as its next turn has it, or null
 *   carries(world, save, key)           whether they have what a lock or an action names
 *   keyName(world, key)                 what that is called, in a sentence
 *   loadOf(world, save)                 { weight, limit, unit, over, full }
 *   pricesWith(world, save, prices)     AP prices with the load in them
 *   pickUpRefusal(world, save, thing)   why they can't take more, or null
 *   viewOf(world, save)                 what the page is sent
 *   problemsOf(items)                   what's wrong with a stored list
 *
 * Pure.
 */

const formula = require('../../loom-canon/formula');
const items = require('../../loom-canon/items');
const currency = require('../../loom-canon/currency');
const { systemOf } = require('../../loom-canon/checks');
const sheets = require('../../loom-canon/sheets');
const apRules = require('../../loom-canon/ap');
const settings = require('./settings');

const PACK = 'pack';
const DEFAULT_UNIT = 'lb';
const NO_USE = 'It would do nothing for you now.';
// Required where used: they read this.
const gear = () => require('./gear');
const purse = () => require('./purse');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
// Weights are added up in floating point; a thousandth is close enough.
const round = (n) => Math.round(n * 1000) / 1000;

/** A soft item, from a name and what is known of it. */
function softItem({ name, kind = 'other', value = 0, weight = 0, description = '' }) {
  return { name, kind, value, weight, description };
}

// An old list's names (or `{ name }`s) as entries.
function fromNames(inventory) {
  return (Array.isArray(inventory) ? inventory : [])
    .map((entry) => String((isObject(entry) ? entry.name : entry) || '').trim())
    .filter(Boolean)
    .map((name, i) => ({ id: 'i' + (i + 1), soft: softItem({ name }), qty: 1, where: PACK }));
}

/** What a save's character carries, one from before items by its names. */
function itemsOf(save) {
  const character = (save && save.character) || {};
  return Array.isArray(character.items) ? character.items : fromNames(character.inventory);
}

/**
 * The item an entry is. A retired one is still itself on the saves that have
 * it; one gone from the catalog altogether (deleted while the world was a
 * draft) keeps a name from its id, and weighs nothing.
 */
function thingOf(world, entry) {
  if (entry.soft) return entry.soft;
  const catalog = (world && world.items) || {};
  if (has(catalog, entry.itemId)) return catalog[entry.itemId];
  return softItem({ name: String(entry.itemId).replace(/-/g, ' ') });
}

const nextId = (list) =>
  'i' + (list.reduce((n, e) => Math.max(n, Number((/^i(\d+)$/.exec(e.id) || [])[1]) || 0), 0) + 1);

/**
 * A list with something added: `{ itemId | soft, qty }`, to `where` (the
 * pack). A stackable catalog item joins a stack already there; one that
 * isn't is an entry each.
 */
function add(world, list, { itemId, soft, qty = 1 }, where = PACK) {
  const what = itemId ? { itemId } : { soft: softItem(soft) };
  const stackable = !itemId || Boolean(thingOf(world, what).stackable);
  const stack =
    itemId && stackable ? list.find((e) => e.itemId === itemId && e.where === where) : null;
  if (stack) return list.map((e) => (e === stack ? { ...e, qty: e.qty + qty } : e));
  let out = list;
  for (let i = 0; i < (stackable ? 1 : qty); i++) {
    out = out.concat({ id: nextId(out), ...what, qty: stackable ? qty : 1, where });
  }
  return out;
}

/** Whether an item can be worn or wielded in a slot, with what is worn already. */
function canWear(world, list, item, slotId) {
  const slots = settings.slotsOf(systemOf(world));
  const slot = slots.find((s) => s.id === slotId);
  const own = slots.find((s) => s.id === item.slot);
  if (!slot || !own || (own.id !== slot.id && !(own.hand && slot.hand))) return false;
  if (list.filter((e) => e.where === slot.id).length >= slot.count) return false;
  if (!slot.hand) return true;
  const isHand = (id) => slots.some((s) => s.id === id && s.hand);
  const held = list
    .filter((e) => isHand(e.where))
    .reduce((n, e) => n + (thingOf(world, e).hands || 1), 0);
  const hands = slots.filter((s) => s.hand).reduce((n, s) => n + s.count, 0);
  return held + (item.hands || 1) <= hands;
}

// The world's starting gear added to a list: each worn where its row says if
// it still fits there, else in the pack. A unique thing they have stays one.
function withGear(world, list) {
  return world.rules.startingItems.reduce((out, row) => {
    const item = items.itemOf(world, row.itemId);
    if (!item || (item.unique && out.some((e) => e.itemId === item.id))) return out;
    const where = row.slot && canWear(world, out, item, row.slot) ? row.slot : PACK;
    return add(world, out, { itemId: item.id, qty: row.qty || 1 }, where);
  }, list);
}

/**
 * The parts of a save's character this story changes, as its next turn has
 * them: `{ items, geared?, funded? }`, or null when there is nothing to do.
 * An old list of names becomes items; and the world's starting gear is given
 * once, the first time there is any, and never again (`geared`), whatever
 * becomes of it. Its starting money is too, apart from the gear (`funded`):
 * most worlds have set the one before the other.
 */
function settle(world, save) {
  const character = save && save.character;
  if (!character) return null;
  const starting = ((world && world.rules) || {}).startingItems;
  const gear = !character.geared && Array.isArray(starting) && starting.length > 0;
  const coins = character.funded ? [] : currency.startingOf(world);
  if (Array.isArray(character.items) && !gear && !coins.length) return null;
  const list = gear ? withGear(world, itemsOf(save)) : itemsOf(save);
  return {
    items: coins.reduce((out, coin) => add(world, out, coin), list),
    ...(gear ? { geared: true } : {}),
    ...(coins.length ? { funded: true } : {}),
  };
}

/**
 * Whether the character has what a lock's `key` or an action's `requires`
 * names (RI12): a catalog item by its id, or anything by its name, "a brass
 * key" and "the Brass Key" one. Naming an item by id counts one of that name
 * from before the catalog had it.
 */
function carries(world, save, key) {
  if (!key) return false;
  const catalog = (world && world.items) || {};
  const names = [items.nameKey(key)];
  if (has(catalog, key)) names.push(items.nameKey(catalog[key].name));
  return itemsOf(save).some(
    (e) => e.itemId === key || names.includes(items.nameKey(thingOf(world, e).name))
  );
}

/** What a key is called in a sentence: "the Brass Key" for a catalog item's id, else as written. */
function keyName(world, key) {
  const catalog = (world && world.items) || {};
  return has(catalog, key) ? 'the ' + catalog[key].name.replace(/^(a|an|the)\s+/i, '') : key;
}

// What a character can carry, a number, or null for no limit (or one whose
// formula no longer fits the system: a misfit gives no numbers).
function limitOf(world, save) {
  const system = systemOf(world);
  if (settings.isOff(system)) return null;
  const own = ((save && save.character) || {}).carryLimit;
  const limit = own !== undefined && own !== null ? own : ((world && world.carry) || {}).limit;
  if (Number.isFinite(limit)) return limit;
  if (typeof limit !== 'string') return null;
  try {
    const values = sheets.valuesOf(system, sheets.sheetOf(save) || {});
    const { total } = formula.evaluate(limit, { values, system, dice: () => 1 });
    return Number.isFinite(total) ? Math.max(0, round(total)) : null;
  } catch {
    return null;
  }
}

/**
 * What the character carries, weighed: `{ weight, limit, unit, over, full }`,
 * everything worn, packed and in a container counted. `over` past the limit,
 * `full` at twice it or more.
 */
function loadOf(world, save) {
  const weight = round(
    itemsOf(save).reduce((sum, e) => sum + (thingOf(world, e).weight || 0) * e.qty, 0)
  );
  const limit = limitOf(world, save);
  return {
    weight,
    limit,
    unit: ((world && world.carry) || {}).unit || DEFAULT_UNIT,
    over: limit !== null && weight > limit,
    full: limit !== null && weight >= 2 * limit,
  };
}

/**
 * A character's AP prices (../../loom-canon/ap.js pricesOf) with their load
 * in them: over the limit a square, difficult or not, costs double. With AP
 * off there is nothing to double.
 */
function pricesWith(world, save, prices) {
  if (apRules.isOff(systemOf(world)) || !loadOf(world, save).over) return prices;
  return {
    ...prices,
    of: (spend, own) => prices.of(spend, own) * (spend === 'move' || spend === 'difficult' ? 2 : 1),
    move: prices.move * 2,
    difficult: prices.difficult * 2,
  };
}

/**
 * Why the character can't pick up `{ itemId | soft, qty }`, or null: it would
 * take them past twice their limit, or they are there already.
 */
function pickUpRefusal(world, save, thing) {
  const load = loadOf(world, save);
  if (load.limit === null) return null;
  const item = thingOf(world, thing);
  const more = (item.weight || 0) * (thing.qty || 1);
  if (!load.full && round(load.weight + more) <= 2 * load.limit) return null;
  const said = (n) => n + ' ' + load.unit;
  return (
    `You can't carry any more: you have ${said(load.weight)}, and ${said(2 * load.limit)} ` +
    'is the most you can lift.'
  );
}

/**
 * What the page is sent: each thing with what a player may know of it, the
 * load, and the slots. A document's text goes with it, since they have it,
 * and so do its numbers (L-777), in words worked out for them, never a
 * formula; for a consumable `use` { cost?, no? }, what using one costs in AP
 * and why it would do nothing now. `worth` is its value in the world's coins,
 * and `purse` what all theirs come to, those in bags too, both in words (L-764);
 * neither in a world with no currency. Nothing of the catalog they don't carry
 * is sent.
 */
function viewOf(world, save, { linkOf = () => null } = {}) {
  const system = systemOf(world);
  const { weight, limit, unit, over, full } = loadOf(world, save);
  const prices = apRules.isOff(system)
    ? null
    : apRules.pricesOf(system, sheets.sheetOf(save) || sheets.defaultSheet(system));
  return {
    items: itemsOf(save).map((e) => {
      const item = thingOf(world, e);
      const image = item.image ? linkOf(item.image) : null;
      const numbers = e.itemId ? gear().linesOf(world, save, item) : [];
      const use = gear().useOf(world, e);
      const worth = currency.worthOf(world, { id: e.itemId, value: item.value });
      return {
        id: e.id,
        name: item.name,
        kind: item.kind,
        description: item.description || '',
        qty: e.qty,
        where: e.where,
        weight: item.weight || 0,
        value: item.value || 0,
        ...(worth ? { worth } : {}),
        ...(e.itemId ? { itemId: e.itemId } : {}),
        ...(item.slot ? { slot: item.slot } : {}),
        ...(item.hands ? { hands: item.hands } : {}),
        ...(item.capacity ? { capacity: item.capacity } : {}),
        ...(item.text ? { text: item.text } : {}),
        ...(image ? { image } : {}),
        ...(numbers.length ? { numbers } : {}),
        ...(use
          ? {
              use: {
                ...(prices ? { cost: prices.of('object', use.ap) } : {}),
                ...(gear().helps(world, save, use) ? {} : { no: NO_USE }),
              },
            }
          : {}),
      };
    }),
    weight,
    limit,
    unit,
    over,
    full,
    slots: settings.slotsOf(system),
    ...(currency.coinsOf(world).length
      ? { purse: currency.say(world, purse().amountIn(world, save)) }
      : {}),
  };
}

/** What's wrong with a character's `items` as stored, in words. */
function problemsOf(list) {
  if (!Array.isArray(list)) return ['character.items must be an array'];
  const problems = [];
  const ids = new Set();
  list.forEach((e, i) => {
    const at = 'character.items[' + i + ']';
    if (!isObject(e) || typeof e.id !== 'string' || !e.id) {
      problems.push(at + ' must be { id, itemId | soft, qty, where }');
      return;
    }
    if (ids.has(e.id)) problems.push(at + '.id "' + e.id + '" is used twice');
    ids.add(e.id);
    const catalog = typeof e.itemId === 'string' && e.itemId.length > 0;
    const soft = isObject(e.soft) && typeof e.soft.name === 'string' && e.soft.name.length > 0;
    if (catalog === soft) problems.push(at + ' must have an itemId or a soft item, one of them');
    if (!Number.isInteger(e.qty) || e.qty < 1) problems.push(at + '.qty must be 1 or more');
    if (typeof e.where !== 'string' || !e.where) problems.push(at + '.where must be a place');
  });
  return problems;
}

module.exports = {
  PACK,
  softItem,
  itemsOf,
  thingOf,
  add,
  canWear,
  settle,
  carries,
  keyName,
  loadOf,
  pricesWith,
  pickUpRefusal,
  viewOf,
  problemsOf,
};
