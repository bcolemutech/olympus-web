'use strict';

/**
 * What library images can be assigned to, and what a world holds for one
 * (planning/the-image-studio.md §4.4; L-704 / #540). No dependencies, so the
 * scripts (with their own firebase-admin) can load it too (L-705).
 *
 *   map        the world map           world.map.image      kind worldMap
 *   cover      its cover image         world.cover          kind cover
 *   town       a settlement's town     location.town.image  kind town
 *   battleMap  a battle map's art      battleMap.image      kind battleMap
 *   objectKind a kind's art in a world world.objectKinds[id].art   kind object
 *   object     one object's art         its entry in the map's geometry (L-925);
 *                                       id is "<mapId>/<objectId>"  kind object
 *   material   a world's own ground's  its entry in world.materials (L-713);
 *              art                      id is the material's own  kind other
 *   character  a character's token     character.token      kind token or portrait
 *   statBlock  a stat block's token    statBlock.token      kind token or portrait
 *   figure     a group of figures'     its group in the battle map's figures;
 *              token                   id is "<mapId>/<groupId>" (L-931)
 *   playerToken a portrait offered to   world.tokens.player, a list; id is the
 *              players for their own   image's own id (L-933)
 *              token                   kind token or portrait
 *   item       an item's picture       item.image, in the world's catalog
 *                                       (L-771)          kind item
 *
 * A battle map's art is a floor painting (L-955), its floors under what stands
 * from its data, or artwork (L-961, AW1), a whole top-down painting shown flat:
 * its target takes a `floor` or `top-down` image, and marks one not marked
 * `top-down` (`views`, `mark`). An object's, an object kind's or a material's art shows on a grid only
 * when it is `iso` (a material's: or `floor`); it is allowed otherwise, for the
 * town and region maps that draw it, with a warning.
 *
 * A token keeps its crop beside the reference (../loom-canon/tokens.js).
 */

const TARGETS = Object.freeze({
  map: { kind: 'worldMap', label: 'world map' },
  cover: { kind: 'cover', label: 'cover image' },
  town: { kind: 'town', label: 'town art' },
  // A grid's painting is a floor painting (L-955, AR2, C4): its floors only;
  // or artwork (L-961, AW1): the whole map from above, shown flat.
  battleMap: {
    kind: 'battleMap',
    views: ['floor', 'top-down'],
    mark: 'top-down',
    label: 'battle-map art',
  },
  objectKind: { kind: 'object', label: 'object art' },
  object: { kind: 'object', label: 'object art' },
  material: { kind: 'other', label: 'terrain art' },
  character: { kind: 'token', kinds: ['token', 'portrait'], label: 'a token', token: true },
  statBlock: { kind: 'token', kinds: ['token', 'portrait'], label: 'a token', token: true },
  figure: { kind: 'token', kinds: ['token', 'portrait'], label: 'a token', token: true },
  // An item of the world's catalog (L-771; ../loom-canon/items.js): its icon.
  item: { kind: 'item', label: 'an item’s picture' },
  playerToken: {
    kind: 'portrait',
    kinds: ['token', 'portrait'],
    label: 'a player portrait',
    token: true,
    list: true,
  },
});

/**
 * What a world holds for a library image: its link, its current size, and
 * the view it was made for (L-955), which a grid map's painter reads: only
 * art made for the isometric view stands on a grid.
 */
function refOf(record) {
  const version = record.versions.find((v) => v.n === record.current);
  return {
    imageId: record.id,
    link: record.link,
    width: version.width,
    height: version.height,
    format: version.format,
    ...(record.view ? { view: record.view } : {}),
  };
}

module.exports = { TARGETS, refOf };
