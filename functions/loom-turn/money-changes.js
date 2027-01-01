'use strict';

/**
 * The GM and money (planning/currency.md §4.5, CU5, RC2, RC4, RC5; L-763 /
 * #1136): what the prompts say of the player's money, and how the story may
 * move it. Money has this one path: NARRATE's `moneyChanges`,
 *
 *   [{ from?, to?, coins: { [itemId]: n }, by?, reason }]
 *
 *   from, to   'player', a character's id, or someone else's name; `from` left
 *              out for money found, or the id of coins lying in sight; `to`
 *              left out for money spent, or 'ground' for coins put down
 *   coins      the coins, counted, which the server adds up (RC11)
 *   by         why the player's money may be taken (RC4): 'agreed', 'force' or
 *              'law'; 'force' as well when it is the player who steals
 *
 * An `itemChanges` that names a coin becomes one of these, so that nothing is
 * paid twice. COMMIT checks each against the save as it then is:
 *
 *   agreed       (and anything given no other reason) needs the player's action
 *                to have agreed to pay, as INTERPRET marks it (`params.pays`),
 *                and the player to have it all; and not to a trader with goods
 *                handed over the same turn, a sale the rules alone make (L-784;
 *                ./trading.js)
 *   force, law   needs neither, and takes no more than they have
 *   to the player  a gift always arrives, the giver's own coins first; what
 *                is stolen is only what someone really has; what lies in sight
 *                is taken from where it lies, never doubled
 *
 * and once the rules have taken a price this turn (L-762), or moved something,
 * the story can't do it again.
 *
 *   sanitize(value)                 them as the model gave them, well formed
 *   agreed(proposedAction, resolution)  whether the player's action pays
 *   mayPay(world, text)             whether a suggestion's words might
 *   split(world, save, money, items)  coins taken out of the item changes
 *   apply(world, save, changes, options)  checks and applies them to `save`
 *   paidLine(world, payment)        what the player paid, as they are told it
 *   narrateSection / interpretSection  what each prompt is told
 *
 * Pure, but that `apply` changes the save it is given.
 */

const maps = require('../loom-canon/maps');
const items = require('../loom-canon/items');
const currency = require('../loom-canon/currency');
const { carried, placed, purse, moves } = require('../loom-modules/items');
const { applyStateMutations } = require('../loom-models');
const { atHand } = require('./item-changes');
const { sellsByRules } = require('./trading');

const { PLAYER } = purse;
const GROUND = 'ground';
const BY = ['agreed', 'force', 'law'];
const MAX_CHANGES = 6;
const MAX_KINDS = 8;
const MAX_REASON = 200;
const MAX_REF = 200;
// Outcomes in which the player's action never happened.
const UNDONE = ['blocked', 'invalid_target', 'no_op'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const textOf = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max).trim() : '');
const hasMoney = (world) => currency.coinsOf(world).length > 0;

// ── As the model gives them ─────────────────────────────────────────────

// Who a change is from and to, one of them the player: where only one is given,
// or neither, the other is worked out from why it is.
function sides({ from, to, by }) {
  const who = (v) => {
    const text = textOf(v, MAX_REF);
    return ['player', 'you'].includes(items.nameKey(text)) ? PLAYER : text;
  };
  const [giver, taker] = [who(from), who(to)];
  if (giver === PLAYER || taker === PLAYER) return { from: giver, to: taker };
  const paying = giver ? false : taker ? true : Boolean(by);
  return paying ? { from: PLAYER, to: taker } : { from: giver, to: taker || PLAYER };
}

/** NARRATE's `moneyChanges` as given, well formed: at most MAX_CHANGES. */
// (What is refused is recorded as given, and Firestore keeps names like __this__.)
function sanitize(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((c) => isObject(c) && isObject(c.coins))
    .map((c) => ({
      ...Object.fromEntries(Object.entries(sides(c)).filter(([, v]) => v)),
      coins: Object.fromEntries(
        Object.entries(c.coins)
          .map(([coin, n]) => [textOf(coin, MAX_REF), Number(n)])
          .filter(([coin, n]) => coin && !/^__/.test(coin) && Number.isInteger(n) && n > 0)
          .slice(0, MAX_KINDS)
          .map(([coin, n]) => [coin, Math.min(items.MAX_QTY, n)])
      ),
      ...(BY.includes(c.by) ? { by: c.by } : {}),
      reason: textOf(c.reason, MAX_REASON),
    }))
    .filter((c) => Object.keys(c.coins).length > 0)
    .slice(0, MAX_CHANGES);
}

/** Whether the player's action agreed to pay (INTERPRET's mark), and was done. */
function agreed(proposedAction, resolution) {
  return (
    ((proposedAction && proposedAction.params) || {}).pays === true &&
    !UNDONE.includes(resolution && resolution.outcome)
  );
}

const PAYING =
  /\b(pay|pays|buy|purchase|hire|rent|tip|bribe|donate|accept|agree|offer|deal|price|coins?)\b/i;

/** Whether a suggestion might be one that pays, and so is INTERPRET's to read. */
function mayPay(world, text) {
  if (!hasMoney(world)) return false;
  const words = ` ${items.nameKey(String(text || ''))} `;
  return (
    PAYING.test(String(text || '')) ||
    currency
      .coinsOf(world)
      .some(({ name, plural }) =>
        [name, plural].some((n) => words.includes(` ${items.nameKey(n)} `))
      )
  );
}

// "12 silver pennies" as how many, and of what.
function counted(item) {
  const [, n, name] = /^(\d{1,3})\s+(.+)$/.exec(item) || [];
  return n ? { qty: Number(n), name } : { name: item };
}

/**
 * The coins among NARRATE's item changes made into money changes (RC5):
 * `{ money, items }`. One the same way as a money change already there is that
 * change told twice, and is dropped.
 */
function split(world, save, money, itemChanges) {
  if (!hasMoney(world)) return { money: [], items: itemChanges };
  const near = atHand(world, save);
  const kept = [];
  const made = [];
  const toPlayer = (c) => c.to === PLAYER;
  for (const change of itemChanges) {
    const lying = near.find((h) => h.ref === change.item);
    const own = moves.entryIn(carried.itemsOf(save), change.item);
    const entry = lying ? lying.entry : own;
    const { qty, name } = entry ? {} : counted(change.item);
    const coin = entry
      ? currency.isCoin(world, entry.itemId) && { itemId: entry.itemId }
      : currency.named(world, name);
    if (!coin) {
      kept.push(change);
      continue;
    }
    const adding = change.change === 'add';
    if (money.some((c) => toPlayer(c) === adding)) continue;
    const all = entry && (adding ? Boolean(lying) : true) ? entry.qty : 1;
    made.push({
      ...(adding ? { ...(lying ? { from: change.item } : {}), to: PLAYER } : { from: PLAYER }),
      ...(!adding && change.dropped ? { to: GROUND } : {}),
      coins: { [coin.itemId]: change.qty || qty || all },
      reason: change.reason,
    });
  }
  return { money: money.concat(made), items: kept };
}

// ── Applying them ───────────────────────────────────────────────────────

// Who a change names: PLAYER; `{ person }` of the world; `{ name }`, someone it
// doesn't know; or null for nobody.
function whoIs(world, present, text) {
  if (!text) return null;
  if (text === PLAYER) return PLAYER;
  const key = items.nameKey(text);
  const live = Object.values((world && world.characters) || {}).filter((c) => !c.retired);
  const person =
    live.find((c) => c.id === text) ||
    live.find((c) => present.includes(c.id) && items.nameKey(c.name || '') === key);
  if (person) return { person, name: person.name };
  const faction = ((world && world.factions) || {})[text];
  return { name: faction ? faction.name : text };
}

// The coins of a change, by the world's own ids; null when one isn't a coin.
function coinsIn(world, coins) {
  const list = Object.entries(coins).map(([key, qty]) => {
    const coin = currency.named(world, key);
    return coin && { itemId: coin.itemId, qty };
  });
  return list.every(Boolean) ? list : null;
}

const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const nameOf = (who) => (who && who.name) || null;

/**
 * "You paid 3 silver pennies to Edda.", for a payment as the turn records it
 * (L-764); "Edda paid you 3 silver pennies." for one to the player (L-783).
 */
function paidLine(world, { amount, from, to, name }) {
  const people = (world && world.characters) || {};
  if (to === PLAYER && people[from]) {
    return `${cap(people[from].name)} paid you ${currency.say(world, amount)}.`;
  }
  const person = people[to];
  const whom = person ? person.name : name;
  return `You paid ${currency.say(world, amount)}${whom ? ` to ${whom}` : ''}.`;
}

// From the player: a price, a fare, a fine, a robbery.
function take(world, save, change, { to, amount, mark, dealer }) {
  const by = change.by || 'agreed';
  const say = (n) => currency.say(world, n);
  if (by === 'agreed' && !mark) {
    return {
      why: "they haven't agreed to pay",
      line: "You keep your money: you haven't agreed to pay.",
      unpaid: true,
    };
  }
  if (by === 'agreed' && dealer) {
    return {
      why: 'a trader sells by the rules',
      line: `You keep your money: buy from ${dealer.name} by naming what you want, or with Trade.`,
      unpaid: true,
    };
  }
  const has = purse.amountIn(world, save);
  if (by === 'agreed' && has < amount) {
    return {
      why: "they can't pay it",
      line: `You can't pay ${say(amount)}: you ${has ? `are ${say(amount - has)} short` : 'have no money'}.`,
      unpaid: true,
    };
  }
  if (!has) return { why: 'they have no money' };
  const { mutations, payment } = purse.pay(world, save, {
    to: (to && to.person) || null,
    amount: Math.min(amount, has),
    why: change.reason,
  });
  const said = say(payment.amount);
  const name = nameOf(to);
  const line =
    by !== 'force'
      ? paidLine(world, { ...payment, name })
      : name
        ? `${cap(name)} took ${said} from you.`
        : `You lost ${said}.`;
  return { mutations, payment: { ...payment, by }, name, line };
}

// Put down by the player where they stand, or left where they fell (L-778).
function putDown(world, save, change, { coins, mark, fell }) {
  if (!mark && !fell) {
    return { why: "they haven't put it down", line: 'You keep your money.' };
  }
  const mine = purse.purseOf(world, save);
  const has = (id) => mine.reduce((n, e) => n + (e.itemId === id ? e.qty : 0), 0);
  const left = coins
    .map(({ itemId, qty }) => ({ itemId, qty: Math.min(qty, has(itemId)) }))
    .filter(({ qty }) => qty > 0);
  if (!left.length) return { why: "they don't have it" };
  const stands = maps.positionOf(world, save);
  const fellOn = fell && (world.battleMaps || {})[fell.mapId];
  const map = fellOn || stands.map;
  const at = fellOn ? fell.point : map ? [stands.point.x, stands.point.y] : null;
  const mutations = [purse.change(world, save, PLAYER, left, [])];
  // Each left on the save as the one before leaves it.
  let now = save;
  for (const coin of map ? left : []) {
    const [put] = placed.leave(world, now, { map, at }, coin).mutations;
    now = { ...now, mapItems: { ...now.mapItems, [map.id]: put.value } };
    mutations.push(put);
  }
  const said = currency.listed(world, left);
  return {
    mutations,
    payment: {
      from: PLAYER,
      to: null,
      amount: currency.amountOf(world, left),
      gave: left,
      back: [],
      ...(change.reason ? { why: change.reason } : {}),
    },
    name: map ? 'the ground' : null,
    line: fellOn
      ? `You left ${said} where you fell.`
      : map
        ? `You put down ${said}.`
        : `You no longer have ${said}.`,
  };
}

// Coins that lie in sight, taken from where they lie: `stacks` of what is there.
function pickUp(world, save, change, { coins, stacks }) {
  const got = [];
  const mutations = [];
  const now = JSON.parse(JSON.stringify(save));
  for (const { itemId, qty } of coins) {
    let left = qty;
    for (const { holder, entry } of stacks.filter((h) => h.entry.itemId === itemId)) {
      const many = Math.min(left, entry.qty);
      const took = many ? placed.take(world, now, holder, entry.id, many) : null;
      if (!took) continue;
      applyStateMutations(now, took.mutations);
      mutations.push(...took.mutations);
      left -= many;
      got.push({ itemId, qty: many });
    }
  }
  if (!got.length) return { why: 'not there' };
  return {
    mutations: [purse.change(world, save, PLAYER, [], got), ...mutations],
    payment: {
      from: null,
      to: PLAYER,
      amount: currency.amountOf(world, got),
      gave: got,
      back: [],
      ...(change.reason ? { why: change.reason } : {}),
    },
    line: `You picked up ${currency.listed(world, got)}.`,
  };
}

// To the player: a reward, wages, a find, what they stole.
function gain(world, save, change, { from, coins, amount, present }) {
  const stolen = change.by === 'force';
  const person = (from && from.person) || null;
  const name = nameOf(from);
  if (stolen && from && !(person && present.includes(person.id))) {
    return { why: 'nobody here of that name has any' };
  }
  const { mutations, payment } = purse.receive(world, save, {
    from: person,
    amount,
    coins,
    only: stolen && Boolean(person),
    why: change.reason,
  });
  if (!payment) {
    return { why: 'they have no money', line: `${cap(name)} had no money to take.` };
  }
  const said = currency.listed(world, payment.gave);
  return {
    mutations,
    payment: { ...payment, ...(change.by ? { by: change.by } : {}) },
    name,
    line: !name
      ? `You gained ${said}.`
      : stolen
        ? `You took ${said} from ${name}.`
        : `${cap(name)} gave you ${said}.`,
  };
}

function settle(world, save, change, { present, ruled, paid, fell, mark, goods, talkingTo }) {
  if (save.ended) return { why: 'their story has ended' };
  if (paid) return { why: 'it is paid already' };
  const coins = coinsIn(world, change.coins);
  if (!coins) return { why: 'that is no coin of this world' };
  const amount = currency.amountOf(world, coins);
  const onGround = items.nameKey(change.to || '') === GROUND;
  const to = onGround ? null : whoIs(world, present, change.to);
  if (to === PLAYER) {
    if (ruled) return { why: 'the rules moved it already' };
    const listed = /^(item|object|person):/.test(change.from || '');
    const near = listed || !change.from ? atHand(world, save) : [];
    const stacks = near.filter((h) => !listed || h.ref === change.from);
    if (listed && !stacks.length) return { why: 'not in sight' };
    // Found with no word of where: from what lies in sight, if any of it does.
    if (stacks.some(({ entry }) => coins.some((c) => c.itemId === entry.itemId))) {
      return pickUp(world, save, change, { coins, stacks });
    }
    if (listed) return { why: 'not there' };
    const from = whoIs(world, present, change.from);
    if (from === PLAYER) return { why: 'it is theirs already' };
    return gain(world, save, change, { from, coins, amount, present });
  }
  if (whoIs(world, present, change.from) !== PLAYER) return { why: "it isn't the player's" };
  // Paid to a trader, or to nobody named while speaking to one, for goods.
  const payee = to ? to.person : (world.characters || {})[talkingTo];
  const dealer = goods && payee && sellsByRules(world, save, payee) ? payee : null;
  return onGround
    ? putDown(world, save, change, { coins, mark, fell })
    : take(world, save, change, { to, amount, mark, dealer });
}

/**
 * COMMIT's check of the money changes, each applied to `save` (in place) before
 * the next is looked at. `present` is who was there for NARRATE; `ruled` that
 * the rules moved something this turn (L-774), and `paid` that they took a
 * price (L-762), neither to be told into happening twice; `fell` where they
 * fell (L-778); `mark` that the player's action agreed to pay; `goods` that the
 * same turn hands something over, and `talkingTo` whom the player spoke to, for a
 * sale made up for a trader (L-784).
 *
 * Returns `{ payments, refused, lines, unpaid }`: each payment as ./purse.js
 * records it, with `by`, and `name` for someone the world doesn't know; what
 * was refused, and why; the lines the player is told; and whether a price
 * went unpaid, so that what it was for isn't handed over either.
 */
function apply(
  world,
  save,
  changes,
  {
    present = [],
    ruled = false,
    paid = false,
    fell = null,
    mark = false,
    goods = false,
    talkingTo = null,
  } = {}
) {
  const out = { payments: [], refused: [], lines: [], unpaid: false };
  for (const change of changes || []) {
    const options = { present, ruled, paid, fell, mark, goods, talkingTo };
    const done = settle(world, save, change, options);
    if (done.line && !out.lines.includes(done.line)) out.lines.push(done.line);
    if (done.why) {
      out.refused.push({ change, why: done.why });
      if (done.unpaid) out.unpaid = true;
      continue;
    }
    applyStateMutations(save, done.mutations);
    const { from, to } = done.payment;
    out.payments.push({
      ...done.payment,
      // Someone with no id to be recorded by.
      ...(done.name && (from === null || to === null) ? { name: done.name } : {}),
    });
  }
  return out;
}

// ── What the prompts are told ───────────────────────────────────────────

// "gold crown [crown], worth 20 silver pennies; …; copper [copper]".
function coinsLine(world) {
  const coins = currency.coinsOf(world);
  return coins
    .map(({ itemId, name, value }, i) => {
      const next = coins[i + 1];
      return `${name} [${itemId}]` + (next ? `, worth ${value / next.value} ${next.plural}` : '');
    })
    .join('; ');
}

const purseLine = (world, save) => {
  const mine = purse.purseOf(world, save);
  return mine.length ? currency.listed(world, mine) : 'no money';
};

/**
 * What NARRATE is told: the player's money as the turn leaves it, the world's
 * coins, whether they have agreed to pay, and how money moves; for a free look
 * (`looking`), only the first. Nothing in a world with no money.
 */
function narrateSection(world, save, { mark = false, paid = false, looking = false } = {}) {
  if (!hasMoney(world)) return '';
  const has = `MONEY: the player has ${purseLine(world, save)}, once this resolves.`;
  if (looking) return has;
  return (
    has +
    ` This world's coins: ${coinsLine(world)}.\n` +
    'Money changes hands ONLY through "moneyChanges", one for each payment, fine, theft, ' +
    'reward or find in your narration: { "from" and "to": "player", a character\'s id, or the ' +
    'name of anyone else; "coins": { coin id from the brackets: how many }; "by"; "reason": a ' +
    'few words }. Leave "from" out for money found, or give the id of coins lying in sight; ' +
    'leave "to" out for money spent on nobody, or "ground" for coins put down. Name the ' +
    'coins and never a sum: the rules add them up and give change, so list no change. When ' +
    'the player\'s money is taken, "by" is "agreed" (a price they accepted), "force" (they are ' +
    'robbed) or "law" (a fine, or a toll they were told of); when the player steals it is ' +
    '"force", and they get only what the other really has. Never narrate money changing hands ' +
    'without its change, never put coins in itemChanges, and never give more than the story ' +
    'earns. Most turns have none.\n' +
    'WORK DONE IS PAID: when the player tells someone that work they asked for, or offered a ' +
    'reward for, is done, and the story shows it is, they pay it then and there: what they ' +
    'offered, else a fair sum for the work from someone like them. If they pay in some other ' +
    'way, or not at all, they say so and why. Never for work the story does not show done, ' +
    'and never twice.\n' +
    (paid
      ? 'THE PRICE IS PAID already, by the rules: list no moneyChanges this turn.'
      : mark
        ? 'THE PLAYER AGREES TO PAY this turn: take the price they were told, or the amount ' +
          'they offer if it is accepted, and hand over what it buys. If they were never told a ' +
          'price, or it is more than they have, say so and take nothing.'
        : 'THE PLAYER HAS NOT AGREED TO PAY anything this turn. Whoever wants paying names ' +
          'their price, in these coins, and waits for an answer: no "agreed" payment, and ' +
          'nothing that costs money is handed over yet.') +
    ' A suggested action that pays has the verb "pay".'
  );
}

/** What INTERPRET is told: the player's money, and when their action pays. */
function interpretSection(world, save) {
  if (!save || !hasMoney(world)) return '';
  return (
    `THE PLAYER'S MONEY: ${purseLine(world, save)}. The coins here: ${coinsLine(world)}.\n` +
    'PAYING: add params.pays: true when the action hands money over or agrees to: paying, ' +
    'accepting a price or a deal ("I\'ll take it", "agreed"), offering a sum, giving or ' +
    'putting down coins. Asking what something costs, haggling over it, or asking for ' +
    'something without a word of paying is not: leave it out. When paying is all they do, ' +
    'the verb is "pay" and the target is whoever is paid.\n\n'
  );
}

module.exports = {
  MAX_CHANGES,
  GROUND,
  sanitize,
  agreed,
  mayPay,
  split,
  apply,
  paidLine,
  narrateSection,
  interpretSection,
};
