'use strict';

/**
 * A harbour to sail from (planning/businesses.md §4.5; L-786 / #1154), for the
 * tests of passage by sea:
 *
 *   carrow –road– dunmere –sea– keton –sea– lirra
 *
 * Dunmere has a gate, a quay and the Sailor's Rest, where whoever sells passage
 * (`people`; Vell, to Keton, unless told otherwise) is found.
 *
 *   captain(id, name, [[to, price]], more)   someone who sells it
 *   harbour(system, people)                  the world
 */

const { gridMap } = require('./grid');

const coin = (id, value) => ({
  id,
  name: id,
  kind: 'coin',
  description: '',
  value,
  weight: 0,
  stackable: true,
});
const settlement = (id, name, x, y, links, more = {}) => ({
  id,
  name,
  description: 'A town.',
  geo: { kind: 'settlement', x, y, links },
  connections: Object.keys(links),
  ...more,
});
const way = (locationId, id, name, y, via) => ({
  id,
  locationId,
  name,
  kind: 'gate',
  description: `${name}.`,
  connections: [],
  npcIds: [],
  rules: {},
  entrance: { via },
  position: { x: 500, y },
});
const captain = (id, name, services, more = {}) => ({
  id,
  name,
  locationId: 'dunmere',
  placeId: 'd_rest',
  cell: { x: 5, y: 2 },
  business: {
    kind: 'shop',
    stock: [],
    till: 50,
    hours: { open: 8, close: 18 },
    services: services.map(([to, price]) => ({
      id: `to-${to}`,
      kind: 'passage',
      label: `Passage to ${to}`,
      price,
      to,
    })),
  },
  ...more,
});

// carrow –road– dunmere –sea– keton –sea– lirra. Vell, at the Sailor's Rest in
// Dunmere, sells passage to both.
const harbour = (system, people = { vell: captain('vell', 'Vell', [['keton', 12]]) }) => ({
  id: 'w',
  system,
  items: { copper: coin('copper', 1), penny: coin('penny', 10) },
  currency: {
    denominations: [
      { itemId: 'penny', name: 'penny', plural: 'pennies' },
      { itemId: 'copper', name: 'copper', plural: 'coppers' },
    ],
  },
  locations: {
    carrow: settlement('carrow', 'Carrow', 120, 100, { dunmere: 'road' }),
    dunmere: settlement('dunmere', 'Dunmere', 130, 100, { carrow: 'road', keton: 'sea' }),
    keton: settlement('keton', 'Keton', 130, 120, { dunmere: 'sea', lirra: 'sea' }),
    lirra: settlement('lirra', 'Lirra', 130, 140, { keton: 'sea' }),
  },
  places: {
    d_gate: { ...way('dunmere', 'd_gate', 'The Gate', 100, ['road']), connections: ['d_quay'] },
    d_quay: { ...way('dunmere', 'd_quay', 'The Quay', 900, ['sea']), connections: ['d_gate'] },
    d_rest: {
      ...way('dunmere', 'd_rest', "The Sailor's Rest", 500, []),
      entrance: null,
      battleMap: { mapId: 'bm_rest' },
    },
    k_quay: way('keton', 'k_quay', 'The Water Gate', 50, ['sea']),
  },
  characters: people,
  battleMaps: {
    bm_rest: gridMap({
      id: 'bm_rest',
      name: 'rest',
      width: 14,
      height: 5,
      entries: [{ id: 'in', x: 0, y: 0 }],
      exits: [{ id: 'out', name: 'the door', x: 0, y: 2, to: 'out' }],
      features: [],
      figures: [],
    }),
  },
  factions: {},
  regions: {},
  lore: {},
});

module.exports = { harbour, captain };
