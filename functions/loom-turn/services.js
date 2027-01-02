'use strict';

/**
 * Services (planning/businesses.md §4.5; RB4, RB6; L-785 / #1153): what a trader
 * does for money, beside what they have in stock. `{ verb: 'service', with, id,
 * price, pay? }`, from the trade window, from their menu or in words, paid for as
 * goods are (./trading.js): the same reach, hours and till, no AP, five minutes,
 * and `price` what the player was shown, `pay` an overpayment agreed to.
 *
 *   room      a bed there for the night (../loom-modules/trade/beds.js)
 *   healing   its `use`, as a consumable's (L-777): refused, unpaid, when it
 *             would do nothing for them
 *   job       its `rule`, told by the GM, with no effect in the rules
 *   passage   the voyage to its `to` (L-786), from where they stand: paid for,
 *             they sail at once, with its time and arrival (./adjudicate.js
 *             sailWith), so it takes no five minutes of its own
 *
 * Haggling takes its share off these too, as off everything they sell.
 *
 *   read(action)                     the action as it was sent, or null
 *   viewOf(world, save, person)      what the page is sent of them
 *   plan(world, save, action, dice)  what one does, or why it can't be done
 *   typed(world, save, proposed)     an action INTERPRET read, as one, or null
 *   saysOf(world, save, action)      one in words, for the confirm card
 *   linesOf(world, save, person, …)  them in words, for the prompts
 *   narrateSection(world, trade)     what the GM is told of one paid for
 *
 * Pure: the dice come from the caller.
 */

const currency = require('../loom-canon/currency');
const clock = require('../loom-canon/clock');
const journeys = require('../loom-canon/journeys');
const sheets = require('../loom-canon/sheets');
const { systemOf } = require('../loom-canon/checks');
const { rests } = require('../loom-modules/combat');
const { purse, gear } = require('../loom-modules/items');
const { shops, beds } = require('../loom-modules/trade');
const trading = require('./trading');
const sailing = require('./sailing');

const { PLAYER } = purse;
const RENTING = /^(rent|book|lodge)/;
const isId = (v) => typeof v === 'string' && /^[A-Za-z0-9_:-]{1,80}$/.test(v);
const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);

/** An action as it was sent, with only what it is told; null when it isn't one. */
function read(action) {
  if (!action || action.verb !== 'service' || !isId(action.with) || !isId(action.id)) return null;
  const { price, pay } = action;
  if (!Number.isSafeInteger(price)) return null;
  if (pay !== undefined && !Number.isSafeInteger(pay)) return null;
  return {
    verb: 'service',
    with: action.with,
    id: action.id,
    price,
    ...(pay === undefined ? {} : { pay }),
  };
}

const servicesOf = (person) => person.business.services || [];
const priceOf = (world, save, person, service) =>
  shops.discounted(world, save, person, service.price);

// Where a trader's room is: the place they are at, a figure's the map's.
const roomPlaceOf = (world, save, person) =>
  person.figure ? beds.placeIdOf(world, save) : person.placeId || null;

// Whether the player has this trader's room now.
function hasRoomOf(world, save, person) {
  const bed = beds.bedOf(world, save);
  const placeId = roomPlaceOf(world, save, person);
  return Boolean(bed) && bed.placeId === placeId && (placeId !== null || bed.by === person.name);
}

const portOf = (world, service) => (world.locations || {})[service.to] || null;
const voyageOf = (world, save, service) =>
  portOf(world, service) &&
  journeys.voyageOf(world, save, save.location, service.to, clock.timeOf(save));

// Why a service would be no use to the player now, or null.
function useless(world, save, person, service) {
  if (service.kind === 'passage') {
    const port = portOf(world, service);
    if (voyageOf(world, save, service)) return null;
    return `No ship can take you to ${port ? port.name : 'there'} now.`;
  }
  if (service.kind === 'healing' && !gear.helps(world, save, service.use)) {
    return 'It would do nothing for you now.';
  }
  if (service.kind !== 'room') return null;
  if (hasRoomOf(world, save, person)) return 'You have a room there already.';
  const bed = beds.bedAt(world, save, { by: person.name });
  return rests.canSleepBy(world, save, bed.until)
    ? null
    : "You've had your long rest today, and couldn't rest long again before morning is out.";
}

/**
 * A trader's services as the page is sent them, wherever in sight they are, for
 * their menu as well: `[{ id, kind, label, price, coins, was?, does?, no?,
 * yours?, … }]`. `coins` is the price in words, `does` what healing comes to,
 * `no` why it can't be had now besides where the player stands and the hours;
 * `yours`, the room is theirs, and `no` then why they can't sleep there yet.
 */
function viewOf(world, save, person) {
  const system = systemOf(world);
  const sheet = sheets.sheetOf(save) || {};
  return servicesOf(person).map((service) => {
    const price = priceOf(world, save, person, service);
    const shown = {
      id: service.id,
      kind: service.kind,
      label: service.label,
      price,
      coins: currency.say(world, price),
      ...(price !== service.price ? { was: service.price } : {}),
    };
    if (service.kind === 'room' && hasRoomOf(world, save, person)) {
      const no = rests.tooSoon(world, save, 'long', { bed: true });
      const bed = beds.bedOf(world, save);
      return { ...shown, yours: beds.untilIn(save, bed.until), ...(no ? { no } : {}) };
    }
    const short = purse.shortOf(world, save, price);
    const no =
      useless(world, save, person, service) ||
      (short ? `You are ${currency.say(world, short)} short.` : null);
    const voyage = service.kind === 'passage' && voyageOf(world, save, service);
    const does =
      service.kind === 'healing'
        ? gear.useIn(system, sheet, service.use)
        : voyage
          ? [`To ${portOf(world, service).name}: ${voyage.label}`]
          : [];
    return { ...shown, ...(does.length ? { does } : {}), ...(no ? { no } : {}) };
  });
}

/** What a service does, or why it can't be had; `offer` and `total` as a deal's. */
function plan(world, save, action, dice) {
  const person = (world.characters || {})[action.with];
  if (!person || person.retired) return { refused: "They aren't here to do that." };
  const away = trading.awayFrom(world, save, person);
  if (away) return { refused: away };
  const name = cap(person.name);
  const service = servicesOf(person).find((s) => s.id === action.id);
  if (!service) return { refused: `${name} doesn't do that.` };
  const no = useless(world, save, person, service);
  if (no) return { refused: no };
  const price = priceOf(world, save, person, service);
  if (price !== action.price) {
    return {
      refused: `The price has changed. It comes to ${currency.say(world, price)} now.`,
      total: price,
    };
  }
  const { till } = shops.stateOf(world, save, person);
  const settled = trading.settling(world, save, person, till, { total: price, pay: action.pay });
  if (settled.refused) return { ...settled, total: price };

  const { taken, gave, back } = settled;
  if (service.kind === 'passage') {
    return {
      sails: {
        to: service.to,
        line: sailing.line(world, person.name, service.to, taken),
        mutations: [
          purse.change(world, save, PLAYER, gave, back),
          shops.deal(world, save, person, { money: taken }),
        ],
        payment: {
          from: PLAYER,
          to: person.id,
          name: person.name,
          gave,
          back,
          amount: taken,
          why: 'passage',
        },
      },
    };
  }
  const paid = currency.say(world, taken);
  const mutations = [
    purse.change(world, save, PLAYER, gave, back),
    shops.deal(world, save, person, { money: taken }),
  ];
  const done = { mutations, told: [], sheet: null };
  let line = `You pay ${person.name} ${paid}: ${lower(service.label)}.`;
  const lines = [];
  if (service.kind === 'room') {
    const placeId = roomPlaceOf(world, save, person);
    const bed = beds.bedAt(world, save, { placeId, by: person.name });
    mutations.push(beds.set(bed));
    const room = `You have a room${bed.at ? ` at ${bed.at}` : ''} ${beds.untilIn(save, bed.until)}.`;
    line = `You pay ${person.name} ${paid}. ${room}`;
    lines.push(room);
  }
  if (service.kind === 'healing') {
    const system = systemOf(world);
    const { use } = service;
    // As a consumable's (./item-actions.js planUse).
    const better = rests.restored(
      system,
      sheets.sheetOf(save) || sheets.defaultSheet(system),
      { restore: use.restore || {}, clears: use.clears },
      dice
    );
    done.sheet = better.sheet;
    mutations.push({
      target: 'save',
      op: 'set-flag',
      path: 'character.sheet',
      value: better.sheet,
    });
    done.told = better.lines;
    lines.push(...better.lines);
  }
  return {
    ...done,
    line,
    payment: { from: PLAYER, to: person.id, gave, back, amount: taken, why: 'service' },
    trade: {
      with: person.id,
      service: { id: service.id, kind: service.kind, label: service.label },
      total: taken,
      lines,
    },
  };
}

// ── In words ────────────────────────────────────────────────────────────

// Which service an action names, for a trader: `{ service }`, `{ no }`, `{ which
// }`, or null when it names none.
function named(world, save, person, proposed) {
  const list = servicesOf(person);
  const rows = list.map((s) => ({
    id: s.id,
    name: s.label,
    kind: s.kind,
    port: s.kind === 'passage' ? (portOf(world, s) || { name: '' }).name.toLowerCase() : '',
  }));
  const of = (found) => ({ service: list.find((s) => s.id === found.id) });
  const which = (found) => ({
    which: `Which do you mean: ${trading.orList(found.map((r) => lower(r.name)))}?`,
  });
  const { params = {} } = proposed;
  const verb = String(proposed.verb || '').toLowerCase();
  const mark = params.trade && typeof params.trade === 'object' ? params.trade : {};
  const said = mark.service && typeof mark.service === 'object' ? mark.service.id : mark.service;
  // "Room" for "A bed upstairs", by its kind; and a passage by where it goes.
  const find = (text) => {
    const words = text.toLowerCase();
    const found = trading.meant(rows, text);
    if (found.length) return found;
    const there = rows.filter((r) => r.port && words.includes(r.port));
    return there.length ? there : rows.filter((r) => words.includes(r.kind));
  };
  const { buy, sell } = trading.askedFor(proposed, person);
  if (typeof said === 'string' && said.trim()) {
    const text = said.trim().slice(0, 80);
    const found = find(text);
    if (buy.length + sell.length) {
      return { which: 'One thing at a time: the goods first, or the other?' };
    }
    if (found.length > 1) return which(found);
    return found.length ? of(found[0]) : { no: `${cap(person.name)} doesn't do that.` };
  }
  const rooms = rows.filter((r) => r.kind === 'room');
  if (RENTING.test(verb) && !buy.length && rooms.length) {
    return rooms.length > 1 ? which(rooms) : of(rooms[0]);
  }
  // "Buy a room", read as goods: theirs to sell only if it isn't on the shelf.
  if (buy.length === 1 && !sell.length && !trading.stocks(world, save, person, buy[0].item)) {
    const found = find(buy[0].item);
    if (found.length > 1) return which(found);
    if (found.length) return of(found[0]);
  }
  return null;
}

/**
 * An action INTERPRET read, as paying a trader for a service: `{ verb:
 * 'service', targets, params: { with, id, price, words: true } }`, or with `no`
 * or `which` as a deal's (./trading.js typed). Null when it isn't one.
 */
function typed(world, save, proposed) {
  const { verb, targets = [] } = proposed || {};
  if (!verb || /^(haggle|bargain)/.test(verb)) return null;
  const people = world.characters || {};
  const aimed = targets.map((t) => people[t]).find((c) => c && !c.retired);
  const asked = (c) => named(world, save, c, proposed);
  const here = aimed ? [aimed] : trading.tradersHere(world, save);
  const trades = here.filter((c) => trading.sellsByRules(world, save, c));
  const person =
    trades.find((c) => (asked(c) || {}).service) || trades.find((c) => Boolean(asked(c)));
  if (!person) return null;
  const as = (more) => ({
    verb: 'service',
    targets: [person.id],
    params: { with: person.id, words: true, ...more },
  });
  const { service, ...why } = asked(person);
  const closed = trading.closedTo(world, save, person);
  if (closed) return as({ no: closed });
  if (!service) return as(why);
  return as({ id: service.id, price: priceOf(world, save, person, service) });
}

/** One in words, for the card that asks before it is done. */
function saysOf(world, save, { with: id, id: serviceId, price, pay }) {
  const person = (world.characters || {})[id];
  const service = person && servicesOf(person).find((s) => s.id === serviceId);
  if (!service) return 'Pay them';
  const coins = currency.say(world, pay === undefined ? price : pay);
  const voyage = service.kind === 'passage' && voyageOf(world, save, service);
  if (voyage) {
    const port = portOf(world, service).name;
    return `Sail to ${port} with ${person.name} for ${coins}: ${voyage.label}`;
  }
  return `Pay ${person.name} ${coins}: ${lower(service.label)}`;
}

/** "A room for the night [room], 5 coppers", for each, or ''. */
function linesOf(world, save, person, { ids = false } = {}) {
  const system = systemOf(world);
  return servicesOf(person)
    .map((service) => {
      const port = service.kind === 'passage' && portOf(world, service);
      const does =
        service.kind === 'healing'
          ? gear.useIn(system, sheets.sheetOf(save) || {}, service.use).join(', ')
          : port && !service.label.includes(port.name)
            ? `by sea to ${port.name}`
            : '';
      return (
        service.label +
        (ids ? ` [${service.id}]` : '') +
        `, ${currency.say(world, priceOf(world, save, person, service))}` +
        (does && (!ids || port) ? ` (${lower(does)})` : '')
      );
    })
    .join('; ');
}

/** What the GM is told of a service paid for. */
function narrateSection(world, { with: id, service }) {
  const person = (world.characters || {})[id] || { name: 'the trader' };
  const { name } = person;
  const canon = person.business && servicesOf(person).find((s) => s.id === service.id);
  const kind =
    service.kind === 'room'
      ? `${name} gives them the room, or the key to it. The player has NOT slept yet: tell no ` +
        'night, no sleep and no morning.'
      : service.kind === 'healing'
        ? 'Tell the healing as it is done. What it restored or ended is in the hard facts: name ' +
          'nothing more.'
        : canon && canon.rule
          ? "THE WORLD'S RULE FOR WHAT HAPPENS (written by its author for you: play it out, never " +
            `quote or mention it as a rule):\n${canon.rule}\nIt changes nothing in the rules: ` +
            'promise no bonus, and hand nothing over.'
          : '';
  return (
    `A SERVICE PAID FOR, from ${name}: "${service.label}". Tell it in one short paragraph, with a ` +
    `word or two from ${name} in their own voice. It is SETTLED: the money has changed hands by ` +
    'the rules. Name no other price, ask for nothing more, and list no itemChanges, no ' +
    `moneyChanges and no bed.\n${kind}`
  );
}

module.exports = { read, viewOf, plan, typed, saysOf, linesOf, narrateSection };
