(function () {
  'use strict';

  // A project's home (planning/the-muse.md §5, M-100; M-101 / #889; M-602 /
  // #973; QM1–QM4): its cover, title and short description, its summary
  // (Markdown, with a reading view), a few stats, and a tile for each group
  // with its count, the Timeline and the Manuscripts (M-501) among them. Nothing else: classifications,
  // lanes, fields, the calendar, versions, rename and delete are on the
  // Settings page (./settings.js). The cover is picked from the Image Studio,
  // uploaded or from its library (IM1; M-104).
  //
  // It opens for reading (M-601; QM9–QM13): the page's Edit opens the
  // heading's and the summary's forms in place. Each form saves on its own
  // and stays open; "Undo changes" puts it back as saved.

  var Muse = window.Muse;
  var state = Muse.state;
  var pendingCover = null; // the cover the open form would save
  var coverAdder = null;

  function project() {
    return state.project;
  }

  // Saves changes to the open project, then shows it again (or runs `redraw`).
  function save(changes, errorNode, button, redraw) {
    var p = project();
    if (!p) return Promise.resolve(false);
    var error = Muse.projects.check(Object.assign({}, changes));
    if (error) {
      Muse.say(errorNode, error);
      return Promise.resolve(false);
    }
    Muse.say(errorNode, '');
    if (button) button.disabled = true;
    return Muse.projects
      .update(p.id, changes)
      .then(function () {
        return Muse.projects.get(p.id);
      })
      .then(function (fresh) {
        state.project = fresh;
        (redraw || draw)();
        return true;
      })
      .catch(function (err) {
        Muse.say(errorNode, 'It couldn’t be saved: ' + err.message);
        return false;
      })
      .then(function (ok) {
        if (button) button.disabled = false;
        return ok;
      });
  }

  // ── The heading: cover, title, short description ──
  function drawHead() {
    var p = project();
    Muse.projects.drawCover(Muse.$('muse-p-cover'), p);
    Muse.$('muse-p-title').textContent = p.title;
    Muse.say(Muse.$('muse-p-short'), p.short);
    document.title = p.title + ' — The Muse';
  }

  // Opens the heading's form as the project is saved, or closes it.
  function editHead(open) {
    var p = project();
    var form = Muse.$('muse-p-head-form');
    Muse.show(form, open);
    Muse.say(Muse.$('muse-p-head-error'), '');
    Muse.editing.clean(form);
    if (open) {
      Muse.$('muse-p-head-title').value = p.title;
      Muse.$('muse-p-head-short').value = p.short;
      coverAdder.reset();
      setCover(p.cover);
    }
  }

  // The cover the form shows, and would save: a studio image id, or none.
  function setCover(id) {
    pendingCover = id || null;
    Muse.projects.drawCover(Muse.$('muse-p-head-cover'), {
      title: Muse.$('muse-p-head-title').value || project().title,
      cover: pendingCover,
    });
    Muse.show(Muse.$('muse-p-head-cover-remove'), !!pendingCover);
  }

  // ── The summary: a reading view, and an editor with a preview ──
  function drawSummary() {
    var p = project();
    var view = Muse.$('muse-p-summary');
    Muse.markdown.into(view, p.summary);
    Muse.show(view, !!p.summary.trim());
    Muse.show(Muse.$('muse-p-summary-empty'), !p.summary.trim());
  }

  function editSummary(open) {
    var form = Muse.$('muse-p-summary-form');
    Muse.show(form, open);
    Muse.show(Muse.$('muse-p-summary-read'), !open);
    Muse.say(Muse.$('muse-p-summary-error'), '');
    Muse.editing.clean(form);
    if (open) {
      Muse.$('muse-p-summary-text').value = project().summary;
      preview(false);
    }
  }

  function preview(on) {
    var text = Muse.$('muse-p-summary-text');
    var view = Muse.$('muse-p-summary-preview');
    if (on) Muse.markdown.into(view, text.value);
    Muse.show(text, !on);
    Muse.show(view, on);
    Muse.$('muse-p-summary-write').setAttribute('aria-pressed', String(!on));
    Muse.$('muse-p-summary-show').setAttribute('aria-pressed', String(on));
  }

  // ── The tiles: one per group, with its count, and the Timeline (QM2) ──
  function tile(hash, name, count, dataset) {
    var a = Muse.el('a', 'muse-section-tile');
    a.href = hash;
    Object.keys(dataset).forEach(function (k) {
      a.dataset[k] = dataset[k];
    });
    a.appendChild(Muse.el('span', 'muse-section-name', name));
    if (count !== null) a.appendChild(Muse.el('span', 'muse-section-count', String(count)));
    return a;
  }

  function drawSections() {
    var list = Muse.$('muse-p-sections');
    list.textContent = '';
    var counts = Muse.elements.counts();
    var base = '#/p/' + encodeURIComponent(project().id);
    Muse.TYPES.forEach(function (type) {
      list.appendChild(
        tile(base + '/t/' + type.id, type.name, counts[type.id] || 0, { type: type.id })
      );
    });
    list.appendChild(tile(base + '/timeline', 'Timeline', null, { type: 'timeline' }));
    // Manuscripts (M-501; MN1): one tile, its count read after.
    var written = tile(base + '/manuscripts', 'Manuscripts', null, { type: 'manuscripts' });
    list.appendChild(written);
    var pid = project().id;
    Muse.manuscriptsPage
      .count()
      .then(function (n) {
        if (!project() || project().id !== pid) return;
        written.appendChild(Muse.el('span', 'muse-section-count', String(n)));
      })
      .catch(function () {
        // The tile works without its count.
      });
    Muse.$('muse-p-settings-open').href = base + '/settings';
  }

  // ── The stats (QM4), from the index and the project alone ──
  // The timeline's first and last dates, written in the project's calendar;
  // null when nothing in it is dated.
  function span() {
    var TV = Muse.timelineView;
    var cal = Muse.calendar.of(project());
    var scale = TV.makeScale(cal);
    var items = TV.itemsOf((state.index && state.index.entries) || {}, project(), scale);
    if (!items.length) return null;
    var first = null;
    var last = null;
    items.forEach(function (item) {
      var s = Muse.timeline.spanOf(item.when);
      var from = s.from;
      var to = s.to || s.from;
      if (!first || scale.start(from) < scale.start(first)) first = from;
      if (!last || scale.end(to) > scale.end(last)) last = to;
    });
    return { first: Muse.calendar.write(cal, first), last: Muse.calendar.write(cal, last) };
  }

  // The stats as rows of `list`: the project's home, and its PDF (./print.js, M-402).
  function statsInto(list) {
    list.textContent = '';
    var entries = (state.index && state.index.entries) || {};
    var ids = Object.keys(entries);
    var pictured = ids.filter(function (id) {
      return !!entries[id].primary;
    }).length;
    var rows = [
      ['elements', 'Elements', String(ids.length)],
      ['photos', 'With a photo', pictured + ' of ' + ids.length],
    ];
    var dates = span();
    if (dates) {
      rows.push(['span', 'Timeline spans', dates.first + ' – ' + dates.last]);
    }
    var changed = Muse.formatDate(project().updatedAt);
    if (changed) rows.push(['changed', 'Last changed', changed]);
    rows.forEach(function (row) {
      var box = Muse.el('div', 'muse-stat');
      box.dataset.stat = row[0];
      box.appendChild(Muse.el('dt', 'muse-stat-label', row[1]));
      box.appendChild(Muse.el('dd', 'muse-stat-value', row[2]));
      list.appendChild(box);
    });
  }

  function drawStats() {
    var list = Muse.$('muse-p-stats');
    statsInto(list);
    drawWordStats(list);
  }

  // The manuscripts' words, and today's, once read (M-503): only for a
  // project that has manuscripts, before "Last changed".
  function drawWordStats(list) {
    var id = project().id;
    Muse.manuscriptStore
      .all()
      .then(function (found) {
        if (!found.length || project().id !== id) return null;
        return Muse.manuscriptStore.today().then(function (day) {
          return { total: day.total, today: day.words };
        });
      })
      .then(function (got) {
        if (!got || project().id !== id) return;
        Array.prototype.slice
          .call(list.querySelectorAll('[data-stat="words"], [data-stat="today"]'))
          .forEach(function (node) {
            node.remove();
          });
        var before = list.querySelector('[data-stat="changed"]');
        [
          ['words', 'Words in manuscripts', Muse.words.text(got.total)],
          ['today', 'Words today', Muse.words.text(got.today)],
        ].forEach(function (row) {
          var box = Muse.el('div', 'muse-stat');
          box.dataset.stat = row[0];
          box.appendChild(Muse.el('dt', 'muse-stat-label', row[1]));
          box.appendChild(Muse.el('dd', 'muse-stat-value', row[2]));
          list.insertBefore(box, before);
        });
      })
      .catch(function () {
        // Not read now: the stats stand without them.
      });
  }

  function draw() {
    drawHead();
    drawSummary();
    drawStats();
    drawSections();
  }

  Muse.project = {
    statsInto: statsInto,

    init: function () {
      coverAdder = Muse.photos.adder(Muse.$('muse-p-head-cover-add'), {
        id: 'muse-p-cover',
        multiple: false,
        describe: function () {
          var title = Muse.$('muse-p-head-title').value.trim() || project().title;
          return { name: title, kind: 'cover', labels: [Muse.photos.labelOf(title)] };
        },
        chosen: function () {
          return pendingCover ? [pendingCover] : [];
        },
        onAdd: function (ids) {
          setCover(ids[0]);
          return Promise.resolve();
        },
      });
      Muse.$('muse-p-head-cover-remove').addEventListener('click', function () {
        setCover(null);
      });
      // "Undo changes": the form as the project is saved.
      Muse.$('muse-p-head-cancel').addEventListener('click', function () {
        editHead(true);
      });
      Muse.$('muse-p-head-form').addEventListener('submit', function (event) {
        event.preventDefault();
        save(
          {
            title: Muse.$('muse-p-head-title').value,
            short: Muse.$('muse-p-head-short').value,
            cover: pendingCover || '',
          },
          Muse.$('muse-p-head-error'),
          Muse.$('muse-p-head-save')
        ).then(function (ok) {
          if (ok) editHead(Muse.editing.on());
        });
      });

      // Typing @ in the summary offers elements to link (EL6).
      Muse.suggest.mention(Muse.$('muse-p-summary-text'));

      Muse.$('muse-p-summary-cancel').addEventListener('click', function () {
        editSummary(true);
      });
      Muse.$('muse-p-summary-write').addEventListener('click', function () {
        preview(false);
      });
      Muse.$('muse-p-summary-show').addEventListener('click', function () {
        preview(true);
      });
      Muse.$('muse-p-summary-form').addEventListener('submit', function (event) {
        event.preventDefault();
        save(
          { summary: Muse.$('muse-p-summary-text').value },
          Muse.$('muse-p-summary-error'),
          Muse.$('muse-p-summary-save')
        ).then(function (ok) {
          if (ok) editSummary(Muse.editing.on());
        });
      });

      // The page's Edit (M-601): the forms open in place; Done closes them
      // and puts back what wasn't saved.
      Muse.editing.when('project', function (on) {
        if (!project()) return;
        editHead(on);
        editSummary(on);
      });
    },

    // Reads a project and its index into the state; false when it isn't
    // there (or isn't yours). Every view inside a project starts here.
    load: function (id) {
      state.index = null;
      state.tree = null;
      state.matcher = null;
      return Muse.projects
        .get(id)
        .catch(function () {
          return null;
        })
        .then(function (p) {
          state.project = p;
          if (!p) return false;
          // Its index, and its classifications and classes (D4), once.
          return Promise.all([Muse.elements.loadIndex(id), Muse.classStore.load(id)]).then(
            function () {
              return true;
            }
          );
        })
        .catch(function () {
          return false;
        });
    },

    // Opens a project's home by id; false when it isn't there.
    show: function (id) {
      Muse.say(Muse.$('muse-p-error'), '');
      return Muse.project.load(id).then(function (found) {
        if (!found) return false;
        editHead(false);
        editSummary(false);
        draw();
        return true;
      });
    },

    // Saves changes to the open project, then runs `redraw` (for the Settings
    // page's rename).
    save: save,
  };
})();
