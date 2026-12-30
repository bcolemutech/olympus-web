'use strict';

/**
 * A world's money (planning/currency.md §4.1; L-761 / #1134). Coins are items
 * of its catalog, of the kind `coin` (CU3), so they stack, weigh, and are
 * found, dropped and robbed as any item is; what makes them money is
 *
 *   world.currency  { denominations: [{ itemId, name, plural }], starting }
 *     name, plural  what an amount calls it ("3 silver pennies")
 *     starting      what a new character has, in the smallest coin
 *
 * and each coin's worth is its item's `value`: the smallest is worth 1, and
 * each is a whole multiple of the next smaller (CU1). Every price and value
 * in the world is an amount in the smallest coin. A world without a currency
 * has no money.
 *
 *   coinsOf(world)            its coins, the largest first; none without one
 *   isCoin(world, itemId)     whether an item is one of them
 *   validate(coins, starting) what's wrong with a currency
 *   fewest(world, amount)     the fewest coins that make an amount
 *   amountOf(world, list)     what the coins in a list of things come to
 *   say(world, amount)        "2 gold crowns, 3 silver pennies, 4 coppers"
 *   startingOf(world)         a new character's coins
 *   pluralOf(name)            a plural to begin with, when none is given
 *
 * Pure.
 */

const items = require('./items');

const MAX_COINS = 8;
const MAX_NAME = 40;

const whole = (n) => Number.isInteger(n) && n >= 0;

/** A world's coins, `[{ itemId, name, plural, value, weight }]`, the largest first. */
function coinsOf(world) {
  const { denominations } = (world && world.currency) || {};
  return (Array.isArray(denominations) ? denominations : [])
    .map(({ itemId, name, plural }) => {
      const item = items.itemOf(world, itemId);
      return item && { itemId, name, plural, value: item.value, weight: item.weight };
    })
    .filter((coin) => coin && Number.isInteger(coin.value) && coin.value > 0)
    .sort((a, b) => b.value - a.value);
}

const isCoin = (world, itemId) =>
  (((world && world.currency) || {}).denominations || []).some((d) => d.itemId === itemId);

/** A plural for most names: "penny" "pennies", "cross" "crosses", "crown" "crowns". */
function pluralOf(name) {
  if (/[^aeiou]y$/i.test(name)) return name.slice(0, -1) + 'ies';
  return name + (/(s|x|z|ch|sh)$/i.test(name) ? 'es' : 's');
}

/** What's wrong with coins `[{ name, plural, value }]` and starting money, in words. */
function validate(coins, starting = 0) {
  const errors = [];
  if (!coins.length || coins.length > MAX_COINS) {
    errors.push(`A currency has 1 to ${MAX_COINS} coins.`);
  }
  const names = new Set();
  for (const { name } of coins) {
    const key = items.nameKey(name);
    if (names.has(key)) errors.push(`Two coins are called "${name}".`);
    names.add(key);
  }
  const bad = coins.filter((c) => !whole(c.value) || c.value < 1 || c.value > items.MAX_VALUE);
  for (const c of bad) {
    errors.push(`${c.name}: value must be a whole number, 1 or more, of the smallest coin.`);
  }
  if (!bad.length && coins.length) {
    const up = coins.slice().sort((a, b) => a.value - b.value);
    if (up[0].value !== 1) {
      errors.push(`The smallest coin is worth 1, so ${up[0].name} can't be worth ${up[0].value}.`);
    }
    for (let i = 1; i < up.length; i++) {
      const [small, large] = [up[i - 1], up[i]];
      if (large.value === small.value) {
        errors.push(`${small.name} and ${large.name} are worth the same.`);
      } else if (large.value % small.value) {
        errors.push(
          `${large.name} (${large.value}) isn't a whole number of ${small.plural} (${small.value}).`
        );
      }
    }
    const most = up[up.length - 1].value * items.MAX_QTY;
    if (!whole(starting) || starting > most) {
      errors.push(`starting must be a whole number of the smallest coin, from 0 to ${most}.`);
    }
  }
  return errors;
}

/** The fewest coins that make an amount: `[{ itemId, qty }]`, the largest first. */
function fewest(world, amount) {
  let left = whole(amount) ? amount : 0;
  const out = [];
  for (const { itemId, value } of coinsOf(world)) {
    const qty = Math.floor(left / value);
    if (qty) out.push({ itemId, qty });
    left -= qty * value;
  }
  return out;
}

/** What the coins in a list of things (`[{ itemId, qty }]`) come to. */
function amountOf(world, list) {
  const worth = new Map(coinsOf(world).map((c) => [c.itemId, c.value]));
  return (list || []).reduce(
    (sum, e) => sum + (worth.get(e.itemId) || 0) * (e.qty === undefined ? 1 : e.qty),
    0
  );
}

/** An amount in coins (CU2), in words; none of the smallest for nothing, '' with no currency. */
function say(world, amount) {
  const coins = coinsOf(world);
  if (!coins.length) return '';
  const said = new Map(coins.map((c) => [c.itemId, c]));
  const parts = fewest(world, amount).map(({ itemId, qty }) => {
    const { name, plural } = said.get(itemId);
    return `${qty} ${qty === 1 ? name : plural}`;
  });
  return parts.join(', ') || `0 ${coins[coins.length - 1].plural}`;
}

/** What a new character has in coins (RC6), or none. */
const startingOf = (world) => fewest(world, ((world && world.currency) || {}).starting);

module.exports = {
  MAX_COINS,
  MAX_NAME,
  coinsOf,
  isCoin,
  pluralOf,
  validate,
  fewest,
  amountOf,
  say,
  startingOf,
};
