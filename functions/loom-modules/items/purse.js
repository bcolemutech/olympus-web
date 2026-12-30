'use strict';

/**
 * Purses, and paying out of them (planning/currency.md §4.2, §4.3; CU3, CU7,
 * RC2; L-762 / #1135). A purse is every coin someone carries: the player's in
 * the pack and in any bag of theirs (./carried.js), someone else's among what
 * they carry (./placed.js), as this save has it. What someone is paid is on
 * them after, and is found if they are searched.
 *
 *   purseOf(world, save, who)     the coins someone has, `[{ itemId, qty }]`
 *   amountIn(world, save, who)    what they come to
 *   shortOf(world, save, amount)  what the player wants of an amount: 0 for none
 *   pay(world, save, payment)     money from one to another, with change
 *   receive(world, save, gift)    money to the player, from someone or nobody
 *   change(world, save, who, out, back)  the mutation that takes these coins
 *                                 from someone and gives them those
 *   lineOf(world, payment, name)  what the player paid, in words
 *
 * `who` is PLAYER or a person of the world as this save sees it.
 *
 * Pure.
 */

const currency = require('../../loom-canon/currency');
const carried = require('./carried');
const placed = require('./placed');
const moves = require('./moves');

const PLAYER = 'player';

const set = (path, value) => ({ target: 'save', op: 'set-flag', path, value });

const listOf = (world, save, who) =>
  who === PLAYER ? carried.itemsOf(save) : placed.carriedBy(world, save, who);

/** The coins someone has in a save, `[{ itemId, qty }]`. */
function purseOf(world, save, who = PLAYER) {
  return listOf(world, save, who)
    .filter((e) => e.itemId && currency.isCoin(world, e.itemId))
    .map(({ itemId, qty }) => ({ itemId, qty }));
}

/** What someone's coins come to, in the smallest. */
const amountIn = (world, save, who = PLAYER) => currency.amountOf(world, purseOf(world, save, who));

/** How much more the player would need to pay an amount; 0 when they can. */
const shortOf = (world, save, amount) => Math.max(0, amount - amountIn(world, save));

// `qty` of a coin off a list, `take(list, entry, many)` from one entry at a
// time, what is in the pack before what is in a bag.
function less(list, itemId, qty, take) {
  const packed = (e) => (e.where === undefined || e.where === carried.PACK ? 0 : 1);
  const stacks = list.filter((e) => e.itemId === itemId).sort((a, b) => packed(a) - packed(b));
  let left = qty;
  return stacks.reduce((out, entry) => {
    const many = Math.min(left, entry.qty);
    left -= many;
    return many ? take(out, entry, many) : out;
  }, list);
}

// Coins to the player: with those of the kind in the pack, else with those in
// a bag that has room, else in the pack.
function received(world, list, coin) {
  const stacks = list.filter((e) => e.itemId === coin.itemId);
  const bagged = stacks.find((e) => e.where !== carried.PACK);
  const out = carried.add(world, list, coin);
  if (!bagged || stacks.some((e) => e.where === carried.PACK)) return out;
  const added = out.find((e) => !list.includes(e));
  return moves.stow(world, out, added.id, bagged.where).list || out;
}

/** The mutation that leaves someone with these coins fewer and these more. */
function change(world, save, who, out, back) {
  if (who === PLAYER) {
    const paid = out.reduce(
      (list, { itemId, qty }) =>
        less(list, itemId, qty, (l, entry, many) => moves.without(l, entry.id, many)),
      carried.itemsOf(save)
    );
    return set(
      'character.items',
      back.reduce((list, coin) => received(world, list, coin), paid)
    );
  }
  // Each step's list, kept for the next to work on.
  let now = save;
  const keep = ({ mutations }) => {
    now = { ...now, carried: { ...now.carried, [who.id]: mutations[0].value } };
  };
  for (const { itemId, qty } of out) {
    less(placed.carriedBy(world, now, who), itemId, qty, (list, entry, many) => {
      keep(placed.take(world, now, { person: who }, entry.id, many));
      return list;
    });
  }
  for (const coin of back) keep(placed.leave(world, now, { person: who }, coin));
  return set(`carried.${who.id}`, placed.carriedBy(world, now, who));
}

const idOf = (who) => (who === PLAYER || !who ? who : who.id);

// Two lists of coins as one.
const together = (world, a, b) =>
  currency
    .coinsOf(world)
    .map(({ itemId }) => ({
      itemId,
      qty: a.concat(b).reduce((n, e) => n + (e.itemId === itemId ? e.qty : 0), 0),
    }))
    .filter(({ qty }) => qty > 0);

/**
 * `amount` from one to another (`to` null: to nobody), in as few coins as
 * will do it, with change:
 *
 *   { short }              they haven't that much: how much more it wants
 *   { offer }              `strict` only: the payee can't make the change, and
 *                          this, a little more, is the least they could settle
 *                          at. Paying it is another call, for the offer
 *   { mutations, payment } done: what it does to the save, and its record,
 *                          { from, to, amount, gave, back, made?, why? }: the
 *                          coins handed over and those that came back
 *
 * In the story the exact amount always changes hands (RC2): what change the
 * payee hasn't got the world makes up (`made`, part of `back`). `strict` is a
 * till's, which has only what is in it.
 */
function pay(world, save, { from = PLAYER, to = null, amount, strict = false, why = '' }) {
  const have = purseOf(world, save, from);
  const theirs = to ? purseOf(world, save, to) : [];
  const done = currency.exchange(world, { have, theirs, amount });
  if (!done) return { short: amount - currency.amountOf(world, have) };
  if (strict && done.over) return { offer: amount + done.over };
  const made = currency.fewest(world, done.over);
  const back = together(world, done.back, made);
  return {
    mutations: [
      change(world, save, from, done.gave, back),
      ...(to ? [change(world, save, to, done.back, done.gave)] : []),
    ],
    payment: {
      from: idOf(from),
      to: idOf(to),
      amount,
      gave: done.gave,
      back,
      ...(made.length ? { made } : {}),
      ...(why ? { why } : {}),
    },
  };
}

/**
 * `amount` to the player, who gets exactly that (L-763; RC2): `{ mutations,
 * payment }`, or `{}` when there is nothing to have.
 *
 *   from     who gives it, whose own coins go first; null, it is found
 *   coins    the coins the story named, `[{ itemId, qty }]`, which come to it:
 *            what the player gets where nobody's own coins say otherwise
 *   only     no more than `from` really has (they are robbed of it); else what
 *            they haven't got the world makes up (`payment.made`)
 *
 * When their coins don't make the amount one is broken for them, so nothing is
 * made or lost.
 */
function receive(world, save, { from = null, amount, coins, only = false, why = '' }) {
  const have = from ? purseOf(world, save, from) : [];
  const own = Math.min(amount, currency.amountOf(world, have));
  const rest = only ? 0 : amount - own;
  if (own + rest < 1) return {};
  const theirs = currency.exchange(world, { have, amount: own });
  const exact = theirs.over ? (own === amount ? coins : currency.fewest(world, own)) : theirs.gave;
  const made = !rest ? [] : own ? currency.fewest(world, rest) : coins;
  const gave = together(world, exact, made);
  return {
    mutations: [
      change(world, save, PLAYER, [], gave),
      ...(own ? [change(world, save, from, theirs.gave, currency.fewest(world, theirs.over))] : []),
    ],
    payment: {
      from: idOf(from),
      to: PLAYER,
      amount: own + rest,
      gave,
      back: [],
      ...(from && made.length ? { made } : {}),
      ...(why ? { why } : {}),
    },
  };
}

/** What the player paid, in words: "You pay Mira 3 silver pennies, with 1 gold crown, and get … back." */
function lineOf(world, { amount, gave, back }, name = null) {
  const said = currency.say(world, amount);
  return (
    `You pay ${name ? name + ' ' : ''}${said}` +
    (back.length
      ? `, handing over ${currency.listed(world, gave)} and getting ` +
        `${currency.listed(world, back)} back`
      : '') +
    '.'
  );
}

module.exports = { PLAYER, purseOf, amountIn, shortOf, pay, receive, change, lineOf };
