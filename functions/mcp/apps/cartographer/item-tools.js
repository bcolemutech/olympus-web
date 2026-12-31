'use strict';

const { z } = require('zod');
const { FieldValue } = require('firebase-admin/firestore');
const { ToolError } = require('../../registry');
const { normalizeName } = require('../../../loom-turn/interpret');
const items = require('../../../loom-canon/items');
const currency = require('../../../loom-canon/currency');
const business = require('../../../loom-canon/business');
const { systemOf } = require('../../../loom-canon/checks');
const { slotsOf } = require('../../../loom-modules/items/settings');
const placed = require('../../../loom-modules/items/placed');
const { worldId } = require('./schemas');

// A world's catalog of items in the Cartographer connector (planning/
// inventory.md §4.5; L-771 / #1105): add_items, update_item, list_items and
// copy_items, from another world. An item's numbers are checked against the
// world's own system, since a system defines no items (RI2). Items are taken
// away with retire_entity, pictured with studio_assign (target item), and
// what a character can carry, the world's own kinds and a new character's
// gear are update_world's (carry, itemKinds, startingItems), from the
// schemas and `worldFields` here. Coins are set_currency's (L-761,
// ./currency-tools.js): these tools leave their kind and value alone.

const MAX_ADD = 50;
const MAX_COPY = 100;
const MAX_LISTED = 200;

const itemId = z
  .string()
  .regex(items.ID, 'an item id: lowercase letters, digits and dashes, starting with a letter')
  .describe('The item id, from list_items.');
const words = (max) => z.string().trim().max(max);

// Each field of an item, as the tools take it; loom-canon/items.js checks it.
const FIELDS = {
  name: words(items.MAX_NAME).min(1).describe('Its name, unique among the world’s items.'),
  kind: z.string().describe(
    `What it is: ${items
      .softKindsOf(null)
      .map((k) => k.id)
      .join(', ')}, or one of the world’s own kinds ` +
      '(update_world itemKinds). Coins are made with set_currency.'
  ),
  description: words(items.MAX_DESCRIPTION).describe('What it looks like and what it is for.'),
  value: z
    .number()
    .describe('What it is worth, a whole number of the world’s smallest coin (default 0).'),
  weight: z.number().describe('What one weighs, in the world’s unit (default 0).'),
  stackable: z
    .boolean()
    .describe('Whether many are one entry: arrows, rations, rope (default false).'),
  unique: z.boolean().describe('Whether there is only one in the world: never made twice.'),
  slot: z
    .string()
    .describe(
      'Where it is worn or wielded, one of the system’s slots: main-hand, off-hand, body, head, ' +
        'feet, cloak, neck, ring, belt, unless the system has its own. One for a hand fits ' +
        'either hand.'
    ),
  hands: z.number().int().describe('2 for something that takes both hands (default 1).'),
  capacity: z.number().describe('Makes it a container (a bag, a quiver): the weight it holds.'),
  attack: z
    .object({})
    .passthrough()
    .describe(
      'What wielding it strikes with, as a sheet’s attacks are but with no id, name or ammo ' +
        '(they are the item’s): { reach (squares) | range: { normal, long }, attack (the roll to ' +
        'hit, a formula), damage (a formula), type (a damage type), lethal?, ap?, onHit?, ' +
        'area? }. Needs a slot.'
    ),
  ammo: z
    .string()
    .describe('For a weapon that shoots: the id of the stackable item each shot uses up.'),
  modifiers: z
    .record(z.string(), z.union([z.string(), z.number()]))
    .describe(
      'What wearing or wielding it adds, { [target]: number or formula }: defence (whatever the ' +
        'system’s attacks are rolled against), checks, dice (a pool’s), ap, or an attribute, ' +
        'skill, resource (its maximum) or derived value by id: { Armour: 4 }. Needs a slot.'
    ),
  use: z
    .object({})
    .passthrough()
    .describe(
      'What using one up does: { restore: { [resource]: formula }, effect: { condition, ' +
        'duration, save? }, clears: [condition ids], ap }: at least one of the first three.'
    ),
  text: words(items.MAX_TEXT).describe(
    'What a document says; a player reads it once they have it.'
  ),
};
const optional = (shape) =>
  Object.fromEntries(Object.entries(shape).map(([key, field]) => [key, field.optional()]));
const clearable = (shape) =>
  Object.fromEntries(
    Object.entries(shape).map(([key, field]) => [
      key,
      (key === 'name' || key === 'kind' ? field : field.nullable()).optional(),
    ])
  );
const newItem = z.strictObject({
  id: itemId.optional().describe('Its id ("brass-key"), or left out to make it from the name.'),
  ...optional(FIELDS),
  name: FIELDS.name,
  kind: FIELDS.kind,
});

// What update_world takes about items.
const worldShapes = {
  carry: z
    .strictObject({
      unit: z.enum(items.UNITS).optional().describe('What weights are in: lb (the default) or kg.'),
      limit: z
        .union([z.number(), z.string().trim().min(1).max(300)])
        .nullable()
        .optional()
        .describe(
          'The most a character carries with ease: a number, a formula over their sheet ' +
            '("15 * STR"), or null for no limit.'
        ),
    })
    .nullable()
    .optional()
    .describe(
      'What a character can carry (L-770): { unit, limit }; the fields given change. Past the ' +
        'limit, moving costs double; at twice it, nothing more is picked up. null unsets it.'
    ),
  itemKinds: z
    .array(z.strictObject({ id: z.string(), name: words(40).min(1) }))
    .optional()
    .describe(
      'Item kinds of the world’s own beside the built-in ones: [{ id: "relic", name: "Relic" }]. ' +
        'Replaces the list; one an item is of can’t be left out.'
    ),
  startingItems: z
    .array(
      z.strictObject({
        itemId,
        qty: z.number().int().optional().describe('How many (default 1).'),
        slot: z.string().optional().describe('Worn or wielded there from the start.'),
      })
    )
    .optional()
    .describe(
      'What a new character carries: [{ itemId, qty, slot }], the items the world’s own ' +
        '(list_items). Replaces the list; [] for nothing.'
    ),
};

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * update_world's changes about items: what `args` gives, checked against
 * the system the world will play by. Returns `{ fields, warnings }`; with a
 * new system and nothing given, what no longer fits it is a warning.
 */
function worldFields(world, system, args, { newSystem = false } = {}) {
  const fields = {};
  const warnings = [];
  const refuse = (problems, what) => {
    if (problems.length) throw new ToolError(`${what}:\n- ` + problems.join('\n- '));
  };
  if (args.itemKinds !== undefined) {
    refuse(items.validateKinds(args.itemKinds), 'The item kinds won’t do');
    const kept = new Set(items.kindsOf({ itemKinds: args.itemKinds }).map((k) => k.id));
    const lost = items.liveItems(world).filter((i) => !kept.has(i.kind));
    if (lost.length) {
      throw new ToolError(
        'Items are of a kind left out: ' +
          lost.map((i) => `${i.name} (${i.kind})`).join(', ') +
          '. Give them another kind first (update_item).'
      );
    }
    if (!same(args.itemKinds, world.itemKinds || [])) fields.itemKinds = args.itemKinds;
  }
  if (args.carry === null) {
    if (world.carry) fields.carry = FieldValue.delete();
  } else if (args.carry !== undefined) {
    const carry = { unit: 'lb', limit: null, ...(world.carry || {}) };
    for (const key of ['unit', 'limit']) {
      if (args.carry[key] !== undefined) carry[key] = args.carry[key];
    }
    refuse(items.validateCarry(system, carry), 'The carrying limit doesn’t fit the world’s rules');
    if (!world.carry || !same([carry.unit, carry.limit], [world.carry.unit, world.carry.limit])) {
      fields.carry = carry;
    }
  } else if (newSystem && world.carry) {
    const problems = items.validateCarry(system, world.carry);
    if (problems.length) {
      warnings.push(`Its carrying limit doesn’t fit the new system: ${problems.join(' ')}`);
    }
  }
  const starting = (world.rules || {}).startingItems || [];
  if (args.startingItems !== undefined) {
    const list = args.startingItems.map((row) => ({
      itemId: row.itemId,
      qty: row.qty === undefined ? 1 : row.qty,
      ...(row.slot !== undefined ? { slot: row.slot } : {}),
    }));
    refuse(
      items.validateStarting(world, system, list).concat(
        placed.uniqueProblems(
          { ...world, rules: { ...world.rules, startingItems: list } },
          list.map((row) => row.itemId)
        )
      ),
      'The starting gear won’t do'
    );
    if (!same(list, starting)) {
      fields['rules.startingItems'] = list.length ? list : FieldValue.delete();
    }
  } else if (newSystem && starting.length) {
    const problems = items.validateStarting(world, system, starting);
    if (problems.length) {
      warnings.push(`Its starting gear doesn’t fit the new system: ${problems.join(' ')}`);
    }
  }
  if (newSystem) {
    const names = items
      .liveItems(world)
      .filter((item) => items.misfitsOf(world, system, item).length)
      .map((item) => item.name);
    if (names.length) {
      warnings.push(
        `${names.length} item(s) don’t fit the new system and give no numbers until they do ` +
          `(list_items misfits: true): ${names.slice(0, 10).join(', ')}` +
          (names.length > 10 ? ', …' : '') +
          '.'
      );
    }
    warnings.push(...business.newProblems(world, world, systemOf(world), system).slice(0, 10));
  }
  return { fields, warnings };
}

// An item as it is stored: what was given, with the defaults.
function stored(given) {
  const item = { description: '', value: 0, weight: 0, stackable: false };
  for (const [key, value] of Object.entries(given)) {
    if (value !== undefined && value !== null) item[key] = value;
  }
  return item;
}

// Refuses a name another live item of `catalog` has: a lock's key and a typed
// word name things by it.
function nameTaken(catalog, item) {
  const key = items.nameKey(item.name);
  return Object.values(catalog).find(
    (other) => other.id !== item.id && !other.retired && items.nameKey(other.name) === key
  );
}

// An id for a new item from its name, never used in the world.
function idFrom(catalog, name) {
  const slug = normalizeName(name.replace(/['’]/g, ''))
    .replace(/[^a-z0-9-]/g, '')
    .replace(/^[^a-z]+/, '')
    .slice(0, 34)
    .replace(/-+$/, '');
  const base = slug || 'item';
  let id = base;
  for (let n = 2; Object.prototype.hasOwnProperty.call(catalog, id); n += 1) id = `${base}-${n}`;
  return id;
}

const pictureOf = (item) => (item.image ? { imageId: item.image.imageId } : null);

// An item as list_items shows it: a line, or in full.
function row(world, item, { full = false } = {}) {
  const misfits = items.misfitsOf(world, systemOf(world), item);
  const users = items.usersOf(world, item.id);
  // Where it lies, and who carries or sells it (L-773); in a row, how many there are.
  const places = placed.placesOf(world, item.id).filter((p) => p.where !== placed.GEAR);
  const picture = pictureOf(item);
  const { image, retired, text, ...rest } = item;
  void image;
  void retired;
  const shown = full
    ? { ...rest, ...(text !== undefined ? { text } : {}) }
    : {
        id: item.id,
        name: item.name,
        kind: item.kind,
        value: item.value,
        weight: item.weight,
        ...(item.stackable ? { stackable: true } : {}),
        ...(item.unique ? { unique: true } : {}),
        ...(item.slot ? { slot: item.slot } : {}),
        has: ['attack', 'ammo', 'modifiers', 'use', 'text', 'capacity'].filter(
          (key) => item[key] !== undefined
        ),
      };
  return {
    ...shown,
    ...(picture ? { picture } : {}),
    ...(users.ammoOf.length ? { ammoOf: users.ammoOf } : {}),
    ...(users.startingGear ? { startingGear: true } : {}),
    ...(places.length ? { placed: full ? places : places.reduce((n, p) => n + p.qty, 0) } : {}),
    ...(misfits.length ? { misfits } : {}),
  };
}

const COINS_ELSEWHERE = 'Coins, and what they are worth, are set with set_currency.';

/** What get_world says of a world's items. */
function overview(world) {
  const system = systemOf(world);
  const live = items.liveItems(world);
  const misfits = live.filter((item) => items.misfitsOf(world, system, item).length);
  return {
    count: live.length,
    ...(misfits.length ? { misfits: misfits.map((i) => ({ id: i.id, name: i.name })) } : {}),
    carry: world.carry || null,
    ownKinds: world.itemKinds || [],
    startingItems: (world.rules || {}).startingItems || [],
    slots: slotsOf(system).map((s) => s.id),
  };
}

/** Refuses to take an item away while something names it. */
function itemStillNeeded(world, item) {
  if (currency.isCoin(world, item.id)) {
    throw new ToolError(`${item.name} is one of the world’s coins. ${COINS_ELSEWHERE}`);
  }
  const users = items.usersOf(world, item.id);
  if (users.ammoOf.length) {
    throw new ToolError(
      `${item.name} is the ammunition of ${users.ammoOf.map((w) => w.name).join(', ')}. Give them ` +
        'other ammunition first (update_item).'
    );
  }
  if (users.startingGear) {
    throw new ToolError(
      `${item.name} is part of a new character’s gear. Take it out first (update_world startingItems).`
    );
  }
  const places = placed.placesOf(world, item.id).map((p) => p.where);
  if (places.length) {
    const shown = places.slice(0, 5).join('; ') + (places.length > 5 ? '; …' : '');
    throw new ToolError(
      `${item.name} is ${shown}. Take it away there first (set_map_items, set_objects, ` +
        'update_character, place_figures, set_stat_block or set_business).'
    );
  }
}

/** Lets go of a deleted item's picture: its image is no longer in use there. */
function releasePicture(e, item) {
  if (!item.image || !item.image.imageId) return;
  e.update(e.image(item.image.imageId), {
    usedIn: FieldValue.arrayRemove({ worldId: e.world.id, target: 'item', id: item.id }),
  });
}

function itemTools({ writer, worldFor }) {
  const edit = (ctx, args, change) => writer.edit(args.worldId, ctx.uid, change);
  const editNote =
    'Works on drafts and published worlds; a change to a published world reaches games on ' +
    'their next turn.';
  const additive = { readOnlyHint: false, destructiveHint: false, idempotentHint: false };

  return [
    {
      name: 'list_items',
      title: 'List items',
      description:
        'A world’s catalog of items (L-771), by name: each one’s id, name, kind, value, weight, ' +
        'slot and what numbers it has, what uses it (as ammunition, as starting gear), how many of ' +
        'it are placed in the world (in full, where: maps, containers, people), and what ' +
        'of it no longer fits the world’s system (misfits: it gives no numbers until fixed). ' +
        'Give itemIds for those items in full, or filter by kind, by search (in the name and ' +
        `description) or to misfits only. At most ${MAX_LISTED} at a time: pass nextOffset back ` +
        'as offset for more.',
      inputSchema: {
        worldId,
        itemIds: z.array(itemId).min(1).max(MAX_ADD).optional().describe('These items, in full.'),
        kind: z.string().optional().describe('Only items of this kind.'),
        search: words(80).optional().describe('Only items whose name or description has this.'),
        misfits: z.boolean().optional().describe('true: only items that no longer fit the system.'),
        offset: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      handler: async (ctx, args) => {
        const { world } = await worldFor(args.worldId);
        if (args.itemIds) {
          const missing = args.itemIds.filter((id) => !items.itemOf(world, id));
          if (missing.length) {
            throw new ToolError(`No item ${missing.map((id) => `"${id}"`).join(', ')} here.`);
          }
          const rows = args.itemIds.map((id) =>
            row(world, items.itemOf(world, id), { full: true })
          );
          return { worldId: world.id, items: rows, count: rows.length };
        }
        if (args.kind && !items.kindsOf(world).some((k) => k.id === args.kind)) {
          throw new ToolError(
            `No kind "${args.kind}". There are: ${items
              .kindsOf(world)
              .map((k) => k.id)
              .join(', ')}.`
          );
        }
        const wanted = (args.search || '').toLowerCase();
        const found = items
          .liveItems(world)
          .filter((item) => !args.kind || item.kind === args.kind)
          .filter(
            (item) =>
              !wanted || `${item.name}\n${item.description || ''}`.toLowerCase().includes(wanted)
          )
          .map((item) => row(world, item))
          .filter((r) => !args.misfits || r.misfits);
        const offset = args.offset || 0;
        const page = found.slice(offset, offset + MAX_LISTED);
        return {
          worldId: world.id,
          items: page,
          count: found.length,
          ...(offset + page.length < found.length ? { nextOffset: offset + page.length } : {}),
        };
      },
    },
    {
      name: 'add_items',
      title: 'Add items',
      description:
        `Add up to ${MAX_ADD} items to a world’s catalog (L-771): weapons, armour, tools, ` +
        'potions, keys, letters, bags, treasure. A system defines no items, so every number is ' +
        'the world’s own and is checked against its system (get_system shows its damage types, ' +
        'conditions, resources and slots). A bow names its arrows by id (ammo), in the same call ' +
        'or already there. A lock’s key may be an item’s id. All are checked first; if any is ' +
        'refused, nothing is written and each problem is named. Then give a new character their ' +
        'gear with update_world (startingItems), and pictures with studio_assign (target item). ' +
        editNote,
      inputSchema: { worldId, items: z.array(newItem).min(1).max(MAX_ADD) },
      annotations: additive,
      handler: (ctx, args) =>
        edit(ctx, args, (e) => {
          const { world } = e;
          const system = systemOf(world);
          const catalog = { ...(world.items || {}) };
          const problems = [];
          const adding = [];
          // The ids given first, so one made from a name never takes one.
          const given = args.items.map((item) => item.id).filter(Boolean);
          const reserved = Object.fromEntries(given.map((id) => [id, true]));
          args.items.forEach((item, i) => {
            const id = item.id || idFrom({ ...reserved, ...catalog }, item.name);
            const at = `items[${i}] (${item.name})`;
            if (Object.prototype.hasOwnProperty.call(catalog, id)) {
              const other = catalog[id];
              return problems.push(
                `${at}: the id "${id}" is ${other.retired ? 'a retired item’s' : `${other.name}’s`}.`
              );
            }
            catalog[id] = stored({ ...item, id });
            adding.push({ at, item: catalog[id] });
          });
          for (const { at, item } of adding) {
            const other = nameTaken(catalog, item);
            if (other) problems.push(`${at}: ${other.id} already has that name.`);
            if (item.kind === items.COIN) problems.push(`${at}: ${COINS_ELSEWHERE}`);
            const wrong = items.validateItem(system, item, {
              items: catalog,
              kinds: items.kindsOf(world),
            });
            if (wrong.length) problems.push(`${at}: ${wrong.join(' ')}`);
          }
          if (problems.length) {
            throw new ToolError(
              `Nothing was added. For this world’s rules (${system.name}):\n- ` +
                problems.join('\n- ')
            );
          }
          for (const { item } of adding) e.create(e.ref('items', item.id), item);
          return {
            added: adding.map(({ item }) => ({ id: item.id, name: item.name, kind: item.kind })),
            count: adding.length,
          };
        }),
    },
    {
      name: 'update_item',
      title: 'Update item',
      description:
        'Change one of a world’s items (L-771): the fields given are replaced whole, null takes ' +
        'one away (value and weight go back to 0), and the rest stay. Checked against the ' +
        'world’s system, and against what uses it: ammunition stays stackable, and starting gear ' +
        'must still fit where it is worn. ' +
        editNote,
      inputSchema: { worldId, itemId, ...clearable(FIELDS) },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      handler: (ctx, args) => {
        const changes = Object.keys(FIELDS).filter((key) => args[key] !== undefined);
        if (!changes.length) {
          throw new ToolError(
            `Nothing to change: give at least one of ${Object.keys(FIELDS).join(', ')}.`
          );
        }
        return edit(ctx, args, (e) => {
          const { world } = e;
          const system = systemOf(world);
          const before = items.itemOf(world, args.itemId);
          if (!before) throw new ToolError(`No item "${args.itemId}" in this world (list_items).`);
          const next = { ...before };
          for (const key of changes) next[key] = args[key];
          const item = stored(next);
          const after = { ...world, items: { ...world.items, [item.id]: item } };
          const other = nameTaken(after.items, item);
          const problems = other ? [`${other.id} already has that name.`] : [];
          const isCoin = currency.isCoin(world, item.id);
          if ((item.kind === items.COIN) !== isCoin || (isCoin && item.value !== before.value)) {
            problems.push(COINS_ELSEWHERE);
          }
          problems.push(...items.misfitsOf(after, system, item));
          for (const weapon of items.usersOf(world, item.id).ammoOf) {
            if (!item.stackable)
              problems.push(`${weapon.name} uses it up, so it must be stackable.`);
          }
          if (items.usersOf(world, item.id).startingGear) {
            const starting = world.rules.startingItems;
            const were = items.validateStarting(world, system, starting);
            problems.push(
              ...items
                .validateStarting(after, system, starting)
                .filter((problem) => !were.includes(problem))
            );
          }
          // Made unique while there is more than one of it about (L-773).
          if (item.unique && !before.unique) {
            problems.push(...placed.uniqueProblems(after, [item.id]));
          }
          // What a trader sells must still have a price (L-781).
          problems.push(...business.newProblems(world, after, system));
          if (problems.length) {
            throw new ToolError(
              `${before.name} wasn’t changed. For this world’s rules (${system.name}):\n- ` +
                problems.join('\n- ')
            );
          }
          const changed = changes.filter((key) => !same(before[key], item[key]));
          if (changed.length) e.set(e.ref('items', item.id), item);
          return { item: row(after, item, { full: true }), updated: changed };
        });
      },
    },
    {
      name: 'copy_items',
      title: 'Copy items from another world',
      description:
        `Copy up to ${MAX_COPY} items from another world’s catalog into this one (L-771), ` +
        'with their pictures: those named, or all of them. Ammunition a copied weapon uses and ' +
        'the kinds they are of come too. An item whose id or name is already here is left out ' +
        'and listed (skipped). The two worlds may play by different systems: an item that ' +
        'doesn’t fit this one’s comes across all the same, with what doesn’t fit named ' +
        '(misfits), and gives no numbers until update_item puts it right. ' +
        editNote,
      inputSchema: {
        worldId,
        fromWorldId: worldId.describe('The world to copy from.'),
        itemIds: z
          .array(itemId)
          .min(1)
          .max(MAX_COPY)
          .optional()
          .describe('The items to copy, from list_items on that world; all of them when left out.'),
      },
      annotations: additive,
      handler: async (ctx, args) => {
        if (args.fromWorldId === args.worldId) {
          throw new ToolError('That is the same world: copy from another.');
        }
        const { world: source } = await worldFor(args.fromWorldId);
        const wanted = args.itemIds || items.liveItems(source).map((item) => item.id);
        const missing = wanted.filter((id) => !items.itemOf(source, id));
        if (missing.length) {
          throw new ToolError(
            `${source.name} has no item ${missing.map((id) => `"${id}"`).join(', ')}.`
          );
        }
        if (!wanted.length) throw new ToolError(`${source.name} has no items to copy.`);
        const ids = new Set(wanted);
        for (const id of wanted) {
          const { ammo } = items.itemOf(source, id);
          if (ammo && items.itemOf(source, ammo)) ids.add(ammo);
        }
        if (ids.size > MAX_COPY) {
          throw new ToolError(
            `That is ${ids.size} items; at most ${MAX_COPY} a call. Name some with itemIds.`
          );
        }
        return edit(ctx, args, async (e) => {
          const { world } = e;
          const catalog = { ...(world.items || {}) };
          const copied = [];
          const skipped = [];
          for (const id of ids) {
            const { retired, ...item } = items.itemOf(source, id);
            void retired;
            if (Object.prototype.hasOwnProperty.call(catalog, id)) {
              skipped.push({ id, name: item.name, why: 'its id is already here' });
            } else if (nameTaken(catalog, item)) {
              skipped.push({ id, name: item.name, why: 'its name is already here' });
            } else if (item.kind === items.COIN) {
              skipped.push({
                id,
                name: item.name,
                why: 'it is a coin there: use set_currency here',
              });
            } else {
              catalog[id] = item;
              copied.push(item);
            }
          }
          // The kinds of the source's own that came with them.
          const known = new Set(items.kindsOf(world).map((k) => k.id));
          const kinds = (source.itemKinds || []).filter(
            (k) => !known.has(k.id) && copied.some((item) => item.kind === k.id)
          );
          const itemKinds = (world.itemKinds || []).concat(kinds);
          if (kinds.length) {
            const problems = items.validateKinds(itemKinds);
            if (problems.length) throw new ToolError(problems.join(' '));
          }
          // Their pictures, each image now in use here too.
          for (const item of copied) {
            if (!item.image) continue;
            const record = await e.readImage(item.image.imageId);
            if (!record) delete item.image;
          }
          if (kinds.length) e.updateWorld({ itemKinds });
          for (const item of copied) {
            e.create(e.ref('items', item.id), item);
            if (item.image) {
              e.update(e.image(item.image.imageId), {
                usedIn: FieldValue.arrayUnion({ worldId: world.id, target: 'item', id: item.id }),
              });
            }
          }
          const after = { ...world, items: catalog, itemKinds };
          const system = systemOf(world);
          return {
            copied: copied.map((item) => {
              const misfits = items.misfitsOf(after, system, item);
              return { id: item.id, name: item.name, ...(misfits.length ? { misfits } : {}) };
            }),
            count: copied.length,
            ...(skipped.length ? { skipped } : {}),
            ...(kinds.length ? { kinds } : {}),
          };
        });
      },
    },
  ];
}

module.exports = {
  itemTools,
  stored,
  nameTaken,
  idFrom,
  worldShapes,
  worldFields,
  overview,
  itemStillNeeded,
  releasePicture,
};
