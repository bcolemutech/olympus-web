'use strict';

/**
 * Shops in a game (planning/businesses.md §4.3; BU4–BU6, RB11; L-782 / #1150):
 * what a trader has left in this save, and whether they are open.
 *
 *   save.businesses[key] = {
 *     stock        [{ id, itemId | soft, qty }]  what they have now: the
 *                  catalog's things by their item's id, others `soft:<n>`
 *     till         the money they have now
 *     sold?        { [itemId]: n }  how many are gone for good of what never
 *                  restocks (a unique item); less than 0, sold to them besides
 *     restockedAt  { daily, weekly }  the game time each was last full
 *     haggled?     { day, discount }  what haggling on that day of the game took
 *                  off their prices (RB3; L-784), good until its midnight
 *   }
 *
 * `key` is a character's id, or for a figure `<place id>:<figure id>`, since a
 * map several places share has a stallholder in each.
 *
 * A trader nobody has dealt with has no record: they have what canon says, and
 * an author's changes reach them at once. The first deal makes one. After it,
 * a day of game time brings back what restocks daily, and the till; a week, all
 * of it as canon then has it, with what was sold to them moved on. Nothing is
 * written when time passes: it is worked out from the clock when someone looks
 * (`stateOf`), and kept at the next deal (`deal`), which starts the day or the
 * week again only if it had run out. So looking changes nothing.
 *
 *   keyOf(world, save, person)        where a trader's record is
 *   tradesNow(world, save, person)    whether they would trade, open or shut:
 *                                     not down, dead, hostile or fled
 *   stateOf(world, save, person)      { stock, till, sold, restockedAt } now
 *   deal(world, save, person, change) the mutation for things and money in and
 *                                     out, or null when they haven't that
 *   haggledOn(world, save, person)    { discount } once haggled with today, or null
 *   haggle(world, save, person, discount)  the mutation that keeps it
 *   discounted(world, save, person, price)  a price with that off
 *   openAt(hours, time)               whether hours are open at a time
 *   nextOpening(hours, time)          when they next open
 *   viewOf(world, save, person)       what the page is sent
 *   lineFor(world, save, person, now) what the GM is told
 *   hoursIn(hours)                    hours in words
 *   problemsOf(save)                  what's wrong with a save's records
 *
 * `person` is a character or figure of the world as the save sees it.
 *
 * Pure.
 */

const clock = require('../../loom-canon/clock');
const items = require('../../loom-canon/items');
const maps = require('../../loom-canon/maps');
const business = require('../../loom-canon/business');
const { softItem } = require('../items/carried');

const WEEK = 7 * clock.DAY;
const SOFT = 'soft:';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const listOf = (list) => (Array.isArray(list) ? list.filter(isObject) : []);

const figureKey = (hostId, figureId) => `${hostId}:${figureId}`;

/** Where a trader's record is kept in a save. */
function keyOf(world, save, person) {
  if (!person.figure) return person.id;
  const host = maps.hostOf(world, save);
  return figureKey(host ? host.id : save.mapId, person.id);
}

/** Whether someone keeps a shop and would trade: not down, dead, hostile or fled. */
function tradesNow(world, save, person) {
  if (!person || !isObject(person.business) || !business.isOn(world)) return false;
  if (person.retired || person.gone || person.side === 'hostile') return false;
  const state = ((save && save.figures) || {})[person.id];
  return !(state && (state.down || state.gone));
}

// ── What they have ──────────────────────────────────────────────────────

// A row of canon's stock at the level it returns to, less what is gone for good.
const levelOf = (row, sold) =>
  row.restock ? row.qty : Math.max(0, row.qty - Math.max(0, sold[row.itemId] || 0));

const full = (rows, sold) =>
  rows
    .map((row) => ({ id: row.itemId, itemId: row.itemId, qty: levelOf(row, sold) }))
    .filter((entry) => entry.qty > 0);

/** What a record has come to by `now`, under the business as canon has it. */
function settled(world, own, record, now) {
  const rows = listOf(own.stock).filter((row) => items.itemOf(world, row.itemId));
  if (!isObject(record)) {
    return {
      stock: full(rows, {}),
      till: own.till,
      sold: {},
      restockedAt: { daily: now, weekly: now },
    };
  }
  const { daily, weekly } = record.restockedAt;
  const sold = { ...record.sold };
  if (now - weekly >= WEEK) {
    // Things sold to them have moved on, so none of those are owed.
    for (const id of Object.keys(sold)) if (sold[id] < 0) delete sold[id];
    return {
      stock: full(rows, sold),
      till: own.till,
      sold,
      restockedAt: { daily: now, weekly: now },
    };
  }
  const kept = listOf(record.stock).filter((e) => e.soft || items.itemOf(world, e.itemId));
  if (now - daily < clock.DAY) return { ...record, stock: kept, sold };
  const back = rows.filter((row) => row.restock === 'daily');
  const stock = kept.map((entry) => {
    const row = back.find((r) => r.itemId === entry.itemId);
    return row && row.qty > entry.qty ? { ...entry, qty: row.qty } : entry;
  });
  const missing = back.filter((row) => !kept.some((e) => e.itemId === row.itemId));
  return {
    stock: stock.concat(full(missing, sold)),
    till: own.till,
    sold,
    restockedAt: { daily: now, weekly },
  };
}

const recordOf = (world, save, person) =>
  ((save && save.businesses) || {})[keyOf(world, save, person)] || null;
const dayOf = (save) => Math.floor(clock.timeOf(save) / clock.DAY);

/** What a trader has in a save now, by its clock. */
function stateOf(world, save, person) {
  return settled(world, person.business, recordOf(world, save, person), clock.timeOf(save));
}

// ── Haggling (RB3; L-784) ───────────────────────────────────────────────

/** What today's haggling with a trader came to, `{ discount }`, or null: once a day, until midnight. */
function haggledOn(world, save, person) {
  const { haggled } = recordOf(world, save, person) || {};
  return haggled && haggled.day === dayOf(save) ? { discount: haggled.discount } : null;
}

/** A price with what haggling took off today, to the nearest coin and never below one. */
function discounted(world, save, person, price) {
  const { discount } = haggledOn(world, save, person) || { discount: 0 };
  return price ? Math.max(1, Math.round(price * (1 - discount))) : 0;
}

// A record as it is kept: what the shop has now, and any haggling still good.
const kept = (world, save, person, value) => {
  const today = haggledOn(world, save, person);
  const { haggled = today && { day: dayOf(save), ...today }, ...rest } = value;
  return {
    target: 'save',
    op: 'set-flag',
    path: `businesses.${keyOf(world, save, person)}`,
    value: { ...rest, ...(haggled ? { haggled } : {}) },
  };
};

/** The mutation that keeps what haggling came to today: a share off, or 0 for none. */
function haggle(world, save, person, discount) {
  const { stock, till, sold, restockedAt } = stateOf(world, save, person);
  const haggled = { day: dayOf(save), discount };
  return kept(world, save, person, { stock, till, sold, restockedAt, haggled });
}

/** Whether a group's or character's shop still has an item, by the key of its record. */
function stillHas(world, save, own, key, itemId) {
  const record = ((save && save.businesses) || {})[key];
  const { stock } = settled(world, own, record, clock.timeOf(save));
  return stock.some((entry) => entry.itemId === itemId);
}

// The next free id for something not of the catalog.
function softId(stock) {
  const taken = stock
    .filter((e) => e.id.startsWith(SOFT))
    .map((e) => Number(e.id.slice(SOFT.length)) || 0);
  return SOFT + (Math.max(0, ...taken) + 1);
}

/**
 * Things and money in and out of a shop, as one mutation:
 *
 *   out    [{ id, qty }]             of its stock, sold
 *   into   [{ itemId | soft, qty }]  bought by it
 *   money  what its till gains, or below 0, pays
 *
 * Null when it hasn't that many of something, or that much. Whether they are
 * open, and the prices, are the caller's to check.
 */
function deal(world, save, person, { out = [], into = [], money = 0 }) {
  const now = stateOf(world, save, person);
  const sold = { ...now.sold };
  // What never restocks is counted, so a week later it is still gone.
  const never = new Set(
    listOf(person.business.stock)
      .filter((row) => !row.restock)
      .map((row) => row.itemId)
  );
  const count = (itemId, n) => {
    if (!never.has(itemId)) return;
    sold[itemId] = (sold[itemId] || 0) + n;
    if (!sold[itemId]) delete sold[itemId];
  };
  let { stock } = now;
  for (const { id, qty } of out) {
    const entry = stock.find((e) => e.id === id);
    if (!entry || !Number.isInteger(qty) || qty < 1 || qty > entry.qty) return null;
    stock = stock.flatMap((e) =>
      e !== entry ? [e] : e.qty > qty ? [{ ...e, qty: e.qty - qty }] : []
    );
    if (entry.itemId) count(entry.itemId, qty);
  }
  for (const { itemId, soft, qty } of into) {
    const like = itemId && stock.find((e) => e.itemId === itemId);
    stock = like
      ? stock.map((e) => (e === like ? { ...e, qty: e.qty + qty } : e))
      : stock.concat(
          itemId ? { id: itemId, itemId, qty } : { id: softId(stock), soft: softItem(soft), qty }
        );
    if (itemId) count(itemId, -qty);
  }
  const till = now.till + money;
  if (till < 0) return null;
  return kept(world, save, person, { stock, till, sold, restockedAt: now.restockedAt });
}

// ── When they are open ──────────────────────────────────────────────────

// Hours as the seconds of the day they open and close at.
function spanOf(hours) {
  const { open, close } =
    hours === business.DAWN_DUSK
      ? { open: clock.PART_STARTS.dawn, close: clock.PART_STARTS.night }
      : hours;
  return { opens: open * clock.HOUR, closes: close * clock.HOUR };
}

/** Whether hours are open at a time; past midnight when they close before they open. */
function openAt(hours, time) {
  const { opens, closes } = spanOf(hours);
  const at = time % clock.DAY;
  return closes > opens ? at >= opens && at < closes : at >= opens || at < closes;
}

/** The first time after `time` that hours open. */
function nextOpening(hours, time) {
  const at = time - (time % clock.DAY) + spanOf(hours).opens;
  return at > time ? at : at + clock.DAY;
}

// "at dawn, in about 3 hours"; without the part of day when it is that already.
function opensIn(hours, time) {
  const next = nextOpening(hours, time);
  const { part } = clock.partOf(next);
  const wait = `in ${clock.duration(next - time)}`;
  if (part === clock.partOf(time).part && next - time < clock.DAY / 2) {
    return wait;
  }
  const when = ['dawn', 'midday', 'night'].includes(part) ? `at ${part}` : `in the ${part}`;
  return `${when}, ${wait}`;
}

// A time of day in words, by the part of it: "the morning", "midday".
function partIn(seconds) {
  const { part } = clock.partOf(seconds % clock.DAY);
  return ['dawn', 'midday', 'night'].includes(part) ? part : `the ${part}`;
}

/** Hours in words, as the game tells time: "from the morning to the evening". */
function hoursIn(hours) {
  if (hours === business.DAWN_DUSK) return 'from dawn to dusk';
  const { opens, closes } = spanOf(hours);
  return closes - opens === clock.DAY
    ? 'day and night'
    : `from ${partIn(opens)} to ${partIn(closes)}`;
}

/**
 * A trader as the page is sent them: `{ shop: { kind, name?, open, opens? } }`,
 * `opens` in words when they are shut ("in the morning, in about 3 hours"); or
 * nothing for someone who keeps no shop, or wouldn't trade. Never what they
 * have or their till.
 */
function viewOf(world, save, person) {
  if (!tradesNow(world, save, person)) return {};
  const own = person.business;
  const time = clock.timeOf(save);
  const hours = business.hoursOf(own);
  const open = openAt(hours, time);
  return {
    shop: {
      kind: own.kind,
      ...(own.name ? { name: own.name } : {}),
      open,
      ...(open ? {} : { opens: opensIn(hours, time) }),
    },
  };
}

/** What the GM is told of a trader at a time, or null. */
function lineFor(world, save, person, now = clock.timeOf(save)) {
  if (!tradesNow(world, save, person)) return null;
  const own = person.business;
  const hours = business.hoursOf(own);
  return (
    `Keeps a ${own.kind}${own.name ? ` (${own.name})` : ''}: ` +
    (openAt(hours, now)
      ? 'open now.'
      : `SHUT now, and opens ${opensIn(hours, now)}. Until then they sell nothing, buy ` +
        'nothing and do no paid service, whatever they are offered.')
  );
}

// ── As stored on a save ─────────────────────────────────────────────────

const entryOk = (e) =>
  isObject(e) &&
  typeof e.id === 'string' &&
  Boolean(e.id) &&
  (typeof e.itemId === 'string') !== (isObject(e.soft) && typeof e.soft.name === 'string') &&
  Number.isInteger(e.qty) &&
  e.qty > 0;
const recordOk = (r) =>
  isObject(r) &&
  Array.isArray(r.stock) &&
  r.stock.every(entryOk) &&
  Number.isInteger(r.till) &&
  r.till >= 0 &&
  (r.sold === undefined || (isObject(r.sold) && Object.values(r.sold).every(Number.isInteger))) &&
  (r.haggled === undefined ||
    (isObject(r.haggled) &&
      Number.isInteger(r.haggled.day) &&
      Number.isFinite(r.haggled.discount) &&
      r.haggled.discount >= 0 &&
      r.haggled.discount < 1)) &&
  isObject(r.restockedAt) &&
  ['daily', 'weekly'].every((k) => clock.isTime(r.restockedAt[k]));

/** What's wrong with a save's shops, in words. */
function problemsOf(save) {
  if (!save || !has(save, 'businesses') || save.businesses === undefined) return [];
  return isObject(save.businesses) && Object.values(save.businesses).every(recordOk)
    ? []
    : ['businesses must be { key: { stock, till, sold?, restockedAt: { daily, weekly } } }'];
}

module.exports = {
  WEEK,
  figureKey,
  keyOf,
  tradesNow,
  stateOf,
  stillHas,
  deal,
  haggledOn,
  haggle,
  discounted,
  hoursIn,
  opensIn,
  openAt,
  nextOpening,
  viewOf,
  lineFor,
  problemsOf,
};
