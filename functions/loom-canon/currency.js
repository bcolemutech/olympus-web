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
 *   listed(world, list)       the coins in a list, as they are, in those words
 *   worthOf(world, item)      what an item, or a coin, is worth, in words
 *   named(world, text)        the coin an id or a name means, or null
 *   exchange(world, sums)     which coins change hands to pay an amount (L-762)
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

/** The coins in a list of things, just as they are, in words, the largest first. */
function listed(world, list) {
  return coinsOf(world)
    .map((coin) => ({ coin, qty: countOf(list, coin.itemId) }))
    .filter(({ qty }) => qty > 0)
    .map(({ coin, qty }) => `${qty} ${qty === 1 ? coin.name : coin.plural}`)
    .join(', ');
}

/** An amount in coins (CU2), in words; none of the smallest for nothing, '' with no currency. */
function say(world, amount) {
  const coins = coinsOf(world);
  if (!coins.length) return '';
  return listed(world, fewest(world, amount)) || `0 ${coins[coins.length - 1].plural}`;
}

/**
 * What one of an item is worth, in words: a coin in the next smaller ("10
 * coppers"); '' for something worth nothing, the smallest coin, or in a world
 * with no currency.
 */
function worthOf(world, { id, value }) {
  const coins = coinsOf(world);
  if (!coins.length || !whole(value) || !value) return '';
  const own = coins.findIndex((c) => c.itemId === id);
  if (own < 0) return say(world, value);
  const next = coins[own + 1];
  return next ? listed(world, [{ itemId: next.itemId, qty: value / next.value }]) : '';
}

/** The coin an item's id, or a name of one or several, means; or null. */
function named(world, text) {
  const key = items.nameKey(String(text || ''));
  return (
    coinsOf(world).find(
      ({ itemId, name, plural }) =>
        itemId === text ||
        [name, plural, items.itemOf(world, itemId).name].some((n) => items.nameKey(n) === key)
    ) || null
  );
}

// ── Which coins change hands (CU7, RC2; L-762) ──────────────────────────
//
// Each coin is a whole number of the next smaller, so of any coins that come
// to as much as a larger one, some come to it exactly. That is what lets both
// of these take the largest coins first and never have to go back.

// How many of a coin are in a list of things.
const countOf = (list, itemId) =>
  (list || []).reduce(
    (n, e) => n + (e.itemId === itemId ? (e.qty === undefined ? 1 : e.qty) : 0),
    0
  );

// What `counts` of the coins from the i-th on come to.
const worthFrom = (coins, counts, i) =>
  coins.reduce((sum, c, n) => (n < i ? sum : sum + c.value * counts[n]), 0);

// The least some of `counts` can come to that is `target` or more. There must
// be that much.
function leastFrom(coins, counts, target, i = 0) {
  if (target <= 0 || i === coins.length) return 0;
  const { value } = coins[i];
  const n = Math.min(counts[i], Math.floor(target / value));
  const left = target - n * value;
  return worthFrom(coins, counts, i + 1) >= left
    ? n * value + leastFrom(coins, counts, left, i + 1)
    : (n + 1) * value;
}

// The fewest coins that move `net` from one purse to the other: how many of
// each, those that come back less than 0; or null when no coins can.
function moved(coins, have, theirs, net, i = 0) {
  if (i === coins.length) return net === 0 ? [] : null;
  if (net > worthFrom(coins, have, i) || -net > worthFrom(coins, theirs, i)) return null;
  const { value } = coins[i];
  const within = (n) => Math.max(-theirs[i], Math.min(have[i], n));
  const tries = new Set([within(Math.floor(net / value)), within(Math.ceil(net / value))]);
  let best = null;
  for (const n of tries) {
    const rest = moved(coins, have, theirs, net - n * value, i + 1);
    const all = rest && [n, ...rest];
    const size = (list) => list.reduce((sum, m) => sum + Math.abs(m), 0);
    if (all && (!best || size(all) < size(best))) best = all;
  }
  return best;
}

/**
 * The coins that change hands to pay `amount` out of `have` (a list of
 * things) to someone who has `theirs`: `{ gave, back, over }`, or null when
 * `have` doesn't come to it.
 *
 *   gave, back   [{ itemId, qty }], the largest first; no coin is in both
 *   over         what that leaves overpaid: 0 when the two have the coins
 *                between them to settle it exactly, else the least they can
 *
 * Of the ways to do it, the one in which the fewest coins change hands.
 */
function exchange(world, { have, theirs = [], amount }) {
  const coins = coinsOf(world);
  const mine = coins.map((c) => countOf(have, c.itemId));
  const others = coins.map((c) => countOf(theirs, c.itemId));
  if (!whole(amount) || worthFrom(coins, mine, 0) < amount) return null;
  // Paying from one purse with change from the other is paying from both at
  // once, theirs handed over already.
  const already = worthFrom(coins, others, 0);
  const both = mine.map((n, i) => n + others[i]);
  const net = leastFrom(coins, both, amount + already) - already;
  const each = moved(coins, mine, others, net);
  const some = (sign) =>
    coins.map(({ itemId }, i) => ({ itemId, qty: sign * each[i] })).filter(({ qty }) => qty > 0);
  return { gave: some(1), back: some(-1), over: net - amount };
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
  listed,
  say,
  worthOf,
  named,
  exchange,
  startingOf,
};
