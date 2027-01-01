'use strict';

const { z } = require('zod');
const { FieldValue } = require('firebase-admin/firestore');
const { ToolError } = require('../../registry');
const business = require('../../../loom-canon/business');
const currency = require('../../../loom-canon/currency');
const items = require('../../../loom-canon/items');
const placed = require('../../../loom-modules/items/placed');
const trade = require('../../../loom-modules/trade/settings');
const { systemOf } = require('../../../loom-canon/checks');
const { worldId } = require('./schemas');

// Traders in the Cartographer connector (planning/businesses.md §4.2; L-781 /
// #1149). set_business gives a character, or a group of figures, a shop,
// changes it or takes it away, filled in from the kind of place they are at
// when asked. loom-canon/business.js holds the rules; get_character and
// get_battle_map show one as `businessView` here does, and list_work what is
// missing.

const amount = z.number();

const stockRow = z.strictObject({
  itemId: z.string().regex(items.ID).describe('One of the world’s items (list_items).'),
  qty: z.number().describe('How many they have when fully stocked, 1 to 999.'),
  price: amount
    .optional()
    .describe('What one costs, in the smallest coin; its value times markup when left out.'),
  restock: z
    .enum(business.RESTOCKS)
    .nullable()
    .optional()
    .describe(
      'How often it is back at that number, on game time; null, never. Left out, daily for ' +
        'consumables, never for a unique item, weekly for the rest.'
    ),
});

const service = z.strictObject({
  id: z.string().describe('Its id: lowercase letters, digits and dashes ("room").'),
  kind: z
    .enum(business.SERVICE_KINDS)
    .describe(
      'room (a bed for the night), healing (use), job (rule) or passage (to), by sea to another ' +
        'port.'
    ),
  label: z.string().trim().describe('What the menu says: "A room for the night".'),
  price: amount.describe('What it costs, in the smallest coin.'),
  use: z
    .strictObject({
      restore: z.record(z.string(), z.union([z.number(), z.string()])).optional(),
      clears: z.array(z.string()).optional(),
    })
    .optional()
    .describe(
      'For healing, what it does, as a consumable’s use: { restore?: { health: "2d4 + 2" }, ' +
        'clears?: [conditionId] }.'
    ),
  rule: z
    .string()
    .trim()
    .optional()
    .describe('For a job, what is done, for the game master; nothing changes in the rules.'),
  to: z
    .string()
    .optional()
    .describe(
      'For passage, the location it sails to: one the sea routes reach from where they are.'
    ),
});

// Each field of a business, as the tool takes it; loom-canon/business.js checks it.
const FIELDS = {
  kind: z
    .enum(Object.keys(business.KINDS))
    .optional()
    .describe(
      'What kind of shop: market, tavern, smithy, temple, or shop for any other. It sets the ' +
        'hours when none are given.'
    ),
  name: z
    .string()
    .trim()
    .nullable()
    .optional()
    .describe('What the shop is called: "Tobin’s chandlery".'),
  stock: z
    .array(stockRow)
    .max(business.MAX_STOCK)
    .nullable()
    .optional()
    .describe('What they sell: the whole list.'),
  markup: z
    .number()
    .nullable()
    .optional()
    .describe('What they ask, as a multiple of an item’s value (1 when left out).'),
  buyShare: z
    .number()
    .nullable()
    .optional()
    .describe('What they pay for a thing, as a share of its value (the system’s when left out).'),
  till: amount
    .nullable()
    .optional()
    .describe('The money they have to buy with, in the smallest coin.'),
  services: z
    .array(service)
    .max(business.MAX_SERVICES)
    .nullable()
    .optional()
    .describe('What they do for money: the whole list.'),
  hours: z
    .union([z.strictObject({ open: z.number(), close: z.number() }), z.literal(business.DAWN_DUSK)])
    .nullable()
    .optional()
    .describe(
      'When they are open: { open: 8, close: 18 } in whole hours, past midnight when it closes ' +
        'before it opens ({ open: 10, close: 2 }), or "dawn-dusk". Its kind’s when left out.'
    ),
};

/** What of a trader's shop shows in the tools: prices, hours and what no longer fits worked out. */
function businessView(world, { business: own }, holder) {
  if (!own) return {};
  const system = systemOf(world);
  const settings = trade.settingsOf(system);
  const misfits = business.validate(world, system, own, holder);
  const said = (price) => ({ price, costs: currency.say(world, price) });
  return {
    business: {
      kind: own.kind,
      ...(own.name ? { name: own.name } : {}),
      stock: (own.stock || []).map((row) => ({
        itemId: row.itemId,
        name: ((world.items || {})[row.itemId] || {}).name || null,
        qty: row.qty,
        ...said(business.priceOf(world, own, row)),
        ...(row.price !== undefined ? { ownPrice: true } : {}),
        restock: row.restock,
      })),
      markup: own.markup === undefined ? 1 : own.markup,
      buyShare: own.buyShare === undefined ? (settings || {}).buyShare : own.buyShare,
      till: own.till,
      services: (own.services || []).map((s) => ({ ...s, ...said(s.price) })),
      hours: business.hoursOf(own),
      ...(own.hours ? {} : { hoursFrom: 'kind' }),
      ...(misfits.length ? { misfits } : {}),
    },
  };
}

// Who the shop is for: `{ name, business, holder, after, write }`, or a ToolError.
// `after` is the world with a business on them; `write` queues it, null to take it away.
function trader(e, args) {
  const { world } = e;
  if (args.target === 'character') {
    const character = (world.characters || {})[args.id];
    if (!character || character.retired) {
      throw new ToolError(`There is no character "${args.id}". get_world shows them.`);
    }
    return {
      name: character.name,
      business: character.business,
      holder: { character },
      side: character.side,
      after: (next) => ({
        ...world,
        characters: { ...world.characters, [character.id]: { ...character, business: next } },
      }),
      write: (next) =>
        e.update(e.ref('characters', character.id), { business: next || FieldValue.delete() }),
    };
  }
  const [mapId, groupId] = args.id.split('/');
  const map = (world.battleMaps || {})[mapId];
  if (!map || map.retired) {
    throw new ToolError(
      `"${mapId}" is no battle map (list_battle_maps). Figures are "<mapId>/<groupId>".`
    );
  }
  const group = (map.figures || []).find((g) => g.id === groupId);
  if (!group) {
    throw new ToolError(
      `${map.name} has no group of figures "${groupId}". get_battle_map shows them; ` +
        'place_figures adds one.'
    );
  }
  const figures = (next) =>
    map.figures.map((g) => {
      if (g !== group) return g;
      const { business: was, ...rest } = g;
      void was;
      return next ? { ...rest, business: next } : rest;
    });
  return {
    name: group.name,
    business: group.business,
    holder: { map, group },
    side: group.side || 'hostile',
    after: (next) => ({
      ...world,
      battleMaps: { ...world.battleMaps, [map.id]: { ...map, figures: figures(next) } },
    }),
    write: (next) => e.update(e.ref('battleMaps', map.id), { figures: figures(next) }),
  };
}

function businessTools({ writer }) {
  if (!writer) return [];
  return [
    {
      name: 'set_business',
      title: 'Set a trader’s shop',
      description:
        'Give someone a shop, change it, or take it away (L-781). A shop belongs to the person ' +
        'who trades: any character, or a group of placed figures (a stallholder with no name), ' +
        'each of whom has one like it. It has a kind, a stock of the world’s items with how ' +
        'often each is back, a markup, a till, services (a room, healing, a small job, passage ' +
        'by sea) and hours. Fields given replace what it had, whole; null takes one away; the ' +
        'rest stay. fromDefaults fills it in afresh from the kind of place they are at, else ' +
        'from their type, or from the kind given, with items of the world’s catalog, and ' +
        'answers with what it chose, to be looked over: a second call with the stock puts it ' +
        'right. Every price is in the world’s smallest coin, so the world needs its coins ' +
        'first (set_currency). They buy anything at a share of its value while the till can ' +
        'pay. get_character and get_battle_map show it; list_work names the places that want a ' +
        'trader and the traders with nothing to sell. Players buy and sell by Trade in the ' +
        'person’s menu or in words, and haggle once a day where the system has it ' +
        '(modules.trade.haggle). In a settlement where someone sells a room, a long rest needs ' +
        'a bed (modules.trade.bedInTown). From a port where someone sells passage to a place, ' +
        'sailing there is paid for, by every way of asking; where nobody does it is free, so ' +
        'sell each port a ship calls at, and the way back too. Works on drafts and published ' +
        'worlds.',
      inputSchema: {
        worldId,
        target: z
          .enum(['character', 'figure'])
          .describe('Who trades: a character, or a group of figures on a battle map.'),
        id: z
          .string()
          .regex(/^[A-Za-z0-9_/-]{1,170}$/)
          .describe(
            'The character’s id, or for figures "<mapId>/<groupId>" (the battle map and the ' +
              'group’s id from place_figures).'
          ),
        fromDefaults: z
          .boolean()
          .optional()
          .describe('Fill it in from the kind of place, in place of what it had.'),
        ...FIELDS,
        remove: z.boolean().optional().describe('true takes the shop away.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      handler: (ctx, args) => {
        const given = Object.keys(FIELDS).filter((key) => args[key] !== undefined);
        if (args.remove && (args.fromDefaults || given.length)) {
          throw new ToolError('remove takes the whole shop away: give nothing else with it.');
        }
        if (!args.remove && !args.fromDefaults && !given.length) {
          throw new ToolError(
            `Nothing to set: give fromDefaults, remove, or any of ${Object.keys(FIELDS).join(', ')}.`
          );
        }
        return writer.edit(args.worldId, ctx.uid, (e) => {
          const { world } = e;
          const system = systemOf(world);
          const who = trader(e, args);
          const about = { target: args.target, id: args.id, name: who.name };
          if (args.remove) {
            if (who.business) who.write(null);
            return { ...about, business: null };
          }
          let from = who.business;
          let chose = null;
          // A world where nobody trades says so, before any choosing.
          if (args.fromDefaults && business.isOn(world)) {
            const filled = business.defaults(world, system, who.holder, args.kind);
            if (!filled) {
              throw new ToolError(
                `Neither where ${who.name} is nor their type says what they would sell: give ` +
                  `the kind (${Object.keys(business.KINDS).join(', ')}).`
              );
            }
            from = filled.business;
            chose = filled.chose;
          }
          if (!from && !args.kind && business.isOn(world)) {
            throw new ToolError(
              `${who.name} has no shop yet: give its kind ` +
                `(${Object.keys(business.KINDS).join(', ')}), or fromDefaults.`
            );
          }
          const next = business.merge(world, from, args);
          const problems = business.validate(world, system, next, who.holder);
          const after = who.after(next);
          if (!problems.length) {
            problems.push(
              ...placed.uniqueProblems(
                after,
                next.stock.map((row) => row.itemId)
              )
            );
          }
          if (problems.length) {
            throw new ToolError(`${who.name}’s shop won’t do:\n- ` + problems.join('\n- '));
          }
          if (JSON.stringify(next) !== JSON.stringify(who.business)) who.write(next);
          const warnings = business.warningsOf(world, system, next);
          if (who.side === 'hostile') {
            warnings.push(
              `${who.name} is hostile, and nobody trades with those they fight: give them ` +
                'another side.'
            );
          }
          if (who.holder.map && who.holder.map.generic) {
            warnings.push(
              `${who.holder.map.name} is a generic map: the shop is at every place that uses it, ` +
                'each with its own stock.'
            );
          }
          return {
            ...about,
            ...businessView(world, { business: next }, who.holder),
            ...(chose ? { chose } : {}),
            ...(warnings.length ? { warnings } : {}),
          };
        });
      },
    },
  ];
}

module.exports = { businessTools, businessView };
