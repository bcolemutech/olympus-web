'use strict';

/**
 * The vault stocked with items (planning/inventory.md §4.4; L-773 / #1107;
 * loom-placed.test.js, loom-placed-play.test.js, loom-objects-menu.test.js,
 * loom-item-actions.test.js, loom-item-actions-play.test.js):
 * a key and arrows lying in the west room, a letter hidden there, a gem in the
 * east room behind the wall, a sword in the locked chest, whose it is Odo's;
 * Odo and two guards standing there, each with something on them.
 */

const geo = require('../../functions/loom-canon/map-geometry');
const { VAULT } = require('./vault');

const image = { imageId: 'img_00000000000000f1', link: 'https://x/key', width: 64, height: 64 };
const base = { description: '', value: 0, stackable: false };
const ITEMS = {
  key: {
    ...base,
    id: 'key',
    name: 'Brass Key',
    kind: 'key',
    weight: 0.1,
    description: 'Worn smooth.',
    image,
  },
  arrow: {
    ...base,
    id: 'arrow',
    name: 'Arrow',
    kind: 'trade-goods',
    stackable: true,
    weight: 0.05,
  },
  letter: {
    ...base,
    id: 'letter',
    name: 'Sealed Letter',
    kind: 'document',
    weight: 0,
    text: 'Meet me at the mill.',
  },
  gem: { ...base, id: 'gem', name: 'Sea Gem', kind: 'treasure', weight: 0.1, unique: true },
  sword: {
    ...base,
    id: 'sword',
    name: 'Short Sword',
    kind: 'weapon',
    slot: 'main-hand',
    weight: 3,
  },
  ring: { ...base, id: 'ring', name: 'Signet Ring', kind: 'treasure', weight: 0 },
};

// What a character wears, wields and carries things in (L-774).
const GEAR = {
  bow: {
    ...base,
    id: 'bow',
    name: 'Long Bow',
    kind: 'weapon',
    slot: 'main-hand',
    hands: 2,
    weight: 2,
  },
  shield: { ...base, id: 'shield', name: 'Shield', kind: 'armour', slot: 'off-hand', weight: 6 },
  mail: { ...base, id: 'mail', name: 'Mail Shirt', kind: 'armour', slot: 'body', weight: 20 },
  hood: { ...base, id: 'hood', name: 'Hood', kind: 'armour', slot: 'head', weight: 1 },
  pouch: { ...base, id: 'pouch', name: 'Pouch', kind: 'other', capacity: 1, weight: 0.5 },
  sack: { ...base, id: 'sack', name: 'Sack', kind: 'other', capacity: 40, weight: 1 },
};

const STOCKED = () => {
  const vault = VAULT();
  const { geometry } = vault;
  return {
    ...vault,
    figures: [
      {
        id: 'fig_guards',
        name: 'Vault guard',
        cells: [
          { x: 4, y: 6 },
          { x: 4, y: 7 },
        ],
        statBlock: 'guard',
      },
    ],
    geometry: geo.normalize({
      ...geometry,
      objects: geometry.objects.map((o) =>
        o.id === 'chest'
          ? {
              ...o,
              container: { ...o.container, items: [{ itemId: 'sword' }], owner: 'chr_odo' },
            }
          : o
      ),
      items: [
        { id: 'item-key', itemId: 'key', at: [12.5, 32.5], owner: 'chr_odo' },
        { id: 'item-arrows', itemId: 'arrow', qty: 20, at: [17, 28] },
        { id: 'item-letter', itemId: 'letter', at: [22, 22] },
        { id: 'item-gem', itemId: 'gem', at: [52, 32] },
      ],
      hidden: [{ id: 'item-letter', dc: 8 }],
    }),
  };
};

const STAT_BLOCKS = {
  guard: { id: 'guard', name: 'Guard', carries: [{ id: 'c1', itemId: 'arrow', qty: 5 }] },
};
// Odo, at the place `where` ({ locationId } or { placeId }), by the shelf.
const ODO = (where) => ({
  id: 'chr_odo',
  name: 'Odo',
  description: 'A keeper.',
  cell: { x: 3, y: 5 },
  carries: [{ id: 'c1', itemId: 'ring' }],
  ...where,
});

module.exports = { STOCKED, ITEMS, GEAR, STAT_BLOCKS, ODO };
