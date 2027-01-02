'use strict';

/**
 * Passage by sea (planning/businesses.md §4.5; RB5; L-786 / #1154): from a port
 * where someone sells passage to a place, sailing there has to be paid for. One
 * nobody sells passage to is sailed to free, as ever.
 *
 * A way is looked at as its legs, `[{ from, to, via, at, seconds }]`, `at` the
 * game time each sets out. Legs by sea one after another are one sailing, and a
 * passage pays for as far along it as someone in port sells: to its end, else to
 * the port before, and so on. From there it is looked at again.
 *
 *   due(world, save, legs, opts)   what a way has to be paid for, in order:
 *       `{ fares: [{ person, service, at, seen, from, to, time, seconds }] }`
 *       (`at`, `seen` as ./sellers.js has them, `time` when that leg sets out and
 *       `seconds` how long it sails for), or `{ refused }` when whoever sells one
 *       would be shut. Of several sellers, the cheapest that is open. `agreed`,
 *       they said yes while it was open: the walk to the quay changes nothing.
 *   isSold(world, save, from, to)  whether anyone at a port sells passage there,
 *                                  open or shut
 *   priceOf(world, fare)           what one costs, with what haggling took off
 *   closesLane(world, save)        `(a, b) => boolean`: whether a sea route may
 *       not be taken by the way, across country (../../loom-canon/wild-plan.js),
 *       since somebody at one end sells passage along it
 *
 * Pure.
 */

const business = require('../../loom-canon/business');
const clock = require('../../loom-canon/clock');
const shops = require('./shops');
const { sellersIn } = require('./sellers');

const SEA = 'sea';
const isPassage = (service) => service.kind === 'passage';
const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const nameOf = (world, id) =>
  ((world.locations || {})[id] || {}).name ||
  (require('../../loom-canon/levels').placeOf(world, id) || {}).name ||
  id;

// Whether any passage is sold in a world at all: most sell none.
const anySold = (world) =>
  business.tradersOf(world).some((t) => (t.business.services || []).some(isPassage));

const sellersTo = (world, save, from, to) =>
  sellersIn(world, save, from, (s) => isPassage(s) && s.to === to);

const isSold = (world, save, from, to) =>
  anySold(world) && sellersTo(world, save, from, to).length > 0;

// The save as it stands with a seller when that leg sets out: a discount haggled
// for is good only that day, and a till fills again in time.
const whenSailing = (fare) => ({ ...fare.seen, time: fare.time });
const priceOf = (world, fare) =>
  shops.discounted(world, whenSailing(fare), fare.person, fare.service.price);

function due(world, save, legs, { agreed = false } = {}) {
  const fares = [];
  if (!legs.some((leg) => leg.via === SEA) || !anySold(world)) return { fares };
  let i = 0;
  while (i < legs.length) {
    const { from, at, via } = legs[i];
    let end = i;
    while (via === SEA && end < legs.length && legs[end].via === SEA) end++;
    let shut = null;
    let next = i + 1;
    for (let j = end - 1; j >= i; j--) {
      const { to } = legs[j];
      const selling = sellersTo(world, save, from, to).map((seller) => ({
        ...seller,
        from,
        to,
        time: at,
        seconds: legs.slice(i, j + 1).reduce((n, leg) => n + leg.seconds, 0),
      }));
      const open = selling.filter(
        (fare) => agreed || shops.openAt(business.hoursOf(fare.person.business), at)
      );
      if (open.length) {
        open.sort((a, b) => priceOf(world, a) - priceOf(world, b));
        fares.push(open[0]);
        shut = null;
        next = j + 1;
        break;
      }
      shut = shut || selling[0] || null;
    }
    if (shut) return { refused: shutLine(world, shut, at > clock.timeOf(save)) };
    i = next;
  }
  return { fares };
}

// "Vell sells passage from Dunmere to Keton, and is shut now: they open at dawn…"
function shutLine(world, { person, at, from, to, time }, later) {
  const opens = shops.opensIn(business.hoursOf(person.business), time);
  return (
    `${cap(person.name)}${at ? ` at ${at}` : ''} sells passage from ${nameOf(world, from)} to ` +
    `${nameOf(world, to)}, and ` +
    (later
      ? `would be shut when you get there: they open ${opens} after that.`
      : `is shut: they open ${opens}.`)
  );
}

function closesLane(world, save) {
  if (!anySold(world)) return () => false;
  const places = world.locations || {};
  const sold = {}; // by port, where its sellers sail to
  const from = (id) => {
    if (!sold[id]) sold[id] = sellersIn(world, save, id, isPassage).map((s) => s.service.to);
    return sold[id];
  };
  // Sailing from `a` by way of `b`, without putting in at `a` again.
  const goesBy = (a, b) =>
    from(a).some((to) => to === b || business.seaPortsFrom(places, b, a).has(to));
  return (a, b) => goesBy(a, b) || goesBy(b, a);
}

module.exports = { due, isSold, priceOf, whenSailing, closesLane };
