'use strict';

/**
 * Paying to sail (planning/businesses.md §4.5; RB5; L-786 / #1154). What a move
 * must pay for is ../loom-modules/trade/passage.js; this takes the money and
 * says so.
 *
 * Nobody is charged who hasn't been told. A move that sails where passage is sold
 * is stopped before anything happens, with what it comes to (`fare: { total,
 * lines }`), which the page shows as a card (./index.js previewTurn). Once agreed
 * to (`params.fare: { total }`, kept on the save with the card and never read from
 * the page) it pays and sets out, all in one turn. Should it have come to more by
 * then, it asks again.
 *
 *   charged(world, save, resolution, agreed)
 *       a move's resolution, with the `legs` it goes by, as it is once paid for:
 *       as it was where nothing is owed; with the payments, their lines first;
 *       or turned down plainly, asking (`fare`) or saying why not
 *   wordsOf(world, save, legs)   what a way's passage comes to, for the map: "30
 *                                silver", or null where it is free
 *   line(world, name, to, paid)  one paid, in words
 *   narrateSection(resolution)   what the GM is told of a passage paid for, or ''
 *
 * Pure.
 */

const clock = require('../loom-canon/clock');
const currency = require('../loom-canon/currency');
const levels = require('../loom-canon/levels');
const { purse } = require('../loom-modules/items');
const { shops, passage } = require('../loom-modules/trade');
const trading = require('./trading');

const { PLAYER } = purse;
const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const nameOf = (world, id) =>
  ((world.locations || {})[id] || levels.placeOf(world, id) || { name: id }).name;
const plainly = (text, more = {}) => ({
  outcome: 'blocked',
  mutations: [],
  constraints: [text],
  plain: true,
  ...more,
});

const line = (world, name, to, paid) =>
  `You pay ${name} ${currency.say(world, paid)} for passage to ${nameOf(world, to)}.`;

// The fares paid one after another, each from what the last left; or why not.
function pay(world, save, fares) {
  const prices = fares.map((fare) => passage.priceOf(world, fare));
  const whole = prices.reduce((a, b) => a + b, 0);
  const short = purse.shortOf(world, save, whole);
  const say = (n) => currency.say(world, n);
  if (short) {
    return {
      refused:
        `${asking(world, fares, prices).join(' ')} You ` +
        (short === whole ? 'have no money.' : `are ${say(short)} short.`),
    };
  }
  let now = { character: save.character, businesses: save.businesses };
  const out = { mutations: [], payments: [], lines: [], total: 0, noChange: false };
  fares.forEach((fare, i) => {
    const seen = { ...passage.whenSailing(fare), ...now };
    const { till } = shops.stateOf(world, seen, fare.person);
    const owed = { total: prices[i] };
    let settled = trading.settling(world, seen, fare.person, till, owed);
    if (settled.offer !== undefined) {
      out.noChange = true;
      settled = trading.settling(world, seen, fare.person, till, { ...owed, pay: settled.offer });
    }
    // Short only now: what there was no change for ate into the next fare.
    if (settled.refused) {
      out.refused = out.refused || settled.refused;
      return;
    }
    const { gave, back, taken } = settled;
    const paid = purse.change(world, seen, PLAYER, gave, back);
    const till2 = shops.deal(world, seen, fare.person, { money: taken });
    now = {
      character: { ...now.character, items: paid.value },
      businesses: {
        ...now.businesses,
        [shops.keyOf(world, seen, fare.person)]: till2.value,
      },
    };
    out.mutations.push(paid, till2);
    out.total += taken;
    out.lines.push(line(world, fare.person.name, fare.to, taken));
    out.payments.push({
      from: PLAYER,
      to: fare.person.id,
      name: fare.person.name,
      gave,
      back,
      amount: taken,
      why: 'passage',
    });
  });
  return out.refused ? { refused: out.refused } : out;
}

// "Passage from Dunmere to Keton with Vell: 30 silver, about 5 hours."
function asking(world, fares, amounts) {
  return fares.map(
    ({ person, from, to, seconds }, i) =>
      `Passage from ${nameOf(world, from)} to ${nameOf(world, to)} with ${person.name}: ` +
      `${currency.say(world, amounts[i])}, ${clock.duration(seconds)}.`
  );
}

function charged(world, save, resolution, agreed = null) {
  const { legs, ...moved } = resolution;
  if (resolution.outcome !== 'success' || !legs) return moved;
  const owed = passage.due(world, save, legs, { agreed: Boolean(agreed) });
  if (owed.refused) return plainly(owed.refused);
  if (!owed.fares.length) return moved;
  const paid = pay(world, save, owed.fares);
  if (paid.refused) return plainly(paid.refused);
  if (!agreed || paid.total > agreed.total) {
    const amounts = paid.payments.map((p) => p.amount);
    const lines = asking(world, owed.fares, amounts);
    if (amounts.length > 1) lines.push(`That is ${currency.say(world, paid.total)} in all.`);
    if (paid.noChange) {
      const who = amounts.length > 1 ? 'They have' : `${cap(paid.payments[0].name)} has`;
      lines.push(`${who} no change for less.`);
    }
    return plainly(lines.join(' '), { fare: { total: paid.total, lines } });
  }
  return {
    ...moved,
    mutations: paid.mutations.concat(moved.mutations),
    constraints: paid.lines.concat(moved.constraints),
    payments: paid.payments,
  };
}

function wordsOf(world, save, legs) {
  const { fares } = passage.due(world, save, legs, { agreed: true });
  if (!fares.length) return null;
  return currency.say(
    world,
    fares.reduce((n, fare) => n + passage.priceOf(world, fare), 0)
  );
}

function narrateSection(resolution) {
  const paid = ((resolution && resolution.payments) || []).filter((p) => p.why === 'passage');
  if (!paid.length || resolution.outcome !== 'success') return '';
  return (
    `PASSAGE PAID FOR, to ${paid.map((p) => p.name).join(' and ')}, as the hard facts say. It is ` +
    'SETTLED: the rules have taken the money. Tell of going aboard in a sentence or two, then the ' +
    'way and the arrival. Name no other price, nobody asks for more, and it goes in no moneyChanges.'
  );
}

module.exports = { charged, wordsOf, line, narrateSection };
