'use strict';

const { z } = require('zod');
const { FieldValue } = require('firebase-admin/firestore');
const { ToolError } = require('../../registry');
const custom = require('../../../loom-canon/custom-actions');
const mapDoors = require('../../../loom-canon/doors');
const { worldId, entityId, customAction } = require('./schemas');

// Custom actions in the Cartographer connector (planning/click-actions.md
// §4.4, CK4; L-743 / #942). set_actions adds, changes or removes the actions
// of a character, a place in town, a settlement or point of interest, or a
// battle map's feature: "Pull the lever", "Bribe the guard", each with a rule
// for the game master, shown in the thing's click menu in play. (An object's
// own actions are set with set_objects.) The reads, get_character, get_town,
// get_location and get_battle_map, show what a thing carries.

const replacing = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };

// The collection a kind of thing is stored in, and how to say it.
const HOMES = {
  character: { collection: 'characters', word: 'character', from: 'get_world' },
  place: { collection: 'places', word: 'place in town', from: 'get_town' },
  location: { collection: 'locations', word: 'location', from: 'find_locations' },
};

function actionTools({ writer }) {
  if (!writer) return [];
  return [
    {
      name: 'set_actions',
      title: 'Set custom actions',
      description:
        'Give a character, a place or a battle map’s feature things to do besides the usual ' +
        '(L-743): each an entry in its click menu in the Loom, with a rule for the game ' +
        'master. target is character (id from get_world), place (a place in town, from ' +
        'get_town), location (a settlement or point of interest, from find_locations) or ' +
        'feature (id from get_battle_map, with mapId). An action is { id, label, category?, ' +
        'rule, requires?, ap?, price?, crime? }: `label` what the menu says ("Pull the lever"), `rule` what ' +
        'happens, written for the game master (players never see it), `requires` what the ' +
        'player must have for it to be offered ({ item } carried, or { door: { map, id, ' +
        'state } }), `ap` its own cost on a battle map, `price` what it costs in money ' +
        '({ amount, to? }, in the smallest coin; L-762), `crime` the law doing it breaks ' +
        '({ law, kind? }: a theft by a click, which guards in sight challenge; L-756). `set` ' +
        'adds an action or replaces the ' +
        'one with its id, whole; `remove` takes them away by id; at most ' +
        `${custom.MAX_ACTIONS} on a thing. Reach is the rules’: a feature needs the player ` +
        'beside it; a character within 6 squares and in sight (or, off a battle map, where ' +
        'they are); a place the player standing at it. They count toward the world’s ' +
        'grade: features with actions on a battle map, and something to do at a point of ' +
        'interest or a place in town. Works on drafts and published worlds.',
      inputSchema: {
        worldId,
        target: z.enum(custom.TARGETS).describe('What the actions are on.'),
        id: z
          .string()
          .regex(/^[A-Za-z0-9_-]{1,80}$/)
          .describe('The character’s, place’s, location’s or feature’s id.'),
        mapId: entityId('battle map', 'list_battle_maps')
          .optional()
          .describe('For a feature: the battle map it is on.'),
        set: z
          .array(customAction)
          .max(custom.MAX_ACTIONS)
          .optional()
          .describe('The actions to add, or to replace by id (whole).'),
        remove: z
          .array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/))
          .max(custom.MAX_ACTIONS)
          .optional()
          .describe('Ids of actions to take away.'),
      },
      annotations: replacing,
      handler: (ctx, args) =>
        writer.edit(args.worldId, ctx.uid, (e) => {
          const { world } = e;
          if (!(args.set || []).length && !(args.remove || []).length) {
            throw new ToolError('Give something to set or remove.');
          }
          const found = holder(world, args);
          const done = custom.merge(found.thing.actions, { set: args.set, remove: args.remove });
          if (done.problems) throw new ToolError(done.problems.slice(0, 10).join(' '));
          // A price needs money to pay it in, and someone there to be paid.
          const unpayable = (args.set || []).flatMap((action) =>
            custom.priceProblems(world, action, { person: found.kind === 'character' })
          );
          if (unpayable.length) throw new ToolError(unpayable.slice(0, 10).join(' '));
          // A door it needs must be one the world has.
          for (const action of done.actions) {
            const needs = custom.requirementOf(action);
            if (!needs || !needs.door) continue;
            const map = (world.battleMaps || {})[needs.door.map];
            if (!map || map.retired || !mapDoors.doorOf(map, needs.door.id)) {
              throw new ToolError(
                `Action "${action.id}" requires the door "${needs.door.id}" on "${needs.door.map}", ` +
                  'which isn’t there. get_geometry shows a map’s doors.'
              );
            }
          }
          if (found.kind === 'feature') {
            const features = (found.map.features || []).map((f) => {
              if (f.id !== found.thing.id) return f;
              const { actions, ...rest } = f;
              void actions;
              return done.actions.length ? { ...rest, actions: done.actions } : rest;
            });
            e.update(e.ref('battleMaps', found.map.id), { features });
          } else {
            e.update(e.ref(found.collection, found.thing.id), {
              actions: done.actions.length ? done.actions : FieldValue.delete(),
            });
          }
          return {
            worldId: args.worldId,
            target: args.target,
            id: found.thing.id,
            name: found.thing.name,
            ...(found.map ? { mapId: found.map.id } : {}),
            actions: done.actions,
            added: done.added,
            changed: done.changed,
            removed: done.removed,
          };
        }),
    },
  ];
}

// The thing an edit is on: { kind, thing, collection, map? }, or a ToolError.
function holder(world, args) {
  if (args.target === 'feature') {
    if (!args.mapId) throw new ToolError('A feature needs its mapId: the battle map it is on.');
    const map = (world.battleMaps || {})[args.mapId];
    if (!map || map.retired) {
      throw new ToolError(`"${args.mapId}" is no battle map. list_battle_maps shows them.`);
    }
    const thing = (map.features || []).find((f) => f.id === args.id);
    if (!thing) {
      throw new ToolError(
        `"${args.mapId}" has no feature "${args.id}". get_battle_map shows its features; ` +
          'set_features adds one.'
      );
    }
    return { kind: 'feature', thing, map, collection: 'battleMaps' };
  }
  if (args.mapId) throw new ToolError('mapId is for a feature only.');
  const home = HOMES[args.target];
  const thing = (world[home.collection] || {})[args.id];
  if (!thing || thing.retired) {
    throw new ToolError(`There is no ${home.word} "${args.id}". ${home.from} shows them.`);
  }
  return { kind: args.target, thing, collection: home.collection };
}

module.exports = { actionTools };
