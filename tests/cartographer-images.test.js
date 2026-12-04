'use strict';

/**
 * The images Claude sees (functions/mcp/apps/cartographer/images.js;
 * planning/the-loom-layered-worlds.md §9; L-355 / #417): battle maps and towns
 * with their placement overlaid, on their art or a plain background, and the
 * world map, scaled down and returned as JPEG. Pure; no emulator. Pixels are
 * read back from the JPEG, so colours are checked loosely.
 *
 * Run: cd tests && npx jest cartographer-images --verbose
 */

const path = require('path');
const functionsDir = path.resolve(__dirname, '../functions');
const { PNG } = require(require.resolve('pngjs', { paths: [functionsDir] }));
const jpeg = require(require.resolve('jpeg-js', { paths: [functionsDir] }));
const images = require('../functions/mcp/apps/cartographer/images');

// A solid PNG of the given size and colour.
function png(width, height, rgb = [150, 120, 90]) {
  const img = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) {
    img.data[i * 4] = rgb[0];
    img.data[i * 4 + 1] = rgb[1];
    img.data[i * 4 + 2] = rgb[2];
    img.data[i * 4 + 3] = 255;
  }
  return PNG.sync.write(img);
}
const decoded = (jpg) => jpeg.decode(jpg, { useTArray: true });
const pixel = (img, x, y) => {
  const i = (Math.round(y) * img.width + Math.round(x)) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
};
const near = (actual, expected, slack = 40) =>
  actual.every((v, i) => Math.abs(v - expected[i]) <= slack);

const TAVERN = {
  id: 'bm_tavern',
  name: 'The Gull & Anchor',
  width: 12,
  height: 8,
  entries: [{ id: 'door', x: 1, y: 4 }],
  exits: [{ id: 'front-door', name: 'the front door', x: 0, y: 4, to: 'out' }],
  features: [{ id: 'bar', name: 'the bar', x: 3, y: 2 }],
};

describe('battle maps', () => {
  test('without art: a plain grid, with numbered markers at the centres of their cells', () => {
    const { jpeg: jpg, legend } = images.renderBattleMap(TAVERN, null);
    const img = decoded(jpg);
    expect([img.width, img.height]).toEqual([legend.image.width, legend.image.height]);
    expect(img.width / img.height).toBeCloseTo(12 / 8, 2);
    expect(legend).toMatchObject({
      of: 'battleMap',
      art: false,
      grid: { width: 12, height: 8 },
      markers: [
        { n: 1, type: 'entry', id: 'door', cell: { x: 1, y: 4 } },
        { n: 2, type: 'exit', id: 'front-door', name: 'the front door', cell: { x: 0, y: 4 } },
        { n: 3, type: 'feature', id: 'bar', name: 'the bar', cell: { x: 3, y: 2 } },
      ],
    });
    const cell = legend.cellSize.width;
    const centre = (c) => [(c.x + 0.5) * cell, (c.y + 0.5) * cell];
    expect(near(pixel(img, ...centre({ x: 1, y: 4 })), [102, 187, 106])).toBe(true); // entry: green
    expect(near(pixel(img, ...centre({ x: 0, y: 4 })), [239, 83, 80])).toBe(true); // exit: red
    expect(near(pixel(img, ...centre({ x: 3, y: 2 })), [255, 183, 77])).toBe(true); // feature: amber
    expect(near(pixel(img, ...centre({ x: 8, y: 6 })), [26, 31, 44])).toBe(true); // plain ground
  });

  test('with art: stretched to the grid, scaled down to at most 1568 px', () => {
    const { jpeg: jpg, legend } = images.renderBattleMap(TAVERN, png(2000, 1400));
    const img = decoded(jpg);
    expect(legend.art).toBe(true);
    expect(Math.max(img.width, img.height)).toBe(images.MAX_SIDE);
    expect(legend.cellSize.width).toBeCloseTo(img.width / 12, 2);
    // Away from the grid lines and markers, the art shows through.
    expect(
      near(pixel(img, legend.cellSize.width * 8.3, legend.cellSize.height * 6.3), [150, 120, 90])
    ).toBe(true);
  });

  test('SVG art (L-356): drawn to the grid, one viewBox unit per cell', () => {
    // A dark red cell at (8, 6), on a brown floor.
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 8">' +
      '<rect width="12" height="8" fill="#6d5a45"/>' +
      '<rect x="8" y="6" width="1" height="1" fill="#a01818"/></svg>';
    const { jpeg: jpg, legend } = images.renderBattleMap(TAVERN, Buffer.from(svg));
    const img = decoded(jpg);
    expect(legend.art).toBe(true);
    expect(Math.max(img.width, img.height)).toBe(images.MAX_SIDE);
    const cell = legend.cellSize.width;
    expect(near(pixel(img, 8.5 * cell, 6.5 * cell), [160, 24, 24])).toBe(true);
    expect(near(pixel(img, 6.5 * cell, 6.5 * cell), [109, 90, 69])).toBe(true);
  });

  test('transparent art shows the plain background, not black', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 8">' +
      '<rect x="0" y="0" width="6" height="8" fill="#e0e0e0"/></svg>';
    const { jpeg: jpg, legend } = images.renderBattleMap(TAVERN, Buffer.from(svg));
    const img = decoded(jpg);
    const cell = legend.cellSize.width;
    expect(near(pixel(img, 10.5 * cell, 6.5 * cell), [26, 31, 44])).toBe(true); // see-through
    expect(near(pixel(img, 4.5 * cell, 6.5 * cell), [224, 224, 224])).toBe(true);
  });

  test('a small image is not scaled up', () => {
    const { legend } = images.renderBattleMap(TAVERN, png(600, 400));
    expect(legend.image).toEqual({ width: 600, height: 400 });
  });
});

describe('battle-map layers (L-623)', () => {
  // A back room: an inner wall at x = 4 with a locked door in its gap at
  // y 2–3, a low table, a solid pillar and rubble; stored as geometry (L-928),
  // which view_image reads them back from.
  const ROOM = require('./helpers/grid').gridMap({
    id: 'bm_room',
    name: 'The back room',
    width: 8,
    height: 6,
    entries: [{ id: 'in', x: 1, y: 3 }],
    exits: [{ id: 'out', name: 'the hall door', x: 0, y: 3, to: 'out' }],
    features: [{ id: 'chest', name: 'the chest', x: 6, y: 1 }],
    walls: [
      {
        points: [
          { x: 4, y: 0 },
          { x: 4, y: 2 },
        ],
      },
      {
        points: [
          { x: 4, y: 3 },
          { x: 4, y: 6 },
        ],
      },
    ],
    doors: [
      {
        id: 'inner',
        name: 'the inner door',
        from: { x: 4, y: 2 },
        to: { x: 4, y: 3 },
        locked: true,
      },
    ],
    obstacles: [
      { id: 'table', name: 'a table', kind: 'low', x: 2, y: 1, w: 2 },
      { id: 'pillar', name: 'a pillar', kind: 'solid', x: 6, y: 4 },
      { id: 'rubble', name: 'rubble', kind: 'difficult', x: 1, y: 5, w: 2 },
    ],
  });
  // The share of a rectangle's pixels near a colour.
  const share = (img, x0, y0, x1, y1, rgb, slack = 45) => {
    let near_ = 0;
    let all = 0;
    for (let y = Math.ceil(y0); y < y1; y++) {
      for (let x = Math.ceil(x0); x < x1; x++) {
        all += 1;
        if (near(pixel(img, x, y), rgb, slack)) near_ += 1;
      }
    }
    return near_ / all;
  };

  test.each([
    ['plain ground', null],
    ['art', 'art'],
  ])('on %s: walls on their grid line, the door, and what the obstacles became', (_l, art) => {
    const { jpeg: jpg, legend } = images.renderBattleMap(ROOM, art ? png(800, 600) : null);
    const img = decoded(jpg);
    const cw = legend.cellSize.width;
    const ch = legend.cellSize.height;
    // The wall: on the line x = 4, white; a square to either side, not.
    expect(near(pixel(img, 4 * cw, 0.5 * ch), [255, 255, 255])).toBe(true);
    expect(near(pixel(img, 4 * cw, 4.5 * ch), [255, 255, 255])).toBe(true);
    expect(near(pixel(img, 3.5 * cw, 4.5 * ch), [255, 255, 255])).toBe(false);
    // The door: locked, so red, in the wall's gap (L-929: drawn from its geometry).
    expect(near(pixel(img, 4 * cw, 2.7 * ch), [225, 95, 75], 50)).toBe(true);
    // The pillar: an object, a box where the ground was.
    const ground = pixel(img, 5.5 * cw, 5.5 * ch);
    expect(share(img, 6.2 * cw, 4.2 * ch, 6.8 * cw, 4.8 * ch, ground, 25)).toBeLessThan(0.3);
    // The table: a low wall round its squares, its edge in wall stone.
    expect(near(pixel(img, 3 * cw, 1 * ch), [225, 225, 230], 50)).toBe(true);
    // The rubble: difficult ground, gravel (with art, only its rim shows).
    if (!art) {
      expect(
        share(img, 1.2 * cw, 5.2 * ch, 2.8 * cw, 5.8 * ch, [150, 146, 140], 30)
      ).toBeGreaterThan(0.5);
    }
  });

  test('the legend numbers the door and each obstacle, after the rest', () => {
    const { legend } = images.renderBattleMap(ROOM, null);
    expect(legend.walls).toBe(2);
    expect(legend.markers.slice(3)).toEqual([
      {
        n: 4,
        type: 'door',
        id: 'inner',
        name: 'the inner door',
        from: { x: 4, y: 2 },
        to: { x: 4, y: 3 },
        locked: true,
      },
      {
        n: 5,
        type: 'obstacle',
        id: 'table',
        name: 'a table',
        kind: 'low',
        cells: { x: 2, y: 1, w: 2, h: 1 },
      },
      {
        n: 6,
        type: 'obstacle',
        id: 'pillar',
        name: 'a pillar',
        kind: 'solid',
        cells: { x: 6, y: 4, w: 1, h: 1 },
      },
      {
        n: 7,
        type: 'obstacle',
        id: 'rubble',
        name: 'rubble',
        kind: 'difficult',
        cells: { x: 1, y: 5, w: 2, h: 1 },
      },
    ]);
    expect(legend.reading).toMatch(
      /walls are drawn at any angle, coloured by material, doors amber/
    );
  });

  test('a map without layers draws as before, with none in the legend', () => {
    const { legend } = images.renderBattleMap(TAVERN, null);
    expect(legend.walls).toBe(0);
    expect(legend.markers.every((m) => ['entry', 'exit', 'feature'].includes(m.type))).toBe(true);
  });
});

describe('towns', () => {
  const PLACES = [
    {
      id: 'plc_gate',
      name: 'The Trailhead',
      entrance: { via: ['trail'] },
      position: { x: 900, y: 100 },
      connections: ['plc_market'],
    },
    {
      id: 'plc_market',
      name: 'Fish Market',
      position: { x: 500, y: 500 },
      connections: ['plc_gate'],
    },
    { id: 'plc_tower', name: 'The Tower' },
  ];

  test('markers at the places’ positions on the 0–1000 square; the unplaced are listed', () => {
    const { jpeg: jpg, legend } = images.renderTown(
      {},
      { id: 'loc_450', name: 'Hatham' },
      PLACES,
      null
    );
    const img = decoded(jpg);
    const k = img.width / 1000;
    expect(legend).toMatchObject({
      of: 'town',
      art: false,
      markers: [
        { n: 1, id: 'plc_gate', name: 'The Trailhead', wayIn: true, position: { x: 900, y: 100 } },
        { n: 2, id: 'plc_market', name: 'Fish Market', wayIn: false, position: { x: 500, y: 500 } },
      ],
      notPositioned: [{ id: 'plc_tower', name: 'The Tower' }],
    });
    expect(near(pixel(img, 900 * k, 100 * k), [128, 203, 196])).toBe(true); // a way in
    expect(near(pixel(img, 500 * k, 500 * k), [129, 212, 250])).toBe(true); // a place
    // The link between them.
    expect(near(pixel(img, 750 * k, 250 * k), [240, 240, 240], 40)).toBe(true); // a bright line
  });

  test('art is fitted inside the square, centred, as the town view draws it', () => {
    const { jpeg: jpg, legend } = images.renderTown(
      {},
      { id: 'loc_450', name: 'Hatham' },
      [],
      png(1600, 800, [200, 60, 60])
    );
    const img = decoded(jpg);
    expect(legend.image).toEqual({ width: 1568, height: 1568 });
    expect(near(pixel(img, 800, 834), [200, 60, 60])).toBe(true); // inside the art, off the grid
    expect(near(pixel(img, 784 + 30, 120), [26, 31, 44])).toBe(true); // the band above it
  });
});

describe('a town’s ground (L-654)', () => {
  const rect = (x0, y0, x1, y1) => [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
  // Hatham: a river across the middle with a bridge and a ford, a block of
  // houses, and a wall down the west side.
  const GROUND = {
    water: [{ name: 'the Hath', points: rect(0, 440, 1000, 560) }],
    crossings: [
      { name: 'the bridge', points: rect(620, 420, 680, 580) },
      { name: 'the ford', kind: 'ford', points: rect(820, 420, 880, 580) },
    ],
    buildings: [{ name: 'the tannery', points: rect(220, 220, 380, 380) }],
    walls: [
      {
        name: 'the west wall',
        points: [
          { x: 60, y: 30 },
          { x: 60, y: 970 },
        ],
      },
    ],
  };
  const HATHAM = { id: 'loc_450', name: 'Hatham', town: { ground: GROUND } };
  const PLAIN = [26, 31, 44];
  const BROWN = [126, 83, 63]; // the building's brown over the plain ground
  const BLUE = [34, 78, 153]; // water over the plain ground
  const TAN = [196, 168, 116]; // a bridge over the water
  const PALE = [150, 195, 229]; // a ford over the water

  test('plain: buildings filled, water blue, crossings over it, walls thick', () => {
    const { jpeg: jpg, legend } = images.renderTown({}, HATHAM, [], null);
    const img = decoded(jpg);
    const k = img.width / 1000;
    expect(legend.ground).toEqual({ water: 1, crossings: 2, buildings: 1, walls: 1 });
    expect(legend.reading).toMatch(/buildings brown, water blue/);
    expect(near(pixel(img, 330 * k, 330 * k), BROWN, 25)).toBe(true);
    expect(near(pixel(img, 350 * k, 520 * k), BLUE, 25)).toBe(true);
    expect(near(pixel(img, 650 * k, 520 * k), TAN, 25)).toBe(true);
    expect(near(pixel(img, 850 * k, 520 * k), PALE, 25)).toBe(true);
    expect(near(pixel(img, 60 * k, 750 * k), [235, 235, 235], 25)).toBe(true); // the wall
    // A few pixels off the wall is open ground again; so is the street.
    expect(near(pixel(img, 75 * k, 750 * k), PLAIN, 25)).toBe(true);
    expect(near(pixel(img, 450 * k, 750 * k), PLAIN, 25)).toBe(true);
    // A crossing reaches past the river's banks.
    expect(near(pixel(img, 650 * k, 430 * k), [195, 162, 101], 25)).toBe(true);
  });

  test('over art: see-through, so the art still shows beneath', () => {
    const { jpeg: jpg } = images.renderTown({}, HATHAM, [], png(1000, 1000, [90, 160, 90]));
    const img = decoded(jpg);
    const k = img.width / 1000;
    const water = pixel(img, 350 * k, 520 * k);
    // Blue, but tinted by the green art: neither the art nor plain water.
    expect(near(water, [61, 131, 172], 25)).toBe(true);
    expect(near(water, BLUE, 25)).toBe(false);
    expect(near(pixel(img, 450 * k, 750 * k), [90, 160, 90], 25)).toBe(true); // open ground: art
  });

  test('markers and the grid are drawn over the ground', () => {
    const places = [
      { id: 'plc_tan', name: 'The Tannery Yard', position: { x: 300, y: 300 }, connections: [] },
    ];
    const { jpeg: jpg } = images.renderTown({}, HATHAM, places, null);
    const img = decoded(jpg);
    const k = img.width / 1000;
    expect(near(pixel(img, 300 * k, 300 * k), [129, 212, 250])).toBe(true);
  });

  test('a town without ground is drawn as before, with no ground in the legend', () => {
    const { legend } = images.renderTown({}, { id: 'loc_450', name: 'Hatham' }, [], null);
    expect(legend.ground).toBeUndefined();
    expect(legend.reading).not.toMatch(/ground/);
  });
});

test('on art, a place still sits at its position, scaled to the image', () => {
  const places = [
    { id: 'plc_well', name: 'The Well', position: { x: 250, y: 600 }, connections: [] },
  ];
  const { jpeg: jpg, legend } = images.renderTown(
    {},
    { id: 'loc_450', name: 'Hatham' },
    places,
    png(1600, 1600, [90, 90, 90])
  );
  const img = decoded(jpg);
  const k = legend.image.width / 1000;
  expect(k).toBeCloseTo(1.568, 3);
  expect(near(pixel(img, 250 * k, 600 * k), [129, 212, 250])).toBe(true);
});

test('the world map: scaled down, with how map coordinates fall on the image', () => {
  const { legend } = images.renderWorld(
    { name: 'Nisia', map: { width: 1718, height: 1270 } },
    png(2062, 1524)
  );
  expect(legend.image).toEqual({ width: 1568, height: 1159 });
  expect(legend.mapCoordinates).toEqual({ width: 1718, height: 1270 });
  expect(legend.reading).toMatch(/× 0\.913/);
});

test('what is not a PNG, or too large to decode, is refused', () => {
  expect(() => images.renderBattleMap(TAVERN, Buffer.from('not a png, just words'))).toThrow(
    /not a PNG/
  );
  const huge = Buffer.from(png(4, 4));
  huge.writeUInt32BE(9000, 16); // IHDR width
  huge.writeUInt32BE(9000, 20); // IHDR height
  expect(() => images.renderBattleMap(TAVERN, huge)).toThrow(/too large to view \(9000 × 9000\)/);
});

describe('people (L-684; round tokens since L-932), numbered in the legend', () => {
  const TEAL = [77, 182, 172];

  test('on a battle map: at the centre of their square, with the place they stand at', () => {
    const { jpeg: jpg, legend } = images.renderBattleMap(TAVERN, null, [
      { id: 'chr_mags', name: 'Old Mags', x: 7, y: 5, at: { id: 'plc_inn', name: 'The inn' } },
    ]);
    const img = decoded(jpg);
    expect(legend.markers.at(-1)).toEqual({
      n: 4,
      type: 'person',
      id: 'chr_mags',
      name: 'Old Mags',
      cell: { x: 7, y: 5 },
      at: { id: 'plc_inn', name: 'The inn' },
    });
    const cell = legend.cellSize.width;
    expect(near(pixel(img, 7.5 * cell, 5.5 * cell), TEAL)).toBe(true);
    // A round token (L-932), as wide as they are: its corners are bare ground.
    expect(near(pixel(img, 7.5 * cell + cell / 3, 5.5 * cell + cell / 3), TEAL)).toBe(false);
    expect(legend.reading).toMatch(/people round tokens/);
    expect(legend.reading).toMatch(/ringed by side/);
  });

  test('in a town: at their town points, after the places', () => {
    const { jpeg: jpg, legend } = images.renderTown(
      {},
      { id: 'loc_450', name: 'Hatham' },
      [{ id: 'plc_gate', name: 'The gate', entrance: {}, position: { x: 900, y: 100 } }],
      null,
      [
        { id: 'chr_ada', name: 'Ada Brine', x: 300, y: 700 },
        {
          id: 'chr_wim',
          name: 'Wim',
          x: 600,
          y: 200,
          place: { id: 'plc_market', name: 'Market Square' },
        },
      ]
    );
    const img = decoded(jpg);
    const k = img.width / 1000;
    expect(legend.markers.slice(1)).toEqual([
      { n: 2, type: 'person', id: 'chr_ada', name: 'Ada Brine', position: { x: 300, y: 700 } },
      {
        n: 3,
        type: 'person',
        id: 'chr_wim',
        name: 'Wim',
        position: { x: 600, y: 200 },
        place: { id: 'plc_market', name: 'Market Square' },
      },
    ]);
    expect(near(pixel(img, 300 * k, 700 * k), TEAL)).toBe(true);
    expect(near(pixel(img, 600 * k, 200 * k), TEAL)).toBe(true);
    expect(legend.reading).toMatch(/Teal diamonds are people about town/);
  });

  test('on the world map: the wilderness, at their world points scaled to the image', () => {
    const { jpeg: jpg, legend } = images.renderWorld(
      { name: 'Nisia', map: { width: 1718, height: 1270 } },
      png(1718, 1270, [60, 60, 60]),
      [{ id: 'chr_wanderer', name: 'Wanderer', x: 812, y: 400 }]
    );
    const img = decoded(jpg);
    const k = img.width / 1718;
    expect(legend.markers).toEqual([
      { n: 1, type: 'person', id: 'chr_wanderer', name: 'Wanderer', position: { x: 812, y: 400 } },
    ]);
    expect(near(pixel(img, 812 * k, 400 * k), TEAL)).toBe(true);
    expect(legend.reading).toMatch(/people in the wilderness/);
    // Nobody in the wilderness: no markers.
    expect(
      images.renderWorld({ name: 'Nisia', map: { width: 1718, height: 1270 } }, png(20, 15)).legend
        .markers
    ).toBeUndefined();
  });
});

describe('your token on the world and region maps (L-733)', () => {
  const WORLD = { name: 'Nisia', map: { width: 1718, height: 1270 } };
  // A portrait: 64 px of one colour, as a token's pixels (RGBA).
  const portrait = (rgb) => {
    const data = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) data.set([...rgb, 255], i * 4);
    return { width: 64, height: 64, data };
  };
  const RED = [220, 40, 40];

  test('on the world map: a white-ringed disc with its picture, numbered after the people', () => {
    const { jpeg: jpg, legend } = images.renderWorld(
      WORLD,
      png(1718, 1270, [60, 60, 60]),
      [{ id: 'chr_wanderer', name: 'Wanderer', x: 812, y: 400 }],
      { x: 300, y: 900, token: { image: portrait(RED), crop: { x: 0.5, y: 0.5, zoom: 1 } } }
    );
    const img = decoded(jpg);
    const k = img.width / 1718;
    expect(legend.markers).toEqual([
      { n: 1, type: 'person', id: 'chr_wanderer', name: 'Wanderer', position: { x: 812, y: 400 } },
      { n: 2, type: 'you', position: { x: 300, y: 900 }, picture: true },
    ]);
    // The picture in the middle, the white ring round it.
    expect(near(pixel(img, 300 * k, 900 * k), RED, 50)).toBe(true);
    const r = Math.max(9, img.width / 90);
    expect(near(pixel(img, 300 * k + r * 0.9, 900 * k), [255, 255, 255], 70)).toBe(true);
    expect(legend.reading).toMatch(/your token/);
  });

  test('without a picture it is a plain white disc; without asking, nothing is drawn', () => {
    const plain = images.renderWorld(WORLD, png(1718, 1270, [60, 60, 60]), [], {
      x: 300,
      y: 900,
      token: null,
    });
    const img = decoded(plain.jpeg);
    const k = img.width / 1718;
    expect(plain.legend.markers).toEqual([
      { n: 1, type: 'you', position: { x: 300, y: 900 }, picture: false },
    ]);
    expect(near(pixel(img, 300 * k, 900 * k), [255, 255, 255], 40)).toBe(true);

    const none = images.renderWorld(WORLD, png(1718, 1270, [60, 60, 60]), []);
    expect(none.legend.markers).toBeUndefined();
    expect(none.legend.reading).not.toMatch(/your token/);
  });

  test('on a region map: at its point in the map’s units, over the places', () => {
    const map = {
      id: 'map_world',
      name: 'The Weald',
      kind: 'region',
      space: { width: 1000, height: 500 },
      geometry: {},
    };
    const places = [{ id: 'pl_ashby', name: 'Ashby', at: { x: 200, y: 250 } }];
    const { jpeg: jpg, legend } = images.renderMap(map, places, {
      you: { x: 700, y: 120, token: { image: portrait(RED), crop: {} } },
    });
    const img = decoded(jpg);
    const k = legend.scale;
    expect(legend.markers.map((m) => [m.n, m.type])).toEqual([
      [1, 'place'],
      [2, 'you'],
    ]);
    expect(legend.markers[1]).toMatchObject({ position: { x: 700, y: 120 }, picture: true });
    expect(near(pixel(img, 700 * k, 120 * k), RED, 50)).toBe(true);
    expect(legend.reading).toMatch(/your token/);
    // Without it: as before.
    const before = images.renderMap(map, places);
    expect(before.legend.markers.map((m) => m.type)).toEqual(['place']);
    expect(before.legend.reading).not.toMatch(/your token/);
  });
});
