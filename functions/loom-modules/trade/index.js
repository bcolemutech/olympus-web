'use strict';

/**
 * The trade module (planning/businesses.md §3.1 RB15; L-780 / #531): what a
 * system says about buying and selling. Who trades, and in what, is each
 * world's own (../../loom-canon/business.js); a system names no shops.
 *
 *   ./settings.js  the settings, checked on save (L-781)
 *   ./shops.js     each game's stock and tills, and when shops are open (L-782)
 *   ./sellers.js   who sells a service in a settlement (L-785)
 *   ./beds.js      the bed a long rest in town needs, sold or offered (L-785)
 *   ./passage.js   the passage a sailing has to be paid for (L-786)
 */

module.exports = {
  settings: require('./settings'),
  shops: require('./shops'),
  beds: require('./beds'),
  passage: require('./passage'),
};
