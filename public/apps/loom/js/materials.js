/* global module, window */
(function () {
  'use strict';

  // Materials and the object catalog (planning/maps-from-data.md §3 RD1, RD3,
  // OB1; §4.4, §4.6; L-925 / #729): the built-in set a map's floors, walls,
  // doors and windows are made of, and the common objects a map can hold,
  // each with its art. The set is fixed: a world can't add a material over
  // MCP (RD1), except ground (L-713 / #818; worlds-without-azgaar.md R2): a
  // world can add ground of its own, `world.materials`, each behaving as a
  // built-in one it names (`like`) and drawn with art of its own, else its
  // `like`'s (ownMaterial, checkOwn). A world can give its own art to an
  // object kind, or to a single object (an object's art, else its world's art
  // for its kind, else the catalog's, else a box with a question mark; artFor).
  //
  // The art is in the repo, under public/apps/loom/art/ (the engine draws it
  // from there, with no call on the library; scripts/build-art.js makes it):
  // a material's as a tile, `art` its path under that folder, an object's as
  // a transparent picture in its own shape, `size` its default size in feet
  // ([width, depth]; a square is 5 ft).
  //
  //   MATERIALS      [{ kind, id, name, art, seeThrough?, water?, wild? }]
  //                    kind: ground | line | wall | door | window; a
  //                    see-through wall, door or window lets sight through
  //                    by default (GE3); water takes a depth; ground has
  //                    `wild` (L-361): { speed, danger, impassable? } off
  //                    the road, read through wildOf with a world's own
  //                    materials and its `wilds` overrides (checkWilds)
  //   OBJECT_KINDS   [{ id, name, group, size, art, blocksMove?, blocksSight?,
  //                    decor?, onWall?, height? }]
  //                    movement is blocked and sight isn't unless it says;
  //                    decor (L-945 / #799) only dresses a room: no click
  //                    menu, never noticed or searched, said in "What's here?"
  //                    only when it's alone, and blocking movement only when
  //                    it's over 2.5 ft both ways (and not `blocksMove:
  //                    false`, a flat one's); onWall hangs on a wall;
  //                    height (ft) is a low one's, climbed over (L-758)
  //   FALLBACK_ART   the box with a question mark
  //
  // Art sets (planning/game-art.md §4.3, AR3, AR7, EN1, EN2; L-944 / #798):
  // painted pictures for the materials and objects, a folder under
  // public/apps/loom/art/sets/<set>/ with its manifest.json, registered here
  // (registerSet) by the painter as it loads one and by the server
  // (art-sets.js). The built-in set is `classic`; a world names another at
  // `art.set`. Anything a set lacks falls back to the built-in SVG above.
  //
  //   manifest  { name, title?, description?,
  //               atlases?:   { [id]: { file, width, height } },
  //               materials?: { '<kind>/<id>': entry },
  //               objects?:   { '<kind id>': entry } }
  //   entry     a picture (its `art`, seen from above), and
  //               span      a ground picture's width in tiles (5 ft on a grid)
  //               variants  more pictures of a ground (up to three)
  //               face      a wall's face, standing (L-941)
  //               stand     an object standing, with its `foot`: [x, y], the
  //                         point of the picture (0–1 across and down) where
  //                         its footprint's south edge meets the ground at
  //                         its middle; [0.5, 1] unless it says
  //               iso       an object standing in the isometric view
  //                         (planning/isometric-view.md §4.4, AR1; L-952):
  //                         { facings: [front, back] (pictures, its front
  //                         toward the lower left and its back), foot? (the
  //                         point of each picture where the footprint's
  //                         front corner meets the ground; [0.5, 1] unless
  //                         it says), long? ('x' or 'y': the axis it's
  //                         painted long along, so one long the other way
  //                         is mirrored) }
  //   picture   { file } (under the set's folder) or { atlas, frame: [x, y,
  //             w, h] } (a frame of one of its atlases, in pixels)
  //
  // A set's pictures resolve to { url } or { atlas: url, frame } (picture).
  // A wall with no face shows its top's, darkened; an object with no standing
  // picture is drawn flat from above, as before (standFor; TV5).
  //
  // This file is kept in two places with the same bytes, functions/loom-canon/
  // materials.js and public/apps/loom/js/materials.js (the page loads it as
  // Loom.materials, and map-geometry.js reads its materials from it), and a
  // test fails if they differ: change both.

  var ART_BASE = '/apps/loom/art/';
  var KINDS = ['ground', 'line', 'wall', 'door', 'window'];
  var FALLBACK_ART = 'objects/unknown.svg';
  var DEFAULT_SET = 'classic';
  var SETS = {}; // name → { manifest, base }

  function m(kind, id, name, flags) {
    var out = { kind: kind, id: id, name: name, art: 'materials/' + kind + '-' + id + '.svg' };
    if (flags)
      Object.keys(flags).forEach(function (k) {
        out[k] = flags[k];
      });
    return out;
  }
  var WATER = { water: true };
  var SEE = { seeThrough: true };
  // Crossing the wilds (planning/off-road-travel.md §4.1, TR2, TR4, EV6;
  // L-361 / #835): a ground material's `wild` — its speed off the road (a
  // factor on the pace: plains 1, forest 0.5, mountains 0.3), its danger
  // (0.5 calm to 2 deadly) and whether it can't be crossed at all (deep
  // water, lava). Danger is 1 unless set.
  function w(speed) {
    return { wild: Object.freeze({ speed: speed, danger: 1 }) };
  }
  var IMPASSABLE = { wild: Object.freeze({ speed: 0, danger: 1, impassable: true }) };
  function withWild(flags, wild) {
    var out = {};
    Object.keys(flags).forEach(function (k) {
      out[k] = flags[k];
    });
    out.wild = wild.wild;
    return out;
  }

  var MATERIALS = [
    // Floors and terrain: on a grid or an area map, and (the last dozen,
    // Azgaar's biomes) on a region map.
    m('ground', 'stone', 'Stone', w(1)),
    m('ground', 'flagstone', 'Flagstone', w(1)),
    m('ground', 'cobble', 'Cobblestone', w(1)),
    m('ground', 'marble', 'Marble', w(1)),
    m('ground', 'tile', 'Tile', w(1)),
    m('ground', 'wood', 'Wood planks', w(1)),
    m('ground', 'carpet', 'Carpet', w(1)),
    m('ground', 'dirt', 'Dirt', w(1)),
    m('ground', 'grass', 'Grass', w(1)),
    m('ground', 'sand', 'Sand', w(0.7)),
    m('ground', 'gravel', 'Gravel', w(0.9)),
    m('ground', 'mud', 'Mud', w(0.5)),
    m('ground', 'rock', 'Cave rock', w(0.8)),
    m('ground', 'snow', 'Snow', w(0.5)),
    m('ground', 'ice', 'Ice', w(0.4)),
    m('ground', 'lava', 'Lava', IMPASSABLE),
    m('ground', 'roof', 'Roof', w(1)),
    m('ground', 'metal', 'Metal deck', w(1)),
    m('ground', 'water', 'Water', withWild(WATER, w(0.3))),
    m('ground', 'deep-water', 'Deep water', withWild(WATER, IMPASSABLE)),
    m('ground', 'swamp', 'Swamp', withWild(WATER, w(0.4))),
    m('ground', 'ocean', 'Ocean', withWild(WATER, IMPASSABLE)),
    m('ground', 'lake', 'Lake', withWild(WATER, IMPASSABLE)),
    m('ground', 'marsh', 'Marsh', withWild(WATER, w(0.4))),
    m('ground', 'grassland', 'Grassland', w(1)),
    m('ground', 'farmland', 'Farmland', w(0.9)),
    m('ground', 'forest', 'Forest', w(0.5)),
    m('ground', 'jungle', 'Jungle', w(0.4)),
    m('ground', 'savanna', 'Savanna', w(0.9)),
    m('ground', 'desert', 'Desert', w(0.6)),
    m('ground', 'hills', 'Hills', w(0.6)),
    m('ground', 'mountains', 'Mountains', w(0.3)),
    m('ground', 'tundra', 'Tundra', w(0.6)),
    m('ground', 'taiga', 'Taiga', w(0.5)),
    m('ground', 'glacier', 'Glacier', w(0.2)),
    // Rivers and roads, as lines.
    m('line', 'river', 'River'),
    m('line', 'stream', 'Stream'),
    m('line', 'canal', 'Canal'),
    m('line', 'road', 'Road'),
    m('line', 'track', 'Track'),
    m('line', 'street', 'Street'),
    m('line', 'path', 'Path'),
    // Walls.
    m('wall', 'stone', 'Stone'),
    m('wall', 'brick', 'Brick'),
    m('wall', 'wood', 'Timber'),
    m('wall', 'rock', 'Cave rock'),
    m('wall', 'metal', 'Metal bulkhead'),
    m('wall', 'ice', 'Ice'),
    m('wall', 'hedge', 'Hedge'),
    m('wall', 'palisade', 'Palisade'),
    m('wall', 'glass', 'Glass', SEE),
    m('wall', 'bars', 'Bars', SEE),
    m('wall', 'fence', 'Fence', SEE),
    // Doors.
    m('door', 'wood', 'Wooden door'),
    m('door', 'iron', 'Iron door'),
    m('door', 'stone', 'Stone door'),
    m('door', 'metal', 'Metal hatch'),
    m('door', 'curtain', 'Curtain'),
    m('door', 'glass', 'Glass door', SEE),
    m('door', 'bars', 'Barred door', SEE),
    m('door', 'gate', 'Gate', SEE),
    // Windows.
    m('window', 'glass', 'Glass window', SEE),
    m('window', 'bars', 'Barred window', SEE),
    m('window', 'opening', 'Open window', SEE),
    m('window', 'shutters', 'Shuttered window'),
  ];

  function o(id, name, group, size, flags) {
    var out = { id: id, name: name, group: group, size: size, art: 'objects/' + id + '.svg' };
    if (flags)
      Object.keys(flags).forEach(function (k) {
        out[k] = flags[k];
      });
    return out;
  }
  var WALK = { blocksMove: false };
  var TALL = { blocksSight: true };
  // Decor (planning/game-art.md §4.5, DR1; L-945): it dresses a room. A flat
  // kind (rubble, straw, a puddle, a cobweb) never blocks, whatever its size;
  // the others block only over 2.5 ft both ways (a pile of crates does).
  var DECOR = { decor: true };
  var FLAT = { decor: true, blocksMove: false };
  var HUNG = { decor: true, blocksMove: false, onWall: true };

  var OBJECT_KINDS = [
    o('chest', 'Chest', 'furniture', [3, 2]),
    o('table', 'Table', 'furniture', [5, 3]),
    o('chair', 'Chair', 'furniture', [2, 2]),
    o('bench', 'Bench', 'furniture', [5, 2]),
    o('bed', 'Bed', 'furniture', [3, 6]),
    o('desk', 'Desk', 'furniture', [5, 2.5]),
    o('bookshelf', 'Bookshelf', 'furniture', [5, 2], TALL),
    o('wardrobe', 'Wardrobe', 'furniture', [3, 2], TALL),
    o('rug', 'Rug', 'furniture', [8, 6], WALK),
    o('barrel', 'Barrel', 'containers', [2.5, 2.5]),
    o('crate', 'Crate', 'containers', [3, 3]),
    o('sarcophagus', 'Sarcophagus', 'containers', [3, 7]),
    o('altar', 'Altar', 'sacred', [5, 3]),
    o('statue', 'Statue', 'sacred', [3, 3]),
    o('pillar', 'Pillar', 'sacred', [2, 2], TALL),
    o('fountain', 'Fountain', 'sacred', [6, 6]),
    o('console', 'Console', 'machines', [4, 2]),
    o('lever', 'Lever', 'machines', [1, 1]),
    o('brazier', 'Brazier', 'light and craft', [2, 2]),
    o('cauldron', 'Cauldron', 'light and craft', [3, 3]),
    o('anvil', 'Anvil', 'light and craft', [2, 3]),
    o('campfire', 'Campfire', 'outdoors', [3, 3]),
    o('tree', 'Tree', 'outdoors', [8, 8], TALL),
    o('boulder', 'Boulder', 'outdoors', [5, 5], TALL),
    o('well', 'Well', 'outdoors', [4, 4]),
    o('cart', 'Cart', 'outdoors', [5, 10]),
    o('tent', 'Tent', 'outdoors', [8, 8], TALL),
    // A bush hides what's behind it and is pushed through; a fallen log is
    // climbed round and seen over (L-365).
    o('bush', 'Bush', 'outdoors', [4, 4], { blocksMove: false, blocksSight: true }),
    o('log', 'Fallen log', 'outdoors', [8, 2]),
    o('stairs', 'Stairs', 'ways', [5, 10], WALK),
    o('trapdoor', 'Trapdoor', 'ways', [3, 3], WALK),
    o('rubble', 'Rubble', 'decor', [4, 4], FLAT),
    o('bones', 'Bones', 'decor', [2, 2], DECOR),
    o('candles', 'Candles', 'decor', [1, 1], DECOR),
    o('cobwebs', 'Cobwebs', 'decor', [3, 3], FLAT),
    o('sacks', 'Sacks', 'decor', [2, 2], DECOR),
    o('crate-pile', 'Pile of crates', 'decor', [4, 3], DECOR),
    o('tapestry', 'Tapestry', 'decor', [4, 1], HUNG),
    o('banner', 'Banner', 'decor', [2, 1], HUNG),
    o('plant', 'Plant', 'decor', [2, 2], DECOR),
    o('books', 'Books', 'decor', [1.5, 1], DECOR),
    o('bottles', 'Bottles', 'decor', [1, 1], DECOR),
    o('straw', 'Straw', 'decor', [4, 4], FLAT),
    o('puddle', 'Puddle', 'decor', [3, 3], FLAT),
    o('chains', 'Chains', 'decor', [2, 1], HUNG),
  ];

  function by(list, key) {
    var out = {};
    list.forEach(function (item) {
      out[item[key]] = item;
    });
    return out;
  }
  var OBJECT_BY_ID = by(OBJECT_KINDS, 'id');

  function has(o2, k) {
    return Object.prototype.hasOwnProperty.call(o2, k);
  }

  /** The materials of one kind: ground, line, wall, door or window. */
  function materialsOf(kind) {
    return MATERIALS.filter(function (item) {
      return item.kind === kind;
    });
  }

  // How high the kinds that can be climbed over stand, in feet (L-758; HT2,
  // map-paths.js CLIMB_HEIGHT), for an object with no `height` of its own.
  // The rest have none: too tall (a statue), or nothing to climb over (a
  // fire, a well).
  var LOW_KINDS = {
    chest: 2,
    table: 2.5,
    chair: 3,
    bench: 1.5,
    bed: 2,
    desk: 2.5,
    barrel: 3,
    crate: 3,
    sarcophagus: 3,
    altar: 3.5,
    console: 3.5,
    anvil: 2.5,
    cart: 4,
    log: 2,
    sacks: 2,
    'crate-pile': 4,
  };
  Object.keys(LOW_KINDS).forEach(function (id) {
    OBJECT_BY_ID[id].height = LOW_KINDS[id];
  });

  // ── A world's own ground (L-713) ──────────────────────────────────────

  var OWN_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
  var MAX_OWN = 50;

  function builtIn(kind, id) {
    for (var i = 0; i < MATERIALS.length; i++) {
      if (MATERIALS[i].kind === kind && MATERIALS[i].id === id) return MATERIALS[i];
    }
    return null;
  }

  /** A world's own ground material by id in its `materials` list, or null. */
  function ownMaterial(own, id) {
    if (!Array.isArray(own)) return null;
    for (var i = 0; i < own.length; i++) {
      if (own[i] && own[i].id === id) return own[i];
    }
    return null;
  }

  /**
   * What's wrong with a world's own ground materials (`[{ id, name, like,
   * art? }]`), as sentences (none: []): an id of lower-case letters, digits
   * and - (40 at most) that no built-in ground has and no other of its own
   * has, a name, and a `like` that is a built-in ground material.
   */
  function checkOwn(list) {
    var out = [];
    if (list === undefined || list === null) return out;
    if (!Array.isArray(list)) return ['A world’s materials are a list.'];
    if (list.length > MAX_OWN) out.push('A world has ' + MAX_OWN + ' materials at most.');
    var seen = {};
    list.forEach(function (item, i) {
      var at = 'Material ' + (i + 1);
      if (!item || typeof item !== 'object') {
        out.push(at + ' must be an object.');
        return;
      }
      if (typeof item.id !== 'string' || !OWN_ID.test(item.id)) {
        out.push(at + '’s id is lower-case letters, digits and -, up to 40.');
        return;
      }
      at = 'Material "' + item.id + '"';
      if (builtIn('ground', item.id)) {
        out.push(at + ' clashes with the built-in ground of that id; pick another.');
      }
      if (has(seen, item.id)) out.push(at + ' is listed twice.');
      seen[item.id] = true;
      if (typeof item.name !== 'string' || !item.name.trim() || item.name.length > 60) {
        out.push(at + ' needs a name of up to 60 characters.');
      }
      if (typeof item.like !== 'string' || !builtIn('ground', item.like)) {
        out.push(at + ' behaves like "' + item.like + '", which is no built-in ground material.');
      }
    });
    return out;
  }

  /**
   * A material by kind and id, or null. With a world's own `materials`, its
   * ground too: the entry of the built-in material it is like (its flags and
   * art), under its own id, name and `own: true`.
   */
  function materialOf(kind, id, own) {
    var found = builtIn(kind, id);
    if (found) return found;
    var mine = kind === 'ground' ? ownMaterial(own, id) : null;
    var like = mine && builtIn('ground', mine.like);
    if (!like) return null;
    var out = {};
    Object.keys(like).forEach(function (k) {
      out[k] = like[k];
    });
    out.id = mine.id;
    out.name = mine.name || mine.id;
    out.like = like.id;
    out.own = true;
    return out;
  }

  // ── Crossing the wilds (L-361) ───────────────────────────────────────

  var WILD_SPEED_MAX = 2;
  var DANGER_MIN = 0.5;
  var DANGER_MAX = 2;
  var DEFAULT_WILD = Object.freeze({ speed: 1, danger: 1 });

  /**
   * How a ground material is crossed off the road (planning/off-road-
   * travel.md §4.1): `{ speed, danger, impassable? }`. A world's override
   * (`wilds.materials[id]`, set with set_wilds) wins key by key; a world's
   * own material takes its override, else its `like`'s override, else its
   * `like`'s defaults. An unknown material, or none, crosses as open ground
   * (speed 1, danger 1). An impassable one has speed 0.
   */
  function wildOf(id, own, wilds) {
    var overrides = wilds && typeof wilds === 'object' && wilds.materials;
    overrides = overrides && typeof overrides === 'object' ? overrides : {};
    var found = builtIn('ground', id);
    var mine = found ? null : ownMaterial(own, id);
    var base = found || (mine && builtIn('ground', mine.like));
    var out = { speed: DEFAULT_WILD.speed, danger: DEFAULT_WILD.danger };
    var layers = [base && base.wild];
    if (mine && has(overrides, mine.like)) layers.push(overrides[mine.like]);
    if (typeof id === 'string' && has(overrides, id)) layers.push(overrides[id]);
    layers.forEach(function (layer) {
      if (!layer || typeof layer !== 'object') return;
      if (typeof layer.speed === 'number' && layer.speed > 0) out.speed = layer.speed;
      if (typeof layer.danger === 'number') out.danger = layer.danger;
      if (typeof layer.impassable === 'boolean') out.impassable = layer.impassable;
    });
    if (out.impassable) out.speed = 0;
    else delete out.impassable;
    return out;
  }

  /**
   * What's wrong with a world's `wilds.materials` (`{ [id]: { speed?,
   * danger?, impassable? } }`), as sentences (none: []): each id a built-in
   * ground material or one of the world's own (`own`), a speed above 0 and
   * at most 2, a danger from 0.5 to 2, impassable true or false.
   */
  function checkWilds(materials, own) {
    var out = [];
    if (materials === undefined || materials === null) return out;
    if (typeof materials !== 'object' || Array.isArray(materials)) {
      return ['A world’s wild materials are an object by material id.'];
    }
    Object.keys(materials).forEach(function (id) {
      var at = 'Material "' + id + '"';
      if (!builtIn('ground', id) && !ownMaterial(own, id)) {
        out.push(at + ' is no ground material, built-in or the world’s own.');
        return;
      }
      var entry = materials[id];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        out.push(at + ' must be an object.');
        return;
      }
      Object.keys(entry).forEach(function (k) {
        if (k !== 'speed' && k !== 'danger' && k !== 'impassable') {
          out.push(at + ' has "' + k + '": only speed, danger and impassable.');
        }
      });
      if (
        entry.speed !== undefined &&
        !(typeof entry.speed === 'number' && entry.speed > 0 && entry.speed <= WILD_SPEED_MAX)
      ) {
        out.push(at + '’s speed is above 0 and at most ' + WILD_SPEED_MAX + '.');
      }
      if (
        entry.danger !== undefined &&
        !(
          typeof entry.danger === 'number' &&
          entry.danger >= DANGER_MIN &&
          entry.danger <= DANGER_MAX
        )
      ) {
        out.push(at + '’s danger is from ' + DANGER_MIN + ' to ' + DANGER_MAX + '.');
      }
      if (entry.impassable !== undefined && typeof entry.impassable !== 'boolean') {
        out.push(at + '’s impassable is true or false.');
      }
    });
    return out;
  }

  /** A catalog object kind by id, or null. */
  function objectKind(id) {
    return typeof id === 'string' && has(OBJECT_BY_ID, id) ? OBJECT_BY_ID[id] : null;
  }

  /** Where a catalog art file is served from. */
  function artUrl(file) {
    return ART_BASE + file;
  }

  /** Every built-in art file, once: materials', objects' and the fallback (the SVG every set falls back to). */
  function artFiles() {
    var files = [];
    MATERIALS.forEach(function (item) {
      files.push(item.art);
    });
    OBJECT_KINDS.forEach(function (item) {
      files.push(item.art);
    });
    files.push(FALLBACK_ART);
    return files.filter(function (file, i) {
      return files.indexOf(file) === i;
    });
  }

  // ── Art sets (L-944) ──────────────────────────────────────────────────

  function isPicture(p) {
    return Boolean(
      p &&
      ((typeof p.file === 'string' && p.file) ||
        (typeof p.atlas === 'string' && Array.isArray(p.frame) && p.frame.length === 4))
    );
  }

  function isFoot(foot) {
    return (
      Array.isArray(foot) &&
      foot.length === 2 &&
      foot.every(function (v) {
        return typeof v === 'number' && v >= 0 && v <= 1;
      })
    );
  }

  /**
   * What's wrong with a manifest, as sentences (none: []): its name, its
   * atlases, and each entry's pictures, span, variants, face and stand.
   */
  function checkManifest(manifest) {
    var out = [];
    var mf = manifest || {};
    if (typeof mf.name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(mf.name)) {
      out.push('Its name is lower-case letters, digits and -, up to 40.');
    }
    var atlases = mf.atlases || {};
    Object.keys(atlases).forEach(function (id) {
      var a = atlases[id] || {};
      if (typeof a.file !== 'string' || !(a.width > 0) || !(a.height > 0)) {
        out.push('Atlas "' + id + '" needs its file, width and height.');
      }
    });
    var picture = function (where, p) {
      if (!isPicture(p)) {
        out.push(where + ' is a picture: { file } or { atlas, frame: [x, y, w, h] }.');
        return;
      }
      if (p.atlas) {
        var a = atlases[p.atlas];
        var f = p.frame;
        if (!a) out.push(where + ' names atlas "' + p.atlas + '", which it doesn’t have.');
        else if (
          f.some(function (v) {
            return typeof v !== 'number' || v < 0;
          }) ||
          !(f[2] > 0 && f[3] > 0) ||
          f[0] + f[2] > a.width ||
          f[1] + f[3] > a.height
        ) {
          out.push(where + '’s frame lies outside atlas "' + p.atlas + '".');
        }
      }
    };
    var entries = function (key, known) {
      var list = mf[key] || {};
      Object.keys(list).forEach(function (id) {
        var e = list[id] || {};
        var where = key + ' "' + id + '"';
        if (!known(id)) out.push(where + ' is no built-in ' + key.slice(0, -1) + '.');
        if (e.file || e.atlas) picture(where, e);
        if (e.span !== undefined && !(e.span > 0)) out.push(where + '’s span is a number over 0.');
        if (e.variants !== undefined) {
          if (!Array.isArray(e.variants) || e.variants.length > 3) {
            out.push(where + '’s variants are a list of up to three pictures.');
          } else {
            e.variants.forEach(function (v, i) {
              picture(where + ' variant ' + (i + 1), v);
            });
          }
        }
        if (e.face !== undefined) picture(where + '’s face', e.face);
        if (e.iso !== undefined) {
          var iso = e.iso || {};
          if (!Array.isArray(iso.facings) || iso.facings.length !== 2) {
            out.push(where + '’s iso is { facings: [front, back] }.');
          } else {
            picture(where + '’s isometric front', iso.facings[0]);
            picture(where + '’s isometric back', iso.facings[1]);
          }
          if (iso.foot !== undefined && !isFoot(iso.foot)) {
            out.push(where + '’s isometric foot is [x, y], each 0–1.');
          }
          if (iso.long !== undefined && iso.long !== 'x' && iso.long !== 'y') {
            out.push(where + '’s isometric long is "x" or "y".');
          }
        }
        if (e.stand !== undefined) {
          picture(where + '’s standing picture', e.stand);
          var foot = e.stand && e.stand.foot;
          if (foot !== undefined && !isFoot(foot)) {
            out.push(where + '’s foot is [x, y], each 0–1.');
          }
        }
      });
    };
    entries('materials', function (id) {
      var parts = id.split('/');
      return parts.length === 2 && Boolean(materialOf(parts[0], parts[1]));
    });
    entries('objects', function (id) {
      return Boolean(objectKind(id));
    });
    return out;
  }

  /**
   * Registers a set from its manifest, its pictures served from `base` (its
   * folder's url; ART_BASE + 'sets/<name>/' unless given). Returns its
   * problems (checkManifest); a set with any isn't registered.
   */
  function registerSet(manifest, base) {
    var problems = checkManifest(manifest);
    if (problems.length) return problems;
    SETS[manifest.name] = {
      manifest: manifest,
      base: base || ART_BASE + 'sets/' + manifest.name + '/',
    };
    return [];
  }

  /** A registered set's manifest, or null. */
  function setOf(name) {
    return typeof name === 'string' && has(SETS, name) ? SETS[name].manifest : null;
  }

  /** The registered sets' names. */
  function setNames() {
    return Object.keys(SETS);
  }

  // A set's picture where it's served: { url } or { atlas: url, frame }.
  function resolve(set, p) {
    if (!isPicture(p)) return null;
    if (p.file) return { url: set.base + p.file };
    var a = (set.manifest.atlases || {})[p.atlas];
    return a ? { atlas: set.base + a.file, frame: p.frame.slice() } : null;
  }

  function entryOf(setName, group, id) {
    var set = typeof setName === 'string' && has(SETS, setName) ? SETS[setName] : null;
    var list = set && set.manifest[group];
    var e = list && has(list, id) ? list[id] : null;
    return e ? { set: set, entry: e } : null;
  }

  /**
   * Whether a world's own art is drawn on a grid map (L-955, AR3): only art
   * made for the isometric view (`view` iso; a material's may be floor too),
   * the set's picture standing in for any other.
   */
  function gridArt(art, floorToo) {
    return Boolean(
      art && (art.imageId || art.link) && (art.view === 'iso' || (floorToo && art.view === 'floor'))
    );
  }

  /**
   * A material's art in a set (L-944): { from: 'set' | 'catalog' | 'world',
   * picture ({ url } or { atlas, frame }), span, variants: [picture], face?:
   * picture }. What the set lacks is the built-in SVG's: its picture, a span
   * of 1, no variants, no face. A world's own ground (`own`, L-713) is drawn
   * with its art (`from: 'world'`), else its `like`'s.
   */
  function materialArt(kind, id, setName, own, grid) {
    var mine = kind === 'ground' ? ownMaterial(own, id) : null;
    if (mine) {
      // A world's own ground: its art (a link), else its `like`'s (L-713); on a
      // grid only art made for it, an isometric or floor picture (L-955).
      if (mine.art && mine.art.link && (!grid || gridArt(mine.art, true))) {
        return { from: 'world', picture: { url: mine.art.link }, span: 1, variants: [] };
      }
      return materialArt('ground', mine.like, setName, null, grid);
    }
    var m = materialOf(kind, id);
    var found = entryOf(setName, 'materials', kind + '/' + id);
    var e = found && found.entry;
    var own = e && isPicture(e) ? resolve(found.set, e) : null;
    var out = {
      from: own ? 'set' : 'catalog',
      picture: own || (m ? { url: artUrl(m.art) } : null),
      span: own && e.span > 0 ? e.span : 1,
      variants: [],
    };
    if (own && Array.isArray(e.variants)) {
      out.variants = e.variants
        .map(function (v) {
          return resolve(found.set, v);
        })
        .filter(Boolean);
    }
    var face = e && e.face ? resolve(found.set, e.face) : null;
    if (face) out.face = face;
    return out;
  }

  /**
   * The art an object is drawn with (RD3, OB1): its own (`object.art`, a
   * library image reference), else its world's art for its kind
   * (`worldKinds[kind].art`), else its set's (L-944), else the catalog's,
   * else a box with a question mark. { from: 'object' | 'world' | 'set' |
   * 'catalog' | 'unknown', ref?, file?, url?, picture? }: a library image has
   * `ref` (its `link` serves it), a set's its `picture`, the others a `file`
   * in the repo's art and its `url`.
   */
  function artFor(object, worldKinds, setName) {
    var item = object || {};
    if (item.art && item.art.imageId) return { from: 'object', ref: item.art };
    var own = worldKinds && has(worldKinds, item.kind) ? worldKinds[item.kind] : null;
    if (own && own.art && own.art.imageId) return { from: 'world', ref: own.art };
    var found = entryOf(setName, 'objects', item.kind);
    var picture = found && isPicture(found.entry) ? resolve(found.set, found.entry) : null;
    if (picture) return { from: 'set', picture: picture };
    var kind = objectKind(item.kind);
    if (kind) return { from: 'catalog', file: kind.art, url: artUrl(kind.art) };
    return { from: 'unknown', file: FALLBACK_ART, url: artUrl(FALLBACK_ART) };
  }

  /**
   * The picture an object stands as in the three-quarter view (TV5; L-941),
   * { picture, foot: [x, y] }, or null when it is drawn flat from above: its
   * set's standing picture (L-944), unless the object or its world gives it
   * art of its own (a library image, drawn as it is, flat).
   */
  function standFor(object, worldKinds, setName, grid) {
    var item = object || {};
    // On a grid (L-955) a world's own art not made for it is ignored.
    if (!grid && item.art && (item.art.imageId || item.art.link)) return null;
    var own = worldKinds && has(worldKinds, item.kind) ? worldKinds[item.kind] : null;
    if (!grid && own && own.art && (own.art.imageId || own.art.link)) return null;
    var found = entryOf(setName, 'objects', item.kind);
    var stand = found && found.entry.stand;
    var picture = stand ? resolve(found.set, stand) : null;
    if (!picture) return null;
    var foot = Array.isArray(stand.foot) ? stand.foot.slice() : [0.5, 1];
    return { picture: picture, foot: foot };
  }

  /**
   * The pictures an object stands as in the isometric view (planning/
   * isometric-view.md §4.2, §4.4, IS3, AR1; L-952): { facings: [front, back]
   * (pictures), foot: [x, y], long ('x', 'y' or null) } from its own art made
   * for the isometric view (L-955), else its set's `iso`, else null (it then
   * stands as its three-quarter picture, standFor(…, true)). Art of its own
   * made for another view is ignored on a grid.
   */
  function isoFor(object, worldKinds, setName) {
    var item = object || {};
    var own = worldKinds && has(worldKinds, item.kind) ? worldKinds[item.kind] : null;
    // Its own art, if it was made for the isometric view (L-955): one picture,
    // standing on the front corner of its footprint, the same on every side.
    var mine = gridArt(item.art) ? item.art : own && gridArt(own.art) ? own.art : null;
    if (mine) {
      var size = Array.isArray(item.size)
        ? item.size
        : typeof item.size === 'number'
          ? [item.size, item.size]
          : sizeFor(item.kind, worldKinds) || [5, 5];
      var span = size[0] + size[1] || 1;
      var picture = { url: mine.link };
      return { facings: [picture, picture], foot: [size[0] / span, 1], long: null, own: true };
    }
    var found = entryOf(setName, 'objects', item.kind);
    var iso = found && found.entry.iso;
    if (!iso || !Array.isArray(iso.facings)) return null;
    var facings = iso.facings.map(function (p) {
      return resolve(found.set, p);
    });
    if (!facings[0]) return null;
    return {
      facings: [facings[0], facings[1] || facings[0]],
      foot: Array.isArray(iso.foot) ? iso.foot.slice() : [0.5, 1],
      long: iso.long === 'x' || iso.long === 'y' ? iso.long : null,
    };
  }

  /**
   * An object kind's default size in feet, [width, depth]: the world's own
   * (`worldKinds[kind].size`), else the catalog's, else null.
   */
  function sizeFor(kindId, worldKinds) {
    var own = worldKinds && has(worldKinds, kindId) ? worldKinds[kindId] : null;
    if (own && Array.isArray(own.size) && own.size.length === 2) return own.size.slice();
    var kind = objectKind(kindId);
    return kind ? kind.size.slice() : null;
  }

  /**
   * Whether an object is decor (L-945): its own `decor` says so, else its
   * kind's. Decor has no click menu, is never noticed or searched, and is said
   * in "What's here?" only when it's alone.
   */
  function isDecor(item) {
    if (!item) return false;
    if (typeof item.decor === 'boolean') return item.decor;
    var kind = objectKind(item.kind);
    return Boolean(kind && kind.decor);
  }

  var api = {
    ART_BASE: ART_BASE,
    DEFAULT_SET: DEFAULT_SET,
    KINDS: KINDS,
    FALLBACK_ART: FALLBACK_ART,
    MATERIALS: MATERIALS,
    OBJECT_KINDS: OBJECT_KINDS,
    materialsOf: materialsOf,
    materialOf: materialOf,
    ownMaterial: ownMaterial,
    checkOwn: checkOwn,
    MAX_OWN: MAX_OWN,
    wildOf: wildOf,
    checkWilds: checkWilds,
    WILD_SPEED_MAX: WILD_SPEED_MAX,
    DANGER_MIN: DANGER_MIN,
    DANGER_MAX: DANGER_MAX,
    objectKind: objectKind,
    isDecor: isDecor,
    artUrl: artUrl,
    artFiles: artFiles,
    artFor: artFor,
    standFor: standFor,
    isoFor: isoFor,
    gridArt: gridArt,
    checkManifest: checkManifest,
    registerSet: registerSet,
    setOf: setOf,
    setNames: setNames,
    materialArt: materialArt,
    sizeFor: sizeFor,
  };

  if (typeof window !== 'undefined') {
    window.Loom = window.Loom || {};
    window.Loom.materials = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
