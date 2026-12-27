'use strict';

/**
 * The items module (planning/inventory.md §4.2; L-770 / #530): what a system
 * says about the things characters carry. The things themselves are each
 * world's own catalog (../../loom-canon/items.js); a system defines none (RI2).
 *
 *   ./settings.js  the settings, checked on save, and the slots
 *   ./carried.js   what a save's character carries, worn or packed, and what
 *                  it weighs (L-772)
 */

module.exports = {
  settings: require('./settings'),
  carried: require('./carried'),
};
