'use strict';

/**
 * The items module (planning/inventory.md §4.2; L-770 / #530): what a system
 * says about the things characters carry. The things themselves are each
 * world's own catalog (../../loom-canon/items.js); a system defines none (RI2).
 *
 *   ./settings.js  the settings, checked on save, and the slots
 *   ./carried.js   what a save's character carries, worn or packed, and what
 *                  it weighs (L-772)
 *   ./placed.js    items in the world, on maps, in containers and on people,
 *                  and what a save has taken and left (L-773)
 *   ./moves.js     wearing, wielding and stowing what is carried (L-774)
 *   ./purse.js     the coins someone carries, and paying out of them (L-762)
 *   ./gear.js      what is worn and wielded does to the sheet: attacks,
 *                  modifiers and ammunition (L-777)
 */

module.exports = {
  settings: require('./settings'),
  carried: require('./carried'),
  placed: require('./placed'),
  moves: require('./moves'),
  purse: require('./purse'),
  gear: require('./gear'),
};
