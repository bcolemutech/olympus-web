(function () {
  'use strict';

  // The reader's strip of pages (planning/the-muse.md §3 "M-700 details", §7;
  // M-702 / #1167): each chapter a box of CSS columns, the boxes side by side
  // in a real sideways scroller, a page a column. M-701 found that the
  // iPhone's Speak Screen reads on through such a strip, out of sight, so the
  // chapters after the one being read are in it before they are turned to.
  //
  // A screen shows one page or two (`per`), and is a "spread": what one turn
  // moves by. Every chapter starts a spread. A place is a point in the text,
  // never a page number: { chapter, line, char }, `line` the paragraph's first
  // (0 for the chapter's heading) and `char` how far into it, so it holds
  // whatever the size of the text or the screen.
  //
  //   var strip = Muse.readerStrip.create(view, rows)
  //     rows: [{ id, number, title, words, act, text }], `act` the act's
  //     { number, title } on its first chapter, else null
  //   strip.size({ per, width, side }, height)  lays out again
  //   strip.append(i) / strip.prepend(i)        a chapter joins at an end
  //   strip.placeAt(spread) / strip.find(place) the one from the other

  var Muse = window.Muse;

  // How many pages a screen shows, and their measure: a column is at most
  // about 68 characters of the text, and two show side by side only on a
  // screen wider than it is tall with room for two comfortable ones (RD6).
  function geometry(width, height, size) {
    var side = width < 600 ? 24 : 44;
    var most = 34 * size + 2 * side;
    var two = width > height && height >= 500 && width / 2 - 2 * side >= 20 * size;
    return two
      ? { per: 2, width: 2 * Math.floor(Math.min(width / 2, most)), side: side }
      : { per: 1, width: Math.floor(Math.min(width, most)), side: side };
  }

  // A node's text nodes, as one run of characters.
  function textOf(node) {
    var walk = document.createTreeWalker(node, window.NodeFilter.SHOW_TEXT);
    var parts = [];
    var length = 0;
    while (walk.nextNode()) {
      parts.push({ node: walk.currentNode, from: length });
      length += walk.currentNode.data.length;
    }
    return { parts: parts, length: length };
  }

  // Where the first character drawn at or after `at` is, or null.
  function charRect(text, at) {
    var range = document.createRange();
    for (var p = 0; p < text.parts.length; p++) {
      var part = text.parts[p];
      var data = part.node.data;
      for (var i = Math.max(0, at - part.from); i < data.length; i++) {
        if (/\s/.test(data[i])) continue;
        range.setStart(part.node, i);
        range.setEnd(part.node, i + 1);
        var rect = range.getClientRects()[0];
        if (rect) return rect;
      }
    }
    return null;
  }

  function create(view, rows) {
    var boxes = []; // { i, node, blocks, chars, columns, spreads, start }
    var geo = { per: 1, width: 1, side: 0 };
    var height = 0;
    var end = Muse.el('div', 'muse-rd-end');
    end.setAttribute('aria-hidden', 'true');

    function pitch() {
      return geo.width / geo.per;
    }

    function chapterNode(row) {
      var node = Muse.el('article', 'muse-rd-chapter');
      node.dataset.id = row.id;
      var head = Muse.el('header', 'muse-rd-head');
      head.dataset.line = '0';
      if (row.act) {
        head.appendChild(
          Muse.el('p', 'muse-rd-act', 'Act ' + row.act.number + ' · ' + row.act.title)
        );
      }
      head.appendChild(Muse.el('p', 'muse-rd-number', 'Chapter ' + row.number));
      head.appendChild(Muse.el('h2', 'muse-rd-title', row.title));
      node.appendChild(head);
      Muse.chapterPage.blockNodes(row.text).forEach(function (block) {
        node.appendChild(block);
      });
      return node;
    }

    // The column (from 0) something drawn in a box is in.
    function columnOf(box, rect) {
      return Math.floor((rect.left - box.node.getBoundingClientRect().left) / pitch());
    }

    function lastColumn(box, node) {
      var rects = node.getClientRects();
      var most = 0;
      for (var i = 0; i < rects.length; i++) most = Math.max(most, columnOf(box, rects[i]));
      return most;
    }

    function shape(box) {
      var style = box.node.style;
      style.width = geo.width + 'px';
      style.height = height + 'px';
      style.padding = '0 ' + geo.side + 'px';
      style.columnWidth = pitch() - 2 * geo.side + 'px';
      style.columnGap = 2 * geo.side + 'px';
    }

    function measure(box) {
      box.columns = lastColumn(box, box.node.lastElementChild) + 1;
      box.spreads = Math.ceil(box.columns / geo.per);
    }

    // The boxes side by side; a dot at the far edge lets the view scroll the
    // whole way to the last.
    function arrange() {
      var at = 0;
      boxes.forEach(function (box) {
        box.start = at;
        box.node.style.left = at * geo.width + 'px';
        at += box.spreads;
      });
      end.style.left = at * geo.width - 1 + 'px';
      view.appendChild(end);
    }

    function add(i, first) {
      var node = chapterNode(rows[i]);
      var blocks = Array.prototype.slice.call(node.children);
      var chars = 0;
      var box = {
        i: i,
        node: node,
        blocks: blocks.map(function (block) {
          var from = chars;
          chars += block.textContent.length;
          return { node: block, line: Number(block.dataset.line), from: from };
        }),
      };
      box.chars = chars;
      shape(box);
      if (first) {
        view.insertBefore(node, view.firstChild);
        boxes.unshift(box);
      } else {
        view.insertBefore(node, end.parentNode === view ? end : null);
        boxes.push(box);
      }
      measure(box);
      arrange();
      return box.spreads;
    }

    function boxAt(spread) {
      for (var b = boxes.length - 1; b > 0; b--) if (boxes[b].start <= spread) return boxes[b];
      return boxes[0];
    }

    return {
      clear: function () {
        boxes = [];
        view.textContent = '';
      },

      size: function (next, tall) {
        geo = next;
        height = tall;
        boxes.forEach(shape);
        boxes.forEach(measure);
        if (boxes.length) arrange();
      },

      append: function (i) {
        return add(i, false);
      },
      prepend: function (i) {
        return add(i, true);
      },

      // The rows in it: the first and last, by their places in `rows`.
      first: function () {
        return boxes.length ? boxes[0].i : -1;
      },
      last: function () {
        return boxes.length ? boxes[boxes.length - 1].i : -1;
      },
      spreads: function () {
        var box = boxes[boxes.length - 1];
        return box ? box.start + box.spreads : 0;
      },

      // What a spread shows: its chapter's place in `rows`, its pages, and
      // how many the chapter has at this size.
      pagesAt: function (spread) {
        var box = boxAt(spread);
        var from = (spread - box.start) * geo.per + 1;
        return {
          i: box.i,
          from: from,
          to: Math.min(from + geo.per - 1, box.columns),
          of: box.columns,
        };
      },

      // The place at the top of a spread.
      placeAt: function (spread) {
        var box = boxAt(spread);
        var column = (spread - box.start) * geo.per;
        var id = rows[box.i].id;
        for (var b = 0; b < box.blocks.length; b++) {
          var block = box.blocks[b];
          var rects = block.node.getClientRects();
          if (!rects.length || lastColumn(box, block.node) < column) continue;
          if (columnOf(box, rects[0]) >= column) return { chapter: id, line: block.line, char: 0 };
          // It began on an earlier page: the first of its characters on this.
          var text = textOf(block.node);
          var low = 0;
          var high = text.length;
          while (low < high) {
            var mid = (low + high) >> 1;
            var rect = charRect(text, mid);
            if (!rect || columnOf(box, rect) >= column) high = mid;
            else low = mid + 1;
          }
          return { chapter: id, line: block.line, char: low };
        }
        return { chapter: id, line: 0, char: 0 };
      },

      // The spread a place is on; the chapter's first when its line is gone,
      // and -1 when its chapter isn't in the strip.
      find: function (place) {
        for (var b = 0; b < boxes.length; b++) {
          var box = boxes[b];
          if (rows[box.i].id !== place.chapter) continue;
          var block = box.blocks[0];
          box.blocks.forEach(function (each) {
            if (each.line <= place.line) block = each;
          });
          var rect =
            (place.char && charRect(textOf(block.node), place.char)) ||
            block.node.getClientRects()[0];
          return box.start + (rect ? Math.floor(columnOf(box, rect) / geo.per) : 0);
        }
        return -1;
      },

      // The last spread of the chapter a spread is in.
      lastOf: function (spread) {
        var box = boxAt(spread);
        return box.start + box.spreads - 1;
      },

      // Takes what is wholly before a spread out of a device's reader's reach,
      // so Speak Screen begins at the page in sight, not at the strip's start.
      // Nothing moves: what is hidden keeps its room. A paragraph that began on
      // the page before stays whole, so a voice begins at its first words.
      hideBefore: function (spread) {
        boxes.forEach(function (box) {
          var column = (spread - box.start) * geo.per;
          var gone = column >= box.spreads * geo.per;
          box.node.classList.toggle('muse-rd-before', gone);
          box.blocks.forEach(function (block) {
            block.node.classList.toggle(
              'muse-rd-before',
              !gone && column > 0 && lastColumn(box, block.node) < column
            );
          });
        });
      },

      showAll: function () {
        view.querySelectorAll('.muse-rd-before').forEach(function (node) {
          node.classList.remove('muse-rd-before');
        });
      },

      // How much of its chapter comes before a place, 0 to 1.
      before: function (place) {
        for (var b = 0; b < boxes.length; b++) {
          var box = boxes[b];
          if (rows[box.i].id !== place.chapter || !box.chars) continue;
          var from = 0;
          box.blocks.forEach(function (each) {
            if (each.line <= place.line) from = each.from;
          });
          return Math.min(1, (from + place.char) / box.chars);
        }
        return 0;
      },
    };
  }

  Muse.readerStrip = { create: create, geometry: geometry };
})();
