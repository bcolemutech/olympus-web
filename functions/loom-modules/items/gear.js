'use strict';

/**
 * Gear that counts (planning/inventory.md §4.2, RI1, RI3; L-777 / #1111):
 * what the things a character wears and wields do to their sheet. Worked out
 * whenever a save is read with its world, as action points are
 * (../../loom-canon/sheets.js withAp), and kept at `character.sheet.gear`:
 *
 *   gear
 *     attacks    [attack]                what each wielded weapon strikes with,
 *                                        its id and name the item's own;
 *                                        `uses` { id, name } the item each shot
 *                                        uses up
 *     modifiers  [{ id, name, modifiers }]  what each worn thing adds, `id` its
 *                                        entry's; read with the conditions'
 *                                        (../../loom-canon/conditions.js)
 *     ammo       { [itemId]: n }         how many of what those weapons use up
 *                                        they have, wherever it is
 *     spent?     { [itemId]: n }         shot since the save was read: taken
 *                                        from the items when it is written
 *
 * Only what is in a slot counts (put away, it does nothing), and only an item
 * of the catalog that fits the world's system: a soft item (RI14) and a
 * misfit (SY2) give no numbers. A system with the items module off has no
 * slots, so no gear. Only the player's sheet has it: foes fight by their
 * stat blocks.
 *
 *   gearOf(world, save)          the gear, or null when nothing worn counts
 *   sheetWith(world, save)       the save's sheet with its gear worked out
 *   settle(character)            the character with what was shot gone
 *   usedUp(items, itemId, qty)   the entries with some of an item used up
 *   useOf(world, entry)          what using one of an entry does, or null
 *   helps(world, save, use)      whether that would do anything for them now
 *   linesOf(world, save, item)   an item's numbers in words, for its card
 *   changesOf(system, sheet)     what each worn thing changes, in words
 *
 * Pure.
 */

const formula = require('../../loom-canon/formula');
const items = require('../../loom-canon/items');
const conditions = require('../../loom-canon/conditions');
const { systemOf } = require('../../loom-canon/checks');
const settings = require('./settings');
// Required where used: each reads sheets, which read this.
const carried = () => require('./carried');
const sheets = () => require('../../loom-canon/sheets');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const countOf = (list, itemId) =>
  list.filter((e) => e.itemId === itemId).reduce((n, e) => n + e.qty, 0);

/** What the character wears and wields does, or null when nothing of it counts. */
function gearOf(world, save) {
  const system = systemOf(world);
  const slots = settings.slotsOf(system).map((s) => s.id);
  const { itemsOf, thingOf } = carried();
  const list = itemsOf(save);
  const gear = { attacks: [], modifiers: [], ammo: {} };
  // In the order of the slots: the main hand's weapon first.
  const worn = list
    .filter((e) => e.itemId && slots.includes(e.where))
    .sort((a, b) => slots.indexOf(a.where) - slots.indexOf(b.where));
  for (const entry of worn) {
    const item = thingOf(world, entry);
    if (!item.attack && !item.modifiers) continue;
    if (items.misfitsOf(world, system, item).length) continue;
    // Two of the same weapon are one attack.
    const attack = items.attackOf(item);
    if (attack && !gear.attacks.some((a) => a.id === attack.id)) {
      if (item.ammo) {
        attack.uses = { id: item.ammo, name: thingOf(world, { itemId: item.ammo }).name };
        gear.ammo[item.ammo] = countOf(list, item.ammo);
      }
      gear.attacks.push(attack);
    }
    if (item.modifiers) {
      gear.modifiers.push({ id: entry.id, name: item.name, modifiers: { ...item.modifiers } });
    }
  }
  return gear.attacks.length || gear.modifiers.length ? gear : null;
}

/**
 * The save's sheet with its gear as it is now. What was shot this turn is
 * still counted, and a resource that taken-off gear had raised is held to
 * its maximum without it.
 */
function sheetWith(world, save) {
  const { gear: was, ...bare } = sheets().sheetOf(save);
  const gear = gearOf(world, save);
  const spent = isObject(was) && isObject(was.spent) ? was.spent : null;
  const sheet = gear || spent ? { ...bare, gear: gear || {} } : bare;
  if (spent) {
    sheet.gear.spent = { ...spent };
    for (const [id, n] of Object.entries(spent)) {
      if (gear && id in gear.ammo) gear.ammo[id] = Math.max(0, gear.ammo[id] - n);
    }
  }
  if (!isObject(was) || !(was.modifiers || []).length || !isObject(sheet.resources)) return sheet;
  const system = systemOf(world);
  const before = sheets().maxima(system, { ...bare, gear: was });
  const now = sheets().maxima(system, sheet);
  const resources = { ...sheet.resources };
  for (const [id, held] of Object.entries(resources)) {
    if (now[id] < before[id] && isObject(held) && held.current > now[id]) {
      resources[id] = { ...held, current: now[id] };
    }
  }
  return { ...sheet, resources };
}

/** A list of entries with some of an item used up: from the pack, then from bags. */
function usedUp(list, itemId, qty) {
  let left = qty;
  let out = list;
  const inPack = (e) => (e.where === carried().PACK ? 0 : 1);
  const stacks = list
    .filter((e) => e.itemId === itemId)
    .sort((a, b) => inPack(a) - inPack(b))
    .map((e) => e.id);
  for (const id of stacks) {
    if (left < 1) break;
    out = out.flatMap((e) => {
      if (e.id !== id) return [e];
      const some = Math.min(left, e.qty);
      left -= some;
      return e.qty > some ? [{ ...e, qty: e.qty - some }] : [];
    });
  }
  return out;
}

/**
 * The parts of a save's character that change as it is written: what was
 * shot since it was read (`sheet.gear.spent`) taken from its items; null
 * when nothing was.
 */
function settle(character) {
  const sheet = character && character.sheet;
  if (!isObject(sheet) || !isObject(sheet.gear) || !isObject(sheet.gear.spent)) return null;
  const { spent, ...gear } = sheet.gear;
  return {
    items: Object.entries(spent).reduce(
      (list, [id, n]) => usedUp(list, id, n),
      Array.isArray(character.items) ? character.items : []
    ),
    sheet: { ...sheet, gear },
  };
}

/**
 * What using one of an entry does (its item's `use`): of the catalog, fitting
 * the system, with the items module on; else null.
 */
function useOf(world, entry) {
  const system = systemOf(world);
  const item = carried().thingOf(world, entry);
  if (!entry.itemId || !item.use || settings.isOff(system)) return null;
  return items.misfitsOf(world, system, item).length ? null : item.use;
}

/**
 * Whether using it would do anything for the character now: something it
 * restores is short, a condition it ends is on them, or it puts one on.
 */
function helps(world, save, use) {
  if (use.effect) return true;
  const system = systemOf(world);
  const sheet = sheets().sheetOf(save) || {};
  const max = sheets().maxima(system, sheet);
  const short = (id) => {
    const { current } = (sheet.resources || {})[id] || {};
    return Number.isFinite(current) && (max[id] === null || current < max[id]);
  };
  const suffers = (id) => (sheet.conditions || []).some((c) => conditions.idOf(c) === id);
  return Object.keys(use.restore || {}).some(short) || (use.clears || []).some(suffers);
}

// ── In words ──────────────────────────────────────

const signed = (n) => (n < 0 ? '−' + Math.abs(n) : '+' + n);

// What a modifier's target is called: a field of the sheet, or the check
// itself, a pool's dice, AP or the defence.
function targetName(system, target) {
  const sheet = system.sheet || {};
  for (const part of ['attributes', 'skills', 'resources', 'derived']) {
    const field = (sheet[part] || []).find((f) => f.id === target);
    if (field) return field.name;
  }
  return { checks: 'Every check', dice: 'Dice on every check', ap: 'AP', defence: 'Defence' }[
    target
  ];
}

// A formula worked out on a character's own scores, or as it is written.
function valueOf(system, sheet, text) {
  try {
    const values = sheets().valuesOf(system, sheet || {}, { bare: true });
    return formula.evaluate(String(text), { values, system, dice: () => 1 }).total;
  } catch {
    return null;
  }
}

// What a thing's modifiers come to for a character: "Armour +4".
function modifiersIn(system, sheet, modifiers) {
  return Object.entries(modifiers || {})
    .map(([target, text]) => ({
      name: targetName(system, target),
      value: valueOf(system, sheet, text),
    }))
    .filter((m) => m.name && Number.isFinite(m.value) && m.value !== 0)
    .map((m) => m.name + ' ' + signed(m.value));
}

/** What each thing worn changes, for the Character panel: `[{ id, name, changes: [text] }]`. */
function changesOf(system, sheet) {
  const worn = (sheet && sheet.gear && sheet.gear.modifiers) || [];
  return worn
    .map((m) => ({ id: m.id, name: m.name, changes: modifiersIn(system, sheet, m.modifiers) }))
    .filter((m) => m.changes.length);
}

// What a formula with dice can come to: "4–10".
function between(system, sheet, text) {
  const at = (dice) => {
    try {
      const values = sheets().valuesOf(system, sheet || {});
      return Math.max(
        0,
        Math.trunc(formula.evaluate(String(text), { values, system, dice }).total)
      );
    } catch {
      return null;
    }
  };
  const low = at(() => 1);
  const high = at((sides) => sides);
  if (low === null || high === null) return null;
  return low === high ? String(low) : low + '–' + high;
}

/** What using one of a consumable does, in words: ["Restores 4–10 Health", "Ends Poisoned"]. */
function useIn(system, sheet, use) {
  if (!isObject(use)) return [];
  const named = (id) => (conditions.conditionOf(system, id) || {}).name || id;
  const lines = Object.entries(use.restore || {}).map(([id, text]) => {
    const amount = between(system, sheet, text);
    return 'Restores ' + (amount ? amount + ' ' : '') + targetName(system, id);
  });
  if (use.effect) lines.push('Makes you ' + named(use.effect.condition));
  if (use.clears) lines.push('Ends ' + use.clears.map(named).join(', '));
  return lines;
}

/**
 * An item's numbers in words, for its card: what it strikes with, what wearing
 * it adds and what using one does, worked out for this character, never a
 * formula. None for a soft item or a misfit.
 */
function linesOf(world, save, item) {
  if (!item.id || (!item.attack && !item.modifiers && !item.use)) return [];
  const system = systemOf(world);
  if (items.misfitsOf(world, system, item).length) return [];
  const sheet = sheets().sheetOf(save) || {};
  const lines = [];
  const attack = items.attackOf(item);
  if (attack) {
    const rank = (sheet.attackRanks || {})[attack.id] || 0;
    const values = sheets().valuesOf(system, sheet);
    const a = sheets().attackView(system, { ...attack, rank }, values);
    lines.push(
      a.damage + (a.type ? ' ' + a.type.toLowerCase() : '') + (a.lethal ? '' : ', knocks out')
    );
    lines.push(
      a.range ? `Range ${a.range.normal * 5}/${a.range.long * 5} ft` : `Reach ${a.reach * 5} ft`
    );
    if (item.ammo) {
      const { itemsOf, thingOf } = carried();
      const name = thingOf(world, { itemId: item.ammo }).name;
      lines.push(`Uses ${name} (you have ${countOf(itemsOf(save), item.ammo)})`);
    }
  }
  return lines.concat(modifiersIn(system, sheet, item.modifiers), useIn(system, sheet, item.use));
}

module.exports = { gearOf, sheetWith, settle, usedUp, useOf, helps, useIn, linesOf, changesOf };
