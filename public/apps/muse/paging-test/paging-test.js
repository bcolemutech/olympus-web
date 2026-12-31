(function () {
  // The paging test (planning/the-muse.md §3 RD5, §7; M-701 / #1166): one
  // sample text laid out four ways, to try Speak Screen on by hand. M-702
  // deletes it.
  //
  //   A   a chapter as one strip of columns, a page a screen's width of it; the
  //       next chapter joins the strip at the last page
  //   A2  the same, with every chapter in the strip from the start
  //   B   only the page in sight is in the document, with a marker just past
  //       its edge: a reader that goes on to the marker turns the page
  //   C   one long scroll
  //
  // A web page isn't told what Speak Screen does, so what is logged is every
  // move that no tap, swipe or key of ours made, and the screen's locking.

  var chapters = window.PAGING_SAMPLE;
  var LAYOUTS = {
    A: 'Pages, the chapter in one strip',
    A2: 'The same, with every chapter in it',
    B: 'Pages, one at a time',
    C: 'One long scroll',
  };
  var QUESTIONS = [
    ['past', 'Does it read past the page in sight?'],
    ['follow', 'Does the page follow the voice?'],
    ['chapter', 'Does it go on into the next chapter?'],
    ['locked', 'Does it go on with the screen locked?'],
  ];
  var KEY = 'muse.paging-test';
  var LOG_MAX = 300;

  function $(id) {
    return document.getElementById(id);
  }
  function el(tag, text, className) {
    var node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  // ── What is kept: the answers and the log ───────

  var kept = { device: '', answers: {}, log: [] };
  try {
    kept = Object.assign(kept, JSON.parse(window.localStorage.getItem(KEY) || '{}'));
  } catch {
    // Nothing kept: start empty.
  }
  function keep() {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(kept));
    } catch {
      // Not kept: still on the page.
    }
  }
  function log(what) {
    kept.log.push(new Date().toTimeString().slice(0, 8) + '  ' + layout + '  ' + what);
    kept.log = kept.log.slice(-LOG_MAX);
    keep();
  }

  // ── The layouts ─────────────────────────────────

  var view = $('view');
  var layout = null;
  var page = 0;
  var pages = 1;
  var loaded = 0; // chapters in the strip
  var sheets = []; // B's pages: [[{ tag, text, id }]]
  var last = ''; // where was last logged
  var touched = 0; // when a finger was last on C

  function chapterNode(ch, c) {
    var section = el('section');
    section.appendChild(el('h2', ch.title)).dataset.id = c + 1 + '.0';
    ch.paragraphs.forEach(function (text, i) {
      section.appendChild(el('p', text)).dataset.id = c + 1 + '.' + (i + 1);
    });
    return section;
  }

  function sideMargin() {
    return Math.max(24, Math.round((view.clientWidth - 660) / 2));
  }

  function makeStrip(count) {
    var width = view.clientWidth;
    var side = sideMargin();
    var strip = el('div', '', 'strip');
    strip.style.width = width + 'px';
    strip.style.padding = '0 ' + side + 'px';
    strip.style.columnWidth = width - 2 * side + 'px';
    strip.style.columnGap = 2 * side + 'px';
    chapters.slice(0, count).forEach(function (ch, c) {
      strip.appendChild(chapterNode(ch, c));
    });
    return strip;
  }

  // The page a point in the strip is on, from where it is drawn.
  function pageOfRect(rect) {
    return Math.floor(
      (rect.left - view.getBoundingClientRect().left + view.scrollLeft) / view.clientWidth
    );
  }

  // How many pages the strip has; a dot at the last one's far edge lets the
  // view scroll the whole way to it.
  function measure() {
    var strip = view.querySelector('.strip');
    var old = strip.querySelector('.end');
    if (old) old.remove();
    var tail = document.createRange();
    tail.selectNodeContents(strip.lastElementChild.lastElementChild);
    var rects = tail.getClientRects();
    pages = pageOfRect(rects[rects.length - 1]) + 1;
    var end = el('div', '', 'end');
    end.style.left = pages * view.clientWidth - 1 + 'px';
    strip.appendChild(end);
  }

  function addChapter() {
    var strip = view.querySelector('.strip');
    strip.querySelector('.end').remove();
    strip.appendChild(chapterNode(chapters[loaded], loaded));
    loaded += 1;
    measure();
  }

  // B's pages, cut from a strip of the same size: each paragraph divided at
  // the first word drawn on the next page.
  function cutSheets() {
    var strip = makeStrip(chapters.length);
    strip.style.visibility = 'hidden';
    view.appendChild(strip);
    var out = [];
    var range = document.createRange();
    strip.querySelectorAll('h2, p').forEach(function (block) {
      var node = block.firstChild;
      var starts = [];
      node.data.replace(/\S+/g, function (word, at) {
        starts.push(at);
      });
      var pageAt = function (n) {
        range.setStart(node, starts[n]);
        range.setEnd(node, starts[n] + 1);
        return pageOfRect(range.getBoundingClientRect());
      };
      var from = 0;
      while (from < starts.length) {
        var on = pageAt(from);
        var low = from + 1;
        var high = starts.length;
        while (low < high) {
          var mid = (low + high) >> 1;
          if (pageAt(mid) > on) high = mid;
          else low = mid + 1;
        }
        while (out.length <= on) out.push([]);
        out[on].push({
          tag: block.tagName,
          id: block.dataset.id,
          text: node.data.slice(starts[from], starts[low]).trim(),
        });
        from = low;
      }
    });
    strip.remove();
    return out;
  }

  function drawSheet() {
    view.textContent = '';
    var width = view.clientWidth;
    var sheet = el('div', '', 'page');
    sheet.style.width = width + 'px';
    sheet.style.padding = '0 ' + sideMargin() + 'px';
    sheets[page].forEach(function (piece) {
      sheet.appendChild(el(piece.tag, piece.text)).dataset.id = piece.id;
    });
    view.appendChild(sheet);
    if (page < pages - 1) {
      var marker = el('p', 'Next page.', 'page marker');
      marker.style.left = width + 'px';
      marker.style.width = width + 'px';
      view.appendChild(marker);
    }
    view.scrollLeft = 0;
  }

  // ── Where it is ─────────────────────────────────

  // The first paragraph in sight, "2.7" for chapter 2, paragraph 7.
  function topId() {
    var box = view.getBoundingClientRect();
    var blocks = view.querySelectorAll('[data-id]');
    for (var i = 0; i < blocks.length; i++) {
      var rects = blocks[i].getClientRects();
      for (var r = 0; r < rects.length; r++) {
        if (
          rects[r].right > box.left + 1 &&
          rects[r].left < box.right - 1 &&
          rects[r].bottom > box.top + 1
        ) {
          return blocks[i].dataset.id;
        }
      }
    }
    return '';
  }

  function whereText() {
    var at = topId();
    if (layout === 'C') return 'paragraph ' + at;
    return 'page ' + (page + 1) + ' of ' + pages + ' · paragraph ' + at;
  }

  function sayWhere() {
    last = whereText();
    $('where').textContent = last;
  }

  // ── Turning ─────────────────────────────────────

  function go(to) {
    if (layout === 'C') {
      view.scrollTop += (to > page ? 1 : -1) * view.clientHeight * 0.9;
      touched = Date.now();
      return;
    }
    page = Math.max(0, Math.min(pages - 1, to));
    if (layout === 'B') drawSheet();
    else {
      view.scrollLeft = page * view.clientWidth;
      if (page === pages - 1 && loaded < chapters.length) addChapter();
    }
    sayWhere();
  }

  var settle = null;
  view.addEventListener('scroll', function () {
    if (!layout) return;
    var width = view.clientWidth;
    if (layout === 'C') {
      // A flick's glide is still the finger's.
      var by = Date.now() - touched > 1000;
      if (!by) touched = Date.now();
      window.clearTimeout(settle);
      settle = window.setTimeout(function () {
        var was = last;
        sayWhere();
        if (by && last !== was) log('scrolled by itself to ' + last);
      }, 200);
      return;
    }
    if (layout === 'B') {
      if (view.scrollLeft < 2) return;
      // The reader went on to the marker: that is the page's end.
      go(page + 1);
      log('turned by itself to ' + last);
      return;
    }
    if (Math.abs(view.scrollLeft - page * width) < 2) return;
    // Moved, and not by us: to the nearest whole page once it stops.
    window.clearTimeout(settle);
    settle = window.setTimeout(function () {
      var to = Math.round(view.scrollLeft / width);
      var moved = to !== page;
      go(to);
      if (moved) log('turned by itself to ' + last);
    }, 150);
  });

  function open(which, at) {
    layout = which;
    $('start').hidden = true;
    $('reader').hidden = false;
    view.className = which === 'C' ? 'scroll' : 'pages';
    view.textContent = '';
    view.scrollLeft = 0;
    view.scrollTop = 0;
    page = 0;
    if (which === 'C') {
      pages = 1;
      chapters.forEach(function (ch, c) {
        view.appendChild(chapterNode(ch, c));
      });
      if (at) view.querySelector('[data-id="' + at + '"]').scrollIntoView();
    } else if (which === 'B') {
      sheets = cutSheets();
      pages = sheets.length;
      sheets.some(function (pieces, n) {
        page = n;
        return pieces.some(function (piece) {
          return piece.id === at;
        });
      });
      if (!at) page = 0;
      drawSheet();
    } else {
      loaded = which === 'A2' ? chapters.length : 1;
      if (at) loaded = Math.max(loaded, Number(at.split('.')[0]));
      view.appendChild(makeStrip(loaded));
      measure();
      if (at) page = pageOfRect(view.querySelector('[data-id="' + at + '"]').getClientRects()[0]);
      go(page);
    }
    sayWhere();
  }

  function close() {
    log('closed at ' + whereText());
    window.clearTimeout(settle);
    layout = null;
    $('reader').hidden = true;
    $('start').hidden = false;
    view.textContent = '';
    drawKept();
  }

  // ── Taps, swipes and keys ───────────────────────

  var down = null;
  view.addEventListener('pointerdown', function (event) {
    down = { x: event.clientX, y: event.clientY };
    touched = Date.now();
  });
  view.addEventListener('pointerup', function (event) {
    touched = Date.now();
    if (!down || layout === 'C') return;
    var by = event.clientX - down.x;
    var box = view.getBoundingClientRect();
    var part = (event.clientX - box.left) / box.width;
    if (Math.abs(by) > 40) go(page + (by < 0 ? 1 : -1));
    else if (Math.abs(by) < 10 && part > 0.7) go(page + 1);
    else if (Math.abs(by) < 10 && part < 0.3) go(page - 1);
    down = null;
  });
  view.addEventListener('pointercancel', function () {
    down = null;
  });
  view.addEventListener(
    'touchmove',
    function () {
      touched = Date.now();
    },
    { passive: true }
  );
  document.addEventListener('keydown', function (event) {
    if (!layout) return;
    if (event.key === 'ArrowRight') go(page + 1);
    else if (event.key === 'ArrowLeft') go(page - 1);
    else if (event.key === 'Escape') close();
    else return;
    event.preventDefault();
  });
  $('next').addEventListener('click', function () {
    go(page + 1);
  });
  $('back').addEventListener('click', function () {
    go(page - 1);
  });
  $('close').addEventListener('click', close);

  // The screen locked (or another app in front), and back.
  document.addEventListener('visibilitychange', function () {
    if (!layout) return;
    log((document.hidden ? 'locked or left at ' : 'back at ') + whereText());
  });

  // Another size (the device turned): laid out again at the same paragraph.
  var size = '';
  new window.ResizeObserver(function () {
    if (!layout) return;
    var now = view.clientWidth + 'x' + view.clientHeight;
    if (size && now !== size) open(layout, last.split('paragraph ')[1]);
    size = now;
  }).observe(view);

  // ── The start page ──────────────────────────────

  document.querySelectorAll('[data-open]').forEach(function (button) {
    button.addEventListener('click', function () {
      size = '';
      open(button.dataset.open);
      log('opened');
    });
  });

  function drawKept() {
    $('device').value = kept.device;
    $('log').textContent = kept.log.join('\n') || 'Nothing yet.';
    var box = $('answers');
    box.textContent = '';
    Object.keys(LAYOUTS).forEach(function (id) {
      var set = box.appendChild(el('fieldset'));
      set.appendChild(el('legend', id + ' · ' + LAYOUTS[id]));
      QUESTIONS.forEach(function (question) {
        var label = set.appendChild(el('label', question[1]));
        var select = label.appendChild(el('select'));
        ['–', 'Yes', 'Partly', 'No'].forEach(function (answer) {
          select.appendChild(el('option', answer));
        });
        select.value = kept.answers[id + '.' + question[0]] || '–';
        select.addEventListener('change', function () {
          kept.answers[id + '.' + question[0]] = select.value;
          keep();
        });
      });
    });
  }

  function results() {
    var lines = ['Paging test (M-701)', 'Device: ' + (kept.device || 'not given'), ''];
    Object.keys(LAYOUTS).forEach(function (id) {
      lines.push(id + ' · ' + LAYOUTS[id]);
      QUESTIONS.forEach(function (question) {
        lines.push('  ' + question[1] + ' ' + (kept.answers[id + '.' + question[0]] || '–'));
      });
    });
    return lines.concat('', 'Log', kept.log).join('\n');
  }

  $('device').addEventListener('input', function () {
    kept.device = $('device').value;
    keep();
  });
  $('copy').addEventListener('click', function () {
    var out = $('out');
    out.value = results();
    Promise.resolve()
      .then(function () {
        return window.navigator.clipboard.writeText(out.value);
      })
      .then(
        function () {
          $('copied').textContent = 'Copied.';
        },
        function () {
          out.hidden = false;
          out.select();
          $('copied').textContent = 'Copy the text below.';
        }
      );
  });
  $('reset').addEventListener('click', function () {
    kept = { device: kept.device, answers: {}, log: [] };
    keep();
    drawKept();
  });

  drawKept();
})();
