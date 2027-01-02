(function () {
  'use strict';

  // The reader (planning/the-muse.md §3 "M-700 details": RD1, RD5–RD8; M-702 /
  // #1167): a manuscript as an e-reader shows a book, filling the screen.
  //
  //   #/p/<id>/read/<m>[/<chapter>[/<line>[.<characters into it>]]]
  //
  // The address follows the page being read, so a reload, and Back from
  // wherever a page led, come back to it. Turned by a tap at a side, a swipe,
  // or the arrow keys, Page Up, Page Down and Space; a tap in the middle shows
  // or hides the bars. The whole manuscript is read from Firestore as it opens
  // (RD8): its live chapters in order, whatever their status, without notes.
  //
  // Nothing tells a page what Speak Screen does (M-701): the page moves only
  // by the reader's hand, or when something else scrolls the strip, when it
  // goes to the nearest whole page.

  var Muse = window.Muse;
  var state = Muse.state;
  var store = Muse.manuscriptStore;

  var SIZES = [15, 17, 19, 21, 24, 28];
  var THEMES = ['dark', 'sepia', 'light'];
  var KEY = 'muse.reader';
  // How many words after the chapter being read are laid out ahead: nearly
  // two hours' listening, so the voice has somewhere to go on into with the
  // screen locked. Laid out a chapter at a time once the page is up.
  var AHEAD = 20000;

  // After a turn, how long before the page left is hidden from a device's
  // reader: the voice may still be on its last lines.
  var HIDE_AFTER = 5000;

  var look = { theme: 'dark', size: 2 };
  var manuscript = null;
  var rows = []; // the live chapters, in order (./reader-strip.js)
  var total = 0; // their words
  var strip = null;
  var geo = null;
  var spread = 0;
  var place = null; // the top of the page last turned to
  var atEnd = false; // turned back to a chapter's last page
  var active = false;
  var fromChapter = false; // opened from a chapter's page
  var panel = null; // the panel open: 'contents' or 'look'
  var turnedAt = 0;
  var swipedAt = 0;
  var settling = null;
  var filling = null;
  var redoing = null;
  var hiding = null;
  var hiddenTo = 0; // the spread everything before is hidden, 0 for nothing

  function view() {
    return Muse.$('muse-rd-view');
  }

  // ── The look, kept on this device (RD7) ─────────

  function loadLook() {
    try {
      var kept = JSON.parse(window.localStorage.getItem(KEY) || 'null');
      if (kept && THEMES.indexOf(kept.theme) !== -1) look.theme = kept.theme;
      if (kept && SIZES[kept.size] !== undefined) look.size = kept.size;
    } catch {
      // No storage: dark, at the middle size.
    }
  }

  function applyLook() {
    var root = Muse.$('muse-reader');
    root.dataset.theme = look.theme;
    root.style.setProperty('--muse-rd-size', SIZES[look.size] + 'px');
    THEMES.forEach(function (theme) {
      Muse.$('muse-rd-' + theme).setAttribute('aria-pressed', String(theme === look.theme));
    });
    Muse.$('muse-rd-smaller').disabled = look.size === 0;
    Muse.$('muse-rd-larger').disabled = look.size === SIZES.length - 1;
  }

  function setLook(change) {
    Object.assign(look, change);
    try {
      window.localStorage.setItem(KEY, JSON.stringify(look));
    } catch {
      // Not kept: it still applies to this page.
    }
    applyLook();
    atEnd = false;
    layOut();
  }

  // ── Where it is ─────────────────────────────────

  function rowOf(id) {
    for (var i = 0; i < rows.length; i++) if (rows[i].id === id) return i;
    return -1;
  }

  // How far through the manuscript, by words, so it doesn't change with the
  // size of the text.
  function percent() {
    if (strip.last() === rows.length - 1 && spread === strip.spreads() - 1) return 100;
    var at = rowOf(place.chapter);
    var words = rows[at].words * strip.before(place);
    for (var i = 0; i < at; i++) words += rows[i].words;
    return total ? Math.min(99, Math.floor((100 * words) / total)) : 0;
  }

  function sayWhere() {
    var at = strip.pagesAt(spread);
    var row = rows[at.i];
    Muse.$('muse-rd-where').textContent =
      (at.to > at.from ? 'Pages ' + at.from + '–' + at.to : 'Page ' + at.from) +
      ' of ' +
      at.of +
      ' · ' +
      percent() +
      '% of the manuscript';
    Muse.$('muse-rd-chapter').textContent = row.number + '. ' + row.title;
    document.title = row.title + ' — ' + manuscript.title;
    Muse.$('muse-rd-contents')
      .querySelectorAll('[data-id]')
      .forEach(function (item) {
        if (item.dataset.id === row.id) item.setAttribute('aria-current', 'true');
        else item.removeAttribute('aria-current');
      });
  }

  // A page's address: a manuscript's, or a place in it.
  function hashOf(manuscriptId, at) {
    var line = at && at.line ? '/' + at.line + (at.char ? '.' + at.char : '') : '';
    return (
      '#/p/' +
      encodeURIComponent(state.project.id) +
      '/read/' +
      encodeURIComponent(manuscriptId) +
      (at ? '/' + encodeURIComponent(at.chapter) + line : '')
    );
  }

  // On a page: what it shows, and where that is. Opened at a place, that place
  // is kept as it is, not taken from the page's top: pictures still to come in
  // may move it to another page.
  function arrived(at) {
    place = at || strip.placeAt(spread);
    sayWhere();
    window.history.replaceState(null, '', hashOf(manuscript.id, place));
    store.keepPlace(manuscript.id, place.chapter, place.line || 1);
    fillSoon();
  }

  // ── Where a voice begins ────────────────────────
  // Speak Screen reads from the first text it finds, so the pages before the
  // one in sight are hidden: at once as it opens or is laid out again, and a
  // while after a turn. They are shown again before the strip moves back.

  function hideBefore() {
    window.clearTimeout(hiding);
    if (!active || !strip || !place) return;
    strip.hideBefore(spread);
    hiddenTo = spread;
  }

  function hideSoon() {
    window.clearTimeout(hiding);
    hiding = window.setTimeout(hideBefore, HIDE_AFTER);
  }

  function showBefore() {
    window.clearTimeout(hiding);
    if (hiddenTo) strip.showAll();
    hiddenTo = 0;
  }

  // ── The strip ───────────────────────────────────

  function toSpread(smoothly) {
    var node = view();
    var left = spread * geo.width;
    if (smoothly && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      node.scrollTo({ left: left, behavior: 'smooth' });
    } else {
      node.scrollLeft = left;
    }
  }

  function measureStage() {
    var stage = Muse.$('muse-rd-stage');
    geo = Muse.readerStrip.geometry(stage.clientWidth, stage.clientHeight, SIZES[look.size]);
    view().style.width = geo.width + 'px';
    view().style.setProperty('--muse-rd-height', stage.clientHeight + 'px');
    strip.size(geo, stage.clientHeight);
  }

  // Laid out again (another size of text or screen, a picture come in), at
  // the same passage.
  function layOut() {
    if (!active || !strip || !place || !Muse.$('muse-rd-stage').clientHeight) return;
    measureStage();
    spread = Math.max(0, strip.find(place));
    if (atEnd) {
      // A picture came in before the last page: it is still the last page.
      spread = strip.lastOf(spread);
      place = strip.placeAt(spread);
    }
    toSpread(false);
    sayWhere();
    hideBefore();
  }

  function layOutSoon() {
    window.clearTimeout(redoing);
    redoing = window.setTimeout(layOut, 60);
  }

  // A picture's size isn't known until it comes, or is found to be gone.
  function watchPictures(i) {
    (rows[i].text.match(/muse:im\/[A-Za-z0-9_-]+/g) || []).forEach(function (link) {
      Muse.photos.info(link.slice(8)).then(layOutSoon);
    });
  }

  function append(i) {
    strip.append(i);
    watchPictures(i);
  }

  function fillSoon() {
    window.clearTimeout(filling);
    filling = window.setTimeout(fill, 0);
  }

  function fill() {
    if (!active || !strip) return;
    var next = strip.last() + 1;
    if (next >= rows.length) return;
    var words = 0;
    for (var i = rowOf(place.chapter) + 1; i < next; i++) words += rows[i].words;
    if (words >= AHEAD) return;
    append(next);
    fillSoon();
  }

  function openAt(at) {
    var i = Math.max(0, rowOf(at.chapter));
    strip.clear();
    atEnd = false;
    measureStage();
    append(i);
    if (i + 1 < rows.length) append(i + 1);
    spread = Math.max(0, strip.find(at));
    toSpread(false);
    arrived(at);
    hideBefore();
  }

  function turn(by) {
    if (by < 0) showBefore();
    if (spread + by < 0) {
      var previous = strip.first() - 1;
      if (previous < 0) return bars(true);
      // The chapter before joins in front, the page in sight staying put.
      spread += strip.prepend(previous);
      watchPictures(previous);
      toSpread(false);
    }
    if (spread + by >= strip.spreads()) {
      if (strip.last() + 1 >= rows.length) return bars(true);
      append(strip.last() + 1);
    }
    spread += by;
    atEnd = by < 0 && spread === strip.lastOf(spread);
    turnedAt = Date.now();
    bars(false);
    toSpread(true);
    arrived();
    hideSoon();
  }

  // Once the strip stops: at a whole page. One it was turned to is finished;
  // anything else moved it, so the nearest is where it is now.
  function settled() {
    if (!active || !strip) return;
    var left = view().scrollLeft;
    if (Math.abs(left - spread * geo.width) < 2) return;
    if (Date.now() - turnedAt > 1000) {
      spread = Math.max(0, Math.min(strip.spreads() - 1, Math.round(left / geo.width)));
      atEnd = false;
      arrived();
      hideSoon();
    }
    toSpread(false);
  }

  // ── Bars and panels ─────────────────────────────

  function bars(on) {
    if (!on) open(null);
    Muse.$('muse-reader').classList.toggle('muse-rd-quiet', !on);
  }

  function barsOn() {
    return !Muse.$('muse-reader').classList.contains('muse-rd-quiet');
  }

  function open(name) {
    panel = name;
    ['contents', 'look'].forEach(function (each) {
      Muse.show(Muse.$('muse-rd-' + each), each === name);
      Muse.$('muse-rd-' + each + '-open').setAttribute('aria-expanded', String(each === name));
    });
    if (name === 'contents') {
      var here = Muse.$('muse-rd-contents').querySelector('[aria-current]');
      if (here) {
        here.scrollIntoView({ block: 'center' });
        here.focus({ preventScroll: true });
      }
    }
  }

  function drawContents() {
    var box = Muse.$('muse-rd-contents');
    box.textContent = '';
    rows.forEach(function (row) {
      if (row.act) {
        box.appendChild(
          Muse.el('p', 'muse-rd-contents-act', 'Act ' + row.act.number + ' · ' + row.act.title)
        );
      }
      var item = Muse.el('button', 'muse-rd-contents-item', row.number + '. ' + row.title);
      item.type = 'button';
      item.dataset.id = row.id;
      item.addEventListener('click', function () {
        bars(false);
        openAt({ chapter: row.id, line: 0, char: 0 });
      });
      box.appendChild(item);
    });
  }

  // Back to the page it was opened from: the chapter's, at what is being
  // read, or the manuscript's. In place of the reader in the history, so Back
  // doesn't open it again.
  function close() {
    var hash =
      fromChapter && place
        ? store.hash(manuscript.id, place.chapter, String(place.line || 1))
        : store.hash(manuscript.id);
    window.location.replace(hash);
  }

  function edit() {
    Muse.editing.startNext();
    Muse.go(store.hash(manuscript.id, place.chapter, String(place.line || 1)));
  }

  // ── Taps, swipes and keys ───────────────────────

  function onTap(event) {
    if (!strip || !place || Date.now() - swipedAt < 400) return;
    // A link is followed, and a tap that ends a selection keeps it.
    if (event.target.closest('a, button')) return;
    var selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    if (panel) return open(null);
    var box = Muse.$('muse-rd-stage').getBoundingClientRect();
    var part = (event.clientX - box.left) / box.width;
    if (part < 0.3) turn(-1);
    else if (part > 0.7) turn(1);
    else bars(!barsOn());
  }

  function wireSwipes() {
    var stage = Muse.$('muse-rd-stage');
    var down = null;
    stage.addEventListener('pointerdown', function (event) {
      // A second finger, or a mouse (which selects text), isn't a swipe.
      down =
        event.isPrimary && event.pointerType !== 'mouse'
          ? { id: event.pointerId, x: event.clientX, y: event.clientY }
          : null;
    });
    stage.addEventListener('pointerup', function (event) {
      if (!down || event.pointerId !== down.id || !strip || !place) return;
      var x = event.clientX - down.x;
      var y = event.clientY - down.y;
      down = null;
      if (Math.abs(x) < 40 || Math.abs(x) < Math.abs(y)) return;
      swipedAt = Date.now();
      turn(x < 0 ? 1 : -1);
    });
    stage.addEventListener('pointercancel', function () {
      down = null;
    });
  }

  function onKey(event) {
    if (!active || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      return panel ? open(null) : close();
    }
    // The bars come back for someone moving about by Tab.
    if (event.key === 'Tab') return barsOn() || bars(true);
    if (panel || !strip || !place) return;
    var space = event.key === ' ';
    if (space && event.target.closest && event.target.closest('a, button')) return;
    if (event.key === 'ArrowRight' || event.key === 'PageDown' || (space && !event.shiftKey)) {
      event.preventDefault();
      turn(1);
    } else if (event.key === 'ArrowLeft' || event.key === 'PageUp' || space) {
      event.preventDefault();
      turn(-1);
    }
  }

  // ── Opening ─────────────────────────────────────

  Muse.reader = {
    // A manuscript's address in the reader, or a place's in it.
    hash: hashOf,

    // The next time it opens is from a chapter's page, so Close goes there.
    fromChapter: function () {
      fromChapter = true;
    },

    // Reads the manuscript; false when it isn't there. Its pages are laid out
    // by `opened`, once the view is shown and has a size.
    show: function (projectId, manuscriptId) {
      return Muse.project
        .load(projectId)
        .then(function (found) {
          if (!found) return false;
          return Promise.all([store.get(manuscriptId), store.live(manuscriptId)]).then(
            function (got) {
              if (!got[0]) return false;
              manuscript = got[0];
              rows = [];
              Muse.manuscripts.outline(manuscript).groups.forEach(function (group) {
                var first = true;
                group.chapters.forEach(function (line) {
                  var chapter = got[1][line.id];
                  if (!chapter) return;
                  rows.push({
                    id: line.id,
                    number: line.number,
                    title: line.title,
                    words: line.words,
                    text: chapter.text,
                    act: first ? group.act : null,
                  });
                  first = false;
                });
              });
              total = rows.reduce(function (sum, row) {
                return sum + row.words;
              }, 0);
              return true;
            }
          );
        })
        .catch(function () {
          return false;
        });
    },

    opened: function (chapterId, at) {
      active = true;
      place = null;
      document.body.classList.add('muse-rd-open');
      applyLook();
      drawContents();
      bars(true);
      strip = Muse.readerStrip.create(view(), rows);
      strip.clear();
      var empty = !rows.length;
      Muse.show(Muse.$('muse-rd-empty'), empty);
      Muse.show(view(), !empty);
      ['contents-open', 'look-open', 'edit'].forEach(function (id) {
        Muse.$('muse-rd-' + id).disabled = empty;
      });
      if (empty) {
        Muse.$('muse-rd-chapter').textContent = manuscript.title;
        Muse.$('muse-rd-where').textContent = '';
        document.title = manuscript.title;
        return;
      }
      var spot = String(at || '').split('.');
      openAt(
        rowOf(chapterId) === -1
          ? { chapter: rows[0].id, line: 0, char: 0 }
          : { chapter: chapterId, line: Number(spot[0]) || 0, char: Number(spot[1]) || 0 }
      );
    },

    // Another page is shown.
    leave: function () {
      if (!active) return;
      active = false;
      fromChapter = false;
      hiddenTo = 0;
      [settling, filling, redoing, hiding].forEach(window.clearTimeout.bind(window));
      strip.clear();
      strip = null;
      place = null;
      document.body.classList.remove('muse-rd-open');
    },

    init: function () {
      loadLook();
      applyLook();
      var stage = Muse.$('muse-rd-stage');
      stage.addEventListener('click', onTap);
      wireSwipes();
      document.addEventListener('keydown', onKey);
      view().addEventListener(
        'scroll',
        function () {
          // Something moving it back: what was hidden is shown at once.
          if (active && strip && hiddenTo && view().scrollLeft < hiddenTo * geo.width - 2) {
            showBefore();
          }
          window.clearTimeout(settling);
          settling = window.setTimeout(settled, 150);
        },
        { passive: true }
      );
      view().addEventListener('load', layOutSoon, true);
      new window.ResizeObserver(function () {
        atEnd = false;
        layOutSoon();
      }).observe(stage);
      Muse.$('muse-rd-close').addEventListener('click', close);
      Muse.$('muse-rd-edit').addEventListener('click', edit);
      ['contents', 'look'].forEach(function (name) {
        Muse.$('muse-rd-' + name + '-open').addEventListener('click', function () {
          open(panel === name ? null : name);
        });
      });
      THEMES.forEach(function (theme) {
        Muse.$('muse-rd-' + theme).addEventListener('click', function () {
          setLook({ theme: theme });
        });
      });
      Muse.$('muse-rd-smaller').addEventListener('click', function () {
        setLook({ size: Math.max(0, look.size - 1) });
      });
      Muse.$('muse-rd-larger').addEventListener('click', function () {
        setLook({ size: Math.min(SIZES.length - 1, look.size + 1) });
      });
    },
  };
})();
