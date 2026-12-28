'use strict';

/**
 * Moving what a character carries (planning/inventory.md §4.4, §4.6, IV6,
 * RI6; L-774 / #1108): worn or wielded, put away, put in a bag they carry and
 * taken out of it. Each works on the list `save.character.items`
 * (./carried.js) and gives the list as it would then be, or why not:
 *
 *   entryIn(list, id)                    one of its entries, or null
 *   without(list, id, qty)               the list with some of it gone
 *   leaving(world, list, id, qty)        something leaving their hands altogether
 *   equip(world, list, id, slotId?)      worn or wielded, in its own slot or the
 *                                        one named; what is in the way goes to
 *                                        the pack (`put`)
 *   stow(world, list, id, to, qty)       to the pack, or into a carried container
 *   inSlot(world, entry)                 the slot it is worn or wielded in, or null
 *   wornOnBody(world, entries)           whether any is body armour being worn
 *
 * Each returns `{ list, ... }` or `{ refused }`, a line to say.
 *
 * Containers are one level deep (IV6): nothing that holds things goes in
 * another, and one with things in it stays with its character. Body armour is
 * what is worn in the slot `body`: a system with slots of its own (RI15) keeps
 * that id for the slot that can't be changed in a fight.
 *
 * Whether it costs anything, and where the character stands, is the caller's
 * (../../loom-turn/item-actions.js).
 *
 * Pure.
 */

const { systemOf } = require('../../loom-canon/checks');
const settings = require('./settings');
const { PACK, thingOf, add, canWear } = require('./carried');
const { nameOf } = require('./placed');

const BODY = 'body';
const NOT_YOURS = "You don't have that.";
const round = (n) => Math.round(n * 1000) / 1000;

const entryIn = (list, id) => list.find((e) => e.id === id) || null;
const Said = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** The slot an entry is worn or wielded in, `{ id, name, hand, count }`, or null. */
function inSlot(world, entry) {
  return settings.slotsOf(systemOf(world)).find((s) => s.id === entry.where) || null;
}

/** Whether any of some entries is worn on the body: armour, which waits in a fight (RI6). */
function wornOnBody(world, entries) {
  return entries.some((e) => (inSlot(world, e) || {}).id === BODY);
}

/** A list with `qty` of an entry gone (all of it by default). */
function without(list, id, qty) {
  return list.flatMap((e) => {
    if (e.id !== id) return [e];
    const left = qty === undefined ? 0 : e.qty - qty;
    return left > 0 ? [{ ...e, qty: left }] : [];
  });
}

const holds = (list, id) => list.some((e) => e.where === id);
const manyOf = (entry, qty) =>
  qty === undefined
    ? entry.qty
    : Number.isInteger(qty) && qty >= 1 && qty <= entry.qty
      ? qty
      : null;

/**
 * Something leaving the character's hands, dropped or put in a chest: `{ list,
 * thing: { itemId | soft, qty } }`. A bag with things in it is emptied first.
 */
function leaving(world, list, id, qty) {
  const entry = entryIn(list, id);
  const many = entry && manyOf(entry, qty);
  if (!many) return { refused: NOT_YOURS };
  if (holds(list, id)) return { refused: `Empty ${nameOf(world, entry)} first.` };
  return {
    list: without(list, id, many),
    thing: { ...(entry.itemId ? { itemId: entry.itemId } : { soft: entry.soft }), qty: many },
  };
}

/**
 * Something worn or wielded: `{ list, slot, put }`, `put` the entries moved to
 * the pack to make room. A thing for one hand goes in either; one for both
 * empties them.
 */
function equip(world, list, id, slotId) {
  const entry = entryIn(list, id);
  if (!entry) return { refused: NOT_YOURS };
  const item = thingOf(world, entry);
  const slots = settings.slotsOf(systemOf(world));
  const own = slots.find((s) => s.id === item.slot);
  if (!own) return { refused: `${Said(nameOf(world, entry))} isn't something to wear or wield.` };
  const slot = slotId === undefined ? own : slots.find((s) => s.id === slotId);
  if (!slot || (slot.id !== own.id && !(slot.hand && own.hand))) {
    return { refused: `${Said(nameOf(world, entry))} doesn't go there.` };
  }
  if (entry.where === slot.id) {
    return { refused: `You already have ${nameOf(world, entry)} ${slot.hand ? 'in hand' : 'on'}.` };
  }
  const put = [];
  const others = () => list.filter((e) => e.id !== id && !put.includes(e));
  while (!canWear(world, others(), item, slot.id)) {
    const here = others().filter((e) => e.where === slot.id);
    const otherHand = slot.hand && others().find((e) => (inSlot(world, e) || {}).hand);
    const inTheWay = here.length >= slot.count ? here[0] : otherHand;
    // It needs more hands than the system has.
    if (!inTheWay) return { refused: `You can't wield ${nameOf(world, entry)}.` };
    put.push(inTheWay);
  }
  return {
    slot,
    put,
    list: list.map((e) =>
      e === entry ? { ...e, where: slot.id } : put.includes(e) ? { ...e, where: PACK } : e
    ),
  };
}

// What a container's things weigh.
const weightIn = (world, list, id) =>
  list
    .filter((e) => e.where === id)
    .reduce((sum, e) => sum + (thingOf(world, e).weight || 0) * e.qty, 0);

/**
 * Something moved to the pack (`PACK`) or into a container the character
 * carries (its entry's id): `{ list, into }`, `into` the container's entry or
 * null. Some of a stack may go; what is stackable joins its like there.
 */
function stow(world, list, id, to, qty) {
  const entry = entryIn(list, id);
  const many = entry && manyOf(entry, qty);
  if (!many) return { refused: NOT_YOURS };
  const name = nameOf(world, entry);
  if (entry.where === to) return { refused: `${Said(name)} is there already.` };
  const into = to === PACK ? null : entryIn(list, to);
  if (to !== PACK) {
    const capacity = into && thingOf(world, into).capacity;
    if (!capacity) return { refused: "You can't put things in that." };
    if (thingOf(world, entry).capacity) {
      return { refused: `${Said(name)} holds things of its own: it won't go in another.` };
    }
    const more = (thingOf(world, entry).weight || 0) * many;
    if (round(weightIn(world, list, to) + more) > capacity) {
      return { refused: `${Said(name)} won't fit in ${nameOf(world, into)}.` };
    }
  }
  const stackable = entry.itemId && thingOf(world, entry).stackable;
  // Whole, and with nothing to join: the same entry, somewhere else.
  const joins =
    stackable && list.some((e) => e !== entry && e.itemId === entry.itemId && e.where === to);
  if (many === entry.qty && !joins) {
    return { into, list: list.map((e) => (e === entry ? { ...e, where: to } : e)) };
  }
  const thing = { ...(entry.itemId ? { itemId: entry.itemId } : { soft: entry.soft }), qty: many };
  return { into, list: add(world, without(list, id, many), thing, to) };
}

module.exports = { BODY, NOT_YOURS, entryIn, without, leaving, equip, stow, inSlot, wornOnBody };
