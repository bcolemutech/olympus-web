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
 * In words (RB2; L-784) the same deal is made at the same prices: INTERPRET marks
 * what is wanted, by name and how many, and `typed` matches it to what they have
 * and works the total out. What they haven't got, or can't do, is then refused in
 * the story, by the trader; an unclear name is asked about.
 *
 * Haggling (RB3), `{ verb: 'haggle', with }` or in words, is one roll a day with
 * each trader, of the check the system names: what it takes off holds until
 * midnight, on everything they sell.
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
 *   typed(world, save, proposed)      an action INTERPRET read, as a deal or a
 *                                     haggle, or null when it is neither
 *   saysOf(world, save, deal)         a deal in words, for the confirm card
 *   haggling(world, save, id, dice)   { roll, mutations, line, haggle } or
 *                                     { refused }
 *   sellsByRules(world, save, person) whether what someone sells is the rules'
 *   narrateSection(world, resolution) what the GM is told: it is settled
 *   waresSection / interpretSection   what each prompt is told of traders here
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
const { peopleInSight } = require('./seen');
const items = require('../loom-canon/items');
const checks = require('../loom-canon/checks');
const settings = require('../loom-modules/trade/settings');
// ./services.js needs this file: required when used.
const services = () => require('./services');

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
  if (action && action.verb === 'haggle' && isId(action.with)) {
    return { verb: 'haggle', with: action.with };
  }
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

// What a trader asks for one of something they have, before any haggling: their
// own price for it if they set one, else its value by their markup.
function marked(world, person, entry) {
  const row = (person.business.stock || []).find((r) => entry.itemId && r.itemId === entry.itemId);
  return business.priceOf(world, person.business, { ...entry, ...(row || {}) });
}

// And what they ask now, with what haggling took off today.
function asks(world, save, person, entry) {
  return shops.discounted(world, save, person, marked(world, person, entry));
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

// Why someone won't deal now, wherever the player stands, or null.
function closedTo(world, save, person) {
  if (play.fightOf(save)) return NO_FIGHT;
  if (!shops.tradesNow(world, save, person)) return `${cap(person.name)} won't trade with you.`;
  const shut = shops.viewOf(world, save, person).shop;
  return shut.open ? null : `${cap(person.name)} is shut: they open ${shut.opens}.`;
}

/** Why someone is too far off to deal with, or null. */
function farFrom(world, save, person) {
  return customs.reachRefusal(world, save, {
    kind: 'character',
    id: person.id,
    thing: person,
    name: person.name,
  });
}

// And why nothing can be dealt with them from here, or null.
function awayFrom(world, save, person) {
  return closedTo(world, save, person) || farFrom(world, save, person);
}

/**
 * A trader as the page is sent them (../loom-modules/trade/shops.js viewOf);
 * when the player could deal with them now, with the window's own:
 *
 *   stock   [{ id, name, kind, description, qty, weight, price, was?, image?,
 *           slot?, hands?, numbers? }], `price` for one, `was` before haggling
 *   haggle  { check } what is rolled, while they can be haggled with today;
 *           { off } once they have, in percent; left out where nobody haggles
 *   pays    { [entryId]: for one }  what they would give for the player's things,
 *           those they won't buy left out
 *   till    what they have to pay with
 *   purse   what the player has
 *   coins   [{ name, plural, value }] to say amounts in, the largest first
 *
 * all amounts in the smallest coin. Never what a document for sale says. What they
 * do for money (`services`; ./services.js viewOf) is sent wherever they are seen.
 */
function viewOf(world, save, person, { linkOf = () => null } = {}) {
  const seen = shops.viewOf(world, save, person);
  if (!seen.shop) return seen;
  // What they do for money shows wherever they are seen, for their menu (L-785).
  const does = services().viewOf(world, save, person);
  if (does.length) seen.shop.services = does;
  if (awayFrom(world, save, person)) return seen;
  const { stock, till } = shops.stateOf(world, save, person);
  const mine = carried
    .itemsOf(save)
    .map((entry) => [entry.id, pays(world, person, entry)])
    .filter(([, price]) => price > 0);
  const today = shops.haggledOn(world, save, person);
  const { haggle } = settings.settingsOf(systemOf(world));
  return {
    shop: {
      ...seen.shop,
      ...(today
        ? { haggle: { off: Math.round(today.discount * 100) } }
        : haggle
          ? { haggle: { check: checkName(systemOf(world), haggle.check) } }
          : {}),
      stock: stock
        .map((entry) => {
          const item = carried.thingOf(world, entry);
          const numbers = entry.itemId ? gear.linesOf(world, save, item) : [];
          const [price, was] = [asks(world, save, person, entry), marked(world, person, entry)];
          return {
            ...placed.shown(world, entry, { linkOf }),
            price,
            ...(was !== price ? { was } : {}),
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

const sumOf = (got) => got.reduce((n, g) => n + g.sum, 0);

// What is bought, each with its price; or why it can't be.
function buying(world, save, person, rows) {
  const { stock } = shops.stateOf(world, save, person);
  const got = [];
  for (const { item, qty } of rows) {
    const entry = stock.find((e) => e.id === item);
    const price = entry && asks(world, save, person, entry);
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
  const total = sumOf(bought.got) - sumOf(sold.got);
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

// ── In words (RB2; L-784) ───────────────────────────────────────────────

const BUYING = /^(buy|purchase)/;
const SELLING = /^sell/;
const DEALING = /^(trade|barter|deal)/;
const HAGGLING = /^(haggle|bargain)/;
// "I'll take it": something, but not what.
const VAGUE = /^(it|that|this|one|them|those|these|that one|this one|something|anything)$/i;
const textOf = (v) => (typeof v === 'string' ? v.trim().slice(0, 80).trim() : '');

// A name as it may be said: with or without its plural.
function formsOf(name) {
  const key = items
    .nameKey(name)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return new Set([key, key.replace(/s$/, ''), key.replace(/es$/, ''), key.replace(/ies$/, 'y')]);
}

/**
 * Which of `rows` (`{ id, name }`) a name means: `[row]`; several when it could
 * be any of them; none when it is none. An id or the whole name first, then a
 * name with all its words ("bow", the Long Bow), then one whose words are all in
 * it ("a good long bow").
 */
function meant(rows, named) {
  const byId = rows.filter((r) => r.id === named);
  if (byId.length) return byId;
  const said = formsOf(named);
  const same = (r) => [...formsOf(r.name)].some((f) => f && said.has(f));
  const whole = rows.filter(same);
  if (whole.length) return whole;
  const words = (f) => f.split(' ').filter(Boolean);
  const within = (few, many) =>
    [...few].some((a) => [...many].some((b) => a && words(a).every((w) => words(b).includes(w))));
  const longer = rows.filter((r) => within(said, formsOf(r.name)));
  if (longer.length) return longer;
  return rows.filter((r) => within(formsOf(r.name), said));
}

// What is asked for, `[{ item, qty }]`, as the model gave it: `qty` 'all', or 1
// when it is left out.
function wanted(list) {
  return (Array.isArray(list) ? list : [])
    .map((row) => (typeof row === 'string' ? { item: row } : row))
    .filter((row) => row && textOf(row.item))
    .slice(0, MOST)
    .map(({ item, qty }) => ({
      item: textOf(item),
      qty: qty === 'all' ? 'all' : isMany(Number(qty)) ? Number(qty) : 1,
    }));
}

// The deal an action asks for: INTERPRET's mark, or what a plain "buy" names.
function askedFor({ verb, targets = [], params = {} }, person) {
  const mark = params.trade && typeof params.trade === 'object' ? params.trade : {};
  const [buy, sell] = [wanted(mark.buy), wanted(mark.sell)];
  if (buy.length + sell.length || !(BUYING.test(verb) || SELLING.test(verb))) return { buy, sell };
  const named = textOf(params.item)
    ? [params.item]
    : targets.filter((t) => t !== person.id && typeof t === 'string');
  const rows = wanted(named.map((item) => ({ item, qty: params.qty || params.quantity })));
  return BUYING.test(verb) ? { buy: rows, sell: [] } : { buy: [], sell: rows };
}

/** Whether what someone sells changes hands by the rules alone: they would trade. */
const sellsByRules = (world, save, person) => shops.tradesNow(world, save, person);

/** The traders a save can see: on a battle map those in sight, else those where it is. */
function tradersHere(world, save) {
  const { mapId } = save || {};
  const near = mapId
    ? peopleInSight(world, save).map((p) => p.character)
    : Object.values(world.characters || {}).filter(
        (c) => !c.retired && c.business && !farFrom(world, save, c)
      );
  return near.filter((c) => sellsByRules(world, save, c));
}

/** Whether a trader has something by this name on the shelf. */
const stocks = (world, save, person, name) =>
  !('no' in matched(world, save, person, { buy: [{ item: name, qty: 1 }], sell: [] }));

const orList = (names) => names.slice(0, -1).join(', ') + ' or ' + names[names.length - 1];
const theName = (name) => 'the ' + name.replace(/^(a|an|the)\s+/i, '');

// Each thing asked for as what it is, `{ rows }`; or `{ no }`, `{ which }`.
function matched(world, save, person, { buy, sell }) {
  const stock = shops
    .stateOf(world, save, person)
    .stock.filter((e) => asks(world, save, person, e))
    .map((e) => ({ id: e.id, name: carried.thingOf(world, e).name, qty: e.qty }));
  const which = (found) => ({
    which: `Which do you mean: ${orList([...new Set(found.map((r) => theName(r.name)))])}?`,
  });
  const out = { buy: [], sell: [] };
  // The same thing named twice is one row of both.
  const put = (list, key, id, qty) => {
    const had = list.find((r) => r[key] === id);
    if (had) had.qty += qty;
    else list.push({ [key]: id, qty });
  };
  for (const { item, qty } of buy) {
    const found = meant(stock, item);
    if (!found.length) return { no: `${cap(person.name)} has no ${item} to sell.` };
    if (found.length > 1) return which(found);
    put(out.buy, 'item', found[0].id, qty === 'all' ? found[0].qty : qty);
  }
  // Theirs to sell: what is in the pack before what is worn or in hand.
  const mine = carried
    .itemsOf(save)
    .filter((e) => !(e.itemId && currency.isCoin(world, e.itemId)))
    .map((e) => ({ ...e, name: carried.thingOf(world, e).name }))
    .sort((a, b) => Boolean(moves.inSlot(world, a)) - Boolean(moves.inSlot(world, b)));
  for (const { item, qty } of sell) {
    const found = meant(mine, item);
    if (!found.length) return { no: `You have no ${item} to sell.` };
    if (new Set(found.map((r) => items.nameKey(r.name))).size > 1) return which(found);
    let left = qty === 'all' ? Infinity : qty;
    for (const entry of found) {
      const many = Math.min(left, entry.qty);
      if (many) put(out.sell, 'entry', entry.id, many);
      left -= many;
    }
    if (left > 0 && left < Infinity) {
      return { no: `You haven't ${qty} of ${theName(found[0].name)} to sell.` };
    }
  }
  return { rows: out };
}

/**
 * An action INTERPRET read (or a suggestion), as the rules' own when it is a
 * trader's: a deal in full, `{ verb: 'trade', params: { with, buy, sell, total,
 * words: true } }`; one with `no` in place of it, that can't be made, for the
 * trader to say so, or `which`, a question; or `{ verb: 'haggle' }`. Null for
 * anything else, and a trade with someone who keeps no shop is left to the story
 * as paying or asking.
 */
function typed(world, save, proposed) {
  const { verb: said, targets = [], params = {} } = proposed || {};
  const verb = String(said || '').toLowerCase();
  const marked = Boolean(params.trade && typeof params.trade === 'object');
  const dealing = marked || BUYING.test(verb) || SELLING.test(verb) || DEALING.test(verb);
  if (!dealing && !HAGGLING.test(verb)) return null;
  const people = world.characters || {};
  const aimed = targets.map((t) => people[t]).find((c) => c && !c.retired);
  const here = tradersHere(world, save);
  const rest = () => {
    const { trade, with: who, buy, sell, total, pay, words, no, which, ...kept } = params;
    void [trade, who, buy, sell, total, pay, words, no, which];
    return verb === 'trade' || verb === 'haggle' || marked
      ? { ...proposed, verb: params.pays === true ? 'pay' : 'ask', params: kept }
      : null;
  };
  // Aimed at nobody, it is at the trader here who has it, else the nearest.
  const has = (c) => !('no' in matched(world, save, c, askedFor(proposed, c)));
  const person = aimed || here.find(has) || here[0];
  if (!person || !sellsByRules(world, save, person)) {
    // Haggling with anyone else is a check, as it was.
    if (!HAGGLING.test(verb) || marked) return rest();
    const { with: who, words, ...kept } = params;
    void [who, words];
    return { ...proposed, params: kept };
  }
  const as = (more) => ({
    verb: 'trade',
    targets: [person.id],
    params: { with: person.id, words: true, ...more },
  });
  if (HAGGLING.test(verb) && !marked) {
    return { verb: 'haggle', targets: [person.id], params: { with: person.id, words: true } };
  }
  const asked = askedFor(proposed, person);
  // "What do you have?" is talk, whatever it was called.
  if (!asked.buy.length && !asked.sell.length) return rest();
  const closed = closedTo(world, save, person);
  if (closed) return as({ no: closed });
  if (asked.buy.concat(asked.sell).some(({ item }) => VAGUE.test(item))) {
    const way = asked.buy.length ? 'buy from' : 'sell to';
    return as({ which: `What do you want to ${way} ${person.name}? Name it.` });
  }
  const { rows, ...why } = matched(world, save, person, asked);
  if (!rows) return as(why);
  const sold = selling(world, save, person, rows.sell);
  if (sold.refused) return as({ no: sold.refused });
  const bought = buying(world, save, person, rows.buy);
  if (bought.refused) return as({ no: bought.refused });
  return as({ ...rows, total: sumOf(bought.got) - sumOf(sold.got) });
}

/** A deal in words, for the card that asks before it is done: "Buy the Shortbow from Mag for 4 pennies". */
function saysOf(world, save, { with: id, buy, sell, total, pay }) {
  const person = (world.characters || {})[id];
  const { stock } = shops.stateOf(world, save, person);
  const mine = carried.itemsOf(save);
  const list = (rows, from, key) =>
    placed.said(
      world,
      rows.map((r) => ({ ...from.find((e) => e.id === r[key]), qty: r.qty }))
    );
  const comes = pay === undefined ? total : pay;
  const parts = [
    sell.length ? `sell ${list(sell, mine, 'entry')} to ${person.name}` : '',
    buy.length ? `buy ${list(buy, stock, 'item')}${sell.length ? '' : ` from ${person.name}`}` : '',
  ].filter(Boolean);
  const say = (n) => currency.say(world, n);
  const money =
    comes > 0
      ? sell.length
        ? `, and pay ${say(comes)}`
        : ` for ${say(comes)}`
      : comes < 0
        ? buy.length
          ? `, and get ${say(-comes)}`
          : ` for ${say(-comes)}`
        : ', an even trade';
  return cap(parts.join(' and ')) + money;
}

// ── Haggling (RB3; L-784) ───────────────────────────────────────────────

// What a check is called: its skill's or attribute's name.
function checkName(system, check) {
  const sheet = system.sheet || {};
  const list = check.skill ? sheet.skills : sheet.attributes;
  const id = check.skill || check.attribute;
  return ((list || []).find((x) => x.id === id) || { name: id }).name;
}

/**
 * One roll a day with a trader to bring their prices down, by the check the
 * system names: `{ roll, mutations, line, haggle: { off } }`, `off` in percent;
 * or `{ refused }`. It costs nothing and takes no time of its own.
 */
function haggling(world, save, id, dice) {
  const person = (world.characters || {})[id];
  if (!person || person.retired) return { refused: "They aren't here to haggle with." };
  const away = awayFrom(world, save, person);
  if (away) return { refused: away };
  const system = systemOf(world);
  const { haggle } = settings.settingsOf(system);
  const name = cap(person.name);
  if (!haggle) return { refused: `${name}'s prices are what they are.` };
  if (shops.haggledOn(world, save, person)) {
    return { refused: `You have haggled with ${person.name} already today.` };
  }
  const roll = checks.rollCheck(system, {
    check: { ...haggle.check, rung: haggle.dc },
    character: save.character || null,
    dice,
  });
  const discount = haggle.discounts[roll.degree] || 0;
  const off = Math.round(discount * 100);
  return {
    roll,
    mutations: [shops.haggle(world, save, person, discount)],
    line: off
      ? `${name} takes ${off}% off everything they sell you until midnight.`
      : `${name} won't bring the prices down today.`,
    haggle: { off },
  };
}

// ── What the prompts are told ───────────────────────────────────────────

/** What NARRATE is told of a deal done or refused, or of haggling, or ''. */
function narrateSection(world, resolution) {
  const { trade } = resolution || {};
  if (!trade) return '';
  const { name } = (world.characters || {})[trade.with] || { name: 'the trader' };
  if (trade.service) return services().narrateSection(world, trade);
  if (trade.haggle) {
    return (
      `HAGGLED with ${name}: the roll and the hard facts say what came of it. Tell it in one ` +
      `short paragraph, with ${name}'s own words. What comes off their prices is the rules': ` +
      'name no other discount and no price of your own, and nothing is bought or sold yet.'
    );
  }
  if (resolution.outcome !== 'success') {
    return (
      `NO DEAL with ${name}: the hard facts say why. ${name} says so in this narration, out ` +
      'loud, in their own voice, and may point to what they do have, or say when they open. ' +
      'Nothing changes hands: list no itemChanges and no moneyChanges.'
    );
  }
  return (
    `A DEAL DONE with ${name} (the hard facts say what was bought, sold and paid). Tell it in ` +
    `one short paragraph, with a word or two from ${name} in their own voice. It is SETTLED: the ` +
    'goods and the money have changed hands by the rules. Name no other price, haggle over ' +
    'nothing, hand over nothing more, ask for nothing more, and list no itemChanges and no ' +
    'moneyChanges.'
  );
}

// "Shortbow [shortbow], 4 silver pennies (2)", for each thing they have.
function waresOf(world, save, person, { ids = false } = {}) {
  return shops
    .stateOf(world, save, person)
    .stock.map((entry) => ({ entry, price: asks(world, save, person, entry) }))
    .filter(({ price }) => price > 0)
    .map(
      ({ entry, price }) =>
        carried.thingOf(world, entry).name +
        (ids ? ` [${entry.id}]` : '') +
        `, ${currency.say(world, price)}${entry.qty > 1 ? ' each' : ''} (${entry.qty})`
    )
    .join('; ');
}

/**
 * What NARRATE is told of the traders `present`: that what they sell changes
 * hands by the rules alone; and of the one the player deals or speaks with
 * (`asked`, an id), what they have, at what price, what they pay, and their
 * hours, to answer from. `save` is as the turn leaves it. '' with none.
 */
function waresSection(world, save, present, asked = null) {
  const people = (present || [])
    .map((id) => (world.characters || {})[id])
    .filter((c) => c && sellsByRules(world, save, c));
  if (!people.length) return '';
  const names = people.map((c) => `${c.name} (${c.id})`).join(', ');
  const lines = [
    `TRADERS HERE: ${names}. What a trader sells or buys changes hands ONLY by the rules, which ` +
      'say so in the hard facts. Never narrate a sale they do not state: no goods handed over ' +
      'for money, no money taken for goods, in words or in itemChanges and moneyChanges. ' +
      'No room, healing or job they do for money is given for it in the story either. ' +
      'Someone who wants something is told its price and asked whether they will take it. ' +
      'Offer it as a suggested action that names the thing ("buy the …"), with the verb "buy" ' +
      "and the trader's id as its target. Gifts, thanks, rewards, fines and robbery are " +
      'yours to tell as ever.',
  ];
  const person = people.find((c) => c.id === asked);
  if (person) {
    const own = person.business;
    const does = services().linesOf(world, save, person);
    const { till } = shops.stateOf(world, save, person);
    const today = shops.haggledOn(world, save, person);
    const { haggle } = settings.settingsOf(systemOf(world));
    const share =
      own.buyShare === undefined ? settings.settingsOf(systemOf(world)).buyShare : own.buyShare;
    lines.push(
      `WHAT ${person.name} HAS, each with its price and how many (all they have: anything else ` +
        'they do not sell; answer what was asked, never read out the list): ' +
        `${waresOf(world, save, person) || 'no goods'}. ` +
        (does ? `WHAT THEY DO for money, paid by the rules as goods are: ${does}. ` : '') +
        `They buy most things at ${Math.round(share * 100)}% of what they are worth, and have ` +
        `${currency.say(world, till)} to pay with. Open ${shops.hoursIn(business.hoursOf(own))}. ` +
        (today
          ? today.discount
            ? `These prices have the ${Math.round(today.discount * 100)}% haggled off today in them.`
            : 'They have been haggled with today, and came down by nothing.'
          : haggle
            ? 'They can be haggled with once a day, which the rules roll: agree to no lower price.'
            : 'Their prices are fixed.')
    );
  }
  return lines.join('\n');
}

const MOST_TRADERS = 4;

/** What INTERPRET is told: who trades here and in what, and how to mark a deal. */
function interpretSection(world, save) {
  const people = save ? tradersHere(world, save).slice(0, MOST_TRADERS) : [];
  if (!people.length) return '';
  const lines = people.map((c) => {
    const away = awayFrom(world, save, c);
    const does = services().linesOf(world, save, c, { ids: true });
    const has = [waresOf(world, save, c, { ids: true }), does && `SERVICES: ${does}`];
    return `- ${c.name} [${c.id}]` + (away ? '' : `: ${has.filter(Boolean).join('. ')}`);
  });
  return (
    'TRADERS HERE, with what they sell (its id in brackets, its price, how many):\n' +
    lines.join('\n') +
    '\nBUYING AND SELLING: when the player clearly buys from or sells to one of them ("I\'ll ' +
    'take the shortbow", "sell her my arrows", "deal" to a price they were told), use the verb ' +
    '"trade", target the trader, and add params.trade: { "buy": [{ "item": its id or, if it is ' +
    'not listed, its name as they said it, "qty": number }], "sell": [{ "item": the id of one of ' +
    'the player\'s things, "qty": number or "all" }] }, leaving out the side that is empty. For one ' +
    'of their SERVICES ("I\'ll take a room", "heal me, I can pay"), the same verb with ' +
    'params.trade: { "service": its id } and nothing else; sleeping in a room they have is a ' +
    'long rest, not this. The ' +
    "prices are the rules'. Asking what they have, what something costs, or whether they would " +
    'buy something is NOT a deal: use "ask", with no params.trade. Trying to bring a price down ' +
    'is the verb "haggle", targeting the trader, with no check.\n\n'
  );
}

module.exports = {
  SECONDS,
  read,
  viewOf,
  plan,
  typed,
  saysOf,
  haggling,
  farFrom,
  closedTo,
  awayFrom,
  settling,
  tradersHere,
  askedFor,
  meant,
  stocks,
  orList,
  sellsByRules,
  narrateSection,
  waresSection,
  interpretSection,
  floatOf,
};
