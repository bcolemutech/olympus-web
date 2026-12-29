(function () {
  'use strict';

  // The battle level of the map engine (planning/the-map-first-loom.md §4.3;
  // L-724 / #595): the battle map the player stands on, from loomGetMap's
  // `battleMap` (planning/the-loom-layered-worlds.md §9). Drawn from its
  // geometry by the painter (L-924), isometric (L-951), over a floor
  // painting if it has one (L-955); or, when its own art is a whole top-down
  // painting (L-961, AW1), flat, as that painting, with its doors marked by
  // their state for this save; entries, exits and features; what lies there
  // to pick up (L-773), as gold diamonds, once its square is seen; the people in
  // sight (L-642) and you, as tokens (A6).
  //
  // - The fog (L-634, A3): from loomGetMap's `fog` (L-633), squares never
  //   seen are dark, those seen before but out of sight now dimmed, those in
  //   sight clear, with feathered edges and a faint grain. The dimming lies
  //   under the grid and the layers, so the layout remembered still reads;
  //   the dark covers everything. Only what the server sent is drawn.
  // - The turn (L-615): this turn's reach is lit; a selected square shows
  //   the path a move would take (map-paths.js, the server's own planner and
  //   move: in feet, through gaps as wide as the character, 1 AP per 5 ft
  //   rounded up once; L-922), solid for this turn and dashed after, and a
  //   kept plan is dashed. After a move the token walks its path (K3; a
  //   click skips ahead, reduced motion jumps). Reach and paths cover only
  //   squares seen (L-635).
  // - Hazards (L-815; EF9): the squares of each in sight, tinted, edged and
  //   named. Walking into one stops the walk there; its save is the turn's
  //   roll card.
  // - Every click opens the engine's menu (I2), built from the click
  //   actions' registry (actions.js; L-741): on a square, Move (step there,
  //   go to someone or a feature, go out by an exit; beyond this turn the
  //   rest is kept as the plan) and What's here? (#672: the GM describes it,
  //   free); on a door, Open, Close or Try it from beside it; on an object
  //   its actions; on someone Talk and Attack; on yourself the tactics. A
  //   double-click does the first action instead (CK1), out of reach walking
  //   to the nearest square it can be done from; never an attack.
  //
  // The map is drawn in map coordinates (CELL units a square, PAD around
  // the grid) in a container the camera moves, so panning only moves it; it
  // is rebuilt when what it shows or the zoom changes. Strokes, tokens and
  // labels keep their size on screen at every zoom.

  var Loom = window.Loom;
  var state = Loom.state;
  var M = Loom.mapMath;
  var MP = Loom.mapPaths;
  var engine = Loom.engine;
  var CELL = 40;
  var PAD = 60; // room for the labels of squares at the edge
  // Room above the grid (L-941, TV4): PAD, or more for walls standing on its
  // top edge to rise into; set with the map.
  var TOP = PAD;
  var RISE_PX = 0; // how far up the screen the tallest wall rises
  // The isometric view (planning/isometric-view.md §4.1, IS1, IS2, IN2, C2;
  // L-951 / #857): the grid turned 45° and drawn 2:1, a square a diamond
  // twice as wide as tall, its north to the top right, and a foot of height
  // rising ISO_RISE floor units up the screen. What lies on the floor (the
  // painter's ground, lines and shadows; the reach, areas, hazards, fog, the
  // path and selections) is drawn on the grid as before, under one
  // transform; what stands (the painter's walls, doors, windows and props,
  // L-952, and the tokens) is built on the isometric screen and drawn back to
  // front by footprint, the tokens placed in that order as they move; names
  // and foes' cards are placed there, upright; clicks are worked back to the
  // floor. The rules stay on the flat grid, in feet.
  // The default since L-953; `?view=tq` on the page (or
  // Loom.battle.setIso(false)) draws the three-quarter view, to compare.
  // A map whose own art is a whole top-down painting (planning/isometric-
  // view.md §4.7, AW1; L-961 / #908) is drawn flat from above as that
  // painting, whatever the view: `iso` is the view the map is drawn in,
  // `isoWanted` the one asked for, which the next map that isn't artwork
  // goes back to.
  var ISO_RISE = 1.22;
  var isoWanted = !/[?&]view=tq(&|#|$)/.test((window.location && window.location.search) || '');
  var iso = isoWanted;
  // Seeing and picking in isometric (planning/isometric-view.md §4.3, IS4,
  // IN1; L-953 / #859): what stands in front of a token, the pointer or the
  // path fades (judged on the isometric screen, by footprint); the walls-low
  // button drops every wall to a 2 ft stub, remembered per player on the
  // device; a click picks the front-most thing drawn under it (a door's
  // leaf or the wall over it, a usable object's picture, a token), walls and
  // decor falling through to the floor; a hover lights what a click picks.
  var WALLS_LOW_KEY = 'loom.wallsLow.';
  var LIT = 0xffe082; // the hover's outline
  var STEP_MS = 110; // the token's walk: a square (5 ft) in this long
  var DOOR_HIT = 0.2; // squares from a door's line that a click picks it
  var DOORWAY_HIT = 0.3; // on artwork (L-961): its doorway, the painted door in it

  var COLOURS = {
    ground: 0x1a1f2c,
    groundEdge: 0xffffff,
    grid: 0xffffff,
    entry: 0x66bb6a,
    exit: 0xef5350,
    exitLabel: 0xffab91,
    feature: 0xffb74d,
    item: 0xffd54f, // something lying there (L-773)
    dark: 0x0a0e1a,
    reach: 0xffb74d,
    path: 0xffb74d,
    selected: 0xffffff,
    person: 0x4db6ac,
    foe: 0xe57373, // someone hostile (L-828)
    friend: 0x81c784, // someone on your side (L-828)
    wary: 0xffb74d, // someone wary of you, who challenges first (L-392)
    you: 0xffffff,
    ring: 0xffb74d,
    label: 0xe0e0e0,
    hazard: 0xce93d8, // a hazard's squares (L-815)
    range: 0xef9a9a, // an attack's reach or range (L-828)
    cover: 0x90caf9, // a target's cover (L-828)
    card: 0xfff3e0, // a foe's card over its token while its turn plays out
    turn: 0xfff59d, // the ring round the one whose turn is playing out (L-932)
    area: 0x9fa8da, // an area's tint, edge and name (#670)
  };
  // Everyone else's turns, at a pace to follow (L-828; slower since L-778):
  // a moment on whose turn it is, their walk a square at a time, then their
  // card. Skip, or Faster, for who has seen enough.
  var CARD_MS = 1800; // how long a foe's card shows over its token
  var BEAT_MS = 700; // on the one about to act, before they do
  var FOE_STEP_MS = 200; // a square of their walk
  var FOG_DIM = 0.6; // seen before, out of sight now
  var FOG_SCALE = 4; // fog texture pixels a square, before it is stretched
  var FOG_BLUR = 3; // px of that texture: the feathered edge, about ¾ of a square
  var FOG_DIM_SCALE = 12; // the dimming's texture pixels a square: its edge follows the sight lines (L-924)
  var FOG_DIM_BLUR = 2; // px of that texture: a soft edge, a sixth of a square
  var MIST = 0.16; // the drifting mist over unseen ground, at its thickest (K3)
  var MIST_RGB = '84,98,128';
  var MIST_PERIOD = 9; // s for the mist to thin and thicken

  var battle = {
    data: null, // loomGetMap's `battleMap`
    turn: null, // loomGetMap's `turn` (L-611): movement left, the plan
    selected: null, // a cell { x, y }
    selectedDoor: null, // a door's id, when a door is clicked (L-627)
    selectedObject: null, // an object's id, when one there is something to do with is clicked (L-926)
    art: null, // its image (Loom.draw.art): the copy, then the full image (L-727)
    reach: null, // this turn's reach: { runs: [{ y, x0, x1 }] }
    fog: null, // the fog (L-634): { dark: runs, dim: runs }, as reach's runs
    known: null, // whether a square (by y × width + x) has been seen (L-635)
    cursor: null, // where the pointer is over the map, in feet (L-942), for seeing behind walls
    cursorPick: null, // what the pointer would pick in isometric (L-953), never faded for it
    lit: null, // what a click would pick, lit (L-953): { hit } or { cell }
    suggested: null, // what a suggestion is about, lit (L-744): 'door:<id>', 'object:<id>' or a person's id
    litKey: '', // what the lit outline was last drawn for
    wallsLow: null, // the walls-low button (L-953): null until read from the device
    fadeAt: 0, // when the walls last faded for what is behind them
    fadeTimer: 0, // the throttled check waiting, for the pointer
    preview: null, // the move to the selected cell: { path, walked, rest, stop, end, short, cost, feet, turns, doors, climbs } or { none }
    pending: null, // a move sent: { mapId, points } in feet, for the walk when it lands
    anim: null, // the token's walk: { cells, t0 }
    playback: null, // everyone else's turns playing out (L-828): { steps, t0, end, done }
    version: 0, // bumped when what is drawn changes
    built: null, // what the drawing was last built for
    nodes: null, // the PixiJS objects
    labels: [], // the labels in use
    tokens: {}, // person id → token
    fogTextures: { key: null, dim: null, dark: null, mist: null, unseen: 0 },
  };

  // Something drawn changed: rebuild on the next draw.
  function changed() {
    battle.version += 1;
  }

  // ── Helpers ───────────────────────────────────────

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function same(a, b) {
    return Boolean(a) && Boolean(b) && a.x === b.x && a.y === b.y;
  }

  // The exit and the feature at a cell, if any.
  function at(cell) {
    var d = battle.data;
    var find = function (list) {
      return (
        list.filter(function (item) {
          return same(item, cell);
        })[0] || null
      );
    };
    return { exit: find(d.exits), feature: find(d.features) };
  }

  // The area a seen square is in (#670): the smallest holding it, or null.
  function areaAt(cell) {
    var best = null;
    (battle.data.areas || []).forEach(function (area) {
      var hit = area.squares.some(function (sq) {
        return same(sq, cell);
      });
      if (hit && (!best || area.squares.length < best.squares.length)) best = area;
    });
    return best;
  }

  // What lies on a cell to pick up (L-773), of what the server sent.
  function itemsAt(cell) {
    return (battle.data.items || []).filter(function (item) {
      return same(item, cell);
    });
  }

  // Things by name, with how many: "Brass Key", "Arrow × 20".
  function itemNames(items) {
    return items.map(function (item) {
      return item.name + (item.qty > 1 ? ' × ' + item.qty : '');
    });
  }

  // Who stands on a cell, of the people in sight (L-642), or null.
  function personAt(cell) {
    return (
      (battle.data.people || []).filter(function (p) {
        return p.x !== undefined && same(p, cell);
      })[0] || null
    );
  }

  // A cell's middle, in map coordinates.
  function centre(cell) {
    return { x: PAD + (cell.x + 0.5) * CELL, y: TOP + (cell.y + 0.5) * CELL };
  }

  // A point in map coordinates, in feet.
  function feetOf(m) {
    return { x: ((m.x - PAD) / CELL) * MP.FEET, y: ((m.y - TOP) / CELL) * MP.FEET };
  }

  // A point in feet (L-922) in map coordinates.
  function spot(p) {
    return { x: PAD + (p.x / MP.FEET) * CELL, y: TOP + (p.y / MP.FEET) * CELL };
  }

  // ── The projection (L-951) ────────────────────────
  //
  // Map coordinates are the grid's, as the floor is drawn: PAD and TOP at its
  // north-west corner, CELL a square. The scene is what the camera sees: the
  // same in the three-quarter view; in the isometric one, a grid point (u, v)
  // from the corner is drawn at (u − v, (u + v) / 2) from isoOrigin().

  // Where the map's north-west corner is drawn in isometric: its west corner
  // (the map's south-west) at the left margin, room above for what rises at
  // its north edge.
  function isoOrigin() {
    var d = battle.data;
    return { x: PAD + (d ? d.height * CELL : 0), y: PAD + RISE_PX };
  }

  // A point in map coordinates on the scene.
  function toScene(g) {
    if (!iso) return { x: g.x, y: g.y };
    var o = isoOrigin();
    var u = g.x - PAD;
    var v = g.y - TOP;
    return { x: o.x + u - v, y: o.y + (u + v) / 2 };
  }

  // A point on the scene back on the floor, in map coordinates.
  function toGrid(s) {
    if (!iso) return { x: s.x, y: s.y };
    var o = isoOrigin();
    var a = s.x - o.x; // u − v
    var b = 2 * (s.y - o.y); // u + v
    return { x: PAD + (a + b) / 2, y: TOP + (b - a) / 2 };
  }

  // The transform that lays what's drawn in map coordinates on the scene.
  function floorMatrix() {
    var PIXI = window.PIXI;
    if (!iso) return new PIXI.Matrix();
    var o = isoOrigin();
    return new PIXI.Matrix(1, 0.5, -1, 0.5, o.x - PAD + TOP, o.y - (PAD + TOP) / 2);
  }

  // Where the painter's standing layer has its map's corner on the scene, and
  // its scale (its units are feet), for its parts and the drawer's tokens.
  function standAt() {
    var at = iso ? isoOrigin() : { x: PAD, y: TOP };
    return { x: at.x, y: at.y, scale: CELL / MP.FEET };
  }

  // A point on the scene in the standing layer's units.
  function standUnits(s) {
    var at = standAt();
    return { x: (s.x - at.x) / at.scale, y: (s.y - at.y) / at.scale };
  }

  // A floor point in feet on the scene.
  function sceneOf(p) {
    return toScene(spot(p));
  }

  // Where the player stands, in feet: sent with the map, else its square's centre.
  function hereFeet() {
    var d = battle.data;
    return d.herePoint || MP.centreOf(d.here);
  }

  // The map as this character moves on it, as the server plans a move
  // (map-paths.js viewPlanner; L-922): as far as it has been seen, each door
  // as this save has it (or `opened` on the way), at this character's prices
  // (L-832: the turn's `prices`) and width, never into a square not seen
  // (L-635) nor an exit but the one at `goal`.
  function planFor(goal, opened) {
    return MP.viewPlanner(battle.data, (battle.turn && battle.turn.prices) || null, {
      goal: goal,
      opened: opened,
      known: battle.known ? known : null,
    });
  }

  // Whether the save has seen a square (L-635): everything, without a fog.
  function known(cell) {
    return !battle.known || battle.known(cell.y * battle.data.width + cell.x);
  }

  // The doors seen of the map, each in this save's state: its geometry's
  // (L-922; since L-928 nothing else), as the server sends them.
  function doorsOf(d) {
    return ((d && d.geometry) || {}).doors || [];
  }

  function doorById(id) {
    return (
      doorsOf(battle.data).filter(function (d) {
        return d.id === id;
      })[0] || null
    );
  }

  // A door's ends in feet.
  function endsOf(door) {
    var at = function (p) {
      return Array.isArray(p) ? { x: p[0], y: p[1] } : { x: p.x, y: p.y };
    };
    return [at(door.from), at(door.to)];
  }

  // The two squares either side of a door's middle (as the server's
  // loom-canon/doors.js has it): for a door along a grid line, the squares
  // it stands between.
  function doorSides(door) {
    var ends = endsOf(door);
    var a = ends[0];
    var b = ends[1];
    var mx = (a.x + b.x) / 2;
    var my = (a.y + b.y) / 2;
    var len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    var nx = (-(b.y - a.y) / len) * (MP.FEET / 4);
    var ny = ((b.x - a.x) / len) * (MP.FEET / 4);
    var sq = function (x, y) {
      return { x: Math.floor(x / MP.FEET + 1e-9), y: Math.floor(y / MP.FEET + 1e-9) };
    };
    return [sq(mx - nx, my - ny), sq(mx + nx, my + ny)].sort(function (p, q) {
      return p.x + p.y - (q.x + q.y);
    });
  }

  function besideDoor(door) {
    return doorSides(door).some(function (side) {
      return same(side, battle.data.here);
    });
  }

  function doorName(id) {
    var door = doorById(id);
    return door ? door.name || 'a door' : 'a door';
  }

  // The AP left this turn (L-832), what steps are paid from; with AP off
  // (L-838) steps are free.
  function movementLeft() {
    if (battle.turn && battle.turn.apOff) return Infinity;
    return battle.turn ? battle.turn.ap : 0;
  }

  function reducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function now() {
    return window.performance ? window.performance.now() : Date.now();
  }

  function listOf(words) {
    if (words.length < 2) return words.join('');
    return words.slice(0, -1).join(', ') + ' or ' + words[words.length - 1];
  }

  // ── Data ──────────────────────────────────────────

  // A grid's own painting is either a floor painting (L-955, AR2, C4): its
  // floors, under the walls, doors and objects that stand from the data; or
  // artwork (L-961, AW1): a whole top-down painting, walls and furniture
  // painted in, marked `top-down` or not marked (today's paintings). Artwork
  // is shown flat, as it is: its walls, windows and objects aren't drawn,
  // their geometry still ruling movement, sight and cover; its doors are
  // marked by their state. Art made for another view isn't drawn.
  function floorArt(data) {
    return data && data.image && data.image.view === 'floor' ? data.image : null;
  }

  function artwork(data) {
    var image = data && data.image;
    return image && (!image.view || image.view === 'top-down') ? image : null;
  }

  // The painting the grid shows under everything: either kind.
  function shownArt(data) {
    return floorArt(data) || artwork(data);
  }

  // The view the map is drawn in: flat for artwork, else the one asked for.
  // The projection and what's painted change with it.
  function applyView() {
    var on = isoWanted && !artwork(battle.data);
    if (on === iso) return;
    iso = on;
    battle.lit = null;
    battle.cursorPick = null;
    battle.paintedFor = null;
    battle.standMaskKey = null;
  }

  // The map's art: its screen-sized copy first, the full image once zoomed in
  // (A1; L-727).
  function loadArt(image) {
    if (!battle.art) {
      battle.art = Loom.draw.art(function () {
        changed();
        engine.draw();
      }, 'battle-map art');
    }
    battle.art.set(image);
  }

  /** Takes loomGetMap's `battleMap` (or null), and its `turn`. */
  function setData(data, turn) {
    var moved = !battle.data || !data || battle.data.id !== data.id;
    battle.data = data || null;
    battle.turn = turn || null;
    applyView();
    TOP = topOf(battle.data);
    if (moved) {
      battle.selected = null;
      battle.anim = null;
      battle.cursor = null;
      battle.cursorPick = null;
      battle.lit = null;
      battle.suggested = null;
    }
    walkIfMoved();
    if (battle.selectedDoor && (!battle.data || !doorById(battle.selectedDoor))) {
      battle.selectedDoor = null;
    }
    if (battle.selectedObject && (!battle.data || !usable(battle.selectedObject))) {
      battle.selectedObject = null;
    }
    loadArt(shownArt(data));
    computeFog();
    computeReach();
    computePreview();
    changed();
  }

  // The room above the grid (TV4): its tallest wall's rise, and a little. In
  // isometric the grid's own corner is PAD, the room above is the diamond's
  // (isoOrigin), at the true 2:1 rise (C2).
  function topOf(d) {
    if (artwork(d)) {
      RISE_PX = 0; // nothing stands on artwork (AW1)
      return PAD;
    }
    var rise = iso ? { feet: 1, rise: ISO_RISE } : { feet: 1 };
    RISE_PX = d ? (Loom.mapPaint.riseOf(MP.geometryOf(d), rise) / MP.FEET) * CELL : 0;
    if (iso) return PAD;
    return d ? Math.max(PAD, Math.ceil(RISE_PX + 24)) : PAD;
  }

  // Whether bit `i` is set in squares packed as the server packs them (one bit
  // a square, y × width + x, lowest bit first, in base64; L-632).
  function unpacked(packed) {
    var bytes = window.atob(packed || '');
    return function (i) {
      return Boolean(bytes.charCodeAt(i >> 3) & (1 << (i & 7)));
    };
  }

  // The fog's dark and dim squares, as runs along each row (L-634).
  function computeFog() {
    var d = battle.data;
    battle.fog = null;
    battle.known = null;
    if (!d || !d.fog) return;
    var lifted = d.lifted || {};
    var seen = unpacked(d.fog.seen);
    battle.known = seen;
    var inSight = unpacked(d.fog.inSight);
    var runs = { dark: [], dim: [] };
    for (var y = 0; y < d.height; y++) {
      var level = null;
      var x0 = 0;
      for (var x = 0; x <= d.width; x++) {
        var i = y * d.width + x;
        // (Lifted where someone unseen till now struck from, L-778.)
        var clear = x === d.width || lifted[x + ',' + y];
        var here = clear ? null : !seen(i) ? 'dark' : !inSight(i) ? 'dim' : null;
        if (here === level) continue;
        if (level) runs[level].push({ y: y, x0: x0, x1: x - 1 });
        level = here;
        x0 = x;
      }
    }
    battle.fog = runs;
  }

  // Whether a square is in sight (anything not under the fog).
  function inSightNow(cell) {
    return !(
      battle.fog &&
      ['dark', 'dim'].some(function (level) {
        return battle.fog[level].some(function (run) {
          return run.y === cell.y && run.x0 <= cell.x && cell.x <= run.x1;
        });
      })
    );
  }

  // A move sent from here has landed: walk the token along the path it took,
  // up to where it stands now (if that's on the path; else it simply jumps).
  function walkIfMoved() {
    var pending = battle.pending;
    battle.pending = null;
    var d = battle.data;
    if (!pending || !d || pending.mapId !== d.id || reducedMotion()) return;
    var here = hereFeet();
    var i = -1;
    pending.points.forEach(function (p, j) {
      if (Math.abs(p.x - here.x) < 0.05 && Math.abs(p.y - here.y) < 0.05) i = j;
    });
    if (i < 1) return;
    battle.anim = { points: pending.points.slice(0, i + 1), t0: now() };
    if (battle.selected && same(battle.selected, d.here)) battle.selected = null;
    window.requestAnimationFrame(frame);
  }

  // How far along a walk's points, in feet.
  function lengthOf(points) {
    var total = 0;
    for (var i = 1; i < points.length; i++) {
      total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    }
    return total;
  }

  function frame() {
    var anim = battle.anim;
    if (!anim) return;
    if (((now() - anim.t0) / STEP_MS) * MP.FEET >= lengthOf(anim.points)) {
      battle.anim = null;
      changed();
      Loom.map.render();
      return;
    }
    engine.draw(); // only the token moves
    window.requestAnimationFrame(frame);
  }

  // The point `feet` along a walk's points, in feet; its end past that.
  function along(pts, feet) {
    var left = Math.max(0, feet);
    for (var i = 1; i < pts.length; i++) {
      var len = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      if (left <= len && len > 0) {
        var f = left / len;
        return {
          x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * f,
          y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * f,
        };
      }
      left -= len;
    }
    return pts[pts.length - 1];
  }

  // Where the token is drawn: along its walk (5 ft in STEP_MS), or where it stands.
  function tokenCentre() {
    var anim = battle.anim;
    if (!anim) return spot(hereFeet());
    return spot(along(anim.points, ((now() - anim.t0) / STEP_MS) * MP.FEET));
  }

  // Where someone in sight stands, in feet (L-922): their point, else their
  // square's centre.
  function personFeet(person) {
    return person.point || MP.centreOf(person);
  }

  // The squares this turn's AP reaches, as runs along each row.
  function computeReach() {
    var d = battle.data;
    battle.reach = null;
    if (!d || movementLeft() <= 0) return;
    var runs = [];
    MP.reachable(planFor(null), hereFeet(), movementLeft()).forEach(function (cell) {
      var last = runs[runs.length - 1];
      if (last && last.y === cell.y && last.x1 === cell.x - 1) last.x1 = cell.x;
      else runs.push({ y: cell.y, x0: cell.x, x1: cell.x });
    });
    battle.reach = { runs: runs };
  }

  // A move to `cell`, as the server makes it (map-paths.js moveTo, which
  // steps.js planStep runs too): the spot in the square the character fits,
  // the way there, cut short beside someone standing there, and how far `ap`
  // takes it. Null when there's no way; { beside } when they're beside the
  // one standing there already.
  function moveTo(cell, ap, opened) {
    var d = battle.data;
    var meeting = personAt(cell);
    if (meeting && distance(d.here, cell) <= 1) return { beside: meeting };
    var plan = planFor(cell, opened);
    var move = MP.moveTo(plan, hereFeet(), { cell: cell }, ap, {
      occupied: function (sq) {
        return Boolean(personAt(sq));
      },
    });
    return move.none ? null : move;
  }

  // How many turns the rest of a move takes with a full pool, from the next
  // turn: each turn's walk found afresh from where the last stopped, as
  // Continue does (a door opened on the way ends a turn's walk).
  function turnsFor(move) {
    var pool = battle.turn ? (battle.turn.apOff ? Infinity : battle.turn.pool) : 20;
    var opened = {};
    var from = move;
    for (var turns = 1; turns <= 50; turns++) {
      var w = from.walk;
      if (w.opened) opened[w.opened] = 'open';
      var last = w.walked.length ? w.walked[w.walked.length - 1] : from.path.points[0];
      var plan = planFor(MP.squareOf(from.end), opened);
      var path = MP.pathTo(plan, last, from.end);
      if (!path) return Infinity;
      var next = MP.walk(plan, path, pool, { arriveIn: MP.squareOf(from.end) });
      if (!next.walked.length && !next.opened) return Infinity;
      if (next.reached) return turns;
      from = { path: path, walk: next, end: from.end };
    }
    return Infinity;
  }

  // The points a walk goes through: from its start to where it stops.
  function walkedPoints(move) {
    var w = move.walk;
    var pts = move.path.points;
    if (!w.walked.length) return [pts[0]];
    var stop = w.walked[w.walked.length - 1];
    return pts.slice(0, stop.leg + 1).concat([{ x: stop.x, y: stop.y }]);
  }

  // The path a move to the selected cell would take, as the server finds it.
  function computePreview() {
    var d = battle.data;
    var cell = battle.selected;
    battle.preview = null;
    if (!d || !cell || same(cell, d.here)) return;
    if (!known(cell)) {
      battle.preview = { unseen: true }; // (L-635)
      return;
    }
    var move = moveTo(cell, movementLeft());
    if (!move) {
      battle.preview = { none: true };
      return;
    }
    // A way to someone ends just before them (L-642).
    if (move.beside) {
      battle.preview = { beside: move.beside };
      return;
    }
    var w = move.walk;
    var walked = walkedPoints(move);
    var stop = walked[walked.length - 1];
    var leg = w.walked.length ? w.walked[w.walked.length - 1].leg + 1 : 1;
    var rest = w.reached ? [] : [stop].concat(move.path.points.slice(leg));
    battle.preview = {
      path: move.path,
      walked: walked,
      rest: rest,
      stop: stop,
      end: move.end,
      short: !w.reached,
      cost: move.path.ap,
      feet: move.path.feet,
      turns: w.reached ? 1 : (w.walked.length || w.opened ? 1 : 0) + turnsFor(move),
      doors: move.path.doors.map(function (door) {
        return doorName(door.id);
      }),
      // What it climbs over, each named once (L-758).
      climbs: move.path.climbs
        .map(function (low) {
          return low.name;
        })
        .filter(function (name, i, all) {
          return all.indexOf(name) === i;
        }),
    };
  }

  function reset() {
    skipPlayback();
    setData(null);
  }

  /**
   * The map's coordinate space on the scene: the grid, with room around it;
   * in isometric, its diamond, with room above for what rises at its north.
   */
  function bounds() {
    var d = battle.data;
    if (!d) return { width: 1, height: 1 };
    if (iso) {
      var span = (d.width + d.height) * CELL;
      return { width: span + 2 * PAD, height: isoOrigin().y + span / 2 + PAD };
    }
    return { width: d.width * CELL + 2 * PAD, height: d.height * CELL + TOP + PAD };
  }

  /** The grid, for framing: a battle map is small enough to show whole. */
  function framePoints() {
    var d = battle.data;
    if (iso) {
      var o = isoOrigin();
      var span = (d.width + d.height) * CELL;
      return [
        { x: PAD, y: o.y - RISE_PX }, // with what rises at its north corner
        { x: PAD + span, y: o.y + span / 2 },
      ];
    }
    return [
      { x: PAD, y: TOP - RISE_PX }, // with the walls standing on its top edge (TV4)
      { x: PAD + d.width * CELL, y: TOP + d.height * CELL },
    ];
  }

  function herePoint() {
    return battle.data ? sceneOf(hereFeet()) : null;
  }

  function selectHere() {
    battle.selected = battle.data ? { x: battle.data.here.x, y: battle.data.here.y } : null;
  }

  // ── Drawing ───────────────────────────────────────

  function build(container) {
    var PIXI = window.PIXI;
    var n = {
      scene: new PIXI.Container(),
      ground: new PIXI.Graphics(),
      art: new PIXI.Sprite(),
      painted: new PIXI.Container(), // the map drawn from its data (L-924; paint.js)
      under: new PIXI.Graphics(), // reach, grid, layers, entries, exits, features
      fogDark: new PIXI.Sprite(),
      mist: new PIXI.Sprite(),
      // The standing layer (L-941): walls, doors, windows and objects standing
      // up, and the tokens, in one order by their feet (paint.js); over the
      // dark so a wall's face can rise over squares not seen, cut to the
      // columns over the squares seen so nothing beyond them shows.
      standing: new PIXI.Container(),
      standMask: new PIXI.Graphics(),
      fogDim: new PIXI.Sprite(),
      labels: new PIXI.Container(),
      over: new PIXI.Graphics(), // the selected square and the way
      you: Loom.draw.token(),
      cards: new PIXI.Container(), // foes' cards while their turns play out (L-828)
      // What lies on the floor, in map coordinates, laid on the scene by the
      // projection (L-951): under what stands, the dimming over it, and the
      // selection and the way over the names.
      floor: new PIXI.Container(),
      floorDim: new PIXI.Container(),
      floorOver: new PIXI.Container(),
      lit: new PIXI.Graphics(), // what a click would pick, lit (L-953)
    };
    n.art.alpha = 0.95;
    n.you.container.__loomPainted = { layer: 'standing', kind: 'token', id: 'you' };
    n.you.container.__loomHit = 'you'; // picked by its picture in isometric (L-953)
    n.floor.addChild(n.ground, n.art, n.painted, n.under, n.fogDark, n.mist);
    n.floorDim.addChild(n.fogDim);
    n.floorOver.addChild(n.over);
    n.scene.addChild(
      n.floor,
      n.standing,
      n.standMask,
      n.floorDim,
      n.lit,
      n.labels,
      n.floorOver,
      n.cards
    );
    container.addChild(n.scene);
    battle.nodes = n;
  }

  // The floor laid on the scene: flat in the three-quarter view, under the
  // isometric transform in the isometric one.
  function project(n) {
    var m = floorMatrix();
    [n.floor, n.floorDim, n.floorOver].forEach(function (layer) {
      layer.setFromMatrix(m);
    });
    // In isometric the dimming lies on the floor, under what stands, which is
    // dimmed by its own squares (standShade); else over all of it.
    var at = iso ? 1 : 3; // just over the floor, or just over what stands and its mask
    if (n.scene.getChildIndex(n.floorDim) !== at) n.scene.setChildIndex(n.floorDim, at);
  }

  // What stands dimmed by the fog in isometric (L-952): a piece out of sight
  // (none of its footprint's middle and corners on a square in sight) as the
  // floor's seen-before squares are; never-seen squares are the mask's.
  function standShade(d) {
    var key = iso && d.fog ? d.id + '|' + d.fog.inSight : null;
    if (battle.shadeKey === key) return;
    battle.shadeKey = key;
    if (!key) {
      Loom.mapPaint.shade('battle:' + d.id, null);
      return;
    }
    var inSight = unpacked(d.fog.inSight);
    var k = Math.round(255 * (1 - FOG_DIM));
    var dim = (k << 16) | (k << 8) | k;
    var lit = function (p) {
      var x = Math.floor(p.x / MP.FEET);
      var y = Math.floor(p.y / MP.FEET);
      return x >= 0 && y >= 0 && x < d.width && y < d.height && inSight(y * d.width + x);
    };
    Loom.mapPaint.shade('battle:' + d.id, function (print) {
      var c = { x: 0, y: 0 };
      print.forEach(function (p) {
        c.x += p.x / print.length;
        c.y += p.y / print.length;
      });
      var near = [c].concat(
        print.map(function (p) {
          return { x: c.x + (p.x - c.x) * 0.9, y: c.y + (p.y - c.y) * 0.9 };
        })
      );
      return near.some(lit) ? 0xffffff : dim;
    });
  }

  // A deterministic grain for the dark (A3): 0–1 from a square.
  function grain(x, y) {
    var h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return h - Math.floor(h);
  }

  // The dimming of what's been seen, cut to the region in sight now (L-924):
  // drawn finer than the dark, so its edge follows the sight lines (a wall's
  // shadow, a doorway's cone), and softened a little.
  function dimOutside(d, seen, view) {
    var scale = FOG_DIM_SCALE;
    var raw = document.createElement('canvas');
    raw.width = d.width * scale;
    raw.height = d.height * scale;
    var ctx = raw.getContext('2d');
    ctx.fillStyle = 'rgba(0,0,0,' + FOG_DIM + ')';
    for (var y = 0; y < d.height; y++) {
      for (var x = 0; x < d.width; x++) {
        if (seen(y * d.width + x)) ctx.fillRect(x * scale, y * scale, scale, scale);
      }
    }
    var px = scale / MP.FEET; // canvas pixels a foot
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.moveTo(view[0] * px, view[1] * px);
    for (var k = 2; k + 1 < view.length; k += 2) ctx.lineTo(view[k] * px, view[k + 1] * px);
    ctx.closePath();
    ctx.fill();
    var soft = document.createElement('canvas');
    soft.width = raw.width;
    soft.height = raw.height;
    var sctx = soft.getContext('2d');
    if ('filter' in sctx) sctx.filter = 'blur(' + FOG_DIM_BLUR + 'px)';
    sctx.drawImage(raw, 0, 0);
    var texture = window.PIXI.Texture.from(soft);
    texture.source.scaleMode = 'linear';
    return texture;
  }

  // A token in the standing layer (L-941), in its place in the order: its
  // foot at `at` (map coordinates), where they stand (L-932: the disc stands
  // upright on its base above it, `radius` its radius on the scene; someone
  // down lies flat on it, `standing` false). Returns where its foot is drawn
  // on the scene, for the token to be placed there.
  function standToken(container, at, radius, standing) {
    var foot = toScene(at);
    var key = battle.data && 'battle:' + battle.data.id;
    var stand = key && Loom.mapPaint.standOf(key);
    if (!stand) return foot;
    if (container.parent !== stand) stand.addChild(container);
    container.__loomFoot = radius;
    container.__loomStanding = standing !== false;
    if (iso) {
      // In isometric (L-952), placed among what stands by its footprint: a
      // square a little inside its disc, and the disc upright over it.
      var u = standUnits(foot);
      var r = radius / standAt().scale;
      var tall = standing !== false ? r * Loom.draw.standHeight() : r;
      Loom.mapPaint.place(key, container, {
        print: Loom.iso.square(feetOf(at), r * 0.8),
        box: { x0: u.x - r, x1: u.x + r, y0: u.y - tall, y1: u.y + r * 0.5 },
        depth: u.y,
        outline: tokenOutline(u, r, standing !== false), // for picking (L-953)
      });
    } else container.zIndex = foot.y;
    if (container.__loomPainted) {
      container.__loomPainted.depth = Math.round(standUnits(foot).y * 100) / 100;
    }
    return foot;
  }

  // A token's drawn shape in the standing layer's units (L-953), for picking
  // it by its picture: standing, its disc on its stem over its base; down,
  // the disc lying squashed on its foot (draw.js token).
  function tokenOutline(u, r, standing) {
    var pts = [];
    var ring = function (cx, cy, rx, ry) {
      for (var i = 0; i < 16; i++) {
        var t = (i / 16) * 2 * Math.PI;
        pts.push({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) });
      }
    };
    if (standing) {
      ring(u.x, u.y - (Loom.draw.standHeight() - 1) * r, r, r);
      ring(u.x, u.y, r * 0.62, r * 0.2);
    } else ring(u.x, u.y, r, r * 0.55);
    return Loom.iso.hull(pts);
  }

  // A person's token as it is drawn (L-932): their picture, side, size and
  // state; `turn` rings the one whose turn is playing out.
  function personToken(person, c, radius, turn) {
    return {
      x: c.x,
      y: c.y,
      // As wide as they are (L-922), a medium one's as before.
      radius: radius,
      name: person.name,
      fill:
        person.side === 'hostile'
          ? COLOURS.foe
          : person.side === 'party'
            ? COLOURS.friend
            : person.side === 'wary'
              ? COLOURS.wary
              : COLOURS.person,
      picture: person.token || null,
      // The badge of their first type in play (L-755); none without one.
      badge: person.types && person.types.length ? person.types[0].icon : null,
      standing: true,
      down: Boolean(person.down),
      turn: turn ? COLOURS.turn : null,
      shadow: true, // standing, with its contact shadow (L-943)
      onLoad: pictureLoaded,
    };
  }

  // A token's picture arrived (L-932): drawn on the next frame.
  function pictureLoaded() {
    if (battle.nodes) engine.draw();
  }

  // The standing layer cut to the columns over the squares seen (L-941): a
  // wall's face rises up the screen over the squares beyond it, but nothing
  // standing on a square never seen shows.
  function maskStanding(n, d) {
    var key = d.fog ? d.id + '|' + d.fog.seen + '|' + TOP + '|' + (iso ? RISE_PX : '') : null;
    if (battle.standMaskKey === key) return;
    battle.standMaskKey = key;
    var g = n.standMask;
    g.clear();
    if (!key) {
      n.standing.mask = null;
      g.visible = false;
      return;
    }
    var seen = unpacked(d.fog.seen);
    var rise = RISE_PX + CELL / 2; // the tallest wall's rise, and some
    for (var y = 0; y < d.height; y++) {
      var x = 0;
      while (x < d.width) {
        if (!seen(y * d.width + x)) {
          x += 1;
          continue;
        }
        var x0 = x;
        while (x < d.width && seen(y * d.width + x)) x += 1;
        if (!iso) {
          g.rect(PAD + x0 * CELL, TOP + y * CELL - rise, (x - x0) * CELL, CELL + rise);
          continue;
        }
        // In isometric (L-951) the run's floor is a parallelogram, west corner
        // at its south-west and east at its north-east, swept up by the rise.
        var west = toScene({ x: PAD + x0 * CELL, y: TOP + (y + 1) * CELL });
        var north = toScene({ x: PAD + x0 * CELL, y: TOP + y * CELL });
        var east = toScene({ x: PAD + x * CELL, y: TOP + y * CELL });
        var south = toScene({ x: PAD + x * CELL, y: TOP + (y + 1) * CELL });
        g.poly([
          west.x,
          west.y + 1,
          west.x,
          west.y - rise,
          north.x,
          north.y - rise,
          east.x,
          east.y - rise,
          east.x,
          east.y + 1,
          south.x,
          south.y + 1,
        ]);
      }
    }
    g.fill({ color: 0xffffff });
    g.visible = true;
    n.standing.mask = g;
  }

  // The fog as two textures (A3), a few pixels a square, blurred for soft
  // edges and stretched over the grid smoothly: the dimming of squares seen
  // before, and the dark of squares never seen, with a faint grain.
  function fogTextures(d) {
    var view = Array.isArray(d.fog.view) && d.fog.view.length >= 6 ? d.fog.view : null;
    var key = d.id + '|' + d.fog.seen + '|' + d.fog.inSight + '|' + (view ? view.join(',') : '');
    if (battle.fogTextures.key === key) return battle.fogTextures;
    var seen = unpacked(d.fog.seen);
    var inSight = unpacked(d.fog.inSight);
    var unseen = 0;
    var make = function (alphaOf, rgb) {
      var raw = document.createElement('canvas');
      raw.width = d.width * FOG_SCALE;
      raw.height = d.height * FOG_SCALE;
      var ctx = raw.getContext('2d');
      for (var y = 0; y < d.height; y++) {
        for (var x = 0; x < d.width; x++) {
          var a = alphaOf(y * d.width + x, x, y);
          if (!a) continue;
          ctx.fillStyle = 'rgba(' + (rgb || '0,0,0') + ',' + a + ')';
          ctx.fillRect(x * FOG_SCALE, y * FOG_SCALE, FOG_SCALE, FOG_SCALE);
        }
      }
      var soft = document.createElement('canvas');
      soft.width = raw.width;
      soft.height = raw.height;
      var sctx = soft.getContext('2d');
      if ('filter' in sctx) sctx.filter = 'blur(' + FOG_BLUR + 'px)';
      sctx.drawImage(raw, 0, 0);
      var texture = window.PIXI.Texture.from(soft);
      texture.source.scaleMode = 'linear';
      return texture;
    };
    ['dim', 'dark', 'mist'].forEach(function (kind) {
      if (battle.fogTextures[kind]) battle.fogTextures[kind].destroy(true);
    });
    // The mist (K3): blotches two squares across over unseen ground, one
    // layer the ambient touches drift and thin and thicken.
    var mist = make(function (i, x, y) {
      return seen(i) ? 0 : MIST * grain(Math.floor(x / 2), Math.floor((y + 1) / 2));
    }, MIST_RGB);
    battle.fogTextures = {
      key: key,
      // Dimmed: seen before; in sight now, the region seen, to its exact
      // edge (L-924, from the server's sight outline), else by the square.
      dim: view
        ? dimOutside(d, seen, view)
        : make(function (i) {
            return seen(i) && !inSight(i) ? FOG_DIM : 0;
          }),
      dark: make(function (i, x, y) {
        if (seen(i)) return 0;
        unseen += 1;
        return 0.9 + 0.1 * grain(x, y);
      }),
      mist: mist,
    };
    battle.fogTextures.unseen = unseen;
    return battle.fogTextures;
  }

  // The world's own accent, for the painter's tint (RD4): set on the page
  // only when the world has one (theme.js useAccent).
  function accent() {
    var v = document.documentElement.style.getPropertyValue('--loom-accent').trim();
    var m = /^#([0-9a-f]{6})$/i.exec(v);
    return m ? parseInt(m[1], 16) : null;
  }

  // The map as the painter draws it (L-924): its geometry as far as seen,
  // each door in this save's state (as the server sends it). Under a floor
  // painting (L-955) its floors aren't drawn (`floorArt`); everything that
  // stands is, from the data. On artwork (L-961, AW1) only its doors are,
  // marked by their state, and the light: the art shows the rest, its
  // objects too (picked by their footprints, `objectAt`).
  function paintMap(n, d) {
    var merged = MP.geometryOf(d);
    var geometry = {};
    Object.keys(merged).forEach(function (k) {
      geometry[k] = merged[k];
    });
    var flatArt = Boolean(artwork(d));
    if (flatArt) geometry.objects = [];
    var root = Loom.mapPaint.paint(n.painted, 'battle:' + d.id, geometry, {
      tile: MP.FEET,
      wall: 1.5,
      feet: 1,
      fades: true, // walls over a token fade (L-942), so they're cut along their length
      stand: n.standing,
      standAt: standAt(),
      // In isometric (L-952), what stands is built on the isometric screen.
      iso: iso ? { rise: ISO_RISE } : null,
      low: iso && wallsLow(), // the walls-low button (L-953)
      floorArt: Boolean(floorArt(d)), // a floor painting lies under what stands (L-955)
      art: flatArt, // artwork: the painter draws its doors' marks alone (AW1)
      doorMarks: flatArt,
      tint: accent(),
      worldKinds: d.objectKinds || null,
      set: d.artSet || null, // the world's art set (L-944)
      materials: d.materials || null, // the world's own ground (L-713)
      onProgress: engine.progress,
      onChange: function () {
        engine.draw();
      },
    });
    root.position.set(PAD, TOP);
    root.scale.set(CELL / MP.FEET);
  }

  function rebuild(view) {
    var n = battle.nodes;
    var d = battle.data;
    var px = 1 / view.scale; // a screen pixel, in map units
    var cellPx = CELL * view.scale;
    var gw = d.width * CELL;
    var gh = d.height * CELL;
    project(n);

    n.ground.clear();
    n.ground
      .rect(PAD, TOP, gw, gh)
      .fill({ color: COLOURS.ground })
      .stroke({ width: px, color: COLOURS.groundEdge, alpha: 0.25 });

    // The map drawn from its data (L-924), when what's sent of it changes.
    if (battle.paintedFor !== d) {
      battle.paintedFor = d;
      battle.shadeKey = undefined;
      paintMap(n, d);
    }
    standShade(d);
    maskStanding(n, d);

    // The art is stretched to the grid, as Claude sees it in view_image.
    var art = shownArt(d) && battle.art && battle.art.ready(d.image);
    n.art.visible = Boolean(art);
    if (art) {
      n.art.texture = battle.art.texture;
      n.art.position.set(PAD, TOP);
      n.art.width = gw;
      n.art.height = gh;
      battle.art.sharpen(Loom.draw.devicePx(Math.max(gw, gh) * view.scale));
    }

    var fog = d.fog ? fogTextures(d) : null;
    var misty = Boolean(fog && fog.unseen) && !reducedMotion(); // only while it drifts
    [
      [n.fogDim, fog && fog.dim],
      [n.fogDark, fog && fog.dark],
      [n.mist, misty && fog.mist],
    ].forEach(function (pair) {
      pair[0].visible = Boolean(pair[1]);
      if (!pair[1]) return;
      pair[0].texture = pair[1];
      pair[0].position.set(PAD, TOP);
      pair[0].width = gw;
      pair[0].height = gh;
    });

    var g = n.under;
    g.clear();
    var square = function (cell) {
      return { x: PAD + cell.x * CELL, y: TOP + cell.y * CELL };
    };

    // This turn's reach (L-615).
    if (battle.reach && !battle.anim) {
      battle.reach.runs.forEach(function (run) {
        var a = square({ x: run.x0, y: run.y });
        g.rect(a.x, a.y, (run.x1 - run.x0 + 1) * CELL, CELL);
      });
      g.fill({ color: COLOURS.reach, alpha: 0.12 });
    }

    // Areas (#670), under everything else: a faint tint over the squares
    // seen of each, its edge where it meets squares outside it. Never a
    // target: a click on a square in one is a click on that square.
    (d.areas || []).forEach(function (area) {
      var on = {};
      area.squares.forEach(function (sq) {
        on[sq.x + ',' + sq.y] = true;
      });
      area.squares.forEach(function (sq) {
        var a = square(sq);
        g.rect(a.x, a.y, CELL, CELL);
      });
      g.fill({ color: COLOURS.area, alpha: 0.08 });
      area.squares.forEach(function (sq) {
        var a = square(sq);
        if (!on[sq.x + ',' + (sq.y - 1)]) g.moveTo(a.x, a.y).lineTo(a.x + CELL, a.y);
        if (!on[sq.x + ',' + (sq.y + 1)]) g.moveTo(a.x, a.y + CELL).lineTo(a.x + CELL, a.y + CELL);
        if (!on[sq.x - 1 + ',' + sq.y]) g.moveTo(a.x, a.y).lineTo(a.x, a.y + CELL);
        if (!on[sq.x + 1 + ',' + sq.y]) g.moveTo(a.x + CELL, a.y).lineTo(a.x + CELL, a.y + CELL);
      });
      g.stroke({ width: 1.5 * px, color: COLOURS.area, alpha: 0.45 });
    });

    // The grid, when its squares are big enough to see; in isometric, faint
    // 5 ft diamonds only while a move or an aim is being chosen (IN2), and
    // over artwork its squares only then too (L-961).
    battle.gridShown = cellPx >= 6 && (iso || artwork(d) ? choosing() : true);
    if (battle.gridShown) {
      [false, true].forEach(function (major) {
        for (var gx = 0; gx <= d.width; gx++) {
          if ((gx % 5 === 0) !== major) continue;
          g.moveTo(PAD + gx * CELL, TOP).lineTo(PAD + gx * CELL, TOP + gh);
        }
        for (var gy = 0; gy <= d.height; gy++) {
          if ((gy % 5 === 0) !== major) continue;
          g.moveTo(PAD, TOP + gy * CELL).lineTo(PAD + gw, TOP + gy * CELL);
        }
        g.stroke({ width: px, color: COLOURS.grid, alpha: major ? 0.3 : 0.12 });
      });
    }

    // The map itself, ground, walls, doors, windows, objects and light, is
    // the painter's (L-924; paint.js), under all this. A door selected
    // (L-627) is marked over it.
    var wallWidth = Math.max(3, cellPx / 7) * px;
    doorsOf(d).forEach(function (door) {
      if (battle.selectedDoor !== door.id) return;
      var ends = endsOf(door);
      var a = square({ x: ends[0].x / MP.FEET, y: ends[0].y / MP.FEET });
      var b = square({ x: ends[1].x / MP.FEET, y: ends[1].y / MP.FEET });
      g.moveTo(a.x, a.y).lineTo(b.x, b.y);
      g.stroke({ width: wallWidth + 8 * px, color: COLOURS.selected, alpha: 0.45 });
    });

    // An object selected (L-926) is outlined the same way.
    var chosen = battle.selectedObject && objectItem(battle.selectedObject);
    if (chosen) {
      var box = hitBox(chosen);
      var corner = spot({ x: box.x0, y: box.y0 });
      var far = spot({ x: box.x1, y: box.y1 });
      g.rect(corner.x, corner.y, far.x - corner.x, far.y - corner.y);
      g.stroke({ width: wallWidth * 0.6, color: COLOURS.selected, alpha: 0.7 });
    }

    // Hazards in sight (L-815; EF9): their squares tinted, their edge drawn
    // where it meets squares outside them.
    (d.hazards || []).forEach(function (hazard) {
      var on = {};
      hazard.squares.forEach(function (sq) {
        on[sq.x + ',' + sq.y] = true;
      });
      hazard.squares.forEach(function (sq) {
        var a = square(sq);
        g.rect(a.x, a.y, CELL, CELL);
      });
      g.fill({ color: COLOURS.hazard, alpha: 0.28 });
      hazard.squares.forEach(function (sq) {
        var a = square(sq);
        if (!on[sq.x + ',' + (sq.y - 1)]) g.moveTo(a.x, a.y).lineTo(a.x + CELL, a.y);
        if (!on[sq.x + ',' + (sq.y + 1)]) g.moveTo(a.x, a.y + CELL).lineTo(a.x + CELL, a.y + CELL);
        if (!on[sq.x - 1 + ',' + sq.y]) g.moveTo(a.x, a.y).lineTo(a.x, a.y + CELL);
        if (!on[sq.x + 1 + ',' + sq.y]) g.moveTo(a.x + CELL, a.y).lineTo(a.x + CELL, a.y + CELL);
      });
      g.stroke({ width: 2 * px, color: COLOURS.hazard, alpha: 0.9 });
    });

    // Entries, exits and features: what stands on a square seen before but
    // out of sight now is faded.
    var faded = function (cell) {
      return inSightNow(cell) ? 1 : 0.55;
    };
    var box = function (cell) {
      var a = square(cell);
      var inset = Math.min(1 * px, CELL / 8);
      return [
        a.x + inset,
        a.y + inset,
        CELL - 2 * inset,
        CELL - 2 * inset,
        Math.min(4 * px, CELL / 6),
      ];
    };
    d.entries.forEach(function (e) {
      var r = box(e);
      g.roundRect(r[0], r[1], r[2], r[3], r[4])
        .fill({ color: COLOURS.entry, alpha: 0.25 * faded(e) })
        .stroke({ width: px, color: COLOURS.entry, alpha: 0.7 * faded(e) });
    });
    d.exits.forEach(function (e) {
      var r = box(e);
      g.roundRect(r[0], r[1], r[2], r[3], r[4])
        .fill({ color: COLOURS.exit, alpha: 0.55 * faded(e) })
        .stroke({ width: 1.5 * px, color: COLOURS.exit, alpha: faded(e) });
    });
    d.features.forEach(function (f) {
      var c = centre(f);
      g.circle(c.x, c.y, Math.max(3 * px, CELL * 0.28))
        .fill({ color: COLOURS.feature, alpha: faded(f) })
        .stroke({ width: 1.5 * px, color: COLOURS.dark, alpha: faded(f) });
    });

    // What lies there to pick up (L-773): a small gold diamond where each is
    // (a square on the isometric floor, which its turning makes a diamond).
    (d.items || []).forEach(function (item) {
      var c = spot(item.point);
      var r = Math.max(4 * px, CELL * 0.17);
      var corners = iso
        ? [c.x - r, c.y - r, c.x + r, c.y - r, c.x + r, c.y + r, c.x - r, c.y + r]
        : [c.x, c.y - r, c.x + r, c.y, c.x, c.y + r, c.x - r, c.y];
      g.poly(corners)
        .fill({ color: COLOURS.item, alpha: faded(item) })
        .stroke({ width: 1.5 * px, color: COLOURS.dark, alpha: faded(item) });
    });

    // People in sight (L-642), as tokens (A6).
    var people = {};
    (d.people || []).forEach(function (person) {
      if (person.x === undefined) return;
      var token = battle.tokens[person.id || person.name];
      if (!token) {
        token = Loom.draw.token();
        battle.tokens[person.id || person.name] = token;
        token.container.__loomPainted = {
          layer: 'standing',
          kind: 'token',
          id: person.id || person.name,
        };
        // Picked by its picture in isometric (L-953).
        token.container.__loomHit = 'person:' + (person.id || person.name);
      }
      people[person.id || person.name] = true;
      var c = spot(personFeet(person));
      token.container.visible = true;
      token.container.scale.set(px);
      // Their side shows in a fight's colours (L-828): foes red, friends
      // green; their picture in the frame (L-932); someone down lies flat,
      // greyed and crossed.
      token.container.alpha = 1;
      var radius = Math.max(5, cellPx * Math.max(0.32, (person.width || 0) / MP.FEET / 2));
      var foot = standToken(token.container, c, radius * px, !person.down);
      token.person = person;
      token.radius = radius;
      token.update(personToken(person, foot, radius, false));
    });
    Object.keys(battle.tokens).forEach(function (id) {
      if (!people[id]) battle.tokens[id].container.visible = false;
    });

    // Names, drawn over the fog so one by a square at its edge still reads,
    // upright on the scene: under the square (in isometric, its diamond's
    // lowest corner).
    n.labels.removeChildren();
    var label = function (cell, text, colour) {
      var node = Loom.draw.label(text, 11.5);
      var c = toScene(cell.point ? spot(cell.point) : centre(cell));
      node.style.fill = colour || COLOURS.label;
      node.alpha = faded(cell);
      node.scale.set(px);
      node.position.set(c.x, c.y + CELL / 2 + 3 * px);
      n.labels.addChild(node);
    };
    battle.labels.forEach(function (node) {
      node.destroy();
    });
    // An area's name in its middle square seen (#670), in italics, set
    // apart from the names of things.
    (d.areas || []).forEach(function (area) {
      if (!area.label) return;
      var node = Loom.draw.label(area.name, 12);
      var c = toScene(centre(area.label));
      node.style.fill = COLOURS.area;
      node.style.fontStyle = 'italic';
      node.anchor.set(0.5, 0.5);
      node.alpha = 0.9 * faded(area.label);
      node.scale.set(px);
      node.position.set(c.x, c.y);
      n.labels.addChild(node);
    });
    d.exits.forEach(function (e) {
      label(e, e.name, COLOURS.exitLabel);
    });
    d.features.forEach(function (f) {
      label(f, f.name);
    });
    // One name a square for what lies there (L-773), unless a feature's or
    // someone's is there: its card still says.
    var named = {};
    (d.items || []).forEach(function (item) {
      var where = item.x + ',' + item.y;
      if (named[where] || at(item).feature || personAt(item)) return;
      named[where] = true;
      var there = itemsAt(item);
      label(
        { x: item.x, y: item.y },
        there.length > 1 ? there.length + ' things' : itemNames(there)[0],
        COLOURS.item
      );
    });
    // A hazard's name under its middle square in sight (L-815).
    (d.hazards || []).forEach(function (hazard) {
      var mid = hazard.squares[Math.floor(hazard.squares.length / 2)];
      if (mid) label(mid, hazard.name, COLOURS.hazard);
    });
    // (While everyone else's turns play out, names would stand where the
    // tokens end, L-828: they come back when it's over.)
    (d.people || []).forEach(function (person) {
      if (person.x !== undefined && !battle.playback) label(person, person.name);
    });
    battle.labels = n.labels.children.slice();

    // The selected square, and the way: its path (this turn solid, the rest
    // dashed), or else the plan kept from an earlier move (L-615).
    var o = n.over;
    o.clear();
    if (battle.selected) {
      var r = box(battle.selected);
      o.roundRect(r[0], r[1], r[2], r[3], r[4]).stroke({ width: 2 * px, color: COLOURS.selected });
    }
    // Someone selected (L-828; UI2): your attacks' reach and range around
    // you (long range dashed), and their cover from where you stand. In feet
    // (L-922): a ring where their middle must be for the attack to reach
    // them, edge to edge.
    var target = battle.selected && personAt(battle.selected);
    var combat = combatOf();
    if (target && combat && !target.down) {
      var me = spot(hereFeet());
      var edges = (((d.size && d.size.width) || 2.5) + (target.width || 2.5)) / 2;
      var around = function (squares) {
        var r = ((squares * MP.FEET + edges) / MP.FEET) * CELL;
        var ring = [];
        for (var i = 0; i <= 72; i++) {
          var t = (i / 72) * 2 * Math.PI;
          ring.push({ x: me.x + r * Math.cos(t), y: me.y + r * Math.sin(t) });
        }
        return ring;
      };
      combat.attacks.forEach(function (a) {
        if (a.range) {
          Loom.draw.polyline(o, around(a.range.normal));
          o.stroke({ width: 2 * px, color: COLOURS.range, alpha: 0.8 });
          Loom.draw.polyline(o, around(a.range.long), [4 * px, 6 * px]);
          o.stroke({ width: 1.5 * px, color: COLOURS.range, alpha: 0.6 });
        } else {
          Loom.draw.polyline(o, around(a.reach || 1));
          o.stroke({ width: 2 * px, color: COLOURS.range, alpha: 0.9 });
        }
      });
      if (target.cover) {
        var tb = box(target);
        o.roundRect(tb[0], tb[1], tb[2], tb[3], tb[4]).stroke({
          width: 3 * px,
          color: COLOURS.cover,
        });
        var coverLabel = Loom.draw.label(target.cover + ' cover', 11);
        coverLabel.style.fill = COLOURS.cover;
        coverLabel.scale.set(px);
        var tc = toScene(centre(target));
        coverLabel.position.set(tc.x, tc.y - CELL / 2 - 16 * px);
        n.labels.addChild(coverLabel);
        battle.labels.push(coverLabel);
      }
    }
    var preview = battle.preview;
    var plan = battle.turn && battle.turn.plan;
    if (!battle.anim && preview && preview.path) {
      if (preview.walked.length > 1) {
        Loom.draw.polyline(o, preview.walked.map(spot));
        o.stroke({ width: 3 * px, color: COLOURS.path, cap: 'round', join: 'round' });
      }
      if (preview.rest.length > 1) {
        Loom.draw.polyline(o, preview.rest.map(spot), [2 * px, 7 * px]);
        o.stroke({ width: 3 * px, color: COLOURS.path, alpha: 0.85, cap: 'round' });
      }
      // Its cost at the end, and where the AP left runs out (L-837; UI1).
      if (battle.turn && !battle.turn.apOff) {
        pathLabel(n, px, MP.squareOf(preview.end), preview.cost + ' AP');
        if (preview.short) {
          var from = MP.squareOf(preview.stop);
          var stop = spot(preview.stop);
          o.circle(stop.x, stop.y, CELL * 0.22).stroke({ width: 2.5 * px, color: COLOURS.path });
          o.moveTo(stop.x - CELL * 0.16, stop.y - CELL * 0.16)
            .lineTo(stop.x + CELL * 0.16, stop.y + CELL * 0.16)
            .stroke({ width: 2.5 * px, color: COLOURS.path });
          if (preview.walked.length > 1) pathLabel(n, px, from, 'AP runs out', true);
        }
      }
    } else if (!battle.anim && !battle.selected && plan) {
      Loom.draw.polyline(o, [spot(hereFeet())].concat(plan.path.map(centre)), [2 * px, 7 * px]);
      o.stroke({ width: 3 * px, color: COLOURS.path, alpha: 0.5, cap: 'round' });
    }
  }

  // Whether a move or an aim is being chosen (IN2): a square or someone other
  // than your own selected, its path or your attacks' reach shown.
  function choosing() {
    return Boolean(battle.selected) && !same(battle.selected, battle.data.here);
  }

  // A label over a square of the path preview (L-837): its cost; or, under
  // it (`below`), where the AP runs out.
  function pathLabel(n, px, cell, text, below) {
    var node = Loom.draw.label(text, 11);
    node.style.fill = COLOURS.path;
    node.scale.set(px);
    var c = toScene(centre(cell));
    node.position.set(c.x, below ? c.y + CELL / 2 + 2 * px : c.y - CELL / 2 - 14 * px);
    n.labels.addChild(node);
    battle.labels.push(node);
  }

  /** Draws the map for the camera's view: rebuilt when needed, else just moved. */
  function draw(container, view) {
    if (!battle.data) return;
    if (!battle.nodes) build(container);
    var n = battle.nodes;
    var key = [
      battle.version,
      view.scale,
      battle.selected ? battle.selected.x + ',' + battle.selected.y : '',
      battle.selectedDoor || '',
      battle.selectedObject || '',
      battle.anim ? 1 : 0,
      battle.playback ? 1 : 0, // names follow their tokens again once it's over
      reducedMotion() ? 'still' : '', // the mist shows only while it may drift
    ].join('|');
    if (key !== battle.built) {
      rebuild(view);
      battle.built = key;
    }
    n.scene.position.set(view.x, view.y);
    n.scene.scale.set(view.scale);
    // Only what's on the screen is drawn (L-943; EN5): the rest stays built.
    var shown = engine.size();
    if (iso) cullFloor(view, shown);
    else Loom.mapPaint.cull('battle:' + battle.data.id, shown.width, shown.height);
    if (battle.playback) drawPlayback(view);

    // You: along your walk, or where you stand.
    var cellPx = CELL * view.scale;
    var save = Loom.store.get().save;
    n.you.container.scale.set(1 / view.scale);
    var me = standToken(n.you.container, tokenCentre(), Math.max(5, cellPx * 0.3) / view.scale);
    n.you.update({
      x: me.x,
      y: me.y,
      radius: Math.max(5, cellPx * 0.3),
      name: save && save.characterName,
      fill: COLOURS.you,
      ring: COLOURS.ring,
      picture: (battle.data && battle.data.you && battle.data.you.token) || null,
      standing: true, // upright on its base (L-932)
      shadow: true, // standing, with its contact shadow (L-943)
      onLoad: pictureLoaded,
    });
    drawLit(view);
    fadeBehind();
  }

  // ── What a click picks (IN1; L-953) ───────────────

  // Whether a pick in isometric is something a click there opens: a door
  // seen, a usable object, someone in sight, or you.
  function pickable(hit) {
    if (hit === 'you') return true;
    if (hit.indexOf('door:') === 0) return Boolean(doorById(hit.slice(5)));
    if (hit.indexOf('person:') === 0) return Boolean(personById(hit.slice(7)));
    return Boolean(usable(hit) && objectItem(hit));
  }

  function personById(id) {
    return (
      (battle.data.people || []).filter(function (p) {
        return (p.id || p.name) === id && p.x !== undefined;
      })[0] || null
    );
  }

  /**
   * What a click at a point on the scene picks: in isometric, the front-most
   * thing drawn there (a door's leaf or the wall over it, a usable object's
   * picture, someone's token); in the three-quarter view, a standing
   * object's picture; else a door or an object on the floor point under it,
   * else the square (null off the grid). { m (the floor point, map
   * coordinates), hit?, door?, object?, person?, you?, cell }.
   */
  function pickAt(raw) {
    var d = battle.data;
    var m = toGrid(raw); // on the floor (L-951)
    var out = { m: m, hit: null, cell: null };
    if (iso) {
      var p = standUnits(raw);
      var got = Loom.mapPaint.pick('battle:' + d.id, p.x, p.y, pickable);
      if (got) {
        var h = got.hit;
        out.hit = h;
        if (h === 'you') out.you = true;
        else if (h.indexOf('door:') === 0) out.door = doorById(h.slice(5));
        else if (h.indexOf('person:') === 0) out.person = personById(h.slice(7));
        else out.object = { o: usable(h), item: objectItem(h), d2: 0 };
        out.cell = out.person
          ? { x: out.person.x, y: out.person.y }
          : out.you
            ? { x: d.here.x, y: d.here.y }
            : null;
        return out;
      }
    } else {
      var standing = standingObjectAt(raw); // it rises over what's behind it (L-941)
      if (standing) {
        out.object = standing;
        out.hit = standing.o.id;
        return out;
      }
    }
    var door = doorAt(m);
    if (door) {
      out.door = door;
      out.hit = 'door:' + door.id;
      return out;
    }
    var hit = objectAt(m);
    if (hit) {
      out.object = hit;
      out.hit = hit.o.id;
      return out;
    }
    var cell = { x: Math.floor((m.x - PAD) / CELL), y: Math.floor((m.y - TOP) / CELL) };
    if (cell.x >= 0 && cell.y >= 0 && cell.x < d.width && cell.y < d.height) out.cell = cell;
    return out;
  }

  // What the hover lights (L-953): the pick's outline, or the square's diamond.
  function lightUp(lit) {
    var was = battle.lit;
    var same1 =
      (!was && !lit) ||
      (was &&
        lit &&
        was.hit === lit.hit &&
        (was.cell && lit.cell ? same(was.cell, lit.cell) : was.cell === lit.cell));
    if (same1) return;
    battle.lit = lit;
    engine.draw();
  }

  // Whether a hover lights what a click would pick: in isometric (L-953),
  // and on artwork (L-961), where what's painted can't show it.
  function lights() {
    return iso || Boolean(artwork(battle.data));
  }

  // On artwork (L-961), the outline of what a pick lights, in feet: a door's
  // doorway, an object's footprint (as a click picks them), else null.
  function flatOutline(hit) {
    var box = null;
    if (hit.indexOf('door:') === 0) {
      var door = doorById(hit.slice(5));
      if (!door) return null;
      var ends = endsOf(door);
      var w = DOORWAY_HIT * MP.FEET;
      box = {
        x0: Math.min(ends[0].x, ends[1].x) - w,
        y0: Math.min(ends[0].y, ends[1].y) - w,
        x1: Math.max(ends[0].x, ends[1].x) + w,
        y1: Math.max(ends[0].y, ends[1].y) + w,
      };
    } else {
      var item = objectItem(hit);
      if (!item) return null;
      box = hitBox(item);
    }
    return [
      { x: box.x0, y: box.y0 },
      { x: box.x1, y: box.y0 },
      { x: box.x1, y: box.y1 },
      { x: box.x0, y: box.y1 },
    ];
  }

  // What a suggestion is about, lit (L-744; CK5), by the id the server sends
  // as its `light`: a door ('door:<id>'), an object ('object:<id>') or a
  // person in sight (their id). A thing this map doesn't have lights nothing;
  // null puts it out. It shows in every view, over the hover's.
  function light(id) {
    var next = id ? String(id) : null;
    if (next === battle.suggested) return;
    battle.suggested = next;
    engine.draw();
  }

  // What the suggestion lights, as the hover's lit is: { hit } for a door or
  // an object, { cell, strong } for a person's square; null for nothing
  // lit, or a target this map doesn't have.
  function suggestedLit() {
    var name = battle.suggested;
    if (!name || !battle.data) return null;
    if (name.indexOf('door:') === 0) return doorById(name.slice(5)) ? { hit: name } : null;
    if (name.indexOf('object:') === 0) {
      var id = name.slice(7);
      return usable(id) && objectItem(id) ? { hit: id } : null;
    }
    var person = personById(name);
    return person ? { cell: { x: person.x, y: person.y }, strong: true } : null;
  }

  // The lit outline drawn on the scene, in the standing layer's units (in
  // isometric, and flat on artwork): what a click picks, strong; the
  // square, faint. A suggestion's target (L-744) is lit the same, strong,
  // in any view, and a person by their square.
  function drawLit(view) {
    var n = battle.nodes;
    var lit = suggestedLit() || (lights() ? battle.lit : null);
    var at = standAt();
    var key = 'battle:' + battle.data.id;
    var poly = null;
    if (lit && lit.hit) {
      poly = iso ? Loom.mapPaint.outlineOfHit(key, lit.hit) : flatOutline(lit.hit);
    } else if (lit && lit.cell) {
      var F = MP.FEET;
      poly = [
        { x: lit.cell.x * F, y: lit.cell.y * F },
        { x: (lit.cell.x + 1) * F, y: lit.cell.y * F },
        { x: (lit.cell.x + 1) * F, y: (lit.cell.y + 1) * F },
        { x: lit.cell.x * F, y: (lit.cell.y + 1) * F },
      ].map(function (p) {
        return iso ? Loom.iso.P(p, 0) : p;
      });
    }
    var strong = Boolean(lit && (lit.hit || lit.strong));
    var sig = poly
      ? [view.scale, at.x, at.y, at.scale]
          .concat(
            poly.map(function (p) {
              return Math.round(p.x * 100) + ',' + Math.round(p.y * 100);
            })
          )
          .join('|') + (strong ? '|hit' : '')
      : '';
    if (sig === battle.litKey) return;
    battle.litKey = sig;
    var g = n.lit;
    g.clear();
    if (!poly) return;
    g.position.set(at.x, at.y);
    g.scale.set(at.scale);
    var px = 1 / (view.scale * at.scale); // a screen pixel, in its units
    var flat = [];
    poly.forEach(function (p) {
      flat.push(p.x, p.y);
    });
    g.poly(flat)
      .fill({ color: LIT, alpha: strong ? 0.12 : 0.08 })
      .stroke({
        width: (strong ? 2 : 1.5) * px,
        color: LIT,
        alpha: strong ? 0.95 : 0.55,
        join: 'round',
      });
  }

  // In isometric (L-951), what lies on the floor culled to the floor the
  // screen shows: the screen's corners worked back to the floor, in feet;
  // and what stands culled to the screen in the standing layer's units (L-952).
  function cullFloor(view, shown) {
    var screen = [
      [0, 0],
      [shown.width, 0],
      [0, shown.height],
      [shown.width, shown.height],
    ].map(function (c) {
      return M.toMap(view, c[0], c[1]);
    });
    var boxOf = function (ps) {
      var xs = ps.map(function (p) {
        return p.x;
      });
      var ys = ps.map(function (p) {
        return p.y;
      });
      return {
        x0: Math.min.apply(null, xs),
        y0: Math.min.apply(null, ys),
        x1: Math.max.apply(null, xs),
        y1: Math.max.apply(null, ys),
      };
    };
    Loom.mapPaint.view(
      'battle:' + battle.data.id,
      boxOf(
        screen.map(function (p) {
          return feetOf(toGrid(p));
        })
      ),
      boxOf(screen.map(standUnits))
    );
  }

  // ── Seeing behind walls (TV1; L-942) ──────────────

  var FADE_STEP_FT = 2.5; // the path's points checked this far apart
  var FADE_EVERY_MS = 80; // the pointer's check, at most this often

  // What is to be seen behind walls, for the painter's `fade`: the tokens'
  // discs (their foot's y the depth), the pointer's point and the points of
  // the path preview, each a floor point (its y the depth), all in the
  // standing layer's units (in isometric, as the floor is drawn there). In
  // isometric (L-953) each has its footprint on the floor too, in feet, so
  // what fades is judged as the order is, by footprint; the pointer's never
  // fades what it would pick.
  function fadeTargets() {
    var key = 'battle:' + battle.data.id;
    var stand = Loom.mapPaint.standOf(key);
    var out = [];
    var spot1 = function (feet, except) {
      var p = standUnits(sceneOf(feet));
      var t = { box: { x0: p.x, y0: p.y, x1: p.x, y1: p.y }, depth: p.y };
      if (iso) t.print = Loom.iso.square(feet, 0.25);
      if (except) t.except = except;
      out.push(t);
    };
    if (stand) {
      stand.children.forEach(function (child) {
        if (child.__loomFoot === undefined || !child.visible) return;
        var placed = iso && child.__loomPlace;
        if (placed) {
          out.push({ box: placed.box, depth: placed.depth, print: placed.print });
          return;
        }
        var c = standUnits(child.position);
        var r = child.__loomFoot / standAt().scale;
        // A standing disc (L-932) rises from its foot; one lying down covers its spot.
        out.push(
          child.__loomStanding
            ? {
                box: { x0: c.x - r, y0: c.y - r * Loom.draw.standHeight(), x1: c.x + r, y1: c.y },
                depth: c.y,
              }
            : { box: { x0: c.x - r, y0: c.y - r, x1: c.x + r, y1: c.y + r }, depth: c.y }
        );
      });
    }
    if (battle.cursor) spot1(battle.cursor, battle.cursorPick);
    var preview = battle.preview;
    if (!battle.anim && preview && preview.path) {
      [preview.walked, preview.rest].forEach(function (line) {
        (line || []).forEach(function (p, i) {
          spot1(p);
          var q = line[i + 1];
          if (!q) return;
          var n = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / FADE_STEP_FT);
          for (var k = 1; k < n; k++) {
            spot1({ x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n });
          }
        });
      });
    }
    return out;
  }

  // The walls, doors and tall objects over any of them fade (the painter
  // keeps the same targets as nothing to do); called as they move: every
  // draw, and the pointer's, throttled.
  function fadeBehind() {
    if (!battle.data || !battle.nodes) return;
    battle.fadeAt = now();
    Loom.mapPaint.fade('battle:' + battle.data.id, fadeTargets());
  }

  function fadeSoon() {
    var wait = FADE_EVERY_MS - (now() - battle.fadeAt);
    if (wait <= 0) {
      fadeBehind();
      return;
    }
    if (battle.fadeTimer) return;
    battle.fadeTimer = window.setTimeout(function () {
      battle.fadeTimer = 0;
      fadeBehind();
    }, wait);
  }

  // ── Clicks: the menu (I2) ─────────────────────────

  // ── Objects you can use (L-926) ───────────────────

  // The row the server sent for an object there is something to do with:
  // { id, name, state?, description?, contents?, actions }.
  function usable(id) {
    return (
      ((battle.data && battle.data.objects) || []).filter(function (o) {
        return o.id === id;
      })[0] || null
    );
  }

  // Its place in the map's geometry (where, how big, its art): an item of it.
  function objectItem(id) {
    return (
      (((battle.data && battle.data.geometry) || {}).objects || []).filter(function (i) {
        return i.id === id;
      })[0] || null
    );
  }

  // The box round an object's footprint, in feet.
  function feetBox(item) {
    var c = Loom.mapGeometry.compile({ objects: [item] });
    var ring = c.objects.length ? c.objects[0].rings[0] : null;
    var at = Array.isArray(item.at) ? item.at : [item.at.x, item.at.y];
    var xs = ring
      ? ring.map(function (p) {
          return p[0];
        })
      : [at[0], at[0]];
    var ys = ring
      ? ring.map(function (p) {
          return p[1];
        })
      : [at[1], at[1]];
    return {
      x0: Math.min.apply(null, xs),
      y0: Math.min.apply(null, ys),
      x1: Math.max.apply(null, xs),
      y1: Math.max.apply(null, ys),
    };
  }

  // What a click on it hits and the selection outlines: its footprint, at
  // least a square, so a lever can be clicked.
  function hitBox(item) {
    var b = feetBox(item);
    var cx = (b.x0 + b.x1) / 2;
    var cy = (b.y0 + b.y1) / 2;
    var hw = Math.max((b.x1 - b.x0) / 2, MP.FEET / 2);
    var hh = Math.max((b.y1 - b.y0) / 2, MP.FEET / 2);
    return { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh };
  }

  // The grid squares it covers, as the server reads them (objects.js squaresOf).
  function objectSquares(item) {
    var b = feetBox(item);
    var F = MP.FEET;
    var x0 = Math.max(0, Math.floor(b.x0 / F + 1e-9));
    var y0 = Math.max(0, Math.floor(b.y0 / F + 1e-9));
    var x1 = Math.min(battle.data.width - 1, Math.max(x0, Math.floor(b.x1 / F - 1e-9)));
    var y1 = Math.min(battle.data.height - 1, Math.max(y0, Math.floor(b.y1 / F - 1e-9)));
    var out = [];
    for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) out.push({ x: x, y: y });
    return out;
  }

  // Whether the player stands beside it: beside any square it covers.
  function besideObject(item) {
    return objectSquares(item).some(function (sq) {
      return distance(sq, battle.data.here) <= 1;
    });
  }

  // The object there is something to do with under a point (map
  // coordinates), the nearest to its middle if two overlap, or null.
  function objectAt(m) {
    var p = feetOf(m);
    var best = null;
    ((battle.data && battle.data.objects) || []).forEach(function (o) {
      var item = objectItem(o.id);
      if (!item) return;
      var b = hitBox(item);
      if (p.x < b.x0 || p.x > b.x1 || p.y < b.y0 || p.y > b.y1) return;
      var dx = p.x - (b.x0 + b.x1) / 2;
      var dy = p.y - (b.y0 + b.y1) / 2;
      var d2 = dx * dx + dy * dy;
      if (!best || d2 < best.d2) best = { o: o, item: item, d2: d2 };
    });
    return best;
  }

  // The object there is something to do with whose standing picture is under
  // a point on the scene (L-941; paint.js standingAt), the front-most, or null.
  function standingObjectAt(s) {
    if (!battle.data) return null;
    var p = standUnits(s);
    var id = Loom.mapPaint.standingAt('battle:' + battle.data.id, p.x, p.y);
    if (!id) return null;
    var o = ((battle.data && battle.data.objects) || []).filter(function (x) {
      return x.id === id;
    })[0];
    var item = o && objectItem(o.id);
    return item ? { o: o, item: item, d2: 0 } : null;
  }

  var OBJECT_STATES = { locked: 'Locked.', closed: 'Closed.', open: 'Open.' };

  // Its card, across the top of its menu: its picture, what it looks like,
  // and what is known of it (its state; what it holds once opened).
  function objectCard(o, item) {
    var lines = [];
    if (o.state) {
      lines.push(
        o.state === 'open' && item.container && item.container.search
          ? 'Searched.'
          : OBJECT_STATES[o.state] || capitalise(o.state) + '.'
      );
    }
    if (o.contents) lines.push('It holds ' + o.contents + '.');
    // The items in it (L-773), sent once it is open.
    if ((o.items || []).length) lines.push('In it: ' + itemNames(o.items).join(', ') + '.');
    return {
      art: Loom.mapPaint.cardUrl(item, battle.data.objectKinds || null, battle.data.artSet || null),
      text: o.description || '',
      lines: lines,
    };
  }

  // The door under a point (within a fifth of a square of its line; on
  // artwork, L-961, within its doorway), or null.
  function doorAt(m) {
    var p = feetOf(m);
    return (
      doorsOf(battle.data).filter(function (dr) {
        var ends = endsOf(dr);
        var a = ends[0];
        var b = ends[1];
        var vx = b.x - a.x;
        var vy = b.y - a.y;
        var len2 = vx * vx + vy * vy || 1;
        var t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2));
        var dx = p.x - (a.x + t * vx);
        var dy = p.y - (a.y + t * vy);
        return (
          Math.sqrt(dx * dx + dy * dy) <= (artwork(battle.data) ? DOORWAY_HIT : DOOR_HIT) * MP.FEET
        );
      })[0] || null
    );
  }

  function doorStateWord(door) {
    return door.state === 'open' ? 'open' : door.state === 'locked' ? 'locked' : 'closed';
  }

  function whereTo(exit) {
    return exit.to === 'out'
      ? 'out of ' + (battle.data.host ? battle.data.host.name : 'here')
      : 'to ' + exit.to.name;
  }

  // What a square is: its title and facts, for the menu and the card; the
  // area it's in, if any (#670), after its square.
  // What a square is, with what lies there (L-773).
  function describe(cell) {
    var about = aboutSquare(cell);
    var lying = itemsAt(cell);
    if (lying.length) {
      about.facts =
        (about.facts ? about.facts + ' · ' : '') + 'Lying there: ' + itemNames(lying).join(', ');
    }
    return about;
  }

  function aboutSquare(cell) {
    var there = at(cell);
    var person = personAt(cell);
    var area = areaAt(cell);
    var coords = '(' + cell.x + ', ' + cell.y + ')' + (area ? ' · in ' + area.name : '');
    if (person) {
      return {
        title: person.name,
        facts: (there.feature ? 'At ' + there.feature.name + ' · ' : '') + coords,
        go: 'Go to ' + person.name,
      };
    }
    if (there.exit) {
      return {
        title: capitalise(there.exit.name),
        facts: 'Way out, ' + whereTo(there.exit) + ' · ' + coords,
        go: 'Go out by ' + there.exit.name,
      };
    }
    if (there.feature) {
      return {
        title: capitalise(there.feature.name),
        facts: 'Feature · ' + coords,
        go: 'Go to ' + there.feature.name,
      };
    }
    return {
      title: 'Square (' + cell.x + ', ' + cell.y + ')',
      facts: area ? 'In ' + area.name : '',
      go: 'Move here',
      coords: '(' + cell.x + ', ' + cell.y + ')',
    };
  }

  // Why a move to the selected square can't be made, or null.
  function refusal(cell) {
    return Loom.actions.moveRefusal(battle.preview, cell, battle.data.here);
  }

  // ── The click actions (L-741; click-actions.md §4.2) ─

  // The battle map's state for the actions' registry (actions.js): the turn,
  // the fight, and what a move needs noted for the token to walk it.
  function actionCtx() {
    var current = Loom.store.get();
    var m = current.map || {};
    var character = m.character;
    return {
      level: 'battle',
      busy: Boolean(state.turnInProgress),
      turn: battle.turn,
      combat: m.combat || null,
      fight: m.fight || null,
      // What they carry (L-774), for what is done with it.
      carrying: m.carrying || null,
      subdue: Boolean(current.ui && current.ui.subdue),
      // Prone or the like (L-834): standing up, for its cost.
      lying: ((character && character.conditions) || []).some(function (c) {
        return /standing up/.test(c.ap || '');
      }),
      before: function (built) {
        if (built.verb === 'move') battle.pending = { mapId: built.mapId, points: built.points };
      },
    };
  }

  // A square as the registry sees it: yours, someone's, or a square (with
  // its feature, if any), with what the menu knows of it.
  function squareThing(cell) {
    var d = battle.data;
    var seen = known(cell);
    // What lies there, to pick up (L-774).
    var lying = itemsAt(cell);
    if (same(cell, d.here)) {
      return { kind: 'self', cell: cell, here: d.here, seen: seen, lying: lying };
    }
    var base = {
      cell: cell,
      here: d.here,
      about: describe(cell),
      preview: battle.preview,
      seen: seen,
      mapId: d.id,
      lying: lying,
    };
    var person = personAt(cell);
    if (person) {
      var bands = {};
      var combat = combatOf();
      ((combat && combat.attacks) || []).forEach(function (a) {
        bands[a.id] = bandOf(a, person);
      });
      return Object.assign(base, { kind: 'person', person: person, bands: bands });
    }
    return Object.assign(base, { kind: 'square', feature: at(cell).feature || null });
  }

  /**
   * What is under a point, selected as a click selects it: a door, an object
   * there is something to do with, or a square (on someone, theirs), as
   * { thing, title, subtitle, card }; null off the grid.
   */
  function pickThing(point, view) {
    // What's under it (L-953): in isometric, the front-most thing drawn there;
    // a phone's tap picks the same way.
    var got = pickAt(M.toMap(view, point.x, point.y));
    var door = got.door;
    battle.selectedDoor = door ? door.id : null;
    if (door) {
      battle.selectedObject = null;
      battle.selected = null;
      battle.preview = null;
      Loom.map.render();
      return {
        thing: { kind: 'door', door: door, beside: besideDoor(door) },
        title: capitalise(door.name || 'the door'),
        subtitle: 'Door · ' + doorStateWord(door),
      };
    }
    // An object there is something to do with (L-926): its menu, with its card.
    var hit = got.object;
    battle.selectedObject = hit ? hit.o.id : null;
    if (hit) {
      battle.selected = null;
      battle.preview = null;
      Loom.map.render();
      return {
        thing: { kind: 'object', object: hit.o, item: hit.item, beside: besideObject(hit.item) },
        title: capitalise(hit.o.name),
        subtitle: 'Object' + (hit.o.state ? ' · ' + hit.o.state : ''),
        card: objectCard(hit.o, hit.item),
      };
    }
    // Someone's token, or the square: the square's menu (on someone, theirs).
    var cell = got.cell;
    battle.selected = cell || null;
    computePreview();
    Loom.map.render();
    if (!cell) return null;
    var about = describe(cell);
    return { thing: squareThing(cell), title: about.title, subtitle: about.facts || undefined };
  }

  /**
   * What is open within reach, for the Inventory panel (L-775): containers
   * standing open and people down and searched, each `{ key, name, items,
   * thing }`, `key` as the server is told it and `thing` as the registry sees
   * it.
   */
  function nearby() {
    var d = battle.data;
    if (!d || !d.here) return [];
    var boxes = (d.objects || [])
      .filter(function (o) {
        // Emptied, it still takes things: as the menu's Put something in.
        var item = o.state === 'open' && objectItem(o.id);
        return item && besideObject(item);
      })
      .map(function (o) {
        var item = objectItem(o.id);
        return {
          key: 'object:' + o.id,
          name: o.name,
          items: o.items || [],
          thing: { kind: 'object', object: o, item: item, beside: true },
        };
      });
    var fallen = (d.people || [])
      .filter(function (p) {
        return p.items && distance(p, d.here) <= 1;
      })
      .map(function (p) {
        return {
          key: 'person:' + p.id,
          name: p.name,
          items: p.items,
          thing: Object.assign({ bands: {} }, squareThing({ x: p.x, y: p.y }), {
            kind: 'person',
            person: p,
          }),
        };
      });
    return boxes.concat(fallen);
  }

  function openMenuFor(point, picked, ctx) {
    engine.openMenu(point, {
      title: picked.title,
      subtitle: picked.subtitle,
      card: picked.card,
      items: Loom.actions.entries(ctx || actionCtx(), picked.thing),
    });
  }

  // A click skips the token's walk ahead; true if one was skipped.
  function skipWalk() {
    if (!battle.anim) return false;
    battle.anim = null;
    changed();
    Loom.map.render();
    return true;
  }

  /** A click on the map (I2): a door, an object or a square, and a menu for it. */
  function tap(point, view) {
    if (!battle.data || skipWalk()) return;
    var picked = pickThing(point, view);
    if (picked) openMenuFor(point, picked);
  }

  /**
   * A double-click (CK1): the menu's first action, not the menu. On ground a
   * move, on a door opening or closing it, on an object its first action;
   * out of reach, a walk to the nearest square it can be done from (for
   * someone too far off to talk to, one in range that sees them; L-757).
   * Never an attack: on a foe, a move toward them. Where there's nothing it can do
   * (a turn under way, too few AP), the menu, saying why.
   */
  function doubleTap(point, view) {
    if (!battle.data) return;
    skipWalk();
    var picked = pickThing(point, view);
    if (!picked) return;
    var ctx = actionCtx();
    var first = Loom.actions.primary(ctx, picked.thing);
    if (first && !first.approach) {
      first.entry.onSelect();
      return;
    }
    if (first && approach(picked.thing, ctx)) return;
    // Nowhere to talk to them from: beside them, if there's a way.
    if (first && !first.entry.disabled) {
      first.entry.onSelect();
      return;
    }
    openMenuFor(point, picked, ctx);
  }

  // The squares a thing out of reach can be used from: either side of a
  // door; any square beside an object or a feature.
  function spotsFor(thing) {
    if (thing.kind === 'door') return doorSides(thing.door);
    var squares =
      thing.kind === 'object'
        ? objectSquares(thing.item)
        : thing.feature
          ? [{ x: thing.feature.x, y: thing.feature.y }]
          : [];
    var spots = [];
    squares.forEach(function (sq) {
      for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
          var c = { x: sq.x + dx, y: sq.y + dy };
          if (
            !spots.some(function (s) {
              return same(s, c);
            })
          ) {
            spots.push(c);
          }
        }
      }
    });
    return spots;
  }

  // Whether nothing that hides stands between two points, in feet: walls,
  // shut doors and tall objects, by what is seen of the map. The server's
  // sight (sight.js) sees round corners too, so it agrees wherever this does.
  function clearSight(compiled, a, b) {
    var p = [a.x, a.y];
    var q = [b.x, b.y];
    var geo = Loom.mapGeometry;
    if (geo.hits(compiled, p, q, { sight: true }).length) return false;
    return !compiled.objects.some(function (ob) {
      var kind = Loom.materials.objectKind(ob.item.kind);
      var hides =
        typeof ob.item.blocksSight === 'boolean'
          ? ob.item.blocksSight
          : Boolean(kind && kind.blocksSight);
      return (
        hides &&
        ob.rings.some(function (ring) {
          return ring.some(function (r, i) {
            return Boolean(geo.meet(p, q, r, ring[(i + 1) % ring.length]));
          });
        })
      );
    });
  }

  /**
   * The square to talk to someone from (L-757): the cheapest to walk to,
   * seen and free, within the talk range that sees them; null when no way
   * leads to one. The server's is worked out the same (reach.js).
   */
  function talkSpot(thing) {
    var d = battle.data;
    var range = Loom.actions.TALK_RANGE;
    var costTo = MP.costsFrom(planFor(null), hereFeet());
    var compiled = Loom.mapGeometry.compile(MP.geometryOf(d));
    var them = MP.centreOf(thing.cell);
    var spots = [];
    for (var y = Math.max(0, thing.cell.y - range); y <= thing.cell.y + range; y++) {
      for (var x = Math.max(0, thing.cell.x - range); x <= thing.cell.x + range; x++) {
        var c = { x: x, y: y };
        if (x >= d.width || y >= d.height || !known(c) || personAt(c)) continue;
        var cost = costTo(c);
        if (cost) spots.push({ cell: c, spot: cost.spot, weight: cost.weight });
      }
    }
    spots.sort(function (a, b) {
      return (
        a.weight - b.weight ||
        distance(a.cell, d.here) - distance(b.cell, d.here) ||
        a.cell.y - b.cell.y ||
        a.cell.x - b.cell.x
      );
    });
    for (var i = 0; i < spots.length; i++) {
      if (clearSight(compiled, spots[i].spot, them)) return spots[i].cell;
    }
    return null;
  }

  // The square to use a door, an object or a feature from: of those in the
  // grid, seen and free, the one the shortest way leads to, or null.
  function useSpot(thing) {
    var d = battle.data;
    var best = null;
    spotsFor(thing).forEach(function (c) {
      if (c.x < 0 || c.y < 0 || c.x >= d.width || c.y >= d.height) return;
      if (same(c, d.here) || !known(c) || personAt(c)) return;
      var move = moveTo(c, Infinity);
      if (!move || move.beside || !move.path || !same(move.goal, c)) return;
      if (!best || move.path.feet < best.feet) best = { cell: c, feet: move.path.feet };
    });
    return best && best.cell;
  }

  /**
   * Walks to the nearest square a thing can be used from (CK1), or someone
   * talked to from (L-757), moved to as a click's Move would (beyond this
   * turn, the rest kept as the plan). False when no way leads to any.
   */
  function approach(thing, ctx) {
    var cell = thing.kind === 'person' ? talkSpot(thing) : useSpot(thing);
    if (!cell) return false;
    var was = battle.selected;
    battle.selectedDoor = null;
    battle.selectedObject = null;
    battle.selected = cell;
    computePreview();
    Loom.map.render();
    var move = Loom.actions.entries(ctx, squareThing(cell)).filter(function (e) {
      return e.id === 'battle.move';
    })[0];
    if (!move || move.disabled) {
      battle.selected = was;
      computePreview();
      Loom.map.render();
      return false;
    }
    move.onSelect();
    return true;
  }

  // ── Fighting (L-828; combat UI2, TN5) ─────────────

  function combatOf() {
    var m = Loom.store.get().map;
    return (m && m.combat) || null;
  }

  function distance(a, b) {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  }

  // How far an attack reaches someone from here: 'reach', 'normal' or
  // 'long' (range), or null, as the server reads it: in feet, edge to edge
  // (map-paths.js bandOf; L-922).
  function bandOf(attack, person) {
    var d = battle.data;
    var me = { point: hereFeet(), width: d.size && d.size.width };
    return MP.bandOf(attack, me, { point: personFeet(person), width: person.width });
  }

  // ── Everyone else's turns, played out (L-828; UI3) ─

  /**
   * Plays out everyone else's turns on the map: one after another, each
   * fighter is ringed for a moment, their token walks its path, then its card
   * shows over it. Each starts from where the turn says they stood (`from`,
   * in sight; L-778), so it plays the same over the map from before the turn
   * or after it; someone the map doesn't show, as in an ambush or gone since,
   * is drawn there meanwhile. It waits for your own token's walk. Faster, or
   * reduced motion, skips it.
   *
   * Resolves when it is over, or skipped, or at once when there is nothing to
   * show.
   */
  function playOut(turns, faster) {
    skipPlayback();
    var d = battle.data;
    if (!d || faster || reducedMotion()) return Promise.resolve();
    // Where each stands, in feet (L-922).
    var where = {};
    (d.people || []).forEach(function (p) {
      if (p.x !== undefined) where[p.id] = personFeet(p);
    });
    var steps = [];
    var t = 0;
    turns.forEach(function (turn) {
      // The walk's points in feet; from before, its squares' centres.
      var path = turn.points || (turn.path || []).map(MP.centreOf);
      var stood = where[turn.id];
      var from = stood;
      if (turn.from && !(stood && same(MP.squareOf(stood), turn.from))) {
        from = MP.centreOf(turn.from);
      } else if (!turn.from && path.length) from = path[0]; // come from out of sight
      if (!from) return;
      if (!stood) appear(turn, MP.squareOf(from));
      var pts = [from].concat(path);
      var walk = (lengthOf(pts) / MP.FEET) * FOE_STEP_MS;
      var card = turn.attack && turn.attack.card ? cardText(turn) : null;
      // Nothing seen of it (they kept their guard up): no moment of its own.
      if (!walk && !card) return;
      steps.push({
        id: turn.id,
        pts: pts,
        t0: t + BEAT_MS,
        walk: walk,
        card: card,
        says: { name: turn.name || '', card: card, what: card ? turn.attack.card.name || '' : '' },
      });
      t += BEAT_MS + walk + (card ? CARD_MS : 0);
      where[turn.id] = pts[pts.length - 1];
    });
    if (!steps.length) return Promise.resolve();
    var anim = battle.anim;
    var walking = anim ? (lengthOf(anim.points) / MP.FEET) * STEP_MS : 0;
    return new Promise(function (resolve) {
      battle.playback = {
        steps: steps,
        t0: anim ? Math.max(now(), anim.t0 + walking) : now(),
        end: t,
        done: resolve,
        at: -1,
      };
      changed();
      window.requestAnimationFrame(playFrame);
    });
  }

  /** Ends a playback where it stands: whoever waits on it goes on. */
  function skipPlayback() {
    var pb = battle.playback;
    if (!pb) return;
    battle.playback = null;
    clearCards();
    var d = battle.data;
    if (d && d.lifted) {
      // Those only drawn for it go again, and the fog comes back.
      d.lifted = null;
      d.people = d.people.filter(function (p) {
        return !p.passing;
      });
      computeFog();
    }
    Loom.store.setUi({ playing: null });
    changed();
    Loom.map.render();
    pb.done();
  }

  // Someone the map doesn't show (L-778): stood where they were, on a square
  // lifted from the fog, while their turn plays out.
  function appear(turn, square) {
    var d = battle.data;
    var foe = turn.attack && turn.attack.target === 'player';
    d.people = (d.people || []).concat({
      id: turn.id,
      name: turn.name,
      x: square.x,
      y: square.y,
      passing: true,
      ...(foe ? { side: 'hostile' } : {}),
      ...(turn.token ? { token: turn.token } : {}),
    });
    d.lifted = { ...(d.lifted || {}), [square.x + ',' + square.y]: true };
    computeFog();
    changed();
  }

  /**
   * Stands the player where a turn's step left them (L-778), before the map
   * loads again: a fall is played out where it happened, not where they woke.
   */
  function placeYou(cell, point) {
    if (!battle.data || !cell) return;
    battle.data.here = { x: cell.x, y: cell.y };
    battle.data.herePoint = point || null;
    walkIfMoved();
    computeReach();
    computePreview();
    changed();
    Loom.map.render();
  }

  // A foe's card over its token: the roll against what it needed, and the hit.
  function cardText(turn) {
    var a = turn.attack;
    var c = a.card;
    return (
      c.total +
      (c.difficulty !== null && c.difficulty !== undefined ? ' vs ' + c.difficulty : '') +
      (a.hit ? ' · hit' + (a.damage ? ' ' + a.damage : '') : ' · miss')
    );
  }

  function playFrame() {
    var pb = battle.playback;
    if (!pb) return;
    var t = now() - pb.t0;
    if (t >= pb.end) {
      skipPlayback();
      return;
    }
    if (t >= 0) tellPlayback(pb, t);
    engine.draw();
    window.requestAnimationFrame(playFrame);
  }

  // Says whose turn is playing, for the bar under the map (L-778), and keeps
  // them in view: once as each turn begins, and once as its card shows.
  function tellPlayback(pb, t) {
    var i = pb.steps.length - 1;
    while (i > 0 && t < pb.steps[i].t0 - BEAT_MS) i--;
    var st = pb.steps[i];
    var struck = Boolean(st.card) && t >= st.t0 + st.walk;
    var at = i * 2 + (struck ? 1 : 0);
    if (at === pb.at) return;
    pb.at = at;
    Loom.store.setUi({
      playing: {
        name: st.says.name,
        what: st.says.what,
        card: struck ? st.says.card : null,
      },
    });
    if (Loom.map.keepInView)
      Loom.map.keepInView(sceneOf(struck ? st.pts[st.pts.length - 1] : st.pts[0]));
  }

  // Where each token is now along the playback, and the card showing.
  function drawPlayback(view) {
    var pb = battle.playback;
    var n = battle.nodes;
    var t = now() - pb.t0;
    clearCards();
    var at = {};
    pb.steps.forEach(function (st) {
      if (t < st.t0) {
        if (!at[st.id]) at[st.id] = spot(st.pts[0]);
        return;
      }
      var u = Math.min(1, (t - st.t0) / Math.max(1, st.walk));
      at[st.id] = spot(along(st.pts, lengthOf(st.pts) * u));
      if (st.card && t >= st.t0 + st.walk && t < st.t0 + st.walk + CARD_MS) {
        var node = Loom.draw.label(st.card, 12);
        node.style.fill = COLOURS.card;
        node.scale.set(1 / view.scale);
        // Over its disc, standing on its base (L-932).
        var held = battle.tokens[st.id];
        var r = held && held.container.__loomFoot ? held.container.__loomFoot : CELL * 0.32;
        var over = toScene(at[st.id]); // upright on the scene (L-951)
        node.position.set(over.x, over.y - r * Loom.draw.standHeight() - CELL * 0.3);
        n.cards.addChild(node);
      }
    });
    // The one whose turn is playing is ringed (L-932).
    var playing = null;
    pb.steps.forEach(function (st) {
      if (t >= st.t0 - BEAT_MS && t < st.t0 + st.walk + (st.card ? CARD_MS : 0)) playing = st.id;
    });
    Object.keys(at).forEach(function (id) {
      var token = battle.tokens[id];
      if (!token) return;
      token.container.visible = true;
      var foot = standToken(
        token.container,
        at[id],
        token.container.__loomFoot || 0,
        token.container.__loomStanding
      );
      if (token.person) {
        token.update(personToken(token.person, foot, token.radius, id === playing));
      } else token.container.position.set(foot.x, foot.y);
    });
  }

  function clearCards() {
    var n = battle.nodes;
    if (!n || !n.cards) return;
    n.cards.children.slice().forEach(function (node) {
      node.destroy();
    });
    n.cards.removeChildren();
  }

  /** A hover over the grid shows it can be clicked. */
  function hover(point, view) {
    if (!point || !battle.data) {
      engine.panelCursor('');
      if (battle.cursor) {
        battle.cursor = null;
        battle.cursorPick = null;
        fadeSoon();
      }
      if (battle.data) lightUp(null);
      return;
    }
    var got = pickAt(M.toMap(view, point.x, point.y));
    battle.cursor = feetOf(got.m);
    // What it would pick never fades for it (L-953): the wall in front does.
    battle.cursorPick = iso ? got.hit : null;
    fadeSoon();
    engine.panelCursor(got.hit || got.cell ? 'pointer' : '');
    // What a click would pick, lit (L-953; on artwork too, L-961).
    if (lights()) lightUp(got.hit ? { hit: got.hit } : got.cell ? { cell: got.cell } : null);
  }

  // ── The card ──────────────────────────────────────

  /** The card: what was clicked, or where you are (the turn is on the overlay, L-725). */
  function renderInfo(info) {
    info.innerHTML = '';
    renderCard(info);
  }

  function renderCard(info) {
    var d = battle.data;
    var door = battle.selectedDoor && doorById(battle.selectedDoor);
    if (door) {
      info.appendChild(el('h3', 'loom-map-info-name', capitalise(door.name || 'the door')));
      info.appendChild(el('p', 'loom-map-info-facts', 'Door · ' + doorStateWord(door)));
      if (!besideDoor(door)) {
        info.appendChild(el('p', 'loom-map-info-status', 'Walk beside it to open or close it.'));
      }
      return;
    }
    var object = battle.selectedObject && usable(battle.selectedObject);
    if (object) {
      info.appendChild(el('h3', 'loom-map-info-name', capitalise(object.name)));
      info.appendChild(
        el('p', 'loom-map-info-facts', 'Object' + (object.state ? ' · ' + object.state : ''))
      );
      var item = objectItem(object.id);
      if (item && !besideObject(item)) {
        info.appendChild(el('p', 'loom-map-info-status', 'Walk beside it to use it.'));
      }
      return;
    }
    var cell = battle.selected;
    if (!cell) {
      var here = at(d.here);
      var where =
        "You're at (" +
        d.here.x +
        ', ' +
        d.here.y +
        ')' +
        (here.feature ? ', at ' + here.feature.name : '') +
        (areaAt(d.here) ? ', in ' + areaAt(d.here).name : '') +
        (d.host ? (areaAt(d.here) ? ' of ' : ' in ') + d.host.name : '') +
        '. ';
      var ways = d.exits.length
        ? ' Ways out: ' +
          listOf(
            d.exits.map(function (e) {
              return e.name;
            })
          ) +
          '.'
        : '';
      info.appendChild(
        el('p', 'loom-map-hint', where + 'Click a square for what you can do.' + ways)
      );
      if (d.people.length) {
        info.appendChild(
          el(
            'p',
            'loom-map-info-facts',
            'Here: ' +
              listOf(
                d.people.map(function (p) {
                  return p.name;
                })
              ).replace(/ or /, ' and ') +
              '.'
          )
        );
      }
      return;
    }
    var about = describe(cell);
    info.appendChild(el('h3', 'loom-map-info-name', about.title));
    if (about.facts) info.appendChild(el('p', 'loom-map-info-facts', about.facts));
    var no = refusal(cell);
    info.appendChild(
      no
        ? el('p', 'loom-map-info-status', no)
        : el('p', 'loom-map-info-facts', costLine(battle.preview))
    );
  }

  // What a move costs, and when it gets there: "8 AP · this turn".
  function costLine(preview) {
    return Loom.actions.costLine({ turn: battle.turn }, preview);
  }

  /** Continue (L-613): walks the kept plan, the token walking it as it lands. */
  function continuePlan() {
    var turn = battle.turn;
    if (battle.data && turn && turn.plan && turn.plan.to) {
      // Where the plan heads, walked as far as this turn goes, for the token.
      var move = moveTo(turn.plan.to, movementLeft());
      if (move && move.path) battle.pending = { mapId: battle.data.id, points: walkedPoints(move) };
    }
    Loom.play.continuePlan();
  }

  /**
   * The minimap's view of the map, on the scene: the grid (in isometric, its
   * diamond: `rect` round it, `shape` its corners), the people in sight and you.
   */
  function minimap() {
    var d = battle.data;
    var points = (d.people || [])
      .filter(function (p) {
        return p.x !== undefined;
      })
      .map(function (p) {
        var c = toScene(centre(p));
        return { x: c.x, y: c.y, colour: '#4db6ac', r: 2.5 };
      });
    var me = sceneOf(hereFeet());
    points.push({ x: me.x, y: me.y, colour: '#ffffff', r: 3.5, ring: '#ffb74d' });
    var rect = { x: PAD, y: TOP, width: d.width * CELL, height: d.height * CELL, fill: '#1a1f2c' };
    if (iso) {
      var corners = [
        { x: PAD, y: TOP },
        { x: PAD + d.width * CELL, y: TOP },
        { x: PAD + d.width * CELL, y: TOP + d.height * CELL },
        { x: PAD, y: TOP + d.height * CELL },
      ].map(toScene);
      var span = (d.width + d.height) * CELL;
      rect = { x: PAD, y: isoOrigin().y, width: span, height: span / 2, fill: rect.fill };
      rect.shape = corners;
    }
    return { rect: rect, points: points };
  }

  // Switches the isometric view on or off (L-951; `?view=iso` sets it at
  // first): the map is drawn again in it, and the drawer frames it afresh.
  // Artwork stays flat (AW1), and takes the view asked for once left.
  function setIso(on) {
    on = Boolean(on);
    if (on === isoWanted) return;
    isoWanted = on;
    var was = iso;
    applyView();
    if (iso === was) return;
    TOP = topOf(battle.data);
    changed();
  }

  // ── Walls low (IS4; L-953) ────────────────────────

  // The player's own choice on this device.
  function wallsKey() {
    return WALLS_LOW_KEY + ((state && state.uid) || 'anyone');
  }

  /** Whether every wall is drawn as a low stub (the walls-low button; L-953). */
  function wallsLow() {
    if (battle.wallsLow === null) {
      try {
        battle.wallsLow = window.localStorage.getItem(wallsKey()) === '1';
      } catch {
        battle.wallsLow = false;
      }
    }
    return battle.wallsLow;
  }

  /** Drops every wall to a stub, or raises them again; remembered on the device. */
  function setWallsLow(on) {
    on = Boolean(on);
    if (on === wallsLow()) return;
    battle.wallsLow = on;
    try {
      window.localStorage.setItem(wallsKey(), on ? '1' : '0');
    } catch {
      // Storage off (a private window): it holds for this visit only.
    }
    battle.paintedFor = null;
    changed();
    engine.draw();
  }

  function capitalise(text) {
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
  }

  // The ambient touches (K3; L-727): the mist over unseen ground drifts to
  // and fro, thinning and thickening as it goes.
  function ambient(container, t) {
    var n = battle.nodes;
    if (!n || !battle.data || !n.mist.visible) return false;
    var phase = (t * 2 * Math.PI) / MIST_PERIOD;
    n.mist.alpha = 0.55 + 0.45 * Math.sin(phase);
    n.mist.position.set(
      PAD + Math.sin(phase / 2) * CELL * 0.35,
      TOP + Math.cos(phase / 3) * CELL * 0.2
    );
    return true;
  }

  engine.addLayer('battle', {
    ambient: ambient,
    draw: draw,
    light: light,
  });

  Loom.battle = {
    actionCtx: actionCtx,
    nearby: nearby,
    setData: setData,
    reset: reset,
    bounds: bounds,
    framePoints: framePoints,
    herePoint: herePoint,
    /**
     * A point in feet (L-922) on the scene the camera sees: where to click
     * it (in isometric, its point on the isometric screen; L-951).
     */
    mapPoint: sceneOf,
    /** A point on the scene back on the floor, in feet (L-951), for tests. */
    floorPoint: function (s) {
      return feetOf(toGrid(s));
    },
    setIso: setIso,
    wallsLow: wallsLow,
    setWallsLow: setWallsLow,
    /**
     * What a click at a screen point would pick (L-953), for tests: { door },
     * { object }, { person } (an id, or 'you') or { cell }; null off the map.
     */
    picks: function (point) {
      var view = engine.camera && engine.camera.view;
      if (!battle.data || !view) return null;
      var got = pickAt(M.toMap(view, point.x, point.y));
      if (got.door) return { door: got.door.id };
      if (got.object) return { object: got.object.o.id };
      if (got.person) return { person: got.person.id || got.person.name };
      if (got.you) return { person: 'you' };
      return got.cell ? { cell: got.cell } : null;
    },
    /** What the hover lights now (L-953), for tests: { hit } or { cell }, or null. */
    lit: function () {
      return battle.lit;
    },
    /** The names written on the map now, for tests (L-773). */
    names: function () {
      return ((battle.nodes && battle.nodes.labels.children) || []).map(function (text) {
        return text.text;
      });
    },
    /** What a suggestion lights now (L-744), for tests: { hit, cell? } or null. */
    suggested: function () {
      return suggestedLit();
    },
    light: light,
    /** Whether grid maps are drawn in the isometric view (L-951). */
    iso: function () {
      return iso;
    },
    /**
     * What's drawn upright on the scene, for tests (L-951): your token's
     * foot, the names and foes' cards ({ text, x, y }), whether the grid
     * (in isometric, the 5 ft diamonds) shows, whether the hover's
     * outline is drawn (L-953), the grid's painting's place (L-955; its
     * artwork too, L-961) and whether the fog's dark and dimming show.
     */
    drawn: function () {
      var n = battle.nodes;
      if (!n) return null;
      var text = function (node) {
        return { text: node.text, x: node.position.x, y: node.position.y };
      };
      return {
        you: { x: n.you.container.position.x, y: n.you.container.position.y },
        labels: n.labels.children.map(text),
        cards: n.cards.children.map(text),
        grid: Boolean(battle.gridShown),
        lit: Boolean(battle.litKey), // the hover's outline drawn (L-953)
        fog: { dark: n.fogDark.visible, dim: n.fogDim.visible },
        // The grid's painting (a floor painting, L-955, or artwork, L-961),
        // where it lies on the floor in feet, or null when none is drawn.
        art: n.art.visible
          ? {
              x0: ((n.art.position.x - PAD) * MP.FEET) / CELL,
              y0: ((n.art.position.y - TOP) * MP.FEET) / CELL,
              x1: ((n.art.position.x + n.art.width - PAD) * MP.FEET) / CELL,
              y1: ((n.art.position.y + n.art.height - TOP) * MP.FEET) / CELL,
            }
          : null,
      };
    },
    selectHere: function () {
      selectHere();
      battle.selectedDoor = null;
      battle.selectedObject = null;
      computePreview();
    },
    tap: tap,
    doubleTap: doubleTap,
    hover: hover,
    continuePlan: continuePlan,
    playOut: playOut,
    skipPlayback: skipPlayback,
    placeYou: placeYou,
    /** Whether everyone else's turns are playing out on the map now (L-828). */
    playing: function () {
      return Boolean(battle.playback);
    },
    minimap: minimap,
    renderInfo: renderInfo,
    current: function () {
      return battle.data;
    },
    /**
     * The tokens drawn (L-932), for tests: each person's id, whether their
     * picture shows, whether they stand, their radius in map coordinates
     * and where their foot is, and the badge they carry (L-755), or null.
     */
    tokens: function () {
      return Object.keys(battle.tokens)
        .filter(function (id) {
          return battle.tokens[id].container.visible;
        })
        .map(function (id) {
          var t = battle.tokens[id];
          return {
            id: id,
            pictured: t.pictured,
            badge: t.badge,
            standing: Boolean(t.container.__loomStanding),
            radius: t.container.__loomFoot,
            x: t.container.position.x,
            y: t.container.position.y,
          };
        });
    },
  };
})();
