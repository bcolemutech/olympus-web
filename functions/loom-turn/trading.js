'use strict';

/**
 * Buying and selling (planning/businesses.md §4.4; BU2, BU8, RB7, RB12–RB14;
 * L-783 / #1151): the `trade` verb, from the trade window, with no INTERPRET
 * call,
 *
 *   { verb: 'trade', with, buy: [{ item, qty }], sell: [{ entry, qty }],
 *     total, pay? }
 *
 *   with    the trader, a character or figure
 *   buy     what is bought, by the id it has in their stock
 *   sell    what is sold, by its entry among the player's things
 *   total   what the player was shown it comes to, in the smallest coin: more
 *           than 0, they pay it; less, they are paid
 *   pay     what they agreed to pay in its place, when the till can't make the
 *           change: the `offer` they were made
 *
 * The rules work the whole of it out again and do all of it or none. What can't
 * be done is refused in words, with nothing moved, spent or recorded; a total
 * that isn't what the player was shown is one of those, with the right one
 * (`trade: { total }`), and so is an offer (`trade: { offer }`): each wants a
 * new yes. A deal takes five minutes and no AP, and there is none in a fight.
 *
 * The till is an amount, held as a shopkeeper would: as much small change as
 * makes any sum up to it, the rest in larger coins (`floatOf`). So change runs
 * short only when the till hasn't that much.
 *
 *   read(action)                      it checked, as the page sent it, or null
 *   viewOf(world, save, person)       a trader as the page is sent them, with
 *                                     what they sell and pay when the player is
 *                                     near enough to deal
 *   plan(world, save, action)         { mutations, line, payment?, trade } or
 *                                     { refused, total?, offer? }
 *   narrateSection(world, resolution) what the GM is told: it is settled
 *   floatOf(world, amount)            the coins a till of that much is in
 *
 * Pure.
 */

const business = require('../loom-canon/business');
const currency = require('../loom-canon/currency');
const { systemOf } = require('../loom-canon/checks');
const { play } = require('../loom-modules/combat');
const { carried, placed, moves, purse, gear } = require('../loom-modules/items');
const { shops } = require('../loom-modules/trade');
const customs = require('./custom');

const { PLAYER } = purse;
const SECONDS = 300;
const MOST = 40; // different things each way in one deal
const NO_FIGHT = "You can't trade in a fight.";

const isId = (v) => typeof v === 'string' && /^[A-Za-z0-9_:-]{1,80}$/.test(v);
const isMany = (v) => Number.isInteger(v) && v >= 1 && v <= 100000;
const isAmount = (v) => Number.isSafeInteger(v);
const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const what = (entry) => (entry.itemId ? { itemId: entry.itemId } : { soft: entry.soft });

// `[{ [key]: id, qty }]`, no id twice; null when it isn't one.
function basket(list, key) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > MOST) return null;
  const good = list.every((row) => row && isId(row[key]) && isMany(row.qty));
  if (!good || new Set(list.map((row) => row[key])).size < list.length) return null;
  return list.map((row) => ({ [key]: row[key], qty: row.qty }));
}

/** An action as the page sent it, with only what it is told; null when it isn't one. */
function read(action) {
  if (!action || action.verb !== 'trade' || !isId(action.with) || !isAmount(action.total)) {
    return null;
  }
  const buy = basket(action.buy, 'item');
  const sell = basket(action.sell, 'entry');
  if (!buy || !sell || !(buy.length + sell.length)) return null;
  if (action.pay !== undefined && !isAmount(action.pay)) return null;
  return {
    verb: 'trade',
    with: action.with,
    buy,
    sell,
    total: action.total,
    ...(action.pay === undefined ? {} : { pay: action.pay }),
  };
}

// ── Prices ──────────────────────────────────────────────────────────────

// What a trader asks for one of something they have: their own price for it if
// they set one, else its value by their markup.
function asks(world, person, entry) {
  const row = (person.business.stock || []).find((r) => entry.itemId && r.itemId === entry.itemId);
  return business.priceOf(world, person.business, { ...entry, ...(row || {}) });
}

// What a trader pays for one of the player's things: nothing for money.
function pays(world, person, entry) {
  if (entry.itemId && currency.isCoin(world, entry.itemId)) return 0;
  const { value } = carried.thingOf(world, entry);
  return business.paysFor(systemOf(world), person.business, value || 0);
}

/** A till of so much, in coins: change for anything up to it, the rest in the largest. */
function floatOf(world, amount) {
  const coins = currency.coinsOf(world).reverse(); // the smallest first
  const out = [];
  let left = amount; // in the coin at hand
  coins.forEach(({ itemId, value }, i) => {
    const next = coins[i + 1];
    const many = next ? next.value / value : Infinity;
    const qty = left < many ? left : (left % many) + many;
    if (qty) out.push({ itemId, qty });
    left = next ? (left - qty) / many : 0;
  });
  return out;
}

// ── The page ────────────────────────────────────────────────────────────

// Why nothing can be dealt with someone now, whatever it is, or null.
function awayFrom(world, save, person) {
  if (play.fightOf(save)) return NO_FIGHT;
  if (!shops.tradesNow(world, save, person)) return `${cap(person.name)} won't trade with you.`;
  const shut = shops.viewOf(world, save, person).shop;
  if (!shut.open) return `${cap(person.name)} is shut: they open ${shut.opens}.`;
  return customs.reachRefusal(world, save, {
    kind: 'character',
    id: person.id,
    thing: person,
    name: person.name,
  });
}

/**
 * A trader as the page is sent them (../loom-modules/trade/shops.js viewOf);
 * when the player could deal with them now, with the window's own:
 *
 *   stock   [{ id, name, kind, description, qty, weight, price, image?, slot?,
 *           hands?, numbers? }], `price` for one
 *   pays    { [entryId]: for one }  what they would give for the player's things,
 *           those they won't buy left out
 *   till    what they have to pay with
 *   purse   what the player has
 *   coins   [{ name, plural, value }] to say amounts in, the largest first
 *
 * all amounts in the smallest coin. Never what a document for sale says.
 */
function viewOf(world, save, person, { linkOf = () => null } = {}) {
  const seen = shops.viewOf(world, save, person);
  if (!seen.shop || awayFrom(world, save, person)) return seen;
  const { stock, till } = shops.stateOf(world, save, person);
  const mine = carried
    .itemsOf(save)
    .map((entry) => [entry.id, pays(world, person, entry)])
    .filter(([, price]) => price > 0);
  return {
    shop: {
      ...seen.shop,
      stock: stock
        .map((entry) => {
          const item = carried.thingOf(world, entry);
          const numbers = entry.itemId ? gear.linesOf(world, save, item) : [];
          return {
            ...placed.shown(world, entry, { linkOf }),
            price: asks(world, person, entry),
            ...(item.slot ? { slot: item.slot } : {}),
            ...(item.hands ? { hands: item.hands } : {}),
            ...(numbers.length ? { numbers } : {}),
          };
        })
        .filter((row) => row.price > 0),
      pays: Object.fromEntries(mine),
      till,
      purse: purse.amountIn(world, save),
      coins: currency.coinsOf(world).map(({ name, plural, value }) => ({ name, plural, value })),
    },
  };
}

// ── A deal ──────────────────────────────────────────────────────────────

// What is bought, each with its price; or why it can't be.
function buying(world, save, person, rows) {
  const { stock } = shops.stateOf(world, save, person);
  const got = [];
  for (const { item, qty } of rows) {
    const entry = stock.find((e) => e.id === item);
    const price = entry && asks(world, person, entry);
    if (!price) return { refused: `${cap(person.name)} doesn't have that any more.` };
    if (entry.qty < qty) {
      const left = placed.nameOf(world, { ...entry, qty: 1 });
      return {
        refused:
          entry.qty === 1
            ? `${cap(person.name)} has only one of ${left}.`
            : `${cap(person.name)} has only ${entry.qty} of ${left}.`,
      };
    }
    got.push({ id: item, thing: { ...what(entry), qty }, sum: price * qty });
  }
  return { got };
}

// What is sold, and the player's things without it; or why it can't be. A bag
// goes after what is in it.
function selling(world, save, person, rows) {
  const mine = carried.itemsOf(save);
  const isBag = ({ entry }) => mine.some((e) => e.where === entry);
  let list = mine;
  const got = [];
  for (const { entry: id, qty } of rows.slice().sort((a, b) => isBag(a) - isBag(b))) {
    const entry = moves.entryIn(list, id);
    if (!entry) return { refused: moves.NOT_YOURS };
    const price = pays(world, person, entry);
    if (!price) {
      return {
        refused: `${cap(person.name)} won't buy ${placed.nameOf(world, { ...entry, qty: 1 })}.`,
      };
    }
    const left = moves.leaving(world, list, id, qty);
    if (left.refused) return left;
    ({ list } = left);
    got.push({ thing: left.thing, sum: price * qty });
  }
  return { got, list };
}

// The coins that settle a total: `{ gave, back, taken }` as the player sees them
// and `taken`, what the till gains; or why it can't be settled.
function settling(world, save, person, till, { total, pay }) {
  const say = (n) => currency.say(world, n);
  const mine = purse.purseOf(world, save);
  const theirs = floatOf(world, till);
  if (total === 0) return { gave: [], back: [], taken: 0 };
  if (total < 0) {
    if (-total > till) {
      return {
        refused: `${cap(person.name)} has only ${say(till)} to pay you with, and that comes to ${say(-total)}.`,
      };
    }
    const { gave, back } = currency.exchange(world, { have: theirs, theirs: mine, amount: -total });
    return { gave: back, back: gave, taken: total };
  }
  const short = purse.shortOf(world, save, total);
  if (short) {
    return {
      refused:
        `That comes to ${say(total)}: you ` +
        (short === total ? 'have no money.' : `are ${say(short)} short.`),
    };
  }
  const { gave, back, over } = currency.exchange(world, { have: mine, theirs, amount: total });
  if (over && pay !== total + over) {
    return {
      refused:
        `${cap(person.name)} hasn't the change for ${say(total)}. The nearest you can settle at ` +
        `is ${say(total + over)}.`,
      offer: total + over,
    };
  }
  return { gave, back, taken: total + over };
}

/** What a deal does, or why it can't be done. */
function plan(world, save, action) {
  const person = (world.characters || {})[action.with];
  if (!person || person.retired) return { refused: "They aren't here to trade with." };
  const away = awayFrom(world, save, person);
  if (away) return { refused: away };

  const sold = selling(world, save, person, action.sell);
  if (sold.refused) return sold;
  const bought = buying(world, save, person, action.buy);
  if (bought.refused) return bought;
  const sum = (got) => got.reduce((n, g) => n + g.sum, 0);
  const total = sum(bought.got) - sum(sold.got);
  const say = (n) => currency.say(world, n);
  if (total !== action.total) {
    return {
      refused:
        'The price has changed. ' +
        (total > 0
          ? `It comes to ${say(total)} now.`
          : total < 0
            ? `You would get ${say(-total)} now.`
            : 'It is an even trade now.'),
      total,
    };
  }

  const { till } = shops.stateOf(world, save, person);
  const settled = settling(world, save, person, till, action);
  if (settled.refused) return { ...settled, total };

  // The player's things with the goods moved, then the coins.
  const list = bought.got.reduce(
    (all, { thing }) => carried.add(world, all, thing),
    sold.list || carried.itemsOf(save)
  );
  const holding = (items) => ({ ...save, character: { ...save.character, items } });
  const things = purse.change(world, holding(list), PLAYER, settled.gave, settled.back);
  const load = carried.loadOf(world, holding(things.value));
  if (load.limit !== null && load.weight > 2 * load.limit) {
    if (load.weight > carried.loadOf(world, save).weight) {
      return {
        refused:
          `You can't carry all that: it would come to ${load.weight} ${load.unit}, and ` +
          `${2 * load.limit} ${load.unit} is the most you can lift.`,
      };
    }
  }
  const shop = shops.deal(world, save, person, {
    out: bought.got.map(({ id, thing }) => ({ id, qty: thing.qty })),
    into: sold.got.map(({ thing }) => thing),
    money: settled.taken,
  });

  const said = (got) =>
    placed.said(
      world,
      got.map(({ thing }) => thing)
    );
  const parts = [
    sold.got.length ? `sell ${said(sold.got)}` : '',
    bought.got.length ? `buy ${said(bought.got)}` : '',
  ].filter(Boolean);
  const { taken } = settled;
  const money =
    taken > 0
      ? `, and pay ${say(taken)}`
      : taken < 0
        ? `, and are paid ${say(-taken)}`
        : ', an even trade';
  const names = (got) =>
    got.map(({ thing }) => ({ name: carried.thingOf(world, thing).name, qty: thing.qty }));
  return {
    mutations: [things, shop],
    line: `You ${parts.join(' and ')}, trading with ${person.name}${money}.`,
    ...(taken
      ? {
          payment: {
            ...(taken > 0
              ? { from: PLAYER, to: person.id, gave: settled.gave, back: settled.back }
              : { from: person.id, to: PLAYER, gave: settled.back, back: settled.gave }),
            amount: Math.abs(taken),
            why: 'trade',
          },
        }
      : {}),
    trade: {
      with: person.id,
      bought: names(bought.got),
      sold: names(sold.got),
      total: taken,
      lines: [
        bought.got.length ? `You bought ${said(bought.got)} from ${person.name}.` : '',
        sold.got.length ? `You sold ${said(sold.got)} to ${person.name}.` : '',
      ].filter(Boolean),
    },
  };
}

/** What NARRATE is told of a deal done, or ''. */
function narrateSection(world, resolution) {
  const { trade } = resolution || {};
  if (!trade || resolution.outcome !== 'success') return '';
  const { name } = (world.characters || {})[trade.with] || { name: 'the trader' };
  return (
    `A DEAL DONE with ${name} (the hard facts say what was bought, sold and paid). Tell it in ` +
    `one short paragraph, with a word or two from ${name} in their own voice. It is SETTLED: the ` +
    'goods and the money have changed hands by the rules. Name no other price, haggle over ' +
    'nothing, hand over nothing more, ask for nothing more, and list no itemChanges and no ' +
    'moneyChanges.'
  );
}

module.exports = { SECONDS, read, viewOf, plan, narrateSection, floatOf };
