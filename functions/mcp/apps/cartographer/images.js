'use strict';

const { PNG } = require('pngjs');
const jpeg = require('jpeg-js');
const { pngDimensions } = require('../../../cartographer/service');
const { isSvg, normaliseColours } = require('../../../cartographer/svg');
const mapAreas = require('../../../loom-canon/map-areas');
const { pairsOf } = require('../../../loom-canon/routes');
const layerGeometry = require('../../../loom-canon/layer-geometry');
const { makePainter } = require('./geometry-image');
const geo = require('../../../loom-canon/map-geometry');

// Images Claude can see (planning/the-loom-layered-worlds.md §9; L-355 /
// #417): a town's art, a battle map's art, or the world map, scaled down for
// viewing and returned as an image in the tool result. Towns and battle maps
// carry an overlay for checking placement: the grid with coordinate labels,
// and numbered markers (with a legend) for what has been placed. Without art,
// a town or battle map is drawn on a plain background, so a layout can be
// checked before any art exists.
//
// PNG art is read with pngjs, SVG art (L-356) rasterised with resvg; the
// result is JPEG (jpeg-js). Digits come from a tiny built-in font, so the
// overlay depends on no system fonts.

const MAX_SIDE = 1568; // the long side Claude sees best
const MAX_PIXELS = 36e6; // larger images are refused rather than decoded
const QUALITY = 82;

const COLOURS = {
  plain: [26, 31, 44],
  gridLine: [255, 255, 255, 60],
  gridMajor: [255, 255, 255, 120],
  label: [255, 255, 255, 255],
  labelBack: [10, 14, 26, 200],
  entry: [102, 187, 106, 255],
  exit: [239, 83, 80, 255],
  feature: [255, 183, 77, 255],
  place: [129, 212, 250, 255],
  wayIn: [128, 203, 196, 255],
  link: [255, 255, 255, 150],
  // People (L-684): the grid view's teal, as diamonds, apart from every place;
  // on a battle map coloured by side (L-394): foes red, friends green, the
  // wary yellow, everyone else teal.
  person: [77, 182, 172, 255],
  hostile: [229, 115, 115, 255],
  party: [129, 199, 132, 255],
  wary: [255, 235, 59, 255],
  // The player's own token (L-733), as the Loom rings it: white.
  you: [255, 255, 255, 255],
  unseen: [0, 0, 0, 150],
  // Areas (#670): violet outlines, apart from every marker.
  area: [179, 157, 219, 255],
  outline: [10, 14, 26, 255],
  // Layers (L-623): walls, doors and obstacles.
  wall: [255, 255, 255, 255],
  door: [255, 183, 77, 255],
  solid: [12, 14, 20, 215],
  low: [205, 170, 125, 210],
  difficult: [190, 190, 190, 190],
  // Town ground (L-654): see-through over the art, so it can be lined up.
  building: [176, 112, 72, 170],
  buildingEdge: [240, 190, 150, 255],
  water: [40, 110, 230, 150],
  waterEdge: [120, 180, 255, 255],
  bridge: [222, 184, 110, 220],
  ford: [190, 235, 255, 190],
  crossingEdge: [255, 236, 179, 255],
  townWall: [235, 235, 235, 255],
};

// ── A canvas of RGBA pixels ───────────────────────────────────────────────

function canvas(width, height, rgb) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = rgb[0];
    data[i * 4 + 1] = rgb[1];
    data[i * 4 + 2] = rgb[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function blend(c, x, y, [r, g, b, a = 255]) {
  x = Math.round(x);
  y = Math.round(y);
  if (x < 0 || y < 0 || x >= c.width || y >= c.height) return;
  const i = (y * c.width + x) * 4;
  const k = a / 255;
  c.data[i] = Math.round(r * k + c.data[i] * (1 - k));
  c.data[i + 1] = Math.round(g * k + c.data[i + 1] * (1 - k));
  c.data[i + 2] = Math.round(b * k + c.data[i + 2] * (1 - k));
  c.data[i + 3] = 255;
}

function fillRect(c, x0, y0, w, h, colour) {
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(c.height, Math.ceil(y0 + h)); y++) {
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(c.width, Math.ceil(x0 + w)); x++) {
      blend(c, x, y, colour);
    }
  }
}

function fillCircle(c, cx, cy, r, colour) {
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) blend(c, x, y, colour);
    }
  }
}

function line(c, x0, y0, x1, y1, colour, width = 1) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  const half = (width - 1) / 2;
  for (let s = 0; s <= steps; s++) {
    const x = x0 + ((x1 - x0) * s) / steps;
    const y = y0 + ((y1 - y0) * s) / steps;
    fillRect(c, x - half, y - half, width, width, colour);
  }
}

// Fills a polygon ([{ x, y }] in pixels), a row at a time: pixels whose
// centres are inside it (even-odd).
function fillPolygon(c, points, colour) {
  const ys = points.map((p) => p.y);
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(c.height - 1, Math.ceil(Math.max(...ys)));
  for (let y = y0; y <= y1; y++) {
    const cy = y + 0.5;
    const xs = [];
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i];
      const b = points[j];
      if (a.y > cy !== b.y > cy) xs.push(a.x + ((cy - a.y) * (b.x - a.x)) / (b.y - a.y));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k] - 0.5));
      const to = Math.min(c.width - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = from; x <= to; x++) blend(c, x, y, colour);
    }
  }
}

function outline(c, points, colour, width, closed = true) {
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    line(c, a.x, a.y, b.x, b.y, colour, width);
  }
}

// A town's ground (L-654; loom-canon/ground.js) drawn on the town square at
// k pixels a unit: water, then crossings over it, then buildings, then walls
// as thick lines on top. Returns how many of each were drawn.
function drawGround(c, given, k) {
  const scaled = (shape) => (shape.points || []).map((p) => ({ x: p.x * k, y: p.y * k }));
  const edge = Math.max(1, Math.round(c.width / 800));
  const counts = {};
  const polygons = (kind, fill, rim) => {
    const list = given[kind] || [];
    for (const shape of list) {
      const points = scaled(shape);
      if (points.length < 3) continue;
      fillPolygon(c, points, typeof fill === 'function' ? fill(shape) : fill);
      outline(c, points, rim, edge);
    }
    counts[kind] = list.length;
  };
  polygons('water', COLOURS.water, COLOURS.waterEdge);
  polygons(
    'crossings',
    (shape) => (shape.kind === 'ford' ? COLOURS.ford : COLOURS.bridge),
    COLOURS.crossingEdge
  );
  polygons('buildings', COLOURS.building, COLOURS.buildingEdge);
  const walls = given.walls || [];
  const thick = Math.max(3, Math.round(c.width / 200));
  for (const shape of walls) outline(c, scaled(shape), COLOURS.townWall, thick, false);
  counts.walls = walls.length;
  return counts;
}

// Digits, 3 × 5, one string of bits per row.
const DIGITS = {
  0: ['111', '101', '101', '101', '111'],
  1: ['010', '110', '010', '010', '111'],
  2: ['111', '001', '111', '100', '111'],
  3: ['111', '001', '111', '001', '111'],
  4: ['101', '101', '111', '001', '001'],
  5: ['111', '100', '111', '001', '111'],
  6: ['111', '100', '111', '101', '111'],
  7: ['111', '001', '010', '010', '010'],
  8: ['111', '101', '111', '101', '111'],
  9: ['111', '101', '111', '001', '111'],
  // A point and a cross, for sizes in feet ("2.5x3").
  '.': ['000', '000', '000', '000', '010'],
  x: ['000', '101', '010', '101', '000'],
};

/** Draws a number on a dark box, its top-left at (x, y); returns its width. */
function number(c, value, x, y, scale = 2) {
  const digits = String(value).split('');
  const w = digits.length * 4 * scale + scale;
  const h = 7 * scale;
  fillRect(c, x, y, w, h, COLOURS.labelBack);
  digits.forEach((d, i) => {
    (DIGITS[d] || []).forEach((row, ry) => {
      row.split('').forEach((bit, rx) => {
        if (bit === '1') {
          fillRect(
            c,
            x + scale + (i * 4 + rx) * scale,
            y + scale + ry * scale,
            scale,
            scale,
            COLOURS.label
          );
        }
      });
    });
  });
  return w;
}

// Digits large enough to read at the image's size.
const labelScale = (c) => Math.max(2, Math.round(Math.min(c.width, c.height) / 300));

// A filled diamond of half-width r about (cx, cy).
function fillDiamond(c, cx, cy, r, colour) {
  for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) {
    const half = r - Math.abs(dy);
    if (half < 0) continue;
    fillRect(c, cx - half, cy + dy, 2 * half + 1, 1, colour);
  }
}

// A person's token (L-932; planning/tokens.md §4.2), as the Loom draws it
// from above: a disc as wide as they are, ringed in their side's colour, with
// their picture inside at its crop (`token`: { image: { width, height, data
// }, crop }), else plain.
function drawToken(c, cx, cy, r, colour, token) {
  fillCircle(c, cx, cy, r + 1, COLOURS.outline);
  fillCircle(c, cx, cy, r, colour);
  const image = token && token.image;
  if (!image) return;
  const inner = Math.max(1, r * 0.8);
  const crop = token.crop || {};
  const zoom = typeof crop.zoom === 'number' && crop.zoom >= 1 ? crop.zoom : 1;
  const k = Math.min(image.width, image.height) / zoom / (2 * inner); // image px a canvas px
  const ox = (typeof crop.x === 'number' ? crop.x : 0.5) * image.width;
  const oy = (typeof crop.y === 'number' ? crop.y : 0.5) * image.height;
  fillCircle(c, cx, cy, inner + 1, COLOURS.outline);
  for (let dy = -Math.ceil(inner); dy <= Math.ceil(inner); dy++) {
    for (let dx = -Math.ceil(inner); dx <= Math.ceil(inner); dx++) {
      if (dx * dx + dy * dy > inner * inner) continue;
      const sx = Math.floor(ox + dx * k);
      const sy = Math.floor(oy + dy * k);
      if (sx < 0 || sy < 0 || sx >= image.width || sy >= image.height) continue;
      const i = (sy * image.width + sx) * 4;
      blend(c, cx + dx, cy + dy, [
        image.data[i],
        image.data[i + 1],
        image.data[i + 2],
        image.data[i + 3],
      ]);
    }
  }
}

// A numbered marker: a shape at (x, y), its number beside it; a token
// (L-932) its radius in `size`.
function marker(c, x, y, n, shape, colour, size, token) {
  const r = Math.max(4, size);
  if (shape === 'token') {
    drawToken(c, x, y, r, colour, token);
  } else if (shape === 'diamond') {
    fillDiamond(c, x, y, r + 2, COLOURS.outline);
    fillDiamond(c, x, y, r, colour);
  } else if (shape === 'square') {
    fillRect(c, x - r - 1, y - r - 1, 2 * r + 2, 2 * r + 2, COLOURS.outline);
    fillRect(c, x - r, y - r, 2 * r, 2 * r, colour);
  } else {
    fillCircle(c, x, y, r + 1, COLOURS.outline);
    fillCircle(c, x, y, r, colour);
  }
  number(c, n, x + r + 2, y - r - 2, labelScale(c));
}

// The geometry's colours and shapes (L-929; ./geometry-image.js), on these helpers.
const painter = makePainter({ fillRect, fillCircle, line, number, labelScale });
const FEET = 5; // a square of a grid

// ── PNG in, JPEG out ──────────────────────────────────────────────────────

// Art bytes (PNG, or SVG text) as pixels on the plain background: any
// transparency is blended onto it, so see-through art never shows as black.
function decode(art) {
  const bytes = Buffer.from(art);
  let png = bytes;
  if (isSvg(bytes)) {
    const { Resvg } = require('@resvg/resvg-js');
    let rendered;
    try {
      // Hex colours with alpha as rgba() (#744), for any renderer.
      const text = normaliseColours(bytes.toString('utf8'));
      const probe = new Resvg(text);
      const long = Math.max(probe.width, probe.height) || 1;
      const side = (n) => Math.max(1, Math.round((n / long) * MAX_SIDE));
      rendered = new Resvg(text, {
        fitTo:
          probe.width >= probe.height
            ? { mode: 'width', value: side(probe.width) }
            : { mode: 'height', value: side(probe.height) },
      }).render();
    } catch (err) {
      throw new Error(`the SVG could not be drawn (${err.message})`);
    }
    png = rendered.asPng();
  }
  const size = pngDimensions(png.subarray(0, 24));
  if (!size) throw new Error('not a PNG');
  if (size.width * size.height > MAX_PIXELS) {
    const err = new Error(`too large to view (${size.width} × ${size.height})`);
    err.tooLarge = true;
    throw err;
  }
  const { width, height, data } = PNG.sync.read(png);
  const [r, g, b] = COLOURS.plain;
  for (let i = 0; i < width * height; i++) {
    const a = data[i * 4 + 3] / 255;
    if (a === 1) continue;
    data[i * 4] = Math.round(data[i * 4] * a + r * (1 - a));
    data[i * 4 + 1] = Math.round(data[i * 4 + 1] * a + g * (1 - a));
    data[i * 4 + 2] = Math.round(data[i * 4 + 2] * a + b * (1 - a));
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

// Scales an image down (area averaging) so its long side is at most `max`.
function scaleDown(img, max = MAX_SIDE) {
  const ratio = Math.min(1, max / Math.max(img.width, img.height));
  if (ratio === 1) return img;
  const w = Math.max(1, Math.round(img.width * ratio));
  const h = Math.max(1, Math.round(img.height * ratio));
  // Whole-number sums: a 4K image's sums in 32 bits take half the memory.
  const sums = new Uint32Array(w * h * 4);
  for (let y = 0; y < img.height; y++) {
    const ty = Math.min(h - 1, Math.floor((y * h) / img.height));
    for (let x = 0; x < img.width; x++) {
      const tx = Math.min(w - 1, Math.floor((x * w) / img.width));
      const s = (y * img.width + x) * 4;
      const t = (ty * w + tx) * 4;
      sums[t] += img.data[s];
      sums[t + 1] += img.data[s + 1];
      sums[t + 2] += img.data[s + 2];
      sums[t + 3] += 1;
    }
  }
  const out = canvas(w, h, [0, 0, 0]);
  for (let i = 0; i < w * h; i++) {
    const n = sums[i * 4 + 3] || 1;
    out.data[i * 4] = sums[i * 4] / n;
    out.data[i * 4 + 1] = sums[i * 4 + 1] / n;
    out.data[i * 4 + 2] = sums[i * 4 + 2] / n;
  }
  return out;
}

function encode(c) {
  return jpeg.encode({ data: c.data, width: c.width, height: c.height }, QUALITY).data;
}

// Draws `img` into `c`, scaled to the box (x, y, w, h).
function drawInto(c, img, x0, y0, w, h) {
  for (let y = 0; y < Math.round(h); y++) {
    const sy = Math.min(img.height - 1, Math.floor((y * img.height) / h));
    for (let x = 0; x < Math.round(w); x++) {
      const sx = Math.min(img.width - 1, Math.floor((x * img.width) / w));
      const s = (sy * img.width + sx) * 4;
      blend(c, x0 + x, y0 + y, [img.data[s], img.data[s + 1], img.data[s + 2], 255]);
    }
  }
}

// ── What Claude sees ──────────────────────────────────────────────────────

// A line along the grid between two corners: a dark edge under a bright core.
function gridLine(c, a, b, cw, ch, colour, width) {
  line(c, a.x * cw, a.y * ch, b.x * cw, b.y * ch, COLOURS.outline, width + 2);
  line(c, a.x * cw, a.y * ch, b.x * cw, b.y * ch, colour, width);
}

// How many each list of a geometry has, for the legend.
function countsOf(geometry) {
  return Object.fromEntries(
    Object.keys(geometry || {})
      .filter((k) => Array.isArray(geometry[k]) && geometry[k].length)
      .map((k) => [k, geometry[k].length])
  );
}

/**
 * A grid's floors alone (isometric-view.md §4.4, C4; L-955): its ground and
 * lines in flat colour by material, filling the image, with no grid, rims,
 * markers, walls, doors or objects, and what is hidden left out. The guide
 * `studio_generate` paints a floor painting over, and view_image's `floor`.
 * Returns { canvas, cell } (pixels a square).
 */
function floorCanvas(map, { materials = [] } = {}) {
  const long = Math.max(map.width, map.height);
  const cell = Math.max(4, Math.min(64, Math.floor(1024 / long)));
  const base = canvas(map.width * cell, map.height * cell, COLOURS.plain);
  const scale = { x: cell / FEET, y: cell / FEET };
  painter.paintUnder(base, map.geometry || {}, scale, {
    art: false,
    heights: false,
    hidden: false,
    guide: true,
    materials,
  });
  return { canvas: base, cell };
}

/** The floor guide as a PNG, for the model to read (a floor painting's reference). */
function floorGuide(map, options) {
  const { canvas: c } = floorCanvas(map, options);
  const png = new PNG({ width: c.width, height: c.height });
  c.data.copy(png.data);
  return PNG.sync.write(png);
}

/**
 * Artwork's guide (isometric-view.md §4.7, AW1; L-961): a grid drawn from its
 * data as view_image shows it, without the grid, numbers or markers: its
 * floors in flat colour by material, then its walls, doors (closed, as the
 * map has them) and windows as edges and its objects as their footprints, as
 * players see it (what is hidden left out, a hidden door drawn as its wall).
 * The guide `studio_generate` paints a battle map's artwork over. PNG bytes.
 */
function layoutGuide(map, { materials = [] } = {}) {
  const { canvas: c, cell } = floorCanvas(map, { materials });
  painter.paintOver(
    c,
    map.geometry || {},
    { x: cell / FEET, y: cell / FEET },
    {
      hidden: false,
      layout: true,
    }
  );
  const png = new PNG({ width: c.width, height: c.height });
  c.data.copy(png.data);
  return PNG.sync.write(png);
}

/** The floors as Claude sees them: view_image of a grid with `floor`. */
function renderFloors(map, options) {
  const { canvas: c, cell } = floorCanvas(map, options);
  return {
    jpeg: encode(c),
    legend: {
      of: 'battleMap',
      id: map.id,
      name: map.name,
      floor: true,
      grid: { width: map.width, height: map.height },
      image: { width: c.width, height: c.height },
      cellSize: { width: cell, height: cell },
      reading:
        'Only the floors, in flat colour by material, as the guide a floor painting is made ' +
        'over (studio_generate from this battle map with floor: true): no grid, walls, doors, ' +
        'objects or markers. A cell is cellSize pixels across (5 ft).',
    },
  };
}

/**
 * A battle map: its art (stretched to the grid, as the grid view draws it) or
 * a plain background, the grid with every fifth line labelled, its layers
 * (L-623: obstacles shaded by kind, walls in white, doors in amber), and
 * numbered markers for entries, exits, features, doors, obstacles and the
 * people standing on it (L-684: `people`, [{ id, name, x, y, at }], `at` the
 * place whose copy of the map they stand on).
 */
function renderBattleMap(
  map,
  art,
  people = [],
  { sight = null, heights = true, hidden = true, sizes = false, nameOf = null } = {}
) {
  // Its walls, doors and obstacles in squares and corners, read back from
  // its geometry (L-928), as the grid tools take them.
  if (!layerGeometry.hasLayers(map)) map = { ...map, ...layerGeometry.layersOf(map.geometry) };
  let base;
  if (art) {
    base = scaleDown(decode(art));
  } else {
    const cell = Math.max(12, Math.min(48, Math.floor(1200 / Math.max(map.width, map.height))));
    base = canvas(map.width * cell, map.height * cell, COLOURS.plain);
  }
  const cw = base.width / map.width;
  const ch = base.height / map.height;
  // Its geometry (L-929): floors, lines and dark areas under the grid, the rest
  // over it below. Pixels a foot, a square being 5 ft.
  const scale = { x: cw / FEET, y: ch / FEET };
  const geometry = map.geometry || {};
  const under = painter.paintUnder(base, geometry, scale, { art: Boolean(art), heights, hidden });
  for (let gx = 0; gx <= map.width; gx++) {
    const major = gx % 5 === 0 || gx === map.width;
    line(base, gx * cw, 0, gx * cw, base.height - 1, major ? COLOURS.gridMajor : COLOURS.gridLine);
  }
  for (let gy = 0; gy <= map.height; gy++) {
    const major = gy % 5 === 0 || gy === map.height;
    line(base, 0, gy * ch, base.width - 1, gy * ch, major ? COLOURS.gridMajor : COLOURS.gridLine);
  }
  const ls = labelScale(base);
  for (let gx = 0; gx < map.width; gx += 5) number(base, gx, gx * cw + 2, 2, ls);
  for (let gy = 5; gy < map.height; gy += 5) number(base, gy, 2, gy * ch + 2, ls);

  // Walls, doors, windows, objects and the rest of the geometry (L-929), at any
  // angle, over the grid. Their markers are numbered after the others below.
  const queued = [];
  painter.paintOver(
    base,
    geometry,
    scale,
    {
      hidden,
      sizes,
      nameOf,
      skipDoors: (map.doors || []).map((d) => d.id),
      // The obstacles the grid tools number (made into objects, `layer-` before the id).
      skipObjects: (map.obstacles || []).flatMap((o) => [o.id, 'layer-' + o.id]),
    },
    (type, info, x, y, shape, colour) => {
      queued.push({ type, info, x, y, shape, colour });
      return 0;
    }
  );
  // Areas (#670): their outlines, apart from the walls by colour.
  const thick = Math.max(3, Math.round(Math.min(cw, ch) / 8));
  const areaLine = Math.max(2, Math.round(thick / 2));
  (map.areas || []).forEach((a) => {
    const corners = a.polygon || [];
    corners.forEach((p, i) => {
      gridLine(base, p, corners[(i + 1) % corners.length], cw, ch, COLOURS.area, areaLine);
    });
  });

  // What can be seen from an entry (L-394): the rest shaded.
  if (sight) {
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        if (!sight.seen[x + ',' + y]) {
          fillRect(base, x * cw, y * ch, Math.ceil(cw), Math.ceil(ch), COLOURS.unseen);
        }
      }
    }
  }

  const markers = [];
  const add = (type, item, shape, colour, token) => {
    const n = markers.length + 1;
    markers.push({
      n,
      type,
      id: item.id,
      ...(item.name ? { name: item.name } : {}),
      cell: { x: item.x, y: item.y },
    });
    // A token as wide as they are (L-932), at least as today's discs.
    const size =
      shape === 'token'
        ? Math.max(4, (Math.max(item.width || 0, 3.2) / FEET / 2) * Math.min(cw, ch))
        : Math.max(4, Math.min(cw, ch) / 3);
    marker(base, (item.x + 0.5) * cw, (item.y + 0.5) * ch, n, shape, colour, size, token);
  };
  (map.entries || []).forEach((e) => add('entry', e, 'circle', COLOURS.entry));
  (map.exits || []).forEach((e) => add('exit', e, 'square', COLOURS.exit));
  (map.features || []).forEach((f) => add('feature', f, 'circle', COLOURS.feature));
  people.forEach((p) => {
    add(p.figure ? 'figure' : 'person', p, 'token', COLOURS[p.side] || COLOURS.person, p.token);
    const m = markers[markers.length - 1];
    if (p.token && p.token.image) m.token = true;
    if (p.at) m.at = p.at;
    if (p.side) m.side = p.side;
    if (p.figure) m.group = p.figure;
    if (sight) m.seen = Boolean(sight.seen[p.x + ',' + p.y]);
  });
  // Areas are numbered at their middle square.
  (map.areas || []).forEach((a) => {
    const at = mapAreas.labelSquare(mapAreas.squaresOf(map, a));
    if (!at) return;
    const n = markers.length + 1;
    markers.push({ n, type: 'area', id: a.id, name: a.name, polygon: a.polygon });
    number(base, n, at.x * cw + 3, at.y * ch + 3, ls);
  });
  // Doors are numbered at their middle, obstacles at their top-left corner.
  (map.doors || []).forEach((d) => {
    const n = markers.length + 1;
    markers.push({
      n,
      type: 'door',
      id: d.id,
      ...(d.name ? { name: d.name } : {}),
      from: d.from,
      to: d.to,
      ...(d.locked ? { locked: true } : {}),
    });
    number(base, n, ((d.from.x + d.to.x) / 2) * cw + 3, ((d.from.y + d.to.y) / 2) * ch + 3, ls);
  });
  (map.obstacles || []).forEach((o) => {
    const n = markers.length + 1;
    markers.push({
      n,
      type: 'obstacle',
      id: o.id,
      ...(o.name ? { name: o.name } : {}),
      kind: o.kind,
      cells: { x: o.x, y: o.y, w: o.w || 1, h: o.h || 1 },
    });
    number(base, n, o.x * cw + 3, o.y * ch + 3, ls);
  });
  // What the geometry has beside them (L-929): windows aside, each numbered
  // thing with its id, to patch it by.
  const size = Math.max(4, Math.min(cw, ch) / 3);
  queued.forEach((q) => {
    const n = markers.length + 1;
    markers.push({ n, type: q.type, ...q.info });
    if (q.shape) marker(base, q.x, q.y, n, q.shape, q.colour, Math.max(4, size * 0.8));
    else number(base, n, q.x - 3, q.y - 3, ls);
  });

  return {
    jpeg: encode(base),
    legend: {
      of: 'battleMap',
      id: map.id,
      name: map.name,
      art: Boolean(art),
      grid: { width: map.width, height: map.height },
      image: { width: base.width, height: base.height },
      cellSize: { width: round(cw), height: round(ch) },
      reading:
        'Cells are { x, y } from the top-left, 0-based; every fifth grid line is brighter and ' +
        'labelled. Green circles are entries, red squares exits, amber circles features, and ' +
        'people round tokens (at: the place they stand at), as wide as they are, their ' +
        'token picture inside at its crop (token: true), plain without one; each marker is ' +
        'at the centre of its cell, numbered as below. People and figures (type figure: ' +
        'placed with place_figures, group their group) are ringed by side: red hostile, ' +
        'green party, yellow wary, teal neutral. With sightFrom (an entry) or from (a point, in feet), ' +
        'squares it can’t see are shaded dark, and each person says whether they are seen. ' +
        'Its geometry (a square is 5 ft; points are in feet): floors are filled by material, ' +
        'brighter the higher (a number is a height in feet) and darker the deeper, an ' +
        'orange rim costly ground and a red one ground nothing crosses; lines are rivers, ' +
        'roads and pipes; walls are drawn at any angle, coloured by material, doors amber ' +
        '(red locked, pale open) and windows cyan; objects are boxes by group, a red-edged ' +
        'one locked; teal outlines are zones, red outlines and circles spawns, yellow ' +
        'circles lights (black shades dark areas), violet circles notes, gold diamonds items ' +
        'lying there (an object’s holds: the items in it) and magenta ' +
        'diamonds what is hidden (hidden false draws the map as players see it, without ' +
        'them). Doors, objects with a name or a setting, zones, spawns, lights, notes, items and ' +
        'hidden things are numbered, with the id to patch each by (get_geometry, set_ground ' +
        'and the rest). Violet outlines are areas, along the grid lines, numbered at their ' +
        'middle square.',
      walls: (map.walls || []).length,
      geometry: countsOf(geometry),
      ...(under.heights.length ? { heights: under.heights } : {}),
      options: { heights, hidden, ...(sizes ? { sizes: true } : {}) },
      ...(sizes
        ? {
            sizes:
              'Each object’s footprint is outlined in white, with its size in feet, width x ' +
              'depth, as saved (turn rotates the footprint, not the numbers).',
          }
        : {}),
      sides: { hostile: 'red', party: 'green', wary: 'yellow', neutral: 'teal' },
      ...(sight
        ? {
            sight: {
              from: sight.from,
              squaresSeen: Object.keys(sight.seen).filter((k) => sight.seen[k]).length,
            },
          }
        : {}),
      markers,
    },
  };
}

// A grid step in map units that gives about ten lines across: 1, 2, 5, 10, 20…
function niceStep(span) {
  const raw = span / 10;
  const pow = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / pow;
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * pow;
}

const hexColour = (text) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(text || ''));
  return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null;
};

/**
 * Regions or realms over a region map (L-712): `overlay` { kind: 'regions' |
 * 'realms', groups: [{ id, name, colour, zones: [zoneId] }] }. Each group's
 * zones are filled see-through in its colour and edged in it, in the order
 * the zones lie (the topmost last). Returns the groups drawn, each with the
 * pixel point of its largest zone's middle (`at`), for its marker.
 */
function paintOverlay(c, geometry, k, overlay) {
  const compiled = geo.compile(geometry || {});
  const owner = {};
  const out = overlay.groups.map((g) => {
    const rgb = hexColour(g.colour) || [200, 200, 200];
    const entry = { ...g, rgb, best: 0, at: null };
    g.zones.forEach((id) => (owner[id] = entry));
    return entry;
  });
  for (const { item, rings } of compiled.zones) {
    const entry = owner[item.id];
    if (!entry || !rings) continue;
    const px = rings.map((ring) => ring.map((p) => ({ x: p[0] * k, y: p[1] * k })));
    fillRingsEvenOdd(c, px, [...entry.rgb, 95]);
    px.forEach((ring) => outline(c, ring, [...entry.rgb, 255], 2));
    rings.forEach((ring, i) => {
      const area = Math.abs(ringArea(ring));
      if (area > entry.best) {
        entry.best = area;
        const xs = px[i].map((p) => p.x);
        const ys = px[i].map((p) => p.y);
        entry.at = [
          (Math.min(...xs) + Math.max(...xs)) / 2,
          (Math.min(...ys) + Math.max(...ys)) / 2,
        ];
      }
    });
  }
  return out.filter((o) => o.at);
}

// Fills rings ([{ x, y }] in pixels) together, even-odd: a ring inside another is a hole.
function fillRingsEvenOdd(c, rings, colour) {
  const ys = rings.flatMap((ring) => ring.map((p) => p.y));
  if (!ys.length) return;
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(c.height - 1, Math.ceil(Math.max(...ys)));
  for (let y = y0; y <= y1; y++) {
    const cy = y + 0.5;
    const xs = [];
    for (const points of rings) {
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const a = points[i];
        const b = points[j];
        if (a.y > cy !== b.y > cy) xs.push(a.x + ((cy - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
    }
    xs.sort((p, q) => p - q);
    for (let n = 0; n + 1 < xs.length; n += 2) {
      const from = Math.max(0, Math.ceil(xs[n] - 0.5));
      const to = Math.min(c.width - 1, Math.floor(xs[n + 1] - 0.5));
      for (let x = from; x <= to; x++) blend(c, x, y, colour);
    }
  }
}

function ringArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

// Your token, as asked for (L-733; planning/portraits-and-tokens.md PT5): a
// white-ringed disc with its picture at its crop, at `you` { x, y, token? } in
// the map's units (`kx`, `ky` the pixels a unit), numbered in the legend as
// type "you".
const YOU_READING =
  ' A white-ringed disc (type you) is your token, drawn as a player’s is, with its ' +
  'picture inside if one was given, at the point you asked for.';

function markYou(c, markers, you, kx, size, ky = kx) {
  const n = markers.length + 1;
  markers.push({
    n,
    type: 'you',
    position: { x: you.x, y: you.y },
    picture: Boolean(you.token && you.token.image),
  });
  marker(c, you.x * kx, you.y * ky, n, 'token', COLOURS.you, size, you.token);
}

/**
 * A region or area map made with add_map (L-929): its geometry in the map's own
 * units (coasts and terrain, streets and footprints), on a plain background (its
 * `backdrop` colour, if it has one), a grid with its lines labelled, and numbered
 * markers for its places (`places`: [{ id, name, kind, at }]) and for what the
 * geometry holds (as a battle map's).
 */
function renderMap(
  map,
  places = [],
  { heights = true, hidden = true, overlay = null, materials = [], you = null } = {}
) {
  const space = map.space || { width: 1000, height: 1000 };
  const k = 1200 / Math.max(space.width, space.height);
  const backdrop = hexColour((map.backdrop || {}).colour) || COLOURS.plain;
  const base = canvas(
    Math.max(1, Math.round(space.width * k)),
    Math.max(1, Math.round(space.height * k)),
    backdrop
  );
  const geometry = map.geometry || {};
  const under = painter.paintUnder(base, geometry, k, { heights, hidden, materials });
  const shown = overlay ? paintOverlay(base, geometry, k, overlay) : [];
  const step = niceStep(Math.max(space.width, space.height));
  const ls = labelScale(base);
  for (let gx = 0; gx <= space.width + 1e-9; gx += step) {
    const major = Math.round(gx / step) % 5 === 0;
    line(base, gx * k, 0, gx * k, base.height - 1, major ? COLOURS.gridMajor : COLOURS.gridLine);
    if (major && gx < space.width) number(base, Math.round(gx), gx * k + 2, 2, ls);
  }
  for (let gy = 0; gy <= space.height + 1e-9; gy += step) {
    const major = Math.round(gy / step) % 5 === 0;
    line(base, 0, gy * k, base.width - 1, gy * k, major ? COLOURS.gridMajor : COLOURS.gridLine);
    if (major && gy > 0 && gy < space.height) number(base, Math.round(gy), 2, gy * k + 2, ls);
  }
  const queued = [];
  painter.paintOver(base, geometry, k, { hidden }, (type, info, x, y, shape, colour) => {
    queued.push({ type, info, x, y, shape, colour });
    return 0;
  });
  // Routes between the map's places (L-715), each along its waypoints, the
  // bends marked with a small dot.
  const byId = Object.fromEntries(places.map((p) => [p.id, p]));
  const drawn = new Set();
  let routes = 0;
  places.forEach((p) => {
    for (const l of p.links || []) {
      const q = byId[l.placeId];
      const key = [p.id, l.placeId].sort().join('|');
      if (!p.at || !q || !q.at || drawn.has(key)) continue;
      drawn.add(key);
      routes += 1;
      const along = [p.at, ...pairsOf(l.waypoints).map(([x, y]) => ({ x, y })), q.at];
      for (let i = 1; i < along.length; i++) {
        line(
          base,
          along[i - 1].x * k,
          along[i - 1].y * k,
          along[i].x * k,
          along[i].y * k,
          COLOURS.link,
          Math.max(2, Math.round(base.width / 400))
        );
      }
      for (const w of along.slice(1, -1)) fillCircle(base, w.x * k, w.y * k, 3, COLOURS.link);
    }
  });
  const markers = [];
  places.forEach((p) => {
    if (!p.at) return;
    const n = markers.length + 1;
    markers.push({
      n,
      type: 'place',
      id: p.id,
      name: p.name,
      ...(p.kind ? { kind: p.kind } : {}),
      at: p.at,
    });
    marker(base, p.at.x * k, p.at.y * k, n, 'circle', COLOURS.place, 7);
  });
  // Each region or realm of the overlay (L-712), numbered at its largest zone.
  const legendOverlay = shown.map((o) => {
    const n = markers.length + 1;
    markers.push({
      n,
      type: overlay.kind === 'realms' ? 'realm' : 'region',
      id: o.id,
      name: o.name,
    });
    if (o.at) marker(base, o.at[0], o.at[1], n, 'square', [...o.rgb, 255], 6);
    return { n, id: o.id, name: o.name, colour: o.colour, zones: o.zones };
  });
  queued.forEach((q) => {
    const n = markers.length + 1;
    markers.push({ n, type: q.type, ...q.info });
    if (q.shape) marker(base, q.x, q.y, n, q.shape, q.colour, 6);
    else number(base, n, q.x - 3, q.y - 3, ls);
  });
  // Your token (L-733), over everything, where it was asked for.
  if (you) markYou(base, markers, you, k, Math.max(9, base.width / 110));
  return {
    jpeg: encode(base),
    legend: {
      of: 'map',
      id: map.id,
      name: map.name,
      kind: map.kind,
      space,
      image: { width: base.width, height: base.height },
      scale: round(k),
      gridStep: step,
      reading:
        'The map’s own units, from the top-left; every fifth grid line is brighter and ' +
        'labelled. Blue circles are places (numbered as below). Its geometry: floors and ' +
        'terrain filled by material, brighter the higher (a number is a height) and darker ' +
        'the deeper; lines are rivers, roads and streets; walls, doors, windows, objects, ' +
        'zones, spawns, lights, notes and hidden things as on a battle map (hidden false ' +
        'draws the map without what is hidden). Each numbered thing says the id to patch it ' +
        'by (get_geometry, set_ground and the rest). Pale lines between places are their ' +
        'routes, bent through their waypoints (a small dot at each bend).' +
        (you ? YOU_READING : ''),
      geometry: countsOf(geometry),
      ...(routes ? { routes } : {}),
      ...(under.heights.length ? { heights: under.heights } : {}),
      ...(overlay
        ? {
            overlay: {
              of: overlay.kind,
              reading:
                `Each ${overlay.kind === 'realms' ? 'realm' : 'region'} is filled in its colour ` +
                'over the terrain and edged in it, with a numbered square at its largest zone; ' +
                'where zones overlap the topmost wins.',
              [overlay.kind]: legendOverlay,
              ...(overlay.none && overlay.none.length ? { noLand: overlay.none } : {}),
            },
          }
        : {}),
      options: { heights, hidden, ...(overlay ? { overlay: overlay.kind } : {}) },
      markers,
    },
  };
}

/**
 * A town: its art fitted inside the town's 0–1000 square (as the town view
 * draws it) or a plain square, a grid every 100 units (labelled every 200),
 * the links between places, numbered markers at the places' positions, and
 * the people about town at their town points (L-684: `people`, [{ id, name,
 * x, y, place }]). A town with ground (L-654) has it drawn over the art,
 * under the grid and markers.
 */
function renderTown(world, settlement, places, artBytes, people = []) {
  const art = artBytes ? scaleDown(decode(artBytes)) : null;
  const side = art ? Math.max(art.width, art.height) : 1000;
  const base = canvas(side, side, COLOURS.plain);
  if (art)
    drawInto(base, art, (side - art.width) / 2, (side - art.height) / 2, art.width, art.height);
  const k = side / 1000;
  const given = settlement.town && settlement.town.ground;
  const ground = given ? drawGround(base, given, k) : null;
  for (let u = 0; u <= 1000; u += 100) {
    const colour = u % 500 === 0 ? COLOURS.gridMajor : COLOURS.gridLine;
    line(base, u * k, 0, u * k, side - 1, colour);
    line(base, 0, u * k, side - 1, u * k, colour);
  }
  const ls = labelScale(base);
  for (let u = 0; u < 1000; u += 200) {
    number(base, u, u * k + 2, 2, ls);
    if (u) number(base, u, 2, u * k + 2, ls);
  }

  const at = (p) => p.position && { x: p.position.x * k, y: p.position.y * k };
  const byId = Object.fromEntries(places.map((p) => [p.id, p]));
  const drawn = new Set();
  for (const p of places) {
    for (const other of p.connections || []) {
      const key = [p.id, other].sort().join('|');
      const a = at(p);
      const b = byId[other] && at(byId[other]);
      if (!a || !b || drawn.has(key)) continue;
      drawn.add(key);
      line(base, a.x, a.y, b.x, b.y, COLOURS.link, Math.max(2, Math.round(side / 400)));
    }
  }
  const markers = [];
  const unplaced = [];
  for (const p of places) {
    const point = at(p);
    if (!point) {
      unplaced.push({ id: p.id, name: p.name });
      continue;
    }
    const n = markers.length + 1;
    const wayIn = Boolean(p.entrance);
    markers.push({ n, id: p.id, name: p.name, wayIn, position: p.position });
    marker(
      base,
      point.x,
      point.y,
      n,
      wayIn ? 'square' : 'circle',
      wayIn ? COLOURS.wayIn : COLOURS.place,
      Math.max(6, side / 120)
    );
  }
  for (const p of people) {
    const n = markers.length + 1;
    markers.push({
      n,
      type: 'person',
      id: p.id,
      name: p.name,
      position: { x: p.x, y: p.y },
      ...(p.place ? { place: p.place } : {}),
    });
    marker(base, p.x * k, p.y * k, n, 'diamond', COLOURS.person, Math.max(6, side / 140));
  }

  return {
    jpeg: encode(base),
    legend: {
      of: 'town',
      id: settlement.id,
      name: settlement.name,
      art: Boolean(artBytes),
      image: { width: side, height: side },
      reading:
        'The town’s 0–1000 square fills the image (the art fitted inside it, centred, as the ' +
        'town view draws it). Grid lines every 100 units, labelled every 200, from the ' +
        'top-left. Squares are ways in and out, circles other places, lines their links; each ' +
        'marker sits at the place’s position, numbered as below. Teal diamonds are people ' +
        'about town, at their town points (type person).' +
        (ground
          ? ' Its ground (set_town_ground) is drawn see-through over the art: buildings ' +
            'brown, water blue, bridges tan and fords pale blue over it, walls as thick white ' +
            'lines; open ground is left as it is.'
          : ''),
      ...(ground ? { ground } : {}),
      markers,
      ...(unplaced.length ? { notPositioned: unplaced } : {}),
    },
  };
}

/**
 * The world map, scaled down, with how its coordinates map onto the image,
 * and the people in the wilderness at their world points (L-684: `people`,
 * [{ id, name, x, y }]), numbered.
 */
function renderWorld(world, art, people = [], you = null) {
  const img = scaleDown(decode(art));
  const map = world.map || {};
  const markers = [];
  if (map.width && map.height) {
    const kx = img.width / map.width;
    const ky = img.height / map.height;
    for (const p of people) {
      const n = markers.length + 1;
      markers.push({ n, type: 'person', id: p.id, name: p.name, position: { x: p.x, y: p.y } });
      marker(img, p.x * kx, p.y * ky, n, 'diamond', COLOURS.person, Math.max(6, img.width / 150));
    }
    // Your token (L-733), over the people, where it was asked for.
    if (you) markYou(img, markers, you, kx, Math.max(9, img.width / 90), ky);
  }
  return {
    jpeg: encode(img),
    legend: {
      of: 'world',
      name: world.name,
      image: { width: img.width, height: img.height },
      ...(map.width
        ? {
            mapCoordinates: { width: map.width, height: map.height },
            reading:
              "A place at (x, y) in map coordinates (get_location's position) is at " +
              `(x × ${round(img.width / map.width)}, y × ${round(img.height / map.height)}) ` +
              'in this image. Teal diamonds are people in the wilderness, at their world ' +
              'points, numbered as below.' +
              (you ? YOU_READING : ''),
          }
        : {}),
      ...(markers.length ? { markers } : {}),
    },
  };
}

const round = (n) => Math.round(n * 1000) / 1000;

// ── A library image, to look at (L-703) ───────────────────────────────────

const MAX_PASSED_ON = 4 * 1024 * 1024; // WebP sent as it is, up to this size

/**
 * A studio image as Claude sees it (studio_get): PNG, JPEG and SVG scaled to
 * at most MAX_SIDE on the long side, as JPEG. WebP isn't decoded here, so it
 * is passed on as it is when it is small enough. Returns { data, mimeType },
 * or throws when it can't be shown (err.tooLarge for a huge image).
 */
function viewLibraryImage(bytes, format, size = {}) {
  if (size.width && size.height && size.width * size.height > MAX_PIXELS) {
    const err = new Error(`too large to view (${size.width} × ${size.height})`);
    err.tooLarge = true;
    throw err;
  }
  if (format === 'webp') {
    if (bytes.length > MAX_PASSED_ON) {
      const err = new Error('a WebP image this large can only be seen through its link');
      err.tooLarge = true;
      throw err;
    }
    return { data: Buffer.from(bytes), mimeType: 'image/webp' };
  }
  let img;
  if (format === 'jpeg') {
    img = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
  } else {
    img = decode(bytes);
  }
  return { data: Buffer.from(encode(scaleDown(img))), mimeType: 'image/jpeg' };
}

/**
 * A token's picture (L-932) as pixels to draw from: PNG, JPEG, WebP or SVG
 * bytes, at most 256 px on its long side, its transparency kept.
 */
async function tokenPixels(bytes) {
  const sharp = require('sharp');
  const { data, info } = await sharp(Buffer.from(bytes))
    .resize(256, 256, { fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data };
}

module.exports = {
  MAX_SIDE,
  tokenPixels,
  renderBattleMap,
  renderFloors,
  floorGuide,
  layoutGuide,
  renderMap,
  renderTown,
  renderWorld,
  scaleDown,
  decode,
  viewLibraryImage,
};
