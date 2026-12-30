'use strict';

const { z } = require('zod');
const { FieldValue } = require('firebase-admin/firestore');
const { ToolError } = require('../../registry');
const npcTypes = require('../../../loom-canon/npc-types');
const currency = require('../../../loom-canon/currency');
const { systemOf } = require('../../../loom-canon/checks');
const { worldId, typeId, challenge } = require('./schemas');

// NPC types in the Cartographer connector (planning/npc-types.md §4.2; L-751 /
// #1070). set_npc_types renames, hides or changes the built-in types in one
// world, and adds the world's own. Characters take types with add_character
// and update_character, groups of figures with place_figures; get_world lists
// the world's types and laws.

const replacing = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };

const entry = z
  .strictObject({
    label: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .optional()
      .describe('What it is called in this world: "Constable" for a guard.'),
    icon: z.enum(npcTypes.ICONS).optional().describe('The badge on its people’s tokens (L-755).'),
    rules: z
      .string()
      .trim()
      .max(npcTypes.MAX_RULES)
      .optional()
      .describe('How the game master plays its people, in place of the built-in’s rules.'),
    hidden: z
      .boolean()
      .optional()
      .describe('A built-in type not used in this world (a priest in a godless one).'),
    interactions: z
      .array(z.enum(Object.keys(npcTypes.INTERACTIONS)))
      .max(Object.keys(npcTypes.INTERACTIONS).length)
      .optional()
      .describe(
        'What its people offer in the click menu (L-754): rumours, way, work, blessing; in ' +
          'place of the built-in’s.'
      ),
    interactionRules: z
      .partialRecord(
        z.enum(Object.keys(npcTypes.INTERACTIONS)),
        z.string().trim().max(npcTypes.MAX_RULES)
      )
      .optional()
      .describe(
        'The game master’s rule for one of the interactions it offers (L-754), in place of the ' +
          'default: { rumours: "Tells only rumours about the smugglers." }. It must be one the ' +
          'type offers (interactions).'
      ),
    interactionPrices: z
      .partialRecord(z.enum(Object.keys(npcTypes.INTERACTIONS)), z.number())
      .optional()
      .describe(
        'What one of the interactions it offers costs (L-762), paid to the person asked, in the ' +
          'world’s smallest coin: { blessing: 10 }. The world needs its coins first ' +
          '(set_currency). Left out, asking is free.'
      ),
    enforcesLaw: z
      .boolean()
      .optional()
      .describe('Whether its people respond to crimes they see, as a guard’s do (L-753).'),
    challenge: challenge
      .optional()
      .describe(
        'What its people say to a lawbreaker, and the check that answers it: { says, check? }, ' +
          'the check a skill or attribute of the world’s system. Without a check, the game ' +
          'master settles it.'
      ),
    custom: z
      .literal(true)
      .optional()
      .describe('A type of the world’s own, beside the built-ins: it needs a label.'),
  })
  .describe('A type’s settings in this world.');

// A type as the tools show it.
function typeRow(world, type) {
  return {
    id: type.id,
    label: type.label,
    icon: type.icon,
    ...(type.builtIn ? {} : { custom: true }),
    ...(type.hidden ? { hidden: true } : {}),
    interactions: type.interactions,
    ...(Object.keys(type.interactionRules || {}).length
      ? { interactionRules: type.interactionRules }
      : {}),
    ...(Object.keys(type.interactionPrices || {}).length
      ? { interactionPrices: type.interactionPrices }
      : {}),
    ...(type.enforcesLaw ? { enforcesLaw: true } : {}),
    ...(type.challenge ? { challenge: type.challenge } : {}),
    rules: type.rules,
    people: npcTypes.inUse(world, type.id).length,
  };
}

function npcTypeTools({ writer }) {
  if (!writer) return [];
  return [
    {
      name: 'set_npc_types',
      title: 'Set NPC types',
      description:
        'Change a world’s NPC types (L-751): the built-in ones (' +
        npcTypes.BUILT_IN.map((t) => t.id).join(', ') +
        ') renamed, hidden or given other rules, and types of the world’s own added. A type ' +
        'says what its people offer in the click menu (interactions: rumours, way, work, ' +
        'blessing; each answered from the lore its person would know, and its rule changed per ' +
        'type with interactionRules, its price with interactionPrices) and how the game master plays them (rules); one that enforcesLaw makes its ' +
        'people respond to crimes, with its challenge. `set` gives each type’s settings, by ' +
        'id, whole (they replace what the world had for it); a world’s own is marked custom: ' +
        'true and needs a label. `remove` takes a world’s own away (refused while anyone has ' +
        'it) or puts a built-in back as it was. Give characters types with update_character, ' +
        'groups of figures with place_figures. Works on drafts and published worlds.',
      inputSchema: {
        worldId,
        set: z
          .record(typeId, entry)
          .optional()
          .describe('Settings by type id: { innkeeper: { label: "Publican" }, … }.'),
        remove: z
          .array(typeId)
          .max(npcTypes.MAX_WORLD_TYPES)
          .optional()
          .describe('Type ids to take away (a world’s own) or put back (a built-in).'),
      },
      annotations: replacing,
      handler: (ctx, args) =>
        writer.edit(args.worldId, ctx.uid, (e) => {
          const { world } = e;
          const set = args.set || {};
          const remove = args.remove || [];
          if (!Object.keys(set).length && !remove.length) {
            throw new ToolError('Give something to set or remove.');
          }
          const costly = Object.keys(set).filter(
            (id) => Object.keys(set[id].interactionPrices || {}).length
          );
          if (costly.length && !currency.coinsOf(world).length) {
            throw new ToolError(
              `${costly.join(', ')}: this world has no money to pay a price in. set_currency ` +
                'gives it its coins.'
            );
          }
          for (const id of remove) {
            const own = (world.npcTypes || {})[id];
            if (own && own.custom) {
              const people = npcTypes.inUse(world, id);
              if (people.length) {
                throw new ToolError(
                  `"${id}" is still given to ${people.length} (` +
                    people
                      .slice(0, 5)
                      .map((p) => p.name)
                      .join(', ') +
                    (people.length > 5 ? ', …' : '') +
                    '): take it from them first, or hide it.'
                );
              }
            }
          }
          const done = npcTypes.merge(world.npcTypes, set, remove, systemOf(world));
          if (done.problems) throw new ToolError(done.problems.slice(0, 10).join(' '));
          e.updateWorld({
            npcTypes: Object.keys(done.npcTypes).length ? done.npcTypes : FieldValue.delete(),
          });
          const next = { ...world, npcTypes: done.npcTypes };
          const warnings = [];
          for (const id of Object.keys(set)) {
            const type = npcTypes.typeOf(next, id);
            const people = npcTypes.inUse(world, id);
            if (type && type.hidden && people.length) {
              warnings.push(
                (people.length === 1
                  ? 'One person still has'
                  : `${people.length} people still have`) +
                  ` "${id}", hidden now: it gives them nothing until it is shown again.`
              );
            }
          }
          return {
            worldId: args.worldId,
            changed: Object.keys(set),
            removed: remove,
            types: npcTypes.typesOf(next).map((t) => typeRow(world, t)),
            ...(warnings.length ? { warnings } : {}),
          };
        }),
    },
  ];
}

module.exports = { npcTypeTools, typeRow };
