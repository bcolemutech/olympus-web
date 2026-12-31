'use strict';

const { z } = require('zod');
const { FieldValue } = require('firebase-admin/firestore');
const { ToolError } = require('../../registry');
const currency = require('../../../loom-canon/currency');
const items = require('../../../loom-canon/items');
const business = require('../../../loom-canon/business');
const { systemOf } = require('../../../loom-canon/checks');
const { stored, nameTaken, idFrom } = require('./item-tools');
const { worldId } = require('./schemas');

// A world's money in the Cartographer connector (planning/currency.md §4.1;
// L-761 / #1134). set_currency names its coins, each an item of the catalog
// it makes or takes over (RC7), and what a new character starts with; the
// item tools leave a coin's kind and value to it. get_world shows it.

const FORMER = 'treasure'; // what a coin becomes once it is money no longer

const coin = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(currency.MAX_NAME)
    .describe('What an amount calls one, as in a sentence: "silver penny".'),
  plural: z
    .string()
    .trim()
    .min(1)
    .max(currency.MAX_NAME)
    .optional()
    .describe('What it calls several: "silver pennies" (default made from the name).'),
  value: z
    .number()
    .describe(
      'What it is worth in the smallest coin, which is worth 1; a whole multiple of the coin ' +
        'below it.'
    ),
  itemId: z
    .string()
    .regex(items.ID)
    .optional()
    .describe(
      'An item of the world’s to make into this coin (list_items), which stays where it is ' +
        'placed; or the id for a new one. Left out, the coin of that name, else a new item.'
    ),
  weight: z.number().optional().describe('What one weighs (default as it is, or 0).'),
  description: z
    .string()
    .trim()
    .max(items.MAX_DESCRIPTION)
    .optional()
    .describe('What it looks like.'),
});

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** What get_world says of a world's money, or null for a world without. */
function currencyRow(world) {
  if (!world.currency) return null;
  const starting = world.currency.starting || 0;
  return {
    coins: currency.coinsOf(world),
    starting,
    ...(starting ? { startingCoins: currency.say(world, starting) } : {}),
  };
}

// The coins a call asks for: each `{ row, item, isNew }`, `row` the currency's
// and `item` the catalog's as it will be; and what is wrong with asking.
function minted(world, wanted) {
  const before = (world.currency || {}).denominations || [];
  const catalog = { ...(world.items || {}) };
  const taken = new Set();
  const problems = [];
  const made = [];
  const reserved = Object.fromEntries(wanted.filter((c) => c.itemId).map((c) => [c.itemId, true]));
  for (const { name, plural, value, itemId, weight, description } of wanted) {
    const was = before.find((d) =>
      itemId ? d.itemId === itemId : items.nameKey(d.name) === items.nameKey(name)
    );
    const old = items.itemOf(world, itemId || (was && was.itemId));
    const id = old ? old.id : itemId || idFrom({ ...reserved, ...catalog }, name);
    if (taken.has(id)) {
      problems.push(`${name}: ${id} is already another of the coins.`);
      continue;
    }
    if (!old && Object.prototype.hasOwnProperty.call(catalog, id)) {
      problems.push(`${name}: the id "${id}" is a retired item’s.`);
      continue;
    }
    taken.add(id);
    const item = stored({
      ...(old || { id, name: capital(name) }),
      kind: items.COIN,
      value,
      stackable: true,
      ...(weight !== undefined ? { weight } : {}),
      ...(description !== undefined ? { description } : {}),
    });
    catalog[id] = item;
    const kept = was && was.name === name ? was.plural : null;
    made.push({
      row: { itemId: id, name, plural: plural || kept || currency.pluralOf(name) },
      item,
      isNew: !old,
    });
  }
  for (const { item, isNew } of made) {
    const other = isNew && nameTaken(catalog, item);
    if (other) {
      problems.push(
        `${item.name}: an item has that name. To make it this coin, give itemId "${other.id}".`
      );
    }
  }
  return { made, problems };
}

function currencyTools({ writer }) {
  if (!writer) return [];
  return [
    {
      name: 'set_currency',
      title: 'Set currency',
      description:
        'Give a world its money (L-761): its coins, and what a new character starts with. Each ' +
        'coin is an item of the catalog of the kind coin, made here or taken over from one ' +
        'already there (itemId), which keeps its id, its picture and where it is placed. The ' +
        'smallest is worth 1 and each is a whole multiple of the one below, so every price and ' +
        'every item’s value is an amount in the smallest coin. One set of coins to a world: ' +
        'foreign or local money is an ordinary item with a value. `coins` replaces the list ' +
        '(one left out goes back to being treasure); null takes the world’s money away. ' +
        '`starting` is given as the fewest coins to a new character, and once to each game ' +
        'already begun, on its next turn. Give people and chests coins as any item, with ' +
        'carries, set_objects and set_map_items. Works on drafts and published worlds; a change ' +
        'to a published world reaches games on their next turn.',
      inputSchema: {
        worldId,
        coins: z
          .array(coin)
          .min(1)
          .max(currency.MAX_COINS)
          .nullable()
          .optional()
          .describe(
            'The coins: [{ name: "copper", value: 1 }, { name: "silver penny", value: 10 }].'
          ),
        starting: z
          .number()
          .optional()
          .describe('What a new character has, in the smallest coin (0 to begin with).'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      handler: (ctx, args) => {
        if (args.coins === undefined && args.starting === undefined) {
          throw new ToolError('Nothing to change: give coins, starting or both.');
        }
        return writer.edit(args.worldId, ctx.uid, (e) => {
          const { world } = e;
          const before = world.currency || null;
          const old = (before && before.denominations) || [];
          if (args.coins === null && args.starting) {
            throw new ToolError(
              'A world with no money has none to start with: leave out starting.'
            );
          }
          if (args.coins === undefined && !before) {
            throw new ToolError('This world has no currency yet: give its coins.');
          }

          const asked = args.coins === undefined ? null : minted(world, args.coins || []);
          const denominations = asked ? asked.made.map((m) => m.row) : old;
          const starting =
            args.starting === undefined ? (before && before.starting) || 0 : args.starting;
          const changed = {};
          for (const { item } of asked ? asked.made : []) changed[item.id] = item;
          // Money no longer: still worth what it was.
          const former = old
            .filter((d) => !denominations.some((n) => n.itemId === d.itemId))
            .map((d) => items.itemOf(world, d.itemId))
            .filter(Boolean);
          for (const item of former) changed[item.id] = { ...item, kind: FORMER };

          const after = {
            ...world,
            items: { ...world.items, ...changed },
            currency: denominations.length ? { denominations, starting } : null,
          };
          if (denominations.length) {
            const system = systemOf(world);
            const coins = denominations.map((d) => ({
              ...d,
              value: (after.items[d.itemId] || {}).value,
            }));
            const problems = (asked ? asked.problems : []).concat(
              currency.validate(coins, starting),
              ...(asked ? asked.made : []).map(({ item }) =>
                items.misfitsOf(after, system, item).map((problem) => `${item.name}: ${problem}`)
              ),
              // Nobody sells money (L-781).
              business.newProblems(world, after, system)
            );
            if (problems.length) {
              throw new ToolError('The currency won’t do:\n- ' + problems.join('\n- '));
            }
          }

          for (const [id, item] of Object.entries(changed)) {
            const was = (world.items || {})[id];
            if (!was) e.create(e.ref('items', id), item);
            else if (!same(was, item)) e.set(e.ref('items', id), item);
          }
          if (!same(after.currency, before)) {
            e.updateWorld({ currency: after.currency || FieldValue.delete() });
          }
          const traders = business.tradersOf(world);
          return {
            currency: currencyRow(after),
            ...(asked && asked.made.some((m) => m.isNew)
              ? { added: asked.made.filter((m) => m.isNew).map((m) => m.item.id) }
              : {}),
            ...(former.length ? { nowTreasure: former.map(({ id, name }) => ({ id, name })) } : {}),
            ...(!denominations.length && traders.length
              ? {
                  warnings: [
                    `Nobody trades without money: ${traders.length} shop(s) wait for it (` +
                      `${traders.map((t) => t.name).join(', ')}).`,
                  ],
                }
              : {}),
          };
        });
      },
    },
  ];
}

module.exports = { currencyTools, currencyRow };
