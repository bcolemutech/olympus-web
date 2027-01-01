'use strict';

/**
 * Who sells a service in a settlement (planning/businesses.md §4.5; L-785, L-786),
 * wherever in it they stand: rooms for ./beds.js, passage for ./passage.js.
 *
 *   sellersIn(world, save, locationId, pick)
 *     `[{ person, service, at, seen }]`: everyone there who would trade, open or
 *     shut, once for each of their services `pick` takes. `at` is what the place
 *     they are at is called, or null, and `seen` the save as it would be standing
 *     with them, which their record is read by (./shops.js).
 *
 * Figures on a map the save isn't on are read from their group; the first of them
 * who would still trade is the seller.
 *
 * Pure.
 */

const business = require('../../loom-canon/business');
const shops = require('./shops');

const servicesOf = (own, pick) => (own.services || []).filter(pick);

// The first figure of a group still trading, as someone of the world, or null.
function standing(world, save, { group, map }, own, host) {
  // ../combat needs this module: required when used.
  const { instancesOf } = require('../combat/figures');
  const system = require('../../loom-canon/checks').systemOf(world);
  const there = host.locationId
    ? { placeId: host.id, locationId: host.locationId }
    : { locationId: host.id };
  const seen = { ...save, mapId: map.id, location: there.locationId, placeId: null, ...there };
  const person = instancesOf(system, group, world)
    .map((f) => ({ ...f, ...there, business: own, side: (save.sides || {})[f.id] || f.side }))
    .find((f) => shops.tradesNow(world, save, f));
  return person ? { person, seen } : null;
}

function sellersIn(world, save, locationId, pick) {
  const nameOf = (placeId) => ((world.places || {})[placeId] || {}).name || null;
  const here = Object.values(world.characters || {})
    .filter((c) => c.locationId === locationId && c.business)
    .filter((c) => servicesOf(c.business, pick).length && shops.tradesNow(world, save, c))
    .flatMap((c) =>
      servicesOf(c.business, pick).map((service) => ({
        person: c,
        service,
        at: nameOf(c.placeId),
        seen: save,
      }))
    );
  const elsewhere = business
    .tradersOf(world)
    .filter((t) => t.target === 'figure' && servicesOf(t.business, pick).length)
    .filter((t) => t.holder.map.id !== save.mapId)
    .flatMap(({ holder, business: own }) =>
      business
        .hostsOf(world, holder.map)
        .filter((host) => (host.locationId || host.id) === locationId)
        .map((host) => ({ host, one: standing(world, save, holder, own, host) }))
        .filter(({ one }) => one)
        .flatMap(({ host, one }) =>
          servicesOf(own, pick).map((service) => ({
            ...one,
            service,
            at: host.locationId ? host.name : null,
          }))
        )
    );
  return here.concat(elsewhere);
}

module.exports = { sellersIn };
