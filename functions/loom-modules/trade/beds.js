'use strict';

/**
 * Beds (planning/businesses.md §4.5; RB4, RB10; L-785 / #1153): in a settlement
 * where someone sells a room, a long rest needs a bed. One is a room paid for
 * (../../loom-turn/services.js), or one offered in the story, which the GM
 * records. Either is good for that night:
 *
 *   save.bed = { locationId, placeId, at, by, until }
 *     placeId   the place in town the room is at, where it must be slept in;
 *               null, anywhere in the settlement
 *     at        what that is called: "The Drowned Rat"; null with no place
 *     by        whose it is, by name
 *     until     the game time it is good to: midday after the night
 *
 * A long rest taken in it uses it up. Out of a settlement, in one where nobody
 * sells a room, or where the rules don't ask (`trade.bedInTown`, or trade left
 * off), nothing changes; and a short rest never needs one.
 *
 *   isNeeded(world, save)     whether a long rest here needs a bed
 *   bedOf(world, save)        the bed they have in this settlement now, or null
 *   sleepsIn(world, save)     that bed, when they are where it is, or null
 *   refusal(world, save)      why they can't rest long here, or null: who has
 *                             rooms, where, and for how much
 *   bedAt(world, save, …)     a bed's record, from now
 *   untilIn(save, until)      when it is good to, in words
 *   sanitize(raw)             NARRATE's `bed` as given: { by, reason }, or null
 *   offered(world, save, …)   one the GM recorded, checked: { mutations, line }
 *                             or { why }
 *   narrateSection(world, save)  what the GM is told, or ''
 *
 * Pure.
 */

const clock = require('../../loom-canon/clock');
const currency = require('../../loom-canon/currency');
const business = require('../../loom-canon/business');
const town = require('../../loom-canon/town');
const settings = require('./settings');
const shops = require('./shops');

const MOST_NAMED = 3;
const MAX_TEXT = 120;
const systemOf = (world) => require('../../loom-canon/checks').systemOf(world);
const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const live = (e) => Boolean(e) && !e.retired;
const roomOf = (own) => (own.services || []).find((s) => s.kind === 'room') || null;

// The settlement a save is in, or null. One with no kind given is one when it
// has places in it.
function settlementOf(world, save) {
  const location = ((world && world.locations) || {})[save && save.location];
  if (!live(location)) return null;
  const { kind } = location.geo || {};
  const isOne = kind
    ? kind === 'settlement'
    : Object.values(world.places || {}).some((p) => live(p) && p.locationId === location.id);
  return isOne ? location : null;
}

/** The place in town a save stands at, by id, or null. */
function placeIdOf(world, save) {
  const { place } = town.positionOf(world, save);
  return place ? place.id : null;
}

// Everyone who sells a room in a settlement and would trade, open or shut:
// `[{ person, room, at }]`. Figures on a map the save isn't on are read from
// their group, as an author left them.
function sellersIn(world, save, location) {
  const nameOf = (placeId) => ((world.places || {})[placeId] || {}).name || null;
  const here = Object.values(world.characters || {})
    .filter((c) => c.locationId === location.id && c.business && roomOf(c.business))
    .filter((c) => shops.tradesNow(world, save, c))
    .map((c) => ({ person: c, room: roomOf(c.business), at: nameOf(c.placeId) }));
  const elsewhere = business
    .tradersOf(world)
    .filter((t) => t.target === 'figure' && roomOf(t.business))
    .filter((t) => t.holder.map.id !== save.mapId && t.holder.group.side !== 'hostile')
    .flatMap(({ holder, name, business: own }) =>
      business
        .hostsOf(world, holder.map)
        .filter((host) => (host.locationId || host.id) === location.id)
        .map((host) => ({
          person: { id: holder.group.id, name, business: own, elsewhere: true },
          room: roomOf(own),
          at: host.locationId ? host.name : null,
        }))
    );
  return here.concat(elsewhere);
}

const sellersHere = (world, save) => {
  const location = settlementOf(world, save);
  const own = settings.settingsOf(systemOf(world));
  if (!location || !own || !own.bedInTown || !business.isOn(world)) return [];
  return sellersIn(world, save, location);
};

/** Whether a long rest where the save stands needs a bed (RB4, RB10). */
const isNeeded = (world, save) => sellersHere(world, save).length > 0;

/** The bed they have in this settlement, while it is good, or null. */
function bedOf(world, save) {
  const { bed } = save || {};
  return bed && bed.locationId === save.location && clock.timeOf(save) < bed.until ? bed : null;
}

/** The bed they can sleep in where they stand, or null. */
function sleepsIn(world, save) {
  const bed = bedOf(world, save);
  return bed && (!bed.placeId || bed.placeId === placeIdOf(world, save)) ? bed : null;
}

// "Mira at The Gull and Anchor has a room for 5 coppers."
function sellerLine(world, save, { person, room, at }) {
  const price = person.elsewhere ? room.price : shops.discounted(world, save, person, room.price);
  const hours = business.hoursOf(person.business);
  const now = clock.timeOf(save);
  return (
    `${cap(person.name)}${at ? ` at ${at}` : ''} has a room for ${currency.say(world, price)}` +
    (shops.openAt(hours, now) ? '' : ` (shut: opens ${shops.opensIn(hours, now)})`) +
    '.'
  );
}

/** Why a long rest can't be had here for want of a bed, or null. */
function refusal(world, save) {
  const sellers = sellersHere(world, save);
  if (!sellers.length || sleepsIn(world, save)) return null;
  const bed = bedOf(world, save);
  if (bed) return `Your bed is at ${bed.at}: go there to rest long.`;
  const { name } = world.locations[save.location];
  return [`You need a bed to rest long in ${name}.`]
    .concat(sellers.slice(0, MOST_NAMED).map((seller) => sellerLine(world, save, seller)))
    .join(' ');
}

/** A bed from now, to midday after the night: the coming one, or the one it is. */
function bedAt(world, save, { placeId = null, by }) {
  const dawn = clock.nextStartOf(clock.timeOf(save), 'dawn');
  const place = (world.places || {})[placeId];
  return {
    locationId: save.location,
    placeId: place ? place.id : null,
    at: place ? place.name : null,
    by,
    until: clock.nextStartOf(dawn, 'midday'),
  };
}

/** "until midday tomorrow", or "until midday today" bought before dawn. */
function untilIn(save, until) {
  const dayOf = (time) => Math.floor(time / clock.DAY);
  return `until midday ${dayOf(until) > dayOf(clock.timeOf(save)) ? 'tomorrow' : 'today'}`;
}

const set = (bed) => ({ target: 'save', op: 'set-flag', path: 'bed', value: bed });

// ── Offered in the story ────────────────────────────────────────────────

const textOf = (v) => (typeof v === 'string' ? v.trim().slice(0, MAX_TEXT).trim() : '');

/** NARRATE's `bed` as given, well formed, or null. */
function sanitize(raw) {
  if (!raw || typeof raw !== 'object' || !textOf(raw.by)) return null;
  return { by: textOf(raw.by), reason: textOf(raw.reason) };
}

/**
 * A bed the GM recorded: theirs when one is needed here, they have none, and
 * whoever offers it is `present` and no enemy, or is nobody the world knows.
 * `unpaid`, it was to be paid for and wasn't.
 */
function offered(world, save, bed, { present = [], unpaid = false } = {}) {
  if (!isNeeded(world, save)) return { why: 'no bed is needed here' };
  if (bedOf(world, save)) return { why: 'they have one already' };
  if (unpaid) return { why: "it wasn't paid for" };
  const people = Object.values(world.characters || {});
  const key = bed.by.toLowerCase();
  const person = people.find((c) => c.id === bed.by || c.name.toLowerCase() === key);
  if (person && !present.includes(person.id)) return { why: "they aren't here" };
  if (person && person.side === 'hostile') return { why: 'they are hostile' };
  const by = person ? person.name : bed.by;
  const given = bedAt(world, save, { by });
  return {
    mutations: [set(given)],
    line: `You have a bed for the night, from ${by}.`,
  };
}

/** What the GM is told of beds here: the rule, who sells rooms, and theirs; or ''. */
function narrateSection(world, save) {
  const sellers = sellersHere(world, save);
  if (!sellers.length) return '';
  const { name } = world.locations[save.location];
  const bed = bedOf(world, save);
  const rule =
    `BEDS: in ${name} a long rest needs a bed for the night. Rooms are sold by ` +
    sellers
      .slice(0, MOST_NAMED)
      .map(({ person, at }) => person.name + (at ? ` at ${at}` : ''))
      .join(', ') +
    ', and only by the rules. ';
  if (bed) {
    return (
      rule +
      `The player has one${bed.at ? ` at ${bed.at}` : ''}, from ${bed.by}, ` +
      `${untilIn(save, bed.until)}.`
    );
  }
  return (
    rule +
    'The player has none. When someone truly gives them one in this narration, out of kindness, ' +
    'for a favour or as thanks, add "bed": { "by": their id, or the name of anyone else, ' +
    '"reason": a few words }, and only then. Nobody gives one just for being asked, and a room ' +
    'that is for sale is never given away for less in the story.'
  );
}

module.exports = {
  isNeeded,
  placeIdOf,
  bedOf,
  sleepsIn,
  refusal,
  bedAt,
  untilIn,
  set,
  sanitize,
  offered,
  narrateSection,
};
