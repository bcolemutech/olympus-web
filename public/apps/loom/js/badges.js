(function () {
  'use strict';

  // The type badges (planning/npc-types.md §4.6, DI1, RF6; L-755 / #1074): a
  // small monochrome icon for each of an NPC type's icons
  // (functions/loom-canon/npc-types.js ICONS), drawn in code, no pictures.
  //
  // Each icon is shapes on a 24 × 24 square, as SVG path data, none
  // overlapping another, each with the holes cut out of it. The one set
  // draws the token's badge on the map (draw.js, through PixiJS's
  // GraphicsPath) and the People panel's icon (people.js, an inline SVG), so
  // they are the same picture.
  //
  //   Loom.badges.has(icon)        whether the icon is one of the set
  //   Loom.badges.get(icon)        its shapes, [{ d, holes: [d…] }] (a person's if unknown)
  //   Loom.badges.pathOf(icon)     all of it as one path, to fill with the even-odd rule
  //   Loom.badges.draw(g, icon, cx, cy, size, color?)
  //                                draws it on a PIXI.Graphics, `size` px across

  var Loom = (window.Loom = window.Loom || {});

  var SIZE = 24;

  // A circle as path data: centre (x, y), radius r.
  function circle(x, y, r) {
    return (
      'M' +
      (x - r) +
      ' ' +
      y +
      'a' +
      r +
      ' ' +
      r +
      ' 0 1 0 ' +
      2 * r +
      ' 0a' +
      r +
      ' ' +
      r +
      ' 0 1 0 ' +
      -2 * r +
      ' 0z'
    );
  }

  // A sun's eight rays, as small kites round the centre (12, 12).
  function rays() {
    var d = '';
    for (var i = 0; i < 8; i++) {
      var a = (i * Math.PI) / 4;
      var c = Math.cos(a);
      var s = Math.sin(a);
      var inner = 7.4;
      var outer = 11;
      var w = 1.1;
      // Two corners at the inner radius, either side, and the tip.
      var p = [
        [12 + c * inner - s * w, 12 + s * inner + c * w],
        [12 + c * outer, 12 + s * outer],
        [12 + c * inner + s * w, 12 + s * inner - c * w],
      ];
      d +=
        'M' +
        p
          .map(function (q) {
            return q[0].toFixed(2) + ' ' + q[1].toFixed(2);
          })
          .join('L') +
        'z';
    }
    return d;
  }

  // A shape and the holes cut out of it.
  function shape(d, holes) {
    return { d: d, holes: holes || [] };
  }

  var ICONS = {
    // A head and shoulders.
    person: [shape(circle(12, 8, 4)), shape('M4 21c0-4.5 3.5-7 8-7s8 2.5 8 7z')],
    // A coin: a rim round a face.
    coin: [
      shape(circle(12, 12, 10), [circle(12, 12, 7)]),
      shape('M12 8.2l3.8 3.8-3.8 3.8-3.8-3.8z'),
    ],
    // A tankard: the body and its handle.
    tankard: [
      shape('M4 5h11v15a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 4 20z'),
      shape('M15 8h2.5a3 3 0 0 1 3 3v3a3 3 0 0 1-3 3H15v-2h2.5a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1H15z'),
    ],
    // A shield.
    shield: [shape('M12 2l9 3v7c0 5-4 8.5-9 10-5-1.5-9-5-9-10V5z')],
    // A sun: a disc and its rays.
    sun: [shape(circle(12, 12, 5)), shape(rays())],
    // A hammer: its head and its handle.
    hammer: [
      shape('M12 2.5l9.5 9.5-3 3-9.5-9.5z'),
      shape('M10.2 9.8l2 2-8.4 8.4a1.4 1.4 0 0 1-2-2z'),
    ],
    // A compass: a ring round its needle.
    compass: [
      shape(circle(12, 12, 10), [circle(12, 12, 8)]),
      shape('M16.5 7.5l-2.6 6.4-6.4 2.6 2.6-6.4z'),
    ],
    // Two swords crossed, as one X.
    swords: [shape('M3 5l2-2 7 7 7-7 2 2-7 7 7 7-2 2-7-7-7 7-2-2 7-7z')],
    // A target: rings round a middle.
    target: [
      shape(circle(12, 12, 10), [circle(12, 12, 8)]),
      shape(circle(12, 12, 5.2), [circle(12, 12, 3.2)]),
      shape(circle(12, 12, 1.8)),
    ],
    // A lute: its round body with a sound hole, and its neck.
    lute: [shape(circle(9, 15, 6.5), [circle(9, 15, 1.9)]), shape('M13 11l7.6-7.6 2 2L15 13z')],
    // A book, open.
    book: [
      shape('M2 5.5c3.2-1.6 7-1.6 9.5 1V20c-2.5-2.4-6.3-2.4-9.5-.8z'),
      shape('M22 5.5c-3.2-1.6-7-1.6-9.5 1V20c2.5-2.4 6.3-2.4 9.5-.8z'),
    ],
    // A leaf.
    leaf: [shape('M21 3C10 3 3.5 8.5 3.5 15c0 3.3 2.2 5.5 5.5 5.5C16 20.5 21 14 21 3z')],
    // A crown.
    crown: [shape('M2.5 19V7.5l5.2 4.7L12 5l4.3 7.2 5.2-4.7V19z')],
    // An anchor: its ring, its shank and cross bar, and its flukes.
    anchor: [
      shape(circle(12, 5, 3.2), [circle(12, 5, 1.3)]),
      shape('M11 8h2v3h4v2h-4v7h-2v-7H7v-2h4z'),
      shape('M3 13h2.2c0 3.4 2.9 5.6 6.8 5.6s6.8-2.2 6.8-5.6H21c0 5.1-4 8.6-9 8.6S3 18.1 3 13z'),
    ],
    // A skull.
    skull: [
      shape(
        'M12 2C7 2 3.8 5.5 3.8 10c0 3 1.5 4.7 3.2 5.6V20h3v-2h1.2v2h1.6v-2H14v2h3v-4.4c1.7-.9 3.2-2.6 3.2-5.6C20.2 5.5 17 2 12 2z',
        [circle(8.6, 10.4, 2.1), circle(15.4, 10.4, 2.1)]
      ),
    ],
    // A star.
    star: [shape('M12 2l2.9 6.6 7.1.7-5.4 4.7 1.6 7L12 17.4 5.8 21l1.6-7L2 9.3l7.1-.7z')],
  };

  function has(icon) {
    return Object.prototype.hasOwnProperty.call(ICONS, icon);
  }

  /** The icon's shapes, `[{ d, holes: [d…] }]` (the person's for one not in the set). */
  function get(icon) {
    return has(icon) ? ICONS[icon] : ICONS.person;
  }

  /** All of it as one path, to fill with the even-odd rule: the holes are cut out. */
  function pathOf(icon) {
    return get(icon)
      .map(function (part) {
        return part.d + part.holes.join('');
      })
      .join('');
  }

  /**
   * The icon on a PIXI.Graphics in `color` (white without one), `size` px
   * across and centred on (cx, cy): each shape filled, its holes cut out.
   */
  function draw(g, icon, cx, cy, size, color) {
    var PIXI = window.PIXI;
    var k = size / SIZE;
    var matrix = new PIXI.Matrix(k, 0, 0, k, cx - size / 2, cy - size / 2);
    function at(d) {
      return new PIXI.GraphicsPath(d).transform(matrix);
    }
    get(icon).forEach(function (part) {
      g.path(at(part.d)).fill({ color: color === undefined ? 0xffffff : color });
      part.holes.forEach(function (hole) {
        g.path(at(hole)).cut();
      });
    });
  }

  Loom.badges = { SIZE: SIZE, has: has, get: get, pathOf: pathOf, draw: draw };
})();
