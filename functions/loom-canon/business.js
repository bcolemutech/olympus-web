'use strict';

/**
 * Traders (planning/businesses.md §4.1, §4.2; L-781 / #1149). A shop belongs
 * to the person who trades (RB1): a character, or a group of figures on a
 * battle map, each of whom has a shop like it. It is their `business`:
 *
 *   kind       market, tavern, smithy, temple or shop (KINDS)
 *   name?      "Tobin's chandlery"
 *   stock      [{ itemId, qty, price?, restock }]  what they sell, at the
 *              level it returns to: `price` for one, in place of its value
 *              times their markup (RB14); `restock` daily, weekly or null,
 *              never, as a unique item's is (BU5)
 *   markup?    what they ask, as a multiple of an item's value (1)
 *   buyShare?  what they pay for a thing, as a share of its value (the trade
 *              module's: ../loom-modules/trade/settings.js)
 *   till       the money they have to buy with and give change from
 *   services   [{ id, kind, label, price, … }] (§4.5):
 *                room     a bed for the night
 *                healing  `use: { restore?, clears? }`, as a consumable's
 *                job      `rule`, told by the GM with no effect in the rules
 *                passage  `to`, a place the sea reaches from where they are
 *   hours?     { open, close } in whole hours, past midnight when it closes
 *              before it opens, or 'dawn-dusk'; its kind's when left out (BU4)
 *
 * Every amount is in the world's smallest coin, so a world with no money has
 * no trade (RB16). What a save has sold and taken is the save's own (L-782;
 * ../loom-modules/trade/shops.js).
 *
 *   isOn(world)                       whether anyone can trade in it
 *   validate(world, system, business, holder)  what's wrong with one
 *   merge(current, given)             one after a change
 *   defaults(world, system, holder, kind)      one filled in (BU1)
 *   warningsOf(world, system, business)        what is allowed but looks wrong
 *   priceOf / paysFor                 what a thing costs, and what it fetches
 *   hoursOf(business)                 its own hours, or its kind's
 *   sells(person)                     whether they have anything to sell
 *   tradersOf(world)                  everyone with a business
 *   hostsOf(world, map)               the places a battle map is the map of
 *   newProblems(before, after, …)     what a change to a world breaks
 *   kindFor(kind), SPREAD             what grading asks for (§4.6)
 *
 * A `holder` is who has it: `{ character }`, or `{ map, group }`.
 *
 * Pure.
 */

const items = require('./items');
const currency = require('./currency');
const npcTypes = require('./npc-types');
const trade = require('../loom-modules/trade/settings');

const DAWN_DUSK = 'dawn-dusk';
const day = Object.freeze({ open: 8, close: 18 });
const KINDS = Object.freeze({
  market: { label: 'market', hours: day, sells: ['trade-goods', 'tool', 'consumable'] },
  tavern: { label: 'tavern', hours: Object.freeze({ open: 10, close: 2 }), sells: ['consumable'] },
  smithy: { label: 'smithy', hours: day, sells: ['weapon', 'armour', 'tool'] },
  temple: { label: 'temple', hours: DAWN_DUSK, sells: ['consumable'] },
  shop: { label: 'shop', hours: day, sells: [] },
});
// The shop a kind of place suggests (BU1), and, where it suggests none, the one
// its trader's type does.
const PLACE_KINDS = Object.freeze({
  market: 'market',
  'market hall': 'market',
  'general store': 'market',
  'trading post': 'market',
  tavern: 'tavern',
  inn: 'tavern',
  alehouse: 'tavern',
  smithy: 'smithy',
  forge: 'smithy',
  temple: 'temple',
  shrine: 'temple',
  chapel: 'temple',
  church: 'temple',
  shop: 'shop',
  apothecary: 'shop',
  bookseller: 'shop',
  tailor: 'shop',
  chandlery: 'shop',
});
const TYPE_KINDS = Object.freeze({
  merchant: 'market',
  innkeeper: 'tavern',
  crafter: 'smithy',
  priest: 'temple',
});
// The traders a settlement wants for its size (§4.6): how many, and one of each
// of these among them.
const NEEDS = [['tavern'], ['market'], ['smithy'], ['temple']];
const SPREAD = Object.freeze({
  village: { count: 1, needs: [['tavern', 'market']] },
  town: { count: 3, needs: NEEDS.slice(0, 2) },
  city: { count: 5, needs: NEEDS },
  'great city': { count: 7, needs: NEEDS },
});

const FIELDS = Object.freeze([
  'kind',
  'name',
  'stock',
  'markup',
  'buyShare',
  'till',
  'services',
  'hours',
]);
const STOCK_KEYS = ['itemId', 'qty', 'price', 'restock'];
const RESTOCKS = Object.freeze(['daily', 'weekly']);
const SERVICE_KINDS = Object.freeze(['room', 'healing', 'job', 'passage']);
// What each kind of service has besides its id, kind, label and price.
const SERVICE_NEEDS = { room: null, healing: 'use', job: 'rule', passage: 'to' };
const HEALING_KEYS = ['restore', 'clears'];
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_NAME = 60;
const MAX_LABEL = 40;
const MAX_RULE = 600;
const MAX_STOCK = 40;
const MAX_SERVICES = 12;
const MAX_MARKUP = 100;
const { MAX_VALUE, MAX_QTY } = items;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const live = (entity) => Boolean(entity) && !entity.retired;
const listOf = (list) => (Array.isArray(list) ? list.filter(isObject) : []);
const whole = (n, least) => Number.isInteger(n) && n >= least && n <= MAX_VALUE;
const aOrAn = (word) => (/^[aeiou]/i.test(word) ? 'an ' : 'a ') + word;
const AMOUNT = `a whole amount of the smallest coin, from 1 to ${MAX_VALUE}`;
const systemOf = (world) => require('./checks').systemOf(world);

/** Whether anyone can trade in a world: it has money, and its rules don't leave trade off. */
const isOn = (world) => currency.coinsOf(world).length > 0 && !trade.isOff(systemOf(world));

/** Whether a character, or a group of figures, has a shop with anything to sell. */
function sells(person) {
  const own = person && person.business;
  return isObject(own) && (listOf(own.stock).length > 0 || listOf(own.services).length > 0);
}

/** A business's hours: its own, or its kind's (BU4). */
const hoursOf = (business) => business.hours || (KINDS[business.kind] || KINDS.shop).hours;

/** What a trader asks for one of something they have, of the catalog or `soft` (RB14); 0, it isn't for sale. */
function priceOf(world, business, { itemId, soft, price }) {
  if (price !== undefined) return price;
  const item = soft || items.itemOf(world, itemId);
  const markup = business.markup === undefined ? 1 : business.markup;
  return item && item.value ? Math.max(1, Math.round(item.value * markup)) : 0;
}

/** What a trader pays for one of a thing worth `value` (RB7), rounded down. */
function paysFor(system, business, value) {
  const settings = trade.settingsOf(system) || trade.DEFAULTS;
  const share = business.buyShare === undefined ? settings.buyShare : business.buyShare;
  return Math.floor(value * share);
}

// ── Where a trader is ───────────────────────────────────────────────────

// Every place on every region map, by id.
function placesOnMaps(world) {
  const play = require('./frames').playWorld(world);
  return Object.assign({}, play.locations, ...Object.values(play.regionLocations || {}));
}

/** The places a group's battle map is the map of. */
function hostsOf(world, map) {
  const uses = (e) => live(e) && e.battleMap && e.battleMap.mapId === map.id;
  const towns = Object.values(world.places || {}).filter(uses);
  return towns.concat(Object.values(placesOnMaps(world)).filter(uses));
}

/** The ids of the places on the map a holder trades at: a shared map's figures, several. */
function placedAt(world, holder) {
  if (holder.character) {
    return holder.character.locationId ? [holder.character.locationId] : [];
  }
  return [...new Set(hostsOf(world, holder.map).map((host) => host.locationId || host.id))];
}

// The places reached from one by sea alone, itself left out; `not`, without
// putting in there.
function seaPortsFrom(places, from, not = null) {
  const seen = new Set([from]);
  for (const id of seen) {
    const links = ((places[id] || {}).geo || {}).links || {};
    for (const [to, kind] of Object.entries(links)) {
      if (kind === 'sea' && to !== not && live(places[to])) seen.add(to);
    }
  }
  seen.delete(from);
  return seen;
}

// ── What's wrong with one ───────────────────────────────────────────────

function stockProblems(world, stock) {
  if (!Array.isArray(stock) || stock.length > MAX_STOCK) {
    return [`stock must be a list of at most ${MAX_STOCK} { itemId, qty, price?, restock? }.`];
  }
  const errors = [];
  const seen = new Set();
  stock.forEach((row, i) => {
    const at = `stock[${i}]`;
    if (!isObject(row)) return errors.push(`${at} must be { itemId, qty, price?, restock? }.`);
    const extra = Object.keys(row).filter((k) => !STOCK_KEYS.includes(k));
    if (extra.length) errors.push(`${at}: "${extra[0]}" isn't part of it.`);
    const item = items.itemOf(world, row.itemId);
    if (!item) return errors.push(`${at}: no item "${row.itemId}" in this world (list_items).`);
    if (seen.has(item.id)) errors.push(`${at}: ${item.name} is listed twice.`);
    seen.add(item.id);
    if (item.kind === items.COIN || currency.isCoin(world, item.id)) {
      return errors.push(`${at}: ${item.name} is money, not something to sell.`);
    }
    if (!Number.isInteger(row.qty) || row.qty < 1 || row.qty > MAX_QTY) {
      errors.push(`${at}.qty must be a whole number from 1 to ${MAX_QTY}.`);
    } else if (item.unique && row.qty > 1) errors.push(`${at}: there is one ${item.name}.`);
    if (row.price !== undefined) {
      if (!whole(row.price, 1)) errors.push(`${at}.price must be ${AMOUNT}.`);
    } else if (!item.value) {
      errors.push(`${at}: ${item.name} is worth nothing, so give it a price here, or a value.`);
    }
    if (row.restock !== null && !RESTOCKS.includes(row.restock)) {
      errors.push(`${at}.restock must be ${RESTOCKS.join(' or ')}, or null: never.`);
    } else if (item.unique && row.restock) {
      errors.push(`${at}: there is one ${item.name}, so it never restocks.`);
    }
  });
  return errors;
}

function healingProblems(system, use, at) {
  if (!isObject(use) || !HEALING_KEYS.some((k) => use[k] !== undefined)) {
    return [`${at}.use must say what it does: { restore?, clears? }, as a consumable's.`];
  }
  const extra = Object.keys(use).filter((k) => !HEALING_KEYS.includes(k));
  if (extra.length) {
    return [`${at}.use: "${extra[0]}" isn't part of healing (${HEALING_KEYS.join(', ')}).`];
  }
  return items.useErrors(system, use).map((e) => `${at}: ${e}`);
}

function passageProblems(world, to, holder, at) {
  const places = placesOnMaps(world);
  const nameOf = (id) => (places[id] || {}).name || id;
  if (!live(places[to])) return [`${at}.to: "${to}" is no place on the map (find_locations).`];
  const from = placedAt(world, holder);
  if (!from.length) {
    return [`${at}: they are at no place on the map, so no ship sails from there.`];
  }
  return from
    .filter((id) => !seaPortsFrom(places, id).has(to))
    .map((id) =>
      id === to
        ? `${at}.to: they are at ${nameOf(to)} already.`
        : `${at}.to: no sea route reaches ${nameOf(to)} from ${nameOf(id)} (connect_locations ` +
          'makes one, kind sea).'
    );
}

function serviceProblems(world, system, services, holder) {
  if (!Array.isArray(services) || services.length > MAX_SERVICES) {
    return [`services must be a list of at most ${MAX_SERVICES} { id, kind, label, price }.`];
  }
  const errors = [];
  const seen = new Set();
  services.forEach((service, i) => {
    if (!isObject(service))
      return errors.push(`services[${i}] must be { id, kind, label, price }.`);
    const at = `services[${i}]` + (typeof service.id === 'string' ? ` "${service.id}"` : '');
    if (typeof service.id !== 'string' || !ID.test(service.id)) {
      errors.push(`${at}.id must be lowercase letters, digits and dashes.`);
    } else if (seen.has(service.id)) errors.push(`${at}: the id is used twice.`);
    seen.add(service.id);
    const { label } = service;
    if (typeof label !== 'string' || !label.trim() || label.length > MAX_LABEL) {
      errors.push(`${at}.label must be 1 to ${MAX_LABEL} characters: what the menu says.`);
    }
    if (!whole(service.price, 1)) errors.push(`${at}.price must be ${AMOUNT}.`);
    if (!SERVICE_KINDS.includes(service.kind)) {
      return errors.push(`${at}.kind must be one of ${SERVICE_KINDS.join(', ')}.`);
    }
    const own = SERVICE_NEEDS[service.kind];
    const extra = Object.keys(service).find(
      (k) => !['id', 'kind', 'label', 'price', own].includes(k)
    );
    if (extra) errors.push(`${at}: "${extra}" isn't part of a ${service.kind}.`);
    if (service.kind === 'healing') errors.push(...healingProblems(system, service.use, at));
    if (service.kind === 'passage') {
      errors.push(...passageProblems(world, service.to, holder, at));
    }
    if (service.kind === 'job') {
      const { rule } = service;
      if (typeof rule !== 'string' || !rule.trim() || rule.length > MAX_RULE) {
        errors.push(`${at}.rule must be 1 to ${MAX_RULE} characters: what is done, for the GM.`);
      }
    }
  });
  return errors;
}

function hoursProblems(hours) {
  if (hours === DAWN_DUSK) return [];
  const hour = (n) => Number.isInteger(n) && n >= 0 && n <= 24;
  if (!isObject(hours) || !hour(hours.open) || !hour(hours.close) || hours.open === 24) {
    return [`hours must be { open, close } in whole hours from 0 to 24, or "${DAWN_DUSK}".`];
  }
  return hours.open === hours.close
    ? ['hours: it opens and closes at the same hour; 0 to 24 is always open.']
    : [];
}

/**
 * What's wrong with a holder's business in this world, under this system, each
 * named; empty when it will do.
 */
function validate(world, system, business, holder) {
  if (!currency.coinsOf(world).length) {
    return ['This world has no money, so nobody trades in it. set_currency gives it its coins.'];
  }
  if (trade.isOff(system)) {
    return ["This world's rules leave trade off (modules.trade), so nobody has a shop."];
  }
  if (!isObject(business)) return ['A business must be an object.'];
  const errors = [];
  for (const key of Object.keys(business)) {
    if (!FIELDS.includes(key)) {
      errors.push(`"${key}" isn't part of a business (${FIELDS.join(', ')}).`);
    }
  }
  if (!Object.prototype.hasOwnProperty.call(KINDS, business.kind)) {
    errors.push(`kind must be one of ${Object.keys(KINDS).join(', ')}.`);
  }
  const { name, markup, buyShare } = business;
  if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > MAX_NAME)) {
    errors.push(`name must be 1 to ${MAX_NAME} characters.`);
  }
  if (markup !== undefined && !(Number.isFinite(markup) && markup > 0 && markup <= MAX_MARKUP)) {
    errors.push(`markup must be a number above 0 and at most ${MAX_MARKUP}: 1 is an item's value.`);
  }
  if (buyShare !== undefined && !(Number.isFinite(buyShare) && buyShare >= 0 && buyShare <= 1)) {
    errors.push("buyShare must be a share of a thing's value, from 0 to 1.");
  }
  if (!whole(business.till, 0)) {
    errors.push(`till must be a whole amount of the smallest coin, from 0 to ${MAX_VALUE}.`);
  }
  if (business.hours !== undefined) errors.push(...hoursProblems(business.hours));
  errors.push(...stockProblems(world, business.stock));
  errors.push(...serviceProblems(world, system, business.services, holder));
  return errors;
}

/** What is allowed but looks wrong: nothing to sell, no till, a price below what they pay. */
function warningsOf(world, system, business) {
  const warnings = [];
  if (!sells({ business })) {
    warnings.push('They have nothing to sell yet: give them stock or services.');
  }
  if (!business.till)
    warnings.push('Their till is empty: they can buy nothing and give no change.');
  const cheap = listOf(business.stock).filter(
    (row) =>
      priceOf(world, business, row) <
      paysFor(system, business, (items.itemOf(world, row.itemId) || {}).value || 0)
  );
  if (cheap.length) {
    const names = cheap.map((row) => items.itemOf(world, row.itemId).name);
    warnings.push(`They sell for less than they would pay to buy it back: ${names.join(', ')}.`);
  }
  return warnings;
}

// ── Setting one ─────────────────────────────────────────────────────────

// How often a thing is back when nobody says: what is used up, every day.
const restockOf = (item) =>
  !item || item.unique ? null : item.kind === 'consumable' ? 'daily' : 'weekly';

/**
 * A business after a change: each field given replaces the one it had, whole,
 * and null takes one away. Stock left without a `restock` has its item's.
 */
function merge(world, current, given) {
  const next = { stock: [], till: 0, services: [], ...current };
  for (const key of FIELDS) {
    if (given[key] === undefined) continue;
    if (given[key] !== null) next[key] = given[key];
    else if (key === 'stock' || key === 'services') next[key] = [];
    else if (key === 'till') next[key] = 0;
    else delete next[key];
  }
  if (Array.isArray(next.stock)) {
    next.stock = next.stock.map((row) =>
      isObject(row) && row.restock === undefined
        ? { ...row, restock: restockOf(items.itemOf(world, row.itemId)) }
        : row
    );
  }
  return next;
}

/** The kind of shop a kind of place suggests (BU1), or null. */
const kindFor = (kind) =>
  PLACE_KINDS[
    String(kind || '')
      .trim()
      .toLowerCase()
  ] || null;

/**
 * The kind of shop a holder would keep, `{ kind, from }`: by the kind of place
 * they are at, else by their type; or null when neither says.
 */
function suggest(world, holder) {
  const { character, map, group } = holder;
  const at = character
    ? [
        (world.places || {})[character.placeId] || (world.locations || {})[character.locationId],
      ].filter(Boolean)
    : hostsOf(world, map);
  for (const place of at) {
    const said = place.kind || (place.geo || {}).markerType;
    if (kindFor(said)) return { kind: kindFor(said), from: `${place.name} is ${aOrAn(said)}` };
  }
  const generic = map && isObject(map.generic) ? map.generic.kind : null;
  if (kindFor(generic)) return { kind: kindFor(generic), from: `the map is of ${aOrAn(generic)}` };
  const person = character || group;
  const type = npcTypes.activeTypes(world, person).find((t) => TYPE_KINDS[t.id]);
  return type
    ? { kind: TYPE_KINDS[type.id], from: `their type is ${type.label.toLowerCase()}` }
    : null;
}

const heals = (item) => isObject(item.use) && (item.use.restore || item.use.clears);

// What of the catalog a kind of shop would sell. Food and drink can't be told
// from potions by kind, so a tavern has what does nothing in the rules, where
// there is any, and a temple what heals.
function goodsFor(world, system, kind) {
  const fits = items
    .liveItems(world)
    .filter((i) => KINDS[kind].sells.includes(i.kind) && i.value > 0 && !i.unique)
    .filter((i) => !items.misfitsOf(world, system, i).length);
  if (kind === 'temple') return fits.filter(heals);
  const plain = fits.filter((i) => !i.use);
  return kind === 'tavern' && plain.length ? plain : fits;
}

// A small price in the world's own money: its second coin, or a few of its only one.
function smallPrice(world) {
  const coins = currency.coinsOf(world);
  return coins.length > 1 ? coins[coins.length - 2].value : 5;
}

function servicesFor(world, system, kind) {
  const small = smallPrice(world);
  if (kind === 'tavern') {
    return [{ id: 'room', kind: 'room', label: 'A room for the night', price: small }];
  }
  if (kind === 'smithy') {
    return [
      {
        id: 'mending',
        kind: 'job',
        label: 'A small mending job',
        price: Math.max(1, Math.round(small / 2)),
        rule:
          'The player pays for a small job: something of theirs mended, sharpened or put right. ' +
          'Tell it done, in keeping with the trader and their craft. This is told in narration ' +
          'only: nothing changes in the rules.',
      },
    ];
  }
  if (kind !== 'temple') return [];
  // Healing gives all of what the system counts as health.
  const resources = (system.sheet || {}).resources || [];
  const named = ((system.modules || {}).combat || {}).health || 'health';
  const health = resources.find((r) => r.id === named) || resources[0];
  if (!health) return [];
  const dearest = goodsFor(world, system, kind).reduce((most, i) => Math.max(most, i.value), 0);
  return [
    {
      id: 'healing',
      kind: 'healing',
      label: 'Healing',
      price: Math.max(small, dearest),
      use: { restore: { [health.id]: String(health.max) } },
    },
  ];
}

/**
 * A business filled in from the world's own catalog (§4.2), for its trader to
 * be refined: `{ business, chose: { kind, from, notes } }`, or null when nothing
 * says what kind it is. `kind` is the one asked for, if any. Its till could buy
 * back what it sells.
 */
function defaults(world, system, holder, kind) {
  const suggested = kind ? { kind, from: 'as asked' } : suggest(world, holder);
  if (!suggested || !KINDS[suggested.kind]) return null;
  const chosen = suggested.kind;
  const goods = goodsFor(world, system, chosen).sort(
    (a, b) => a.value - b.value || a.name.localeCompare(b.name)
  );
  const stock = goods.slice(0, MAX_STOCK).map((item) => ({
    itemId: item.id,
    qty: item.stackable ? 10 : item.kind === 'weapon' || item.kind === 'armour' ? 1 : 3,
    restock: restockOf(item),
  }));
  const services = servicesFor(world, system, chosen);
  const business = { kind: chosen, stock, till: 0, services };
  const worth = stock.reduce((sum, row) => sum + row.qty * priceOf(world, business, row), 0);
  business.till = Math.min(MAX_VALUE, paysFor(system, business, worth));

  const notes = [];
  if (!stock.length) {
    notes.push(
      KINDS[chosen].sells.length
        ? `Nothing in the world's catalog suits a ${chosen} (${KINDS[chosen].sells.join(', ')}): ` +
            'add_items, then give the stock.'
        : 'A shop of its own kind sells nothing until told: give the stock.'
    );
  }
  if (goods.length > stock.length) {
    notes.push(`${goods.length - stock.length} dearer things were left out: at most ${MAX_STOCK}.`);
  }
  if (stock.length && (chosen === 'tavern' || chosen === 'temple')) {
    notes.push(
      "Food and drink can't be told from potions by kind: look the stock over for what doesn't belong."
    );
  }
  if (services.length) {
    notes.push('The price of each service is a guess from the coins and the catalog.');
  }
  return { business, chose: { ...suggested, notes } };
}

// ── In a world ──────────────────────────────────────────────────────────

/** Everyone with a business: `[{ target, id, name, business, holder }]`, figures by "<mapId>/<groupId>". */
function tradersOf(world) {
  const people = Object.values((world && world.characters) || {})
    // One who has fled in a save still owns what they left (`gone`).
    .filter((c) => (live(c) || c.gone) && isObject(c.business))
    .map((c) => ({
      target: 'character',
      id: c.id,
      name: c.name,
      business: c.business,
      holder: { character: c },
    }));
  const groups = Object.values((world && world.battleMaps) || {})
    .filter(live)
    .flatMap((map) =>
      listOf(map.figures)
        .filter((group) => isObject(group.business))
        .map((group) => ({
          target: 'figure',
          id: `${map.id}/${group.id}`,
          name: group.name,
          business: group.business,
          holder: { map, group },
        }))
    );
  return people.concat(groups);
}

/** What is wrong with any trader after a change to the world that wasn't before it. */
function newProblems(before, after, systemBefore, systemAfter = systemBefore) {
  return tradersOf(after).flatMap(({ name, business, holder }) => {
    const were = validate(before, systemBefore, business, holder);
    return validate(after, systemAfter, business, holder)
      .filter((problem) => !were.includes(problem))
      .map((problem) => `${name}'s shop: ${problem}`);
  });
}

module.exports = {
  KINDS,
  FIELDS,
  DAWN_DUSK,
  RESTOCKS,
  SERVICE_KINDS,
  SPREAD,
  ID,
  MAX_NAME,
  MAX_LABEL,
  MAX_RULE,
  MAX_STOCK,
  MAX_SERVICES,
  isOn,
  sells,
  hoursOf,
  priceOf,
  paysFor,
  validate,
  warningsOf,
  merge,
  kindFor,
  defaults,
  tradersOf,
  seaPortsFrom,
  hostsOf,
  newProblems,
};
