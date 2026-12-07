(function () {
  'use strict';

  // The project's Timeline page (planning/the-muse.md §3 TV1–TV5, EV2, EV3,
  // EV7, D13–D15; M-303 / #924), drawn from the index alone:
  //
  //   #/p/<id>/timeline                     everything
  //   #/p/<id>/timeline/<element>           only what concerns an element
  //   #/p/<id>/timeline/<element|->/<pick>  …opened at an item, its card open
  //
  // On a desktop and an iPad time runs across and the lanes are rows, on a
  // canvas (./timeline-draw.js) zoomed and panned by pinch, wheel, drag, the
  // arrow keys, and + and −; no jumping to a date and no remembered place
  // (TV5). Picking an item opens its card. It opens for reading: "Edit" lets
  // a tap on an empty place in a lane add an event there (TV4). On a phone it
  // is a list by date under era and year headings, with the same filters.

  var Muse = window.Muse;
  var state = Muse.state;
  var TV = Muse.timelineView;
  var D = Muse.timelineDraw;
  var T = Muse.timeline;
  var C = Muse.classes;
  var CAL = Muse.calendar;
  var S = TV.SIZE;

  var PHONE = '(max-width: 600px)';
  var ZOOM_STEP = 1.6;
  var DRAG = 5; // pixels a pointer moves before a tap is a drag

  var v = {
    shown: false,
    scale: null,
    all: [], // every item the index puts on the timeline
    items: [], // those the class and the element filters keep
    layout: { lanes: [], height: 0 },
    hidden: {}, // lane ids hidden, '' for "No lane"
    classId: '',
    members: null, // the ids in the class or beneath it
    concern: '',
    related: {}, // the ids related to the concerned element
    t0: 0,
    span: 100,
    scrollY: 0,
    width: 0,
    height: 0,
    dpr: 1,
    picked: null, // an item's uid
    editing: false,
    ghost: null, // { t, laneAt } where the new event would go
    hits: [],
    minSig: 1,
    queued: false,
    stats: { frames: 0, max: 0, last: 0 },
    cardToken: 0,
    newPicker: null,
  };

  function phone() {
    return window.matchMedia(PHONE).matches;
  }

  function projectHash() {
    return '#/p/' + encodeURIComponent(state.project.id);
  }

  function cal() {
    return CAL.of(state.project);
  }

  // ── What is shown ───────────────────────────────
  // Whether an item concerns the element the view is narrowed to (TV3): it
  // is that element's, related to it, in a lane linked to it, or one of its
  // parts (an epoch's, at any depth).
  function concerns(item) {
    var id = v.concern;
    if (item.id === id || v.related[item.id]) return true;
    var lane = item.lane && T.laneIn(state.project.lanes, item.lane);
    if (lane && lane.element === id) return true;
    var seen = {};
    for (var at = item.partOf; at && !seen[at]; at = Muse.elements.parentOf(at)) {
      if (at === id) return true;
      seen[at] = true;
    }
    return false;
  }

  function keep(item) {
    if (v.members && !v.members[item.id]) return false;
    if (v.concern && !concerns(item)) return false;
    return true;
  }

  // Works the items and their layout out again: after a filter or the
  // index changes, never while zooming.
  function rebuild() {
    v.all = TV.itemsOf(state.index.entries, state.project, v.scale);
    v.items = v.all.filter(keep);
    v.layout = TV.layout(v.items, state.project.lanes || [], v.hidden);
    if (v.picked && !pickedItem()) closeCard();
    var shown = v.items.filter(function (item) {
      return item.laneAt !== -1;
    }).length;
    Muse.say(
      Muse.$('muse-tl-empty'),
      shown
        ? ''
        : v.all.length
          ? 'Nothing here with these filters.'
          : 'Nothing on the timeline yet. Give an event or an epoch a date, or mark a date field “on the timeline” in Settings.'
    );
    if (phone()) drawList();
    else {
      size();
      requestDraw();
    }
  }

  function pickedItem() {
    for (var i = 0; i < v.items.length; i++) {
      if (v.items[i].uid === v.picked && v.items[i].laneAt !== -1) return v.items[i];
    }
    return null;
  }

  // ── The view: from the whole span down to hours (TV5) ──
  function bounds() {
    var ext = TV.extentOf(v.all) || { from: 0, to: 100 };
    var min = TV.minSpan(v.scale);
    var width = Math.max(ext.to - ext.from, min);
    return { ext: ext, min: min, max: Math.max(width * 3, min * 20, 50) };
  }

  function clampView() {
    var b = bounds();
    v.span = Math.min(b.max, Math.max(b.min, v.span));
    v.t0 = Math.min(b.ext.to - v.span * 0.1, Math.max(b.ext.from - v.span * 0.9, v.t0));
    var room = Math.max(0, S.axis + v.layout.height - v.height);
    v.scrollY = Math.min(room, Math.max(0, v.scrollY));
  }

  // The whole span of what is shown, with a little room either side.
  function fitAll() {
    var ext = TV.extentOf(v.items) || TV.extentOf(v.all) || { from: 0, to: 100 };
    var b = bounds();
    var width = Math.max(ext.to - ext.from, b.min * 4);
    // Room either side, more after the last for its name.
    v.span = width * 1.25;
    v.t0 = ext.from - width * 0.05 - (width - (ext.to - ext.from)) / 2;
    v.scrollY = 0;
    clampView();
  }

  // Opens the view at an item, its neighbours around it: an epoch or a
  // range whole, a point as wide as its significance shows at (D14).
  function fitItem(item) {
    var b = bounds();
    var length = isFinite(item.end) ? item.end - item.start : 0;
    var widest = TV.widestFor(item.significance) * 0.8;
    if (item.bar === 'epoch' || (item.range && isFinite(item.end))) {
      v.span = Math.max(length * 1.6, b.min * 20);
      if (item.bar !== 'epoch') v.span = Math.min(v.span, widest);
    } else {
      v.span = isFinite(widest) ? widest : b.max / 3;
    }
    if (!isFinite(item.end)) v.span = Math.max(v.span, (b.ext.to - item.start) * 1.2);
    v.t0 = isFinite(item.end)
      ? item.start + Math.min(length, v.span) / 2 - v.span / 2
      : item.start - v.span * 0.2;
    var lane = v.layout.lanes[item.laneAt];
    v.scrollY = lane ? lane.top - 20 : 0;
    clampView();
  }

  function zoomAt(factor, x) {
    var t = v.t0 + (x / v.width) * v.span;
    var b = bounds();
    var next = Math.min(b.max, Math.max(b.min, v.span / factor));
    v.t0 = t - (x / v.width) * next;
    v.span = next;
    clampView();
    requestDraw();
  }

  function panBy(dx, dy) {
    v.t0 -= (dx / v.width) * v.span;
    v.scrollY -= dy;
    clampView();
    requestDraw();
  }

  // ── Drawing ─────────────────────────────────────
  function size() {
    var canvas = Muse.$('muse-tl-canvas');
    var stage = Muse.$('muse-tl-stage');
    var width = stage.clientWidth;
    if (!width) return;
    var content = S.axis + v.layout.height;
    var most = Math.max(320, Math.round(window.innerHeight * 0.7));
    var height = Math.max(180, Math.min(content, most));
    v.dpr = window.devicePixelRatio || 1;
    if (width !== v.width || height !== v.height) {
      v.width = width;
      v.height = height;
      canvas.style.height = height + 'px';
      canvas.width = Math.round(width * v.dpr);
      canvas.height = Math.round(height * v.dpr);
    }
    clampView();
  }

  function requestDraw() {
    if (v.queued) return;
    v.queued = true;
    window.requestAnimationFrame(function () {
      v.queued = false;
      draw();
    });
  }

  function draw() {
    if (!v.shown || phone() || !v.width) return;
    var began = window.performance.now();
    var ctx = Muse.$('muse-tl-canvas').getContext('2d');
    ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    var out = D.paint(ctx, {
      width: v.width,
      height: v.height,
      t0: v.t0,
      span: v.span,
      scale: v.scale,
      items: v.items,
      lanes: v.layout.lanes,
      scrollY: v.scrollY,
      picked: v.picked,
      ghost: v.ghost,
    });
    v.hits = out.hits;
    var ms = window.performance.now() - began;
    v.stats.frames += 1;
    v.stats.last = ms;
    v.stats.max = Math.max(v.stats.max, ms);
    if (out.minSignificance !== v.minSig || !Muse.$('muse-tl-showing').textContent) {
      v.minSig = out.minSignificance;
      Muse.$('muse-tl-canvas').dataset.minSignificance = String(v.minSig);
      Muse.$('muse-tl-showing').textContent =
        v.minSig > 1
          ? 'Zoomed out: showing significance ' +
            v.minSig +
            ' and up. Epochs always show, thinner when less significant. Zoom in for more.'
          : 'Showing everything.';
    }
  }

  // ── Gestures: pinch, wheel, drag, keys (TV5); a tap picks or adds ──
  function local(event) {
    var rect = Muse.$('muse-tl-canvas').getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function wire(canvas) {
    var pointers = {};
    var gesture = null;

    function count() {
      return Object.keys(pointers).length;
    }

    function spread() {
      var a = Object.keys(pointers).map(function (k) {
        return pointers[k];
      });
      return {
        dist: Math.abs(a[0].x - a[1].x) || 1,
        x: (a[0].x + a[1].x) / 2,
        y: (a[0].y + a[1].y) / 2,
      };
    }

    canvas.addEventListener(
      'wheel',
      function (event) {
        event.preventDefault();
        var at = local(event);
        var dx = event.deltaX;
        var dy = event.deltaY;
        if (event.shiftKey && !dx) {
          dx = dy;
          dy = 0;
        }
        // Across: a swipe pans; up and down zooms about the pointer.
        if (Math.abs(dx) > Math.abs(dy)) return panBy(-dx, 0);
        if (dy) zoomAt(Math.exp(Math.max(-1, Math.min(1, -dy * 0.002))), at.x);
      },
      { passive: false }
    );

    canvas.addEventListener('pointerdown', function (event) {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      pointers[event.pointerId] = { x: event.clientX, y: event.clientY };
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Not every browser can; the canvas still gets the moves it needs.
      }
      if (count() === 2) {
        var from = spread();
        gesture = {
          type: 'pinch',
          dist: from.dist,
          x: from.x,
          y: from.y,
          t0: v.t0,
          span: v.span,
          scrollY: v.scrollY,
        };
        return;
      }
      if (count() > 2) return;
      gesture = {
        type: 'pan',
        x: event.clientX,
        y: event.clientY,
        t0: v.t0,
        scrollY: v.scrollY,
        moved: false,
      };
    });

    canvas.addEventListener('pointermove', function (event) {
      if (!pointers[event.pointerId]) return;
      pointers[event.pointerId] = { x: event.clientX, y: event.clientY };
      if (!gesture) return;
      if (gesture.type === 'pinch' && count() === 2) {
        // The time under the fingers stays under them as they spread.
        var now = spread();
        var rect = canvas.getBoundingClientRect();
        var b = bounds();
        var span = Math.min(b.max, Math.max(b.min, gesture.span * (gesture.dist / now.dist)));
        var t = gesture.t0 + ((gesture.x - rect.left) / v.width) * gesture.span;
        v.span = span;
        v.t0 = t - ((now.x - rect.left) / v.width) * span;
        v.scrollY = gesture.scrollY - (now.y - gesture.y);
        clampView();
        requestDraw();
        return;
      }
      if (count() !== 1 || gesture.type !== 'pan') return;
      var dx = event.clientX - gesture.x;
      var dy = event.clientY - gesture.y;
      if (!gesture.moved && Math.hypot(dx, dy) < DRAG) return;
      gesture.moved = true;
      v.t0 = gesture.t0 - (dx / v.width) * v.span;
      v.scrollY = gesture.scrollY - dy;
      clampView();
      requestDraw();
    });

    function end(event) {
      if (!pointers[event.pointerId]) return;
      delete pointers[event.pointerId];
      var done = gesture;
      if (count() > 0 || !done) {
        if (done && done.type === 'pinch') gesture = null;
        return;
      }
      gesture = null;
      if (event.type === 'pointercancel' || done.type !== 'pan' || done.moved) return;
      tap(local(event));
    }
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);

    canvas.addEventListener('keydown', function (event) {
      var step = v.width * 0.15;
      var handled = true;
      if (event.key === 'ArrowLeft') panBy(step, 0);
      else if (event.key === 'ArrowRight') panBy(-step, 0);
      else if (event.key === 'ArrowUp') panBy(0, 40);
      else if (event.key === 'ArrowDown') panBy(0, -40);
      else if (event.key === '+' || event.key === '=') zoomAt(ZOOM_STEP, v.width / 2);
      else if (event.key === '-' || event.key === '_') zoomAt(1 / ZOOM_STEP, v.width / 2);
      else if (event.key === 'Escape') closeCard();
      else handled = false;
      if (handled) event.preventDefault();
    });
  }

  // A tap on an item picks it. With "Edit" on, a tap on an empty place in a
  // lane opens a new event there, at that date (TV4); with it off, a tap off
  // every item puts the picked one down.
  function tap(at) {
    var item = D.hitAt(v.hits, at.x, at.y);
    if (item) return pick(item.uid);
    if (v.editing && at.y > S.axis) {
      var laneAt = TV.laneAtY(v.layout.lanes, at.y - S.axis + v.scrollY);
      if (laneAt !== -1) return openNew(v.t0 + (at.x / v.width) * v.span, laneAt);
    }
    closeCard();
  }

  // ── The card ────────────────────────────────────
  // A Markdown text's first lines, as plain words.
  function firstLines(text, most) {
    var plain = String(text || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+\.|>)\s+/gm, '')
      .replace(/[*_~`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return plain.length > most ? plain.slice(0, most).replace(/\s+\S*$/, '') + '…' : plain;
  }

  function laneText(item) {
    var lane = item.lane && T.laneIn(state.project.lanes, item.lane);
    var parts = [lane ? 'In ' + lane.name : 'In no lane'];
    if (item.partOf) {
      var name = Muse.elements.nameOf(item.partOf);
      if (name) parts.push('part of ' + name);
    }
    return parts.join(', ') + '.';
  }

  function pick(uid) {
    v.picked = uid;
    v.ghost = null;
    Muse.show(Muse.$('muse-tl-new-form'), false);
    showCard();
    requestDraw();
  }

  function closeCard() {
    if (v.picked === null && Muse.$('muse-tl-card').classList.contains('hidden')) return;
    v.picked = null;
    v.cardToken += 1;
    Muse.show(Muse.$('muse-tl-card'), false);
    requestDraw();
  }

  function showCard() {
    var item = pickedItem();
    if (!item) return closeCard();
    var entry = state.index.entries[item.id] || {};
    var token = ++v.cardToken;
    var type = Muse.TYPE[item.type];
    var head = [type ? type.one : item.type];
    if (item.key) head.push(item.label.slice(item.name.length + 3));
    else head.push('Significance ' + Muse.significanceText(item.significance));
    Muse.$('muse-tl-card-type').textContent = head.join(' · ');
    Muse.$('muse-tl-card-name').textContent = item.name;
    var when = Muse.$('muse-tl-card-when');
    when.textContent = '';
    when.appendChild(Muse.datePicker.shownWhen(cal(), item.when));
    Muse.$('muse-tl-card-lane').textContent = laneText(item);
    var href = projectHash() + '/e/' + encodeURIComponent(item.id);
    Muse.$('muse-tl-card-open').href = href;
    var edit = Muse.$('muse-tl-card-edit');
    edit.href = href;
    edit.dataset.id = item.id;
    Muse.show(edit, v.editing);
    Muse.say(Muse.$('muse-tl-card-lines'), '');
    var photo = Muse.$('muse-tl-card-photo');
    photo.textContent = '';
    Muse.show(photo, false);
    Muse.show(Muse.$('muse-tl-card'), true);
    // Its photo and its first lines, read once picked.
    if (entry.primary) {
      Muse.photos.info(entry.primary).then(function (picture) {
        if (!picture || token !== v.cardToken) return;
        var img = Muse.el('img', 'muse-tl-card-img');
        img.alt = '';
        img.decoding = 'async';
        Muse.photos.thumb(img, picture);
        photo.appendChild(img);
        Muse.show(photo, true);
      });
    }
    Muse.elements
      .get(state.project.id, item.id)
      .then(function (el) {
        if (token !== v.cardToken || !el) return;
        Muse.say(Muse.$('muse-tl-card-lines'), firstLines(el.bio, 280));
      })
      .catch(function () {
        // The card stands without its lines.
      });
  }

  // ── Editing: tap-to-add (TV4, D15) ──────────────
  // The page's Edit (M-601) turned on or off.
  function setEditing(on) {
    v.editing = on;
    Muse.show(Muse.$('muse-tl-edit-hint'), on);
    Muse.$('muse-tl-stage').classList.toggle('muse-tl-editing', on);
    Muse.show(Muse.$('muse-tl-card-edit'), on);
    if (!on) closeNew();
  }

  function openNew(t, laneAt) {
    var lane = v.layout.lanes[laneAt];
    var precision = TV.precisionFor(v.scale, v.width / v.span);
    var date = v.scale.at(t, precision);
    closeCard();
    v.ghost = { t: v.scale.start(date), laneAt: laneAt };
    var box = Muse.$('muse-tl-new-date');
    box.textContent = '';
    v.newPicker = Muse.datePicker.make({ label: 'Date', value: date, calendar: cal() });
    box.appendChild(v.newPicker.node);
    var lanes = Muse.$('muse-tl-new-lane');
    lanes.textContent = '';
    var none = Muse.el('option', '', '— No lane —');
    none.value = '';
    lanes.appendChild(none);
    (state.project.lanes || []).forEach(function (l) {
      var o = Muse.el('option', '', l.name);
      o.value = l.id;
      lanes.appendChild(o);
    });
    lanes.value = (lane && lane.id) || '';
    Muse.$('muse-tl-new-significance').value = String(T.SIGNIFICANCE.normal);
    Muse.$('muse-tl-new-name').value = '';
    Muse.say(Muse.$('muse-tl-new-error'), '');
    Muse.show(Muse.$('muse-tl-new-form'), true);
    Muse.$('muse-tl-new-name').focus({ preventScroll: true });
    requestDraw();
  }

  function closeNew() {
    Muse.show(Muse.$('muse-tl-new-form'), false);
    v.ghost = null;
    requestDraw();
  }

  function makeNew(event) {
    event.preventDefault();
    var name = Muse.$('muse-tl-new-name').value;
    var error = Muse.$('muse-tl-new-error');
    var checked = Muse.model.checkNames(name, []);
    if (checked.error) return Muse.say(error, checked.error);
    var when = v.newPicker && v.newPicker.read();
    if (!when) return Muse.say(error, 'Pick when it happens.');
    var button = Muse.$('muse-tl-new-btn');
    button.disabled = true;
    Muse.say(error, '');
    Muse.elements
      .create(state.project.id, 'event', {
        name: name,
        when: when,
        significance: Muse.$('muse-tl-new-significance').value,
        lane: Muse.$('muse-tl-new-lane').value || null,
      })
      .then(function (id) {
        closeNew();
        rebuild();
        pick(id + ':');
      })
      .catch(function (err) {
        Muse.say(error, 'It couldn’t be made: ' + err.message);
      })
      .then(function () {
        button.disabled = false;
      });
  }

  // ── Narrowing it (TV3) ──────────────────────────
  function drawLaneToggles() {
    var box = Muse.$('muse-tl-lanes');
    box.textContent = '';
    var lanes = (state.project.lanes || []).concat([{ id: '', name: 'No lane' }]);
    box.appendChild(Muse.el('span', 'muse-label', 'Lanes'));
    lanes.forEach(function (lane) {
      var b = Muse.el('button', 'muse-chip muse-tl-lane', lane.name);
      b.type = 'button';
      b.dataset.lane = lane.id;
      b.setAttribute('aria-pressed', String(!v.hidden[lane.id]));
      b.setAttribute('aria-label', 'Show ' + lane.name);
      b.addEventListener('click', function () {
        if (v.hidden[lane.id]) delete v.hidden[lane.id];
        else v.hidden[lane.id] = true;
        b.setAttribute('aria-pressed', String(!v.hidden[lane.id]));
        rebuild();
      });
      box.appendChild(b);
    });
  }

  // Every class of every classification, grouped, indented by depth.
  function drawClassFilter() {
    var select = Muse.$('muse-tl-class');
    select.textContent = '';
    var all = Muse.el('option', '', 'All classes');
    all.value = '';
    select.appendChild(all);
    var mine = C.classificationsOf(state.tree);
    mine.forEach(function (cf) {
      var group = Muse.el('optgroup');
      group.label = cf.name + ' (' + (Muse.TYPE[cf.type] ? Muse.TYPE[cf.type].name : cf.type) + ')';
      C.flatten(state.tree, cf.id).forEach(function (c) {
        var option = Muse.el('option', '', new Array(c.depth).join('— ') + c.name);
        option.value = c.id;
        group.appendChild(option);
      });
      if (group.children.length) select.appendChild(group);
    });
    select.value = v.classId;
    Muse.show(Muse.$('muse-tl-class-wrap'), mine.length > 0);
  }

  function setClass(id) {
    v.classId = id && state.tree.classes[id] ? id : '';
    v.members = null;
    if (v.classId) {
      v.members = {};
      C.membersOf(state.tree, state.index.entries, v.classId).forEach(function (m) {
        v.members[m] = true;
      });
    }
  }

  function drawConcern() {
    var select = Muse.$('muse-tl-concern');
    select.textContent = '';
    var all = Muse.el('option', '', 'Everything');
    all.value = '';
    select.appendChild(all);
    Muse.TYPES.forEach(function (type) {
      var list = Muse.elements.listOf(type.id);
      if (!list.length) return;
      var group = Muse.el('optgroup');
      group.label = type.name;
      list.forEach(function (entry) {
        var o = Muse.el('option', '', entry.name);
        o.value = entry.id;
        group.appendChild(o);
      });
      select.appendChild(group);
    });
    select.value = v.concern;
  }

  // What is related to the element, by its relationships (EL3).
  function setConcern(id) {
    v.concern = id && Muse.elements.typeOf(id) ? id : '';
    v.related = {};
    if (!v.concern) return Promise.resolve();
    var asked = v.concern;
    return Muse.elements
      .projectRef(state.project.id)
      .collection('relationships')
      .where('ends', 'array-contains', asked)
      .get()
      .then(function (snap) {
        if (v.concern !== asked) return;
        snap.docs.forEach(function (doc) {
          var rel = doc.data() || {};
          v.related[rel.a === asked ? rel.b : rel.a] = true;
        });
      })
      .catch(function () {
        // Without its relationships it narrows to its lanes and parts.
      });
  }

  // ── On a phone: a list by date (TV2) ────────────
  // `items` as a list by date, under era and year headings, into `box`. A row
  // is a link to its element on a phone; on paper (`plain`, M-402) it is its
  // words, as there is nothing to follow.
  function listInto(box, items, plain) {
    box.textContent = '';
    var c = cal();
    var lastEra = null;
    var lastYear = null;
    var frag = document.createDocumentFragment();
    items.forEach(function (item) {
      if (item.laneAt === -1) return;
      var from = T.spanOf(item.when).from;
      var era = CAL.eraOf(c, from.year);
      if (era && era.era.name !== lastEra) {
        lastEra = era.era.name;
        lastYear = null;
        frag.appendChild(Muse.el('h2', 'muse-tl-era', era.era.name));
      }
      if (from.year !== lastYear) {
        lastYear = from.year;
        frag.appendChild(Muse.el('h3', 'muse-tl-year', CAL.write(c, { year: from.year })));
      }
      var a = Muse.el(plain ? 'div' : 'a', 'muse-el-row muse-tl-row');
      if (!plain) a.href = projectHash() + '/e/' + encodeURIComponent(item.id);
      a.dataset.uid = item.uid;
      if (item.circa) a.classList.add('muse-tl-circa');
      a.appendChild(Muse.el('span', 'muse-el-row-name', item.label));
      var lane = item.lane && T.laneIn(state.project.lanes, item.lane);
      var type = Muse.TYPE[item.type];
      a.appendChild(
        Muse.el(
          'span',
          'muse-el-row-aliases',
          [T.whenText(c, item.when), type ? type.one : item.type, lane ? lane.name : '']
            .filter(Boolean)
            .join(' · ')
        )
      );
      frag.appendChild(a);
    });
    box.appendChild(frag);
  }

  function drawList() {
    listInto(Muse.$('muse-tl-list'), v.items, false);
  }

  // Shows the canvas or the list, as the screen is wide or narrow.
  function layoutMode() {
    var narrow = phone();
    Muse.show(Muse.$('muse-tl-stage'), !narrow);
    Muse.show(Muse.$('muse-tl-under'), !narrow);
    Muse.show(Muse.$('muse-tl-list'), narrow);
    Muse.show(Muse.$('muse-tl-edit'), !narrow);
    if (narrow) {
      // The list has nothing to edit: its Edit goes, and with it editing.
      Muse.editing.set(false, true);
      setEditing(false);
      closeCard();
      drawList();
    } else {
      size();
      requestDraw();
    }
  }

  Muse.timelinePage = {
    // The timeline's list by date as text, into `box`: what the open
    // timeline's filters keep, or, with no timeline open, everything the
    // index puts on it (the project's PDF). For ./print.js (M-402, EX3, EX4).
    printList: function (box) {
      var items = v.shown ? v.items : null;
      if (!items) {
        items = TV.itemsOf(state.index.entries, state.project, TV.makeScale(cal()));
        TV.layout(items, state.project.lanes || [], {});
      }
      listInto(box, items, true);
      return box.querySelectorAll('.muse-tl-row').length;
    },

    init: function () {
      var canvas = Muse.$('muse-tl-canvas');
      wire(canvas);
      Muse.$('muse-tl-in').addEventListener('click', function () {
        zoomAt(ZOOM_STEP, v.width / 2);
      });
      Muse.$('muse-tl-out').addEventListener('click', function () {
        zoomAt(1 / ZOOM_STEP, v.width / 2);
      });
      Muse.$('muse-tl-all').addEventListener('click', function () {
        fitAll();
        requestDraw();
      });
      Muse.editing.when('timeline', function (on) {
        setEditing(on && !phone());
      });
      Muse.$('muse-tl-card-close').addEventListener('click', closeCard);
      Muse.$('muse-tl-card-edit').addEventListener('click', function () {
        // Its page, opened for editing.
        Muse.editing.startNext();
      });
      var sig = Muse.$('muse-tl-new-significance');
      for (var n = 1; n <= 5; n++) {
        var o = Muse.el('option', '', Muse.significanceText(n));
        o.value = String(n);
        sig.appendChild(o);
      }
      Muse.$('muse-tl-new-form').addEventListener('submit', makeNew);
      Muse.$('muse-tl-new-cancel').addEventListener('click', closeNew);
      Muse.$('muse-tl-class').addEventListener('change', function (event) {
        setClass(event.target.value);
        rebuild();
      });
      Muse.$('muse-tl-concern').addEventListener('change', function (event) {
        setConcern(event.target.value).then(function () {
          rebuild();
          fitAll();
          requestDraw();
        });
      });
      if (window.ResizeObserver) {
        new window.ResizeObserver(function () {
          if (!v.shown || phone()) return;
          size();
          requestDraw();
        }).observe(Muse.$('muse-tl-stage'));
      }
      var media = window.matchMedia(PHONE);
      var changed = function () {
        if (v.shown) layoutMode();
      };
      if (media.addEventListener) media.addEventListener('change', changed);
      else if (media.addListener) media.addListener(changed);
      window.addEventListener('hashchange', function () {
        v.shown = false;
      });
    },

    // Opens a project's timeline, narrowed to what concerns `concern` (an
    // element's id, or '-' or none for everything); false when the project
    // isn't there. `opened` follows once the page shows.
    show: function (projectId, concern) {
      v.shown = false;
      return Muse.project.load(projectId).then(function (found) {
        if (!found) return false;
        var p = state.project;
        Muse.trail.set('muse-tl-trail', [{ text: 'Timeline' }]);
        document.title = 'Timeline — ' + p.title;
        v.scale = TV.makeScale(cal());
        v.hidden = {};
        v.picked = null;
        v.ghost = null;
        v.stats = { frames: 0, max: 0, last: 0 };
        v.width = 0;
        v.height = 0;
        setClass('');
        setEditing(false);
        Muse.show(Muse.$('muse-tl-card'), false);
        Muse.$('muse-tl-showing').textContent = '';
        return setConcern(concern && concern !== '-' ? concern : '').then(function () {
          drawLaneToggles();
          drawClassFilter();
          drawConcern();
          v.shown = true;
          rebuild();
          return true;
        });
      });
    },

    // Once the page shows (it has its width): the view fitted, or opened at
    // `pickId`, an element whose own mark is picked.
    opened: function (pickId) {
      if (!v.shown) return;
      layoutMode();
      if (phone()) return;
      size();
      var item = null;
      if (pickId) {
        v.picked = pickId + ':';
        item = pickedItem();
      }
      if (item) {
        fitItem(item);
        showCard();
      } else {
        v.picked = null;
        fitAll();
      }
      requestDraw();
    },

    // For the page's checks: what the last frame drew, and how long frames
    // took.
    debug: function () {
      return {
        t0: v.t0,
        span: v.span,
        width: v.width,
        height: v.height,
        axis: S.axis,
        scrollY: v.scrollY,
        minSignificance: v.minSig,
        stats: Object.assign({}, v.stats),
        // The items the lanes and filters keep, drawn or not at this zoom.
        shown: v.items
          .filter(function (item) {
            return item.laneAt !== -1;
          })
          .map(function (item) {
            return item.uid;
          }),
        lanes: v.layout.lanes.map(function (lane) {
          return {
            id: lane.id,
            name: lane.name,
            top: lane.top,
            height: lane.height,
            pointsAt: lane.pointsAt,
          };
        }),
        drawn: v.hits.map(function (h) {
          return {
            uid: h.item.uid,
            id: h.item.id,
            label: h.item.label,
            significance: h.item.significance,
            bar: h.item.bar,
            lane: h.item.lane,
            x1: h.x1,
            y1: h.y1,
            x2: h.x2,
            y2: h.y2,
            labelShown: !!h.label,
            thin: !!h.thin,
          };
        }),
      };
    },

    resetStats: function () {
      v.stats = { frames: 0, max: 0, last: 0 };
    },

    // The x of a moment, for the checks (CSS pixels from the canvas's left).
    xOf: function (date) {
      return ((v.scale.start(date) - v.t0) / v.span) * v.width;
    },
  };
})();
