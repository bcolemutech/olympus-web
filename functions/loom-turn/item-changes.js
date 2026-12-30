'use strict';

/**
 * The GM and items (planning/inventory.md §4.6, IV5, IV8, RI14; L-776 /
 * #1110): what the prompts say of the player's things, and what the story may
 * do to them.
 *
 * INTERPRET and NARRATE are told what the player wears, wields and carries,
 * and what lies in sight: on the ground, in an open container, or on someone
 * down they have searched. NARRATE's `itemChanges` give and take things, and
 * nothing else it writes does:
 *
 *   [{ change: 'add' | 'remove', item, qty?, reason, dropped?,
 *      kind?, value?, weight?, description? }]
 *
 * `item` is an id from the prompt's lists, or a name. COMMIT checks each
 * against the save as it then is:
 *
 *   add      what lies in sight is taken from where it lies, never doubled; an
 *            item of the world's catalog is handed over, numbers and all, but
 *            not a `unique` one that is elsewhere (one that someone present
 *            carries, they hand over); anything else is a soft item of the
 *            GM's own, with no numbers. Past twice the carrying limit it is
 *            left at the player's feet on a battle map, else refused with a line
 *   remove   only what they carry, with what is in it; `dropped` leaves it
 *            where they stand on a battle map, or after a fall where they fell
 *            (L-778), though they woke somewhere else
 *
 *   sanitize(value)                         them as the model gave them, well formed
 *   apply(world, save, changes, options)    checks and applies them to `save`
 *   atHand(world, save, inSight?)           what lies in sight
 *   narrateSection / interpretSection       what each prompt is told
 *   lyingEntities(world, save)              what lies there, for INTERPRET's targets
 *   after(save, resolution)                 the save as a resolution leaves it
 *
 * Pure, but that `apply` changes the save it is given.
 */

const maps = require('../loom-canon/maps');
const sight = require('../loom-canon/sight');
const mapObjects = require('../loom-canon/objects');
const items = require('../loom-canon/items');
const currency = require('../loom-canon/currency');
const { systemOf } = require('../loom-canon/checks');
const { play } = require('../loom-modules/combat');
const { settings, carried, placed, moves } = require('../loom-modules/items');
const { applyStateMutations } = require('../loom-models');
const { doorStatesOf, objectStatesOf } = require('./steps');

const MAX_CHANGES = 8;
const MAX_QTY = 999;
// Of something that doesn't stack, each its own entry on the save.
const MAX_APART = 20;
const MAX_REASON = 200;
const MAX_REF = 200;
const MAX_SOFT_DESCRIPTION = 300;
const MAX_LISTED = 100; // of the catalog, in the prompt
const MAX_TOLD = 100; // characters of a description there

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const textOf = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max).trim() : '');
const within = (v, max) => (Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : 0);
const set = (path, value) => ({ target: 'save', op: 'set-flag', path, value });
const Said = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// ── As the model gives them ─────────────────────────────────────────────

/** NARRATE's `itemChanges` as given, well formed: at most MAX_CHANGES. */
function sanitize(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(isObject)
    .map((c) => ({
      change: c.change,
      item: textOf(c.item, MAX_REF),
      ...(c.qty === undefined || c.qty === null ? {} : { qty: Math.min(MAX_QTY, Number(c.qty)) }),
      reason: textOf(c.reason, MAX_REASON),
      ...(c.dropped === true ? { dropped: true } : {}),
      ...(textOf(c.kind, 40) ? { kind: textOf(c.kind, 40) } : {}),
      ...(Number.isFinite(c.value) ? { value: c.value } : {}),
      ...(Number.isFinite(c.weight) ? { weight: c.weight } : {}),
      ...(textOf(c.description, MAX_SOFT_DESCRIPTION)
        ? { description: textOf(c.description, MAX_SOFT_DESCRIPTION) }
        : {}),
    }))
    .filter(
      (c) =>
        ['add', 'remove'].includes(c.change) &&
        c.item &&
        (c.qty === undefined || (Number.isInteger(c.qty) && c.qty >= 1))
    )
    .slice(0, MAX_CHANGES);
}

// ── What lies in sight ──────────────────────────────────────────────────

/** A save as a resolution's changes leave it, for what is said before COMMIT. */
function after(save, resolution) {
  const changes = ((resolution && resolution.mutations) || []).filter((m) => m.target === 'save');
  return applyStateMutations(JSON.parse(JSON.stringify(save)), changes);
}

/**
 * What lies in sight of a save on its battle map: `[{ ref, holder, entry,
 * square?, in? }]`. `ref` is what the prompts call it, `holder` where
 * ./items/placed.js takes it from, `in` the open container or the person
 * searched. `inSight` is what is seen, keyed "x,y" (from where they stand, by
 * default). Empty off a battle map.
 */
function atHand(world, save, inSight) {
  const { map, cell } = maps.positionOf(world, save);
  if (!map) return [];
  const seen =
    inSight || sight.inSight(map, maps.viewerOf(world, save) || cell, doorStatesOf(save, map.id));
  const on = (square) => Boolean(square && seen[square.x + ',' + square.y]);
  const states = objectStatesOf(save, map.id);
  const out = placed
    .lyingOn(map, save)
    .map((entry) => ({
      ref: 'item:' + entry.id,
      holder: { map },
      entry,
      square: placed.squareOf(map, entry),
    }))
    .filter(({ square }) => on(square));
  for (const object of mapObjects.usableOf(map)) {
    if (!object.container || mapObjects.stateOf(object, states) !== 'open') continue;
    if (!mapObjects.squaresOf(map, object).some(on)) continue;
    for (const entry of placed.heldIn(map, object, save)) {
      const ref = `object:${object.id}/${entry.id}`;
      const { owner } = object.container;
      out.push({
        ref,
        holder: { map, object },
        entry: owner && !entry.owner ? { ...entry, owner } : entry,
        in: mapObjects.nameOf(object),
      });
    }
  }
  const searched = (save && save.searched) || {};
  for (const person of maps.standingAt(world, maps.hostOf(world, save))) {
    if (!searched[person.id] || !play.downOf(save, person.id) || !on(person.cell)) continue;
    for (const entry of placed.carriedBy(world, save, person)) {
      out.push({
        ref: `person:${person.id}/${entry.id}`,
        holder: { person },
        entry,
        in: person.name,
      });
    }
  }
  return out;
}

// ── Applying them ───────────────────────────────────────────────────────

const what = (entry) => (entry.itemId ? { itemId: entry.itemId } : { soft: entry.soft });
const plainName = (world, thing) => carried.thingOf(world, thing).name;
const sameName = (world, thing, name) =>
  items.nameKey(plainName(world, thing)) === items.nameKey(name);

/** The world's live item an id or a name means, or null. */
function inCatalog(world, item) {
  const live = items.liveItems(world);
  return (
    live.find((i) => i.id === item) ||
    live.find((i) => items.nameKey(i.name) === items.nameKey(item)) ||
    null
  );
}

// A soft item of the GM's own: a name and what it is like, and no numbers.
function invented(world, change) {
  const kinds = items.softKindsOf(world).map((k) => k.id);
  return carried.softItem({
    name: change.item.slice(0, items.MAX_NAME).trim(),
    kind: kinds.includes(change.kind) ? change.kind : 'other',
    value: Math.round(within(change.value, items.MAX_VALUE)),
    weight: within(change.weight, items.MAX_WEIGHT),
    description: change.description || '',
  });
}

// The player's things with one more, a soft thing joining its like in the pack.
function withThing(world, list, thing) {
  const like =
    thing.soft &&
    list.find(
      (e) =>
        e.soft &&
        e.where === carried.PACK &&
        sameName(world, e, thing.soft.name) &&
        ['kind', 'value', 'weight'].every((k) => e.soft[k] === thing.soft[k])
    );
  return like
    ? list.map((e) => (e === like ? { ...e, qty: e.qty + thing.qty } : e))
    : carried.add(world, list, thing);
}

// What an addition is of: `{ found }`, something at hand or that someone
// present hands over; `{ thing }`, made for the story; or `{ why }`.
function sourceOf(world, save, change, present) {
  const near = atHand(world, save);
  const listed = near.find((h) => h.ref === change.item);
  if (listed) return { found: listed };
  if (/^(item|object|person):/.test(change.item)) return { why: 'not in sight' };
  // More of something they carry, named by its entry.
  const own = moves.entryIn(carried.itemsOf(save), change.item);
  const item = own ? own.itemId || own.soft.name : change.item;
  const known = inCatalog(world, item);
  const lying = near.find(({ entry }) =>
    known && entry.itemId ? entry.itemId === known.id : sameName(world, entry, item)
  );
  if (lying) return { found: lying };
  if (!known) {
    const soft = own && own.soft ? own.soft : invented(world, { ...change, item });
    return { thing: { soft, qty: change.qty || 1 }, made: !(own && own.soft) };
  }
  if (!known.unique) {
    const most = known.stackable ? MAX_QTY : MAX_APART;
    return { thing: { itemId: known.id, qty: Math.min(change.qty || 1, most) } };
  }
  if (carried.itemsOf(save).some((e) => e.itemId === known.id)) return { why: 'they have it' };
  const holder = placed.uniquesIn(world, save).get(known.id);
  if (!holder) return { thing: { itemId: known.id, qty: 1 } };
  if (!holder.person || !present.includes(holder.person.id)) {
    return { why: 'there is one, and it is elsewhere' };
  }
  const entry = placed.carriedBy(world, save, holder.person).find((e) => e.itemId === known.id);
  return { found: { holder, entry } };
}

function give(world, save, change, { present }) {
  const { found, thing: made, made: isNew, why } = sourceOf(world, save, change, present);
  if (why) return { why };
  const thing = found
    ? { ...what(found.entry), qty: Math.min(change.qty || found.entry.qty, found.entry.qty) }
    : made;
  const said = placed.nameOf(world, thing);
  const list = carried.itemsOf(save);
  const { map, point } = maps.positionOf(world, save);
  const tooMuch = carried.pickUpRefusal(world, save, thing);
  if (tooMuch && (found || !map)) {
    return {
      why: 'too much to carry',
      line: `${tooMuch} ${Said(said)} stays ${found ? 'where it is' : 'behind'}.`,
    };
  }
  const took = found ? placed.take(world, save, found.holder, found.entry.id, thing.qty) : null;
  if (found && !took) return { why: 'not there' };
  const mutations = tooMuch
    ? placed.leave(world, save, { map, at: [point.x, point.y] }, thing).mutations
    : [set('character.items', withThing(world, list, thing))].concat(took ? took.mutations : []);
  return {
    mutations,
    thing,
    to: tooMuch ? 'feet' : 'pack',
    line: tooMuch
      ? `You can't carry ${said} as well: it is left at your feet.`
      : `You now have ${said}.`,
    ...(isNew ? { invented: thing.soft } : {}),
  };
}

// What they carry that a removal means: an entry by its id, else everything
// that is that thing, what is packed before what is worn.
function meant(world, list, item) {
  const one = moves.entryIn(list, item);
  if (one) return [one];
  const known = inCatalog(world, item);
  const same = list.filter((e) => (known && e.itemId === known.id) || sameName(world, e, item));
  const packed = (e) => e.where === carried.PACK;
  return same.filter(packed).concat(same.filter((e) => !packed(e)));
}

function lose(world, save, change, { fell }) {
  const before = carried.itemsOf(save);
  const mine = meant(world, before, change.item);
  if (!mine.length) return { why: "they don't carry it" };
  let left = change.qty || mine[0].qty;
  let list = before;
  const gone = [];
  let qty = 0;
  for (const entry of mine) {
    if (!left) break;
    const many = Math.min(left, entry.qty);
    left -= many;
    qty += many;
    list = moves.without(list, entry.id, many);
    gone.push({ ...what(entry), qty: many });
    // A bag goes with what is in it.
    const inside = many === entry.qty ? list.filter((e) => e.where === entry.id) : [];
    list = list.filter((e) => !inside.includes(e));
    gone.push(...inside.map((e) => ({ ...what(e), qty: e.qty })));
  }
  const stands = maps.positionOf(world, save);
  const fellOn = fell && (world.battleMaps || {})[fell.mapId];
  const map = fellOn || stands.map;
  const at = fellOn ? fell.point : map ? [stands.point.x, stands.point.y] : null;
  const mutations = [set('character.items', list)];
  if (change.dropped && map) {
    // Each left on the save as the one before leaves it.
    const now = after(save, null);
    for (const thing of gone) {
      const put = placed.leave(world, now, { map, at }, thing).mutations;
      applyStateMutations(now, put);
      mutations.push(...put);
    }
  }
  const said = placed.said(world, gone);
  return {
    mutations,
    thing: { ...what(mine[0]), qty },
    ...(change.dropped && map ? { to: fellOn ? 'where they fell' : 'feet' } : {}),
    line: !(change.dropped && map)
      ? `You no longer have ${said}.`
      : fellOn
        ? `You left ${said} where you fell.`
        : `You put down ${said}.`,
  };
}

/**
 * COMMIT's check of NARRATE's changes, each applied to `save` (in place) before
 * the next is looked at. `present` is who was there for NARRATE; `ruled` says
 * that the rules themselves moved something this turn (L-774), which the story
 * telling it again must not double; `unpaid`, that a price wasn't paid (L-763;
 * ./money-changes.js), so nothing is handed over for it; `fell` ({ mapId, point }) where they fell this
 * turn, for what they leave behind (L-778).
 *
 * Returns `{ accepted, refused, lines, invented }`: what was done and what
 * wasn't, for the turn's record, each with its reason; the lines the player is
 * told; and the soft items made up, for the world's work list.
 */
function apply(
  world,
  save,
  changes,
  { present = [], ruled = false, unpaid = false, fell = null } = {}
) {
  const out = { accepted: [], refused: [], lines: [], invented: [] };
  for (const change of changes || []) {
    const adding = change.change === 'add';
    const done = save.ended
      ? { why: 'their story has ended' }
      : adding && ruled
        ? { why: 'the rules moved it already' }
        : adding && unpaid
          ? { why: "it wasn't paid for", line: "Nothing is handed over: it wasn't paid for." }
          : adding
            ? give(world, save, change, { present })
            : lose(world, save, change, { fell });
    // That nothing was paid for is said once, however much it was.
    if (done.line && !(unpaid && out.lines.includes(done.line))) out.lines.push(done.line);
    if (done.why) {
      out.refused.push({ change, why: done.why });
      continue;
    }
    applyStateMutations(save, done.mutations);
    out.accepted.push({
      change: change.change,
      item: plainName(world, done.thing),
      ...(done.thing.itemId ? { itemId: done.thing.itemId } : {}),
      qty: done.thing.qty,
      reason: change.reason,
      ...(done.to ? { to: done.to } : {}),
    });
    if (done.invented) out.invented.push(done.invented);
  }
  return out;
}

// ── What the prompts are told ───────────────────────────────────────────

// Whose something on a map is, by name, or null.
function ownerOf(world, owner) {
  if (!owner) return null;
  const { characters = {}, factions = {} } = world;
  const one = characters[owner] || factions[owner];
  if (one) return one.name;
  const figure = Object.values(characters).find((c) => c.figure === owner);
  return figure ? figure.name.replace(/ \d+$/, '') : null;
}

function told(world, entry) {
  const { description } = carried.thingOf(world, entry);
  const text = String(description || '').replace(/\s+/g, ' ');
  if (!text) return '';
  return ` (${text.length > MAX_TOLD ? text.slice(0, MAX_TOLD).trim() + '…' : text})`;
}

// The player's things and what lies in sight, a line for each sort.
function thingLines(world, save, near, { describe = false } = {}) {
  // Their coins are told as money (./money-changes.js).
  const list = carried.itemsOf(save).filter((e) => !currency.isCoin(world, e.itemId));
  const slots = new Map(settings.slotsOf(systemOf(world)).map((s) => [s.id, s]));
  const say = (e) => `${placed.nameOf(world, e)} [${e.id}]${describe ? told(world, e) : ''}`;
  const all = (entries) => entries.map(say).join('; ');
  const inSlots = (hand) =>
    list.filter((e) => slots.has(e.where) && Boolean(slots.get(e.where).hand) === hand);
  const worn = inSlots(false);
  const wielded = inSlots(true);
  const bags = list.filter((e) => list.some((x) => x.where === e.id));
  const bagged = (e) => bags.some((b) => b.id === e.where);
  const packed = list.filter((e) => !slots.has(e.where) && !bagged(e));
  const lines = [
    'Wearing: ' + (all(worn) || 'nothing of note') + '.',
    'Wielding: ' + (all(wielded) || 'nothing') + '.',
    'Carrying: ' +
      (all(packed) || 'nothing') +
      bags
        .map((b) => `; in ${placed.nameOf(world, b)}: ` + all(list.filter((e) => e.where === b.id)))
        .join('') +
      '.',
  ];
  if (carried.loadOf(world, save).over) lines.push('They carry more than they can well manage.');
  if (near.length) {
    const lies = ({ ref, entry, square, in: inside }) => {
      const whose = ownerOf(world, entry.owner);
      return (
        `${placed.nameOf(world, entry)} [${ref}]` +
        (inside ? `, in or on ${inside}` : ` at (${square.x}, ${square.y})`) +
        (whose ? `, which is ${whose}'s` : '') +
        (describe ? told(world, entry) : '')
      );
    };
    lines.push('Lying in sight: ' + near.map(lies).join('; ') + '.');
  }
  return lines;
}

// The catalog's items the GM may hand over: not one of a kind that is
// elsewhere, that they have, or that lies in sight (it is listed there).
function handable(world, save, near, present) {
  const live = items.liveItems(world);
  if (!live.length) return [];
  const uniques = live.some((i) => i.unique) ? placed.uniquesIn(world, save) : new Map();
  const out = [];
  // What it is worth in the world's coins, to price it by (L-763).
  const worth = (item) => {
    const said = item.value ? currency.say(world, item.value) : '';
    return said ? `, worth ${said}` : '';
  };
  for (const item of live) {
    if (currency.isCoin(world, item.id)) continue;
    if (!item.unique) {
      out.push(`${item.id} (${item.name}${worth(item)})`);
      continue;
    }
    const holder = uniques.get(item.id);
    const has = (e) => e.itemId === item.id;
    if (carried.itemsOf(save).some(has) || near.some(({ entry }) => has(entry))) continue;
    if (!holder) out.push(`${item.id} (${item.name}${worth(item)}, one of a kind)`);
    else if (holder.person && present.includes(holder.person.id)) {
      out.push(
        `${item.id} (${item.name}${worth(item)}, one of a kind: ${holder.person.name} has it)`
      );
    }
  }
  return out;
}

/**
 * What NARRATE is told: the player's things as the turn leaves them (`save`,
 * from `after`), what lies in sight, what of the catalog may be handed over,
 * and how to change any of it; for a free look (`looking`), only the first two.
 */
function narrateSection(
  world,
  save,
  { inSight = null, present = [], ruled = false, looking = false } = {}
) {
  const near = atHand(world, save, inSight);
  const things =
    "THE PLAYER'S THINGS, once this resolves (narrate with what they wear and wield; never " +
    'have them use a thing that is not here):\n' +
    thingLines(world, save, near, { describe: true }).join('\n');
  if (looking) return things;
  const own = handable(world, save, near, present);
  const listed = own.slice(0, MAX_LISTED);
  const kinds = items.softKindsOf(world).map((k) => k.id);
  return (
    things +
    (listed.length
      ? "\nTHIS WORLD'S OWN ITEMS, which someone in the story may hand over, by id: " +
        listed.join('; ') +
        (own.length > listed.length ? `; and ${own.length - listed.length} more` : '') +
        '.'
      : '') +
    '\nWhat they carry changes ONLY through "itemChanges". When your narration has the player ' +
    'gain or lose a thing this turn (a reward, a purchase, something picked up, stolen, spent, ' +
    'given away or put down), add one for each: { "change": "add" or "remove", "item": its id ' +
    'from the lists above (in square brackets, or a world item’s id), or for a thing you ' +
    'invent its name, "qty": how many (left out, all of a listed thing, else one), "reason": a ' +
    'few words }. For an invented thing, also "kind" (' +
    kinds.join(', ') +
    '), "value" and "weight" as plain numbers, and "description", a sentence; it never has ' +
    'game numbers of its own. For something put down here, "remove" with "dropped": true. ' +
    'Never narrate a gain or a loss without its change, never list what has not changed hands ' +
    'this turn, and never give more than the story earns. Most turns have none.' +
    (ruled
      ? '\nThe rules have already moved what the hard facts say was taken or put away: do ' +
        'not list it.'
      : '')
  );
}

/** What INTERPRET is told: the player's things, and what lies in sight. */
function interpretSection(world, save) {
  if (!save || !world) return '';
  return (
    "THE PLAYER'S THINGS (judge an action that leans on a thing by whether it is here):\n" +
    thingLines(world, save, atHand(world, save)).join('\n') +
    '\nTo drink, eat or use up one of them on themselves, the verb is "use" and the one target ' +
    'its id from the brackets.' +
    '\n\n'
  );
}

/** What lies on the ground in sight, for INTERPRET to aim at: "item:<id>". */
function lyingEntities(world, save) {
  if (!save || !world) return [];
  return atHand(world, save)
    .filter((h) => h.square)
    .map(({ ref, entry }) => ({
      id: ref,
      name: plainName(world, entry),
      kind: 'thing lying here',
    }));
}

module.exports = {
  MAX_CHANGES,
  sanitize,
  after,
  atHand,
  apply,
  narrateSection,
  interpretSection,
  lyingEntities,
};
