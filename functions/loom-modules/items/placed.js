'use strict';

/**
 * Items in the world (planning/inventory.md §4.4; L-773 / #1107): lying on a
 * battle map, in a container, or carried by someone. Where each starts is
 * canon, the same for every save:
 *
 *   on a map        its geometry's `items`: [{ id, itemId | soft, qty?, at,
 *                   owner? }], `at` in feet; hidden (L-927) until found
 *   in a container  an object's `container.items`: [{ id, itemId | soft, qty? }],
 *                   and `container.owner`
 *   on someone      `carries`, the same list, on a character, a group of
 *                   figures (each figure has them) or a named stat block,
 *                   whose own list stands in for one a character or group
 *                   hasn't; [] is nothing, whatever the block says
 *
 * `owner` is a character's, a realm's or a group of figures' id: whose it is.
 *
 * What a save takes and leaves is the save's alone, never canon:
 *
 *   save.mapItems[mapId]   { taken?: { [id]: how many }, left?: [{ id, itemId |
 *                          soft, qty, at }], held?: { [objectId]: [entry] } }
 *   save.carried[personId] [entry]
 *   save.searched[personId] true       someone down it has searched (L-774)
 *
 * A container or person keeps its canon list until the save first changes it,
 * and the save's own after, so an author's later changes reach whatever
 * nobody has touched.
 *
 *   carriesOf(world, holder)             what canon gives someone
 *   checkThings / checkOwner             what's wrong with them, for the tools
 *   placesOf(world, itemId)              where canon has an item, for sale or not
 *   uniqueProblems(world, ids)           unique items in two places
 *   hasItems(map)                        whether there is anything to find on it
 *   lyingOn(map, save)                   what lies on a map in this save
 *   heldIn(map, object, save)            what a container holds in it
 *   carriedBy(world, save, person)       what someone carries in it
 *   uniquesIn(world, save)               where each one-of-a-kind item is in it
 *   take(world, save, from, id, qty)     { entry, mutations }, or null
 *   leave(world, save, to, thing)        { mutations }
 *   nameOf / said / tells                in words
 *   seenOn / shown                       what the page is sent
 *   problemsOf(save)                     what's wrong with a save's own
 *
 * Nothing here says who may look: the callers send what lies on squares seen,
 * what an open container holds, and what someone carries only once they are
 * down and searched.
 *
 * Pure.
 */

const geo = require('../../loom-canon/map-geometry');
const mapPaths = require('../../loom-canon/map-paths');
const items = require('../../loom-canon/items');
const { thingOf, softItem } = require('./carried');

const FEET = mapPaths.FEET;
const MAX_CARRIES = 30;
const GEAR = 'in a new character’s gear';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const live = (entity) => Boolean(entity) && !entity.retired;
const qtyOf = (entry) => entry.qty || 1;
const listOf = (list) => (Array.isArray(list) ? list.filter(isObject) : []);

// ── Canon ───────────────────────────────────────────────────────────────

/** What canon gives someone (a character, a figure or a group) to carry. */
function carriesOf(world, holder) {
  if (!holder) return [];
  if (Array.isArray(holder.carries)) return holder.carries;
  const block =
    typeof holder.statBlock === 'string'
      ? ((world && world.statBlocks) || {})[holder.statBlock]
      : null;
  return block && Array.isArray(block.carries) ? block.carries : [];
}

// What the world says against one thing whose shape is right.
function worldProblems(world, entry, at) {
  if (entry.itemId !== undefined) {
    const item = items.itemOf(world, entry.itemId);
    if (!item) return [`${at}: no item "${entry.itemId}" in this world (list_items).`];
    return item.unique && qtyOf(entry) > 1 ? [`${at}: there is one ${item.name}.`] : [];
  }
  const kind = entry.soft && entry.soft.kind;
  const kinds = items.softKindsOf(world).map((k) => k.id);
  return kind === undefined || kinds.includes(kind)
    ? []
    : [`${at}.soft.kind must be one of ${kinds.join(', ')}.`];
}

/** What's wrong with a list of things (`carries`, a container's `items`, a map's). */
function checkThings(world, list, at) {
  if (!Array.isArray(list)) return [`${at} must be a list of { itemId | soft, qty? }.`];
  const errors = list.length > MAX_CARRIES ? [`${at} has at most ${MAX_CARRIES} things.`] : [];
  list.forEach((entry, i) => {
    const where = `${at}[${isObject(entry) && entry.id ? entry.id : i}]`;
    if (!isObject(entry)) return errors.push(`${where} must be { itemId | soft, qty? }.`);
    const shape = geo.thingProblems(where, entry);
    errors.push(...(shape.length ? shape : worldProblems(world, entry, where)));
  });
  return errors;
}

/** What's wrong with an `owner` on a map: a character, realm or group of its figures. */
function checkOwner(world, map, owner, at) {
  if (owner === undefined) return [];
  const known =
    live(((world && world.characters) || {})[owner]) ||
    live(((world && world.factions) || {})[owner]) ||
    ((map && map.figures) || []).some((g) => g.id === owner);
  return known
    ? []
    : [`${at}: "${owner}" is no character, realm, or group of figures on this map to own it.`];
}

const itemsOnMap = (map) => listOf(mapPaths.geometryOf(map).items);
const containersOn = (map) =>
  listOf(mapPaths.geometryOf(map).objects).filter(
    (o) => isObject(o.container) && listOf(o.container.items).length > 0
  );

/** Whether a map has anything to find: something lying on it, or in a container. */
const hasItems = (map) =>
  Boolean(map) && (itemsOnMap(map).length > 0 || containersOn(map).length > 0);

/**
 * Where canon has one of the world's items: `[{ where, qty }]`, `where` in
 * words, `qty` how many there are of it there (a group's times its figures).
 */
function placesOf(world, itemId) {
  const out = [];
  const add = (list, where, times = 1) => {
    const qty = listOf(list)
      .filter((entry) => entry.itemId === itemId)
      .reduce((n, entry) => n + qtyOf(entry), 0);
    if (qty) out.push({ where, qty: qty * times });
  };
  for (const map of Object.values((world && world.battleMaps) || {}).filter(live)) {
    add(itemsOnMap(map), `on ${map.name}`);
    for (const o of containersOn(map)) {
      add(o.container.items, `in "${o.name || o.id}" on ${map.name}`);
    }
    for (const g of map.figures || []) {
      const many = (g.cells || []).length || 1;
      add(g.carries, `carried by ${g.name} on ${map.name}`, many);
      add((g.business || {}).stock, `for sale from ${g.name} on ${map.name}`, many);
    }
  }
  for (const c of Object.values((world && world.characters) || {}).filter(live)) {
    add(c.carries, `carried by ${c.name}`);
    add((c.business || {}).stock, `for sale from ${c.name}`); // L-781
  }
  for (const block of Object.values((world && world.statBlocks) || {}).filter(live)) {
    add(block.carries, `carried by the stat block ${block.name}`);
  }
  add(((world && world.rules) || {}).startingItems, GEAR);
  return out;
}

/**
 * The unique items among `ids` that a world has more than one of, each named
 * with where they are. A stat block may not carry one: it stands for many.
 */
function uniqueProblems(world, ids) {
  const errors = [];
  for (const id of new Set(ids)) {
    const item = items.itemOf(world, id);
    if (!item || !item.unique) continue;
    const places = placesOf(world, id);
    const onBlock = places.find((p) => /^carried by the stat block /.test(p.where));
    if (onBlock) {
      errors.push(
        `There is one ${item.name}, and a stat block may stand for many: give it to one.`
      );
    } else if (places.reduce((n, p) => n + p.qty, 0) > 1) {
      errors.push(
        `There is one ${item.name}: it would be ${places.map((p) => p.where).join(' and ')}.`
      );
    }
  }
  return errors;
}

// ── In a save ───────────────────────────────────────────────────────────

const hiddenOn = (map) =>
  new Set(
    (mapPaths.geometryOf(map).hidden || [])
      .map((h) => (typeof h === 'string' ? h : h && h.id))
      .filter(Boolean)
  );

const mapStateOf = (save, mapId) => {
  const all = save && isObject(save.mapItems) ? save.mapItems[mapId] : null;
  return isObject(all) ? all : {};
};

// An entry as a save keeps it: what it is and how many.
const bare = (entry) => ({
  ...(entry.itemId !== undefined ? { itemId: entry.itemId } : { soft: softItem(entry.soft) }),
  qty: qtyOf(entry),
});

/**
 * What lies on a map in a save: canon's less what it has taken, and what it
 * has left. What is still hidden is left out, so `map` is the map as the save
 * sees it (maps.positionOf).
 */
function lyingOn(map, save) {
  if (!map) return [];
  const state = mapStateOf(save, map.id);
  const taken = isObject(state.taken) ? state.taken : {};
  const hidden = hiddenOn(map);
  return itemsOnMap(map)
    .filter((entry) => !hidden.has(entry.id))
    .map((entry) => ({ ...entry, qty: qtyOf(entry) - (taken[entry.id] || 0) }))
    .filter((entry) => entry.qty > 0)
    .concat(listOf(state.left));
}

/** What a container on a map holds in a save, seen or not. */
function heldIn(map, object, save) {
  const held = mapStateOf(save, map.id).held;
  if (isObject(held) && Array.isArray(held[object.id])) return held[object.id];
  const list = isObject(object.container) ? listOf(object.container.items) : [];
  return geo.numbered(list).map((entry) => ({ ...entry, qty: qtyOf(entry) }));
}

/** What someone carries in a save: only ever for the server. */
function carriedBy(world, save, person) {
  const own = save && isObject(save.carried) ? save.carried[person.id] : null;
  if (Array.isArray(own)) return own;
  return geo.numbered(listOf(carriesOf(world, person))).map((e) => ({ ...e, qty: qtyOf(e) }));
}

/**
 * Where each of the world's `unique` items is in a save, but for what the
 * player carries: a Map of its id to `{ map, object? }`, `{ person }` or, for
 * sale, `{ shop }`, their trader (L-782), hidden things and maps never visited
 * counted. One that isn't in it is nowhere: the
 * world never placed it, or this save took it and has it no more (L-776).
 */
function uniquesIn(world, save) {
  const out = new Map();
  const note = (list, holder) => {
    for (const entry of listOf(list)) {
      const item = entry.itemId !== undefined && items.itemOf(world, entry.itemId);
      if (item && item.unique && !out.has(item.id)) out.set(item.id, holder);
    }
  };
  for (const map of Object.values((world && world.battleMaps) || {}).filter(live)) {
    const { taken = {}, left } = mapStateOf(save, map.id);
    note(
      itemsOnMap(map).filter((e) => qtyOf(e) > ((taken || {})[e.id] || 0)),
      { map }
    );
    note(left, { map });
    for (const object of listOf(mapPaths.geometryOf(map).objects)) {
      if (object.container) note(heldIn(map, object, save), { map, object });
    }
    // A group's figures: one-of-a-kind things are only ever on a group of one.
    for (const g of listOf(map.figures)) {
      const person = { ...g, id: `fig-${g.id}`, figure: g.id };
      note(carriedBy(world, save, person), { person });
    }
  }
  for (const person of Object.values((world && world.characters) || {})) {
    if (live(person) || person.gone) note(carriedBy(world, save, person), { person });
  }
  // For sale: what a shop has left, in each place a shared map is the map of.
  const { tradersOf, hostsOf } = require('../../loom-canon/business');
  const shops = require('../trade/shops');
  for (const { business, holder } of tradersOf(world)) {
    const { character, map, group } = holder;
    if (character && character.figure) continue; // with its group, below
    const keys = character
      ? [character.id]
      : hostsOf(world, map).map((host) => shops.figureKey(host.id, `fig-${group.id}`));
    for (const { itemId } of listOf(business.stock)) {
      const kept = keys.some((key) => shops.stillHas(world, save, business, key, itemId));
      if (kept) note([{ itemId }], { shop: character || group });
    }
  }
  return out;
}

const set = (path, value) => ({ target: 'save', op: 'set-flag', path, value });

// The mutation that keeps a holder's list as this save has it now.
function keepList(save, holder, list) {
  if (holder.person) return set(`carried.${holder.person.id}`, list);
  const state = mapStateOf(save, holder.map.id);
  return set(`mapItems.${holder.map.id}`, {
    ...state,
    held: { ...(state.held || {}), [holder.object.id]: list },
  });
}

const listAt = (world, save, holder) =>
  holder.person ? carriedBy(world, save, holder.person) : heldIn(holder.map, holder.object, save);

/**
 * Takes `qty` (all of it when left out) of the thing `id` from where it is:
 * `{ map }` (lying on it), `{ map, object }` (in a container) or `{ person }`.
 * Returns `{ entry: { itemId | soft, qty, owner? }, mutations }`, the entry as
 * ./carried.js `add` takes it, or null when it isn't there or there are fewer.
 * Whether it may be reached, or opened, is the caller's to check.
 */
function take(world, save, from, id, qty) {
  const lying = from.map && !from.object;
  const list = lying ? lyingOn(from.map, save) : listAt(world, save, from);
  const found = list.find((entry) => entry.id === id);
  const many = qty === undefined && found ? found.qty : qty;
  if (!found || !Number.isInteger(many) || many < 1 || many > found.qty) return null;
  const container = from.object && isObject(from.object.container) ? from.object.container : {};
  const owner = found.owner || container.owner;
  const entry = { ...bare(found), qty: many, ...(owner ? { owner } : {}) };
  const less = (entries) =>
    entries.flatMap((e) => (e !== found ? [e] : e.qty > many ? [{ ...e, qty: e.qty - many }] : []));
  if (!lying) return { entry, mutations: [keepList(save, from, less(list))] };
  const state = mapStateOf(save, from.map.id);
  const next = listOf(state.left).includes(found)
    ? { ...state, left: less(listOf(state.left)) }
    : { ...state, taken: { ...state.taken, [id]: ((state.taken || {})[id] || 0) + many } };
  return { entry, mutations: [set(`mapItems.${from.map.id}`, next)] };
}

// The next free id for something a save leaves: never one an author can give.
function leftId(list) {
  const n = list.reduce((max, e) => Math.max(max, Number(/^left:(\d+)$/.exec(e.id)?.[1]) || 0), 0);
  return `left:${n + 1}`;
}

/**
 * Leaves `{ itemId | soft, qty }` somewhere: `{ map, at: [x, y] }` in feet,
 * `{ map, object }` or `{ person }`. Something stackable joins its like there.
 */
function leave(world, save, to, thing) {
  const lying = to.map && !to.object;
  const state = to.map ? mapStateOf(save, to.map.id) : {};
  const list = lying ? listOf(state.left) : listAt(world, save, to);
  const spot = (e) => !lying || (e.at[0] === to.at[0] && e.at[1] === to.at[1]);
  const like =
    thing.itemId && thingOf(world, thing).stackable
      ? list.find((e) => e.itemId === thing.itemId && spot(e))
      : null;
  const next = like
    ? list.map((e) => (e === like ? { ...e, qty: e.qty + qtyOf(thing) } : e))
    : list.concat({
        id: leftId(list),
        ...bare(thing),
        ...(lying ? { at: [to.at[0], to.at[1]] } : {}),
      });
  return {
    mutations: [
      lying ? set(`mapItems.${to.map.id}`, { ...state, left: next }) : keepList(save, to, next),
    ],
  };
}

// ── In words, and to the page ───────────────────────────────────────────

/** What a thing is called in a sentence: "the Brass Key", "Arrow × 20". */
function nameOf(world, entry) {
  const { name } = thingOf(world, entry);
  return qtyOf(entry) > 1 ? `${name} × ${entry.qty}` : `the ${name.replace(/^(a|an|the)\s+/i, '')}`;
}

/** Things in a sentence: "the Brass Key, the Lantern and Arrow × 20". */
function said(world, entries) {
  const names = entries.map((entry) => nameOf(world, entry));
  return names.length > 1
    ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
    : names[0] || '';
}

/** What an open container holds, its author's text and its items, or null when empty. */
function tells(world, save, map, object, contents) {
  const things = said(world, heldIn(map, object, save));
  if (contents && things) return `${contents}, and ${things}`;
  return contents || things || null;
}

/**
 * A thing as the page is sent it before anyone has picked it up: what it looks
 * like, never what a document says, its numbers, or whose it is.
 */
function shown(world, entry, { linkOf = () => null } = {}) {
  const item = thingOf(world, entry);
  const image = item.image ? linkOf(item.image) : null;
  return {
    id: entry.id,
    name: item.name,
    kind: item.kind || 'other',
    ...(item.description ? { description: item.description } : {}),
    qty: qtyOf(entry),
    weight: item.weight || 0,
    ...(image ? { image } : {}),
  };
}

/** The square a thing lies on. */
function squareOf(map, entry) {
  const at = Array.isArray(entry.at) ? entry.at : [entry.at.x, entry.at.y];
  const within = (v, size) => Math.max(0, Math.min((size || 1) - 1, Math.floor(v / FEET + 1e-9)));
  return { x: within(at[0], map.width), y: within(at[1], map.height) };
}

/** What lies on the squares of a map a save has seen (`on`), for its markers. */
function seenOn(world, save, map, on, options) {
  return lyingOn(map, save)
    .map((entry) => ({ entry, square: squareOf(map, entry) }))
    .filter(({ square }) => on(square))
    .map(({ entry, square }) => {
      const at = Array.isArray(entry.at) ? entry.at : [entry.at.x, entry.at.y];
      return {
        ...shown(world, entry, options),
        x: square.x,
        y: square.y,
        point: { x: at[0], y: at[1] },
      };
    });
}

// ── As stored on a save ─────────────────────────────────────────────────

const entryOk = (e) =>
  isObject(e) &&
  typeof e.id === 'string' &&
  Boolean(e.id) &&
  (typeof e.itemId === 'string') !== (isObject(e.soft) && typeof e.soft.name === 'string') &&
  Number.isInteger(e.qty) &&
  e.qty > 0;
const listOk = (list) => Array.isArray(list) && list.every(entryOk);
const mapOk = (state) =>
  isObject(state) &&
  (state.taken === undefined ||
    (isObject(state.taken) &&
      Object.values(state.taken).every((n) => Number.isInteger(n) && n > 0))) &&
  (state.left === undefined ||
    (listOk(state.left) &&
      state.left.every(
        (e) => Array.isArray(e.at) && e.at.length === 2 && e.at.every((n) => Number.isFinite(n))
      ))) &&
  (state.held === undefined || (isObject(state.held) && Object.values(state.held).every(listOk)));

/** What's wrong with what a save has taken and left, in words. */
function problemsOf({ mapItems, carried, searched } = {}) {
  const errors = [];
  if (mapItems !== undefined && !(isObject(mapItems) && Object.values(mapItems).every(mapOk))) {
    errors.push('mapItems must be { mapId: { taken?, left?, held? } }');
  }
  if (carried !== undefined && !(isObject(carried) && Object.values(carried).every(listOk))) {
    errors.push('carried must be { personId: [{ id, itemId | soft, qty }] }');
  }
  if (
    searched !== undefined &&
    !(isObject(searched) && Object.values(searched).every((s) => s === true))
  ) {
    errors.push('searched must be { personId: true }');
  }
  return errors;
}

module.exports = {
  GEAR,
  MAX_CARRIES,
  carriesOf,
  checkThings,
  checkOwner,
  hasItems,
  placesOf,
  uniqueProblems,
  lyingOn,
  heldIn,
  carriedBy,
  uniquesIn,
  take,
  leave,
  nameOf,
  said,
  tells,
  shown,
  squareOf,
  seenOn,
  problemsOf,
};
