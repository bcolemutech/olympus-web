(function () {
  'use strict';

  // A chapter's page (planning/the-muse.md §3 MS2, "M-500 details": MN2–MN4,
  // ED1, ME1; M-501 / #1004), at #/p/<id>/ms/<m>/<c>[/<at>]. It opens for
  // reading: the text in a serif face at the reading width (about 70
  // characters), its size and width set by the reader and kept on this
  // device; previous and next across acts; and its notes apart, after the
  // text. `at` opens it at a line (a number) or at the first paragraph that
  // links an element or a class (its id), for "Mentioned in".
  //
  // Edit shows its title, status, text and notes in one form, the text in a
  // plain box for now (M-502's editor replaces it), with Save; its versions;
  // and Retire (or, retired, Bring it back).

  var Muse = window.Muse;
  var state = Muse.state;
  var M = Muse.manuscripts;
  var store = Muse.manuscriptStore;

  var manuscript = null;
  var chapter = null;
  var versionBox = null;

  // The reader's size and width, kept on this device (MS2).
  var SIZES = [15, 17, 19, 21, 24, 28];
  var WIDTHS = [48, 58, 70, 82, 96];
  var KEY = 'muse.reading';
  var reading = { size: 2, width: 2 };

  function loadReading() {
    try {
      var kept = JSON.parse(window.localStorage.getItem(KEY) || 'null');
      if (kept && typeof kept === 'object') {
        if (SIZES[kept.size] !== undefined) reading.size = kept.size;
        if (WIDTHS[kept.width] !== undefined) reading.width = kept.width;
      }
    } catch {
      // No storage: the defaults.
    }
  }

  function keepReading() {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(reading));
    } catch {
      // Not kept: it still applies to this page.
    }
  }

  function applyReading() {
    // The measure in pixels (a serif's character is about half its size), set
    // on the page, so its heading, text, steps and notes line up.
    var page = Muse.$('muse-chapter');
    var size = SIZES[reading.size];
    page.style.setProperty('--muse-read-size', size + 'px');
    page.style.setProperty(
      '--muse-read-width',
      Math.round(WIDTHS[reading.width] * size * 0.5) + 'px'
    );
    Muse.$('muse-ch-smaller').disabled = reading.size === 0;
    Muse.$('muse-ch-larger').disabled = reading.size === SIZES.length - 1;
    Muse.$('muse-ch-narrower').disabled = reading.width === 0;
    Muse.$('muse-ch-wider').disabled = reading.width === WIDTHS.length - 1;
  }

  function nudge(key, by, list) {
    reading[key] = Math.max(0, Math.min(list.length - 1, reading[key] + by));
    keepReading();
    applyReading();
  }

  // ── Reading ─────────────────────────────────────

  // A text's blocks, as it reads: paragraphs, headings, lists and fenced
  // code between blank lines, each with the line it starts on (from 1).
  function blocksOf(text) {
    var lines = M.linesOf(text);
    var blocks = [];
    var current = null;
    var fenced = false;
    lines.forEach(function (line, i) {
      var fence = /^\s*```/.test(line);
      if (!fenced && !line.trim()) {
        current = null;
        return;
      }
      if (!current) {
        current = { line: i + 1, lines: [] };
        blocks.push(current);
      }
      current.lines.push(line);
      if (fence) fenced = !fenced;
    });
    return blocks.map(function (b) {
      return { line: b.line, text: b.lines.join('\n') };
    });
  }

  function drawText() {
    var box = Muse.$('muse-ch-text');
    box.textContent = '';
    var blocks = blocksOf(chapter.text);
    blocks.forEach(function (b) {
      var div = Muse.el('div', 'muse-ch-block');
      div.dataset.line = String(b.line);
      if (/^\s*(\*\s*){3,}$/.test(b.text)) {
        div.classList.add('muse-ch-break');
        div.setAttribute('role', 'separator');
        div.textContent = '⁂';
      } else {
        Muse.markdown.into(div, b.text);
      }
      box.appendChild(div);
    });
    Muse.show(Muse.$('muse-ch-empty'), !blocks.length);
  }

  function stepLink(node, row, label) {
    Muse.show(node, !!row);
    if (!row) return;
    node.href = store.hash(manuscript.id, row.id);
    node.textContent = '';
    node.appendChild(Muse.el('span', 'muse-ch-step-label', label));
    node.appendChild(Muse.el('span', 'muse-ch-step-title', row.number + '. ' + row.title));
  }

  function draw() {
    var at = M.neighbours(manuscript, chapter.id);
    var listHash = '#/p/' + encodeURIComponent(state.project.id) + '/manuscripts';
    Muse.trail.set('muse-ch-trail', [
      { text: 'Manuscripts', hash: listHash },
      { text: manuscript.title, hash: store.hash(manuscript.id) },
      { text: chapter.title },
    ]);
    document.title = chapter.title + ' — ' + manuscript.title;
    Muse.$('muse-ch-where').textContent = at
      ? (at.act ? at.act.title + ' · ' : '') + 'Chapter ' + at.number
      : 'Retired chapter';
    Muse.$('muse-ch-title').textContent = chapter.title;
    Muse.$('muse-ch-meta').textContent =
      M.STATUS_NAME[chapter.status] + ' · ' + Muse.words.text(chapter.words);
    Muse.show(Muse.$('muse-ch-retired'), chapter.retired);
    drawText();
    stepLink(Muse.$('muse-ch-prev'), at && at.previous, 'Previous');
    stepLink(Muse.$('muse-ch-next'), at && at.next, 'Next');
    var notes = chapter.notes.trim();
    if (notes) Muse.markdown.into(Muse.$('muse-ch-notes'), chapter.notes);
    Muse.show(Muse.$('muse-ch-notes-card'), !!notes);
    Muse.show(Muse.$('muse-ch-retire'), !chapter.retired);
    Muse.show(Muse.$('muse-ch-restore'), chapter.retired);
    Muse.$('muse-ch-retire-hint').textContent = chapter.retired
      ? 'It comes back at the end of the manuscript.'
      : 'A retired chapter leaves the contents and the counts, and can be brought back.';
  }

  // The block a line is in, or the first linking `id`; null when none.
  function blockAt(at) {
    var blocks = Array.prototype.slice.call(Muse.$('muse-ch-text').children);
    if (/^\d+$/.test(at)) {
      var n = Number(at);
      var found = null;
      blocks.forEach(function (b) {
        if (Number(b.dataset.line) <= n) found = b;
      });
      return found;
    }
    // By the text as written, so a name only auto-linked as it is shown
    // doesn't count.
    var source = blocksOf(chapter.text);
    for (var i = 0; i < source.length; i++) {
      if (Muse.links.mentionsOf(source[i].text).indexOf(at) !== -1) {
        return blocks[i] || null;
      }
    }
    return null;
  }

  // ── Editing ─────────────────────────────────────

  function countNow() {
    Muse.$('muse-ch-count').textContent = Muse.words.text(
      Muse.words.count(Muse.$('muse-ch-text-input').value)
    );
  }

  function edit(on) {
    var form = Muse.$('muse-ch-form');
    Muse.show(form, on);
    Muse.show(Muse.$('muse-ch-text'), !on);
    Muse.show(Muse.$('muse-ch-empty'), !on && !blocksOf(chapter.text).length);
    Muse.say(Muse.$('muse-ch-form-error'), '');
    Muse.say(Muse.$('muse-ch-retire-error'), '');
    Muse.editing.clean(form);
    if (on) {
      Muse.$('muse-ch-title-input').value = chapter.title;
      Muse.$('muse-ch-status').value = chapter.status;
      Muse.$('muse-ch-text-input').value = chapter.text;
      Muse.$('muse-ch-notes-input').value = chapter.notes;
      countNow();
    }
  }

  // Reads the chapter and its manuscript again, and redraws.
  function reload() {
    var mid = manuscript.id;
    var cid = chapter.id;
    return Promise.all([store.get(mid), store.chapter(cid)]).then(function (got) {
      if (!got[0] || !got[1] || !chapter || chapter.id !== cid) return;
      manuscript = got[0];
      chapter = got[1];
      draw();
      edit(Muse.editing.on());
    });
  }

  function save(event) {
    event.preventDefault();
    var button = Muse.$('muse-ch-save');
    button.disabled = true;
    Muse.say(Muse.$('muse-ch-form-error'), '');
    // The manuscript as it is now, so its contents line is written as it is.
    store
      .get(manuscript.id)
      .then(function (m) {
        if (!m) throw new Error('Its manuscript is no longer there.');
        manuscript = m;
        return store.updateChapter(m, chapter, {
          title: Muse.$('muse-ch-title-input').value,
          status: Muse.$('muse-ch-status').value,
          text: Muse.$('muse-ch-text-input').value,
          notes: Muse.$('muse-ch-notes-input').value,
        });
      })
      .then(reload)
      .catch(function (err) {
        Muse.say(Muse.$('muse-ch-form-error'), 'It couldn’t be saved: ' + err.message);
      })
      .then(function () {
        button.disabled = false;
      });
  }

  function retire(restore) {
    Muse.say(Muse.$('muse-ch-retire-error'), '');
    store
      .get(manuscript.id)
      .then(function (m) {
        if (!m) throw new Error('Its manuscript is no longer there.');
        manuscript = m;
        return restore ? store.restoreChapter(m, chapter) : store.retireChapter(m, chapter);
      })
      .then(reload)
      .catch(function (err) {
        Muse.say(Muse.$('muse-ch-retire-error'), err.message);
      });
  }

  Muse.chapterPage = {
    blocksOf: blocksOf,

    init: function () {
      loadReading();
      applyReading();
      Muse.$('muse-ch-smaller').addEventListener('click', function () {
        nudge('size', -1, SIZES);
      });
      Muse.$('muse-ch-larger').addEventListener('click', function () {
        nudge('size', 1, SIZES);
      });
      Muse.$('muse-ch-narrower').addEventListener('click', function () {
        nudge('width', -1, WIDTHS);
      });
      Muse.$('muse-ch-wider').addEventListener('click', function () {
        nudge('width', 1, WIDTHS);
      });

      var status = Muse.$('muse-ch-status');
      M.STATUSES.forEach(function (s) {
        var opt = Muse.el('option', null, M.STATUS_NAME[s]);
        opt.value = s;
        status.appendChild(opt);
      });
      Muse.$('muse-ch-form').addEventListener('submit', save);
      Muse.$('muse-ch-cancel').addEventListener('click', function () {
        edit(true);
      });
      Muse.$('muse-ch-text-input').addEventListener('input', countNow);
      Muse.suggest.mention(Muse.$('muse-ch-text-input'));
      Muse.suggest.mention(Muse.$('muse-ch-notes-input'));
      Muse.$('muse-ch-retire').addEventListener('click', function () {
        retire(false);
      });
      Muse.$('muse-ch-restore').addEventListener('click', function () {
        retire(true);
      });

      versionBox = Muse.versionForm.mount(
        Muse.$('muse-ch-versions-box'),
        function () {
          return { projectId: state.project.id, collection: 'chapters', id: chapter.id };
        },
        { onReverted: reload }
      );

      // The page's Edit (M-601).
      Muse.editing.when('chapter', function (on) {
        if (!chapter) return;
        edit(on);
        if (!on) versionBox.reset();
      });
    },

    // Opens a chapter of a manuscript; false when it, its manuscript or its
    // project isn't there.
    show: function (projectId, manuscriptId, chapterId) {
      Muse.say(Muse.$('muse-ch-error'), '');
      return Muse.project.load(projectId).then(function (found) {
        if (!found) return false;
        return Promise.all([store.get(manuscriptId), store.chapter(chapterId)]).then(
          function (got) {
            if (!got[0] || !got[1] || got[1].manuscript !== got[0].id) return false;
            manuscript = got[0];
            chapter = got[1];
            versionBox.reset();
            draw();
            edit(false);
            applyReading();
            return true;
          }
        );
      });
    },

    // After the page is shown: to a line, or to the first paragraph linking
    // an element or a class, marked for a moment.
    opened: function (at) {
      if (!at || !chapter) return;
      var block = blockAt(at);
      if (!block) return;
      block.classList.add('muse-ch-here');
      if (block.scrollIntoView) block.scrollIntoView({ block: 'center' });
      window.setTimeout(function () {
        block.classList.remove('muse-ch-here');
      }, 2500);
    },
  };
})();
