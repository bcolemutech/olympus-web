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
  // Edit opens the writing in place (M-502 / #1005; ED1–ED6): its title,
  // status and notes, and the text in the chapter editor (./editor.js,
  // CodeMirror, loaded only then) at the reading's size and width, with a
  // toolbar, images from the studio or a link, and full screen. It saves
  // itself. Its versions; and Retire (or, retired, Bring it back).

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

  // Where the editor's toolbar stops: under the reading bar, which stops at
  // the top of the screen (the app's header scrolls away with the page).
  function stickyOffsets() {
    Muse.$('muse-chapter').style.setProperty(
      '--muse-ch-bar-h',
      Muse.$('muse-ch-readbar').offsetHeight + 'px'
    );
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

  // Those blocks drawn, each marked with its line: here and in the reader
  // (./reader-strip.js).
  function blockNodes(text) {
    return blocksOf(text).map(function (b) {
      var div = Muse.el('div', 'muse-ch-block');
      div.dataset.line = String(b.line);
      if (/^\s*(\*\s*){3,}$/.test(b.text)) {
        div.classList.add('muse-ch-break');
        div.setAttribute('role', 'separator');
        div.textContent = '⁂';
      } else {
        Muse.markdown.into(div, b.text);
      }
      return div;
    });
  }

  function drawText() {
    var box = Muse.$('muse-ch-text');
    box.textContent = '';
    var blocks = blockNodes(chapter.text);
    blocks.forEach(function (div) {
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

  // The page's heading, steps and notes: everything but the text, so saving
  // while writing can redraw them.
  function drawHead() {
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
    stepLink(Muse.$('muse-ch-prev'), at && at.previous, 'Previous');
    stepLink(Muse.$('muse-ch-next'), at && at.next, 'Next');
    var notes = chapter.notes.trim();
    if (notes) Muse.markdown.into(Muse.$('muse-ch-notes'), chapter.notes);
    Muse.show(Muse.$('muse-ch-notes-card'), !!notes);
    Muse.show(Muse.$('muse-ch-read'), !chapter.retired);
    Muse.show(Muse.$('muse-ch-retire'), !chapter.retired);
    Muse.show(Muse.$('muse-ch-restore'), chapter.retired);
    Muse.$('muse-ch-retire-hint').textContent = chapter.retired
      ? 'It comes back at the end of the manuscript.'
      : 'A retired chapter leaves the contents and the counts, and can be brought back.';
  }

  function draw() {
    drawHead();
    drawText();
    drawBookmarks();
  }

  // ── Bookmarks, where you left off, and today's words (M-503) ──
  // A bookmark names a line (MS3); where this device left off is kept here,
  // per manuscript, as the chapter and line last read or written.

  var dayBase = null; // today's words as they stood: { start, others }
  var placeTimer = null;
  var markNote = null;

  function drawBookmarks() {
    var cid = chapter.id;
    var mid = manuscript.id;
    return store
      .bookmarks(mid)
      .then(function (items) {
        return Muse.bookmarkList.located(
          items.filter(function (b) {
            return b.chapter === cid;
          })
        );
      })
      .then(function (items) {
        if (!chapter || chapter.id !== cid) return;
        Muse.show(Muse.$('muse-ch-bms-card'), items.length > 0);
        Muse.bookmarkList.draw(Muse.$('muse-ch-bms'), items, {
          change: drawBookmarks,
          error: function (err) {
            Muse.say(Muse.$('muse-ch-bm-error'), 'It couldn’t be changed: ' + err.message);
          },
        });
      })
      .catch(function () {
        Muse.show(Muse.$('muse-ch-bms-card'), false);
      });
  }

  // The line the cursor is on in the plain box.
  function plainLine() {
    var box = Muse.$('muse-ch-text-input');
    return box.value.slice(0, box.selectionStart || 0).split('\n').length;
  }

  function lineNow() {
    if (writer) return writer.line();
    if (plain) return plainLine();
    return writing ? 1 : readingLine();
  }

  function addBookmark() {
    var line = lineNow();
    Muse.say(Muse.$('muse-ch-bm-error'), '');
    var button = Muse.$('muse-ch-bookmark');
    button.disabled = true;
    store
      .setBookmark(manuscript, chapter, line, textNow())
      .then(function () {
        var note = Muse.$('muse-ch-bm-status');
        note.textContent = 'Bookmarked line ' + line + '.';
        Muse.show(note, true);
        if (markNote) window.clearTimeout(markNote);
        markNote = window.setTimeout(function () {
          Muse.show(note, false);
        }, 3000);
        return drawBookmarks();
      })
      .catch(function (err) {
        Muse.say(Muse.$('muse-ch-bm-error'), 'It couldn’t be bookmarked: ' + err.message);
      })
      .then(function () {
        button.disabled = false;
      });
  }

  function keepPlace(line) {
    if (chapter && manuscript) store.keepPlace(manuscript.id, chapter.id, line);
  }

  // While reading, the line at the top is kept once scrolling pauses.
  function watchPlace() {
    window.addEventListener(
      'scroll',
      function () {
        if (!chapter || writing || Muse.$('muse-chapter').classList.contains('hidden')) return;
        if (placeTimer) window.clearTimeout(placeTimer);
        placeTimer = window.setTimeout(function () {
          if (!writing && !Muse.$('muse-chapter').classList.contains('hidden')) {
            keepPlace(readingLine());
          }
        }, 300);
      },
      { passive: true }
    );
  }

  // Today's words as this chapter's being written adds to them: the day's
  // start, and the words in the other chapters.
  function loadDay() {
    dayBase = null;
    sayToday();
    var cid = chapter.id;
    store
      .today()
      .then(function (day) {
        if (!chapter || chapter.id !== cid) return;
        dayBase = { start: day.start, others: day.total - (chapter.retired ? 0 : chapter.words) };
        sayToday();
      })
      .catch(function () {
        // Not read now: no count of the day.
      });
  }

  function sayToday() {
    var node = Muse.$('muse-ch-today');
    if (!dayBase || !chapter || chapter.retired) {
      node.textContent = '';
      return;
    }
    var live = dayBase.others + Muse.words.count(textNow());
    node.textContent = Muse.words.text(Math.max(0, live - dayBase.start)) + ' today';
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

  // ── Writing (M-502) ─────────────────────────────
  // Edit opens CodeMirror (./editor.js, loaded the first time) in place, at
  // the line being read (ED1). What is written saves itself about 2 seconds
  // after typing stops, on Done and on leaving (ED2). While nothing is
  // unsaved, a change made elsewhere (another device, Claude) is taken in,
  // the cursor kept; with typing unsaved, this save wins (ED3). Should the
  // editor not load, the text is in a plain box, saved the same way.

  var PAUSE = 2000; // after typing stops, a save
  var RETRY = 5000; // after a save fails, another try

  var writing = false; // the editor is open
  var writer = null; // the CodeMirror editor, once loaded
  var loading = null; // its module, loading
  var plain = false; // the plain box stands in for it
  var closedText = null; // the text as it was when the editor closed
  var saved = null; // the fields as last saved or read
  var timer = null; // the save waiting for a pause
  var retry = null; // the save waiting to try again
  var saving = null; // the save under way
  var again = false; // another save is wanted after it
  var failing = false; // the last save failed
  var unwatch = null; // stops taking in changes from elsewhere
  var adder = null; // the image controls
  var fullScreen = false;

  function loadEditor() {
    if (Muse.editor) return Promise.resolve(Muse.editor);
    if (!loading) {
      loading = import('/apps/muse/js/editor.js').then(
        function () {
          return Muse.editor;
        },
        function (err) {
          loading = null;
          throw err;
        }
      );
    }
    return loading;
  }

  function textNow() {
    if (writer) return writer.text();
    if (plain) return Muse.$('muse-ch-text-input').value;
    return closedText !== null ? closedText : chapter.text;
  }

  function values() {
    return {
      title: Muse.$('muse-ch-title-input').value,
      status: Muse.$('muse-ch-status').value,
      text: textNow(),
      notes: Muse.$('muse-ch-notes-input').value,
    };
  }

  function fieldsOf(ch) {
    return { title: ch.title, status: ch.status, text: ch.text, notes: ch.notes };
  }

  function unsaved() {
    if (!saved) return false;
    var now = values();
    return Object.keys(now).some(function (key) {
      return now[key] !== saved[key];
    });
  }

  function sayState(text) {
    Muse.$('muse-ch-saved').textContent = text;
  }

  function countNow() {
    Muse.$('muse-ch-count').textContent = Muse.words.text(Muse.words.count(textNow()));
    sayToday();
  }

  // Something was typed: a save once typing pauses.
  function changed() {
    countNow();
    if (!writing) return;
    if (writer) keepPlace(writer.line());
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(flush, PAUSE);
  }

  // Saves what is unsaved now (one save at a time; another follows when
  // something changed during it). Gives a promise that settles when done.
  function flush() {
    if (timer) window.clearTimeout(timer);
    if (retry) window.clearTimeout(retry);
    timer = retry = null;
    if (saving) {
      again = true;
      return saving;
    }
    if (!chapter || !unsaved()) return Promise.resolve();
    var now = values();
    var cid = chapter.id;
    sayState('Saving…');
    Muse.say(Muse.$('muse-ch-form-error'), '');
    // The manuscript as it is now, so its contents line is written as it is.
    saving = store
      .get(manuscript.id)
      .then(function (m) {
        if (!m) throw new Error('Its manuscript is no longer there.');
        manuscript = m;
        return store.updateChapter(m, chapter, now);
      })
      .then(function (plan) {
        if (!chapter || chapter.id !== cid) return;
        chapter = Object.assign({}, chapter, plan.fields);
        saved = now;
        failing = false;
        sayState(unsaved() ? '' : 'Saved');
        drawHead();
      })
      .catch(function (err) {
        failing = true;
        if (err && err.code) {
          // Firestore's (offline, or refused for now): try again.
          sayState('Not saved: trying again…');
          retry = window.setTimeout(flush, RETRY);
        } else {
          sayState('Not saved');
          Muse.say(Muse.$('muse-ch-form-error'), 'It couldn’t be saved: ' + err.message);
        }
      })
      .then(function () {
        saving = null;
        if (again) {
          again = false;
          return flush();
        }
      });
    return saving;
  }

  // A change made elsewhere, taken in while nothing here is unsaved (ED3):
  // the text as a change to what is shown, so the cursor keeps its place.
  function takeIn(fresh, always) {
    if (!fresh || !writing || !chapter || fresh.id !== chapter.id) return;
    if (!always && (saving || timer || retry || unsaved())) return;
    chapter = fresh;
    saved = fieldsOf(fresh);
    var focused = document.activeElement;
    if (writer) writer.setText(fresh.text);
    else if (plain) Muse.$('muse-ch-text-input').value = fresh.text;
    [
      ['muse-ch-title-input', fresh.title],
      ['muse-ch-status', fresh.status],
      ['muse-ch-notes-input', fresh.notes],
    ].forEach(function (pair) {
      var node = Muse.$(pair[0]);
      if (node !== focused || always) node.value = pair[1];
    });
    saved = values();
    countNow();
    drawHead();
  }

  // The line at the top of the reading (under the bar kept in sight), for
  // Edit to open at.
  function readingLine() {
    var top = Muse.$('muse-ch-readbar').getBoundingClientRect().bottom;
    var blocks = Muse.$('muse-ch-text').children;
    for (var i = 0; i < blocks.length; i++) {
      if (blocks[i].getBoundingClientRect().bottom > top)
        return Number(blocks[i].dataset.line) || 1;
    }
    return 1;
  }

  var aimed = null; // the line in the address, until the page is up

  function openWriting(line) {
    writing = true;
    closedText = null;
    failing = false;
    saved = fieldsOf(chapter);
    Muse.$('muse-ch-title-input').value = chapter.title;
    Muse.$('muse-ch-status').value = chapter.status;
    Muse.$('muse-ch-notes-input').value = chapter.notes;
    Muse.$('muse-ch-text-input').value = chapter.text;
    sayState('');
    countNow();
    loadDay();
    showImages(false);
    var cid = chapter.id;
    if (unwatch) unwatch();
    unwatch = store.watchChapter(cid, function (fresh) {
      takeIn(fresh, false);
    });
    var host = Muse.$('muse-ch-editor');
    Muse.show(host, true);
    Muse.show(Muse.$('muse-ch-text-input'), false);
    // Where focus is as writing opens: the editor takes it once loaded only
    // if it is still there, so typing begun in the title or notes while the
    // editor loads stays where it was typed.
    var focusedAtOpen = document.activeElement;
    loadEditor()
      .then(function (editor) {
        if (!writing || !chapter || chapter.id !== cid) return;
        host.textContent = '';
        writer = editor.create(host, {
          text: chapter.text,
          onChange: changed,
          label: 'Chapter text',
          placeholder: 'Write here. Type @ to link an element; a line of *** is a scene break.',
        });
        plain = false;
        // Clear of the two bars kept in sight.
        writer.goToLine(
          line,
          Muse.$('muse-ch-readbar').offsetHeight + Muse.$('muse-ch-bar').offsetHeight + 16
        );
        var focusedNow = document.activeElement;
        if (!focusedNow || focusedNow === focusedAtOpen || focusedNow === document.body) {
          writer.focus();
        }
      })
      .catch(function () {
        if (!writing) return;
        // No editor (offline, or the CDN away): the plain box.
        plain = true;
        Muse.show(host, false);
        Muse.show(Muse.$('muse-ch-text-input'), true);
        Muse.say(
          Muse.$('muse-ch-form-error'),
          'The editor couldn’t load, so the text is in a plain box. It still saves.'
        );
      });
  }

  function closeWriting() {
    var line = writer ? writer.line() : null;
    var cid = chapter.id;
    if (line) keepPlace(line);
    closedText = textNow();
    writing = false;
    full(false);
    showImages(false);
    if (unwatch) unwatch();
    unwatch = null;
    var done = flush();
    if (writer) writer.destroy();
    writer = null;
    plain = false;
    Muse.$('muse-ch-editor').textContent = '';
    return done.then(function () {
      return reload().then(function () {
        closedText = null;
        // Back to reading at the line written (ED1).
        var block = line && !writing && chapter && chapter.id === cid && blockAt(String(line));
        if (block && block.scrollIntoView) block.scrollIntoView({ block: 'center' });
      });
    });
  }

  function edit(on) {
    // Where the reader is, while the reading is still shown; or the line the
    // page was opened at for editing (the reader's Edit, M-702).
    var line = on && !writing ? aimed || readingLine() : 1;
    var form = Muse.$('muse-ch-form');
    Muse.show(form, on);
    Muse.show(Muse.$('muse-ch-text'), !on);
    Muse.show(Muse.$('muse-ch-empty'), !on && !blocksOf(chapter.text).length);
    Muse.say(Muse.$('muse-ch-retire-error'), '');
    if (on && !writing) {
      Muse.say(Muse.$('muse-ch-form-error'), '');
      openWriting(line);
    } else if (!on && writing) {
      closeWriting();
    }
  }

  // ── Full screen (ED6) ───────────────────────────
  function full(on) {
    fullScreen = !!on;
    Muse.$('muse-chapter').classList.toggle('muse-ch-full', fullScreen);
    document.body.classList.toggle('muse-writing', fullScreen);
    Muse.$('muse-ch-full').setAttribute('aria-pressed', String(fullScreen));
    if (fullScreen && writer) writer.focus();
    keepBar();
  }

  // ── The toolbar, above an iPad's keyboard (ED6) ──
  // While a keyboard covers the bottom of the screen, the bar sits just
  // above it, where the visible part of the page ends.
  function keepBar() {
    var bar = Muse.$('muse-ch-bar');
    var vv = window.visualViewport;
    var keyboard = writing && vv && window.innerHeight - vv.height > 120;
    bar.classList.toggle('muse-ed-bar-kb', !!keyboard);
    bar.style.top = keyboard ? Math.round(vv.offsetTop + vv.height - bar.offsetHeight) + 'px' : '';
  }

  // ── Images in the text (MN4, ED5) ───────────────
  function showImages(open) {
    Muse.show(Muse.$('muse-ch-images'), open);
    Muse.$('muse-ch-image').setAttribute('aria-expanded', String(open));
    if (!open) {
      if (adder) adder.reset();
      Muse.$('muse-ch-im-url').value = '';
      Muse.say(Muse.$('muse-ch-url-status'), '');
      Muse.say(Muse.$('muse-ch-url-error'), '');
    }
  }

  function describeImage() {
    return {
      name: chapter.title,
      kind: 'scene',
      labels: [Muse.photos.labelOf(state.project.title)],
    };
  }

  // Puts studio images in the text, each on a line of its own, captioned
  // with its title.
  function insertImages(ids) {
    return Promise.all(ids.map(Muse.photos.info)).then(function (found) {
      found.forEach(function (picture, i) {
        var caption = String((picture && picture.title) || '').replace(/[[\]\n]/g, '');
        var markdown = '![' + caption + '](muse:im/' + ids[i] + ')';
        if (writer) {
          writer.insertBlock(markdown);
        } else if (plain) {
          var box = Muse.$('muse-ch-text-input');
          box.value = box.value.replace(/\s*$/, '') + '\n\n' + markdown + '\n';
          changed();
        }
      });
      showImages(false);
    });
  }

  function importByLink() {
    var url = Muse.$('muse-ch-im-url').value.trim();
    var button = Muse.$('muse-ch-im-fetch');
    Muse.say(Muse.$('muse-ch-url-error'), '');
    if (!/^https:\/\/\S+$/i.test(url)) {
      Muse.say(Muse.$('muse-ch-url-error'), 'Give the image’s https link.');
      return;
    }
    button.disabled = true;
    Muse.say(Muse.$('muse-ch-url-status'), 'Bringing it into the studio…');
    var describe = describeImage();
    firebase
      .functions()
      .httpsCallable('museImportImage')({
        url: url,
        title: Muse.photos.titleOf(describe.name, null, 1),
        kind: describe.kind,
        labels: describe.labels,
      })
      .then(function (res) {
        return insertImages([res.data.image.id]);
      })
      .catch(function (err) {
        Muse.say(Muse.$('muse-ch-url-status'), '');
        Muse.say(Muse.$('muse-ch-url-error'), 'It couldn’t be brought in: ' + err.message);
      })
      .then(function () {
        button.disabled = false;
      });
  }

  // Reads the chapter and its manuscript again, and redraws (a version put
  // back is taken into the editor as well).
  function reload() {
    var mid = manuscript.id;
    var cid = chapter.id;
    return Promise.all([store.get(mid), store.chapter(cid)]).then(function (got) {
      if (!got[0] || !got[1] || !chapter || chapter.id !== cid) return;
      manuscript = got[0];
      if (writing) {
        takeIn(got[1], true);
        return;
      }
      chapter = got[1];
      draw();
      edit(Muse.editing.on());
    });
  }

  function retire(restore) {
    Muse.say(Muse.$('muse-ch-retire-error'), '');
    flush()
      .then(function () {
        return store.get(manuscript.id);
      })
      .then(function (m) {
        if (!m) throw new Error('Its manuscript is no longer there.');
        manuscript = m;
        return restore ? store.restoreChapter(m, chapter) : store.retireChapter(m, chapter);
      })
      .then(function () {
        return store.chapter(chapter.id);
      })
      .then(function (fresh) {
        if (fresh && writing) chapter = Object.assign({}, chapter, { retired: fresh.retired });
        return writing ? drawHead() : reload();
      })
      .catch(function (err) {
        Muse.say(Muse.$('muse-ch-retire-error'), err.message);
      });
  }

  function wireWriting() {
    ['muse-ch-title-input', 'muse-ch-notes-input', 'muse-ch-text-input'].forEach(function (id) {
      Muse.$(id).addEventListener('input', changed);
    });
    Muse.$('muse-ch-status').addEventListener('change', changed);
    Muse.$('muse-ch-form').addEventListener('submit', function (event) {
      event.preventDefault();
      flush();
    });
    Muse.suggest.mention(Muse.$('muse-ch-text-input'));
    Muse.suggest.mention(Muse.$('muse-ch-notes-input'));

    // The toolbar keeps the editor's focus and selection: a press on a button
    // doesn't take them.
    var bar = Muse.$('muse-ch-bar');
    bar.addEventListener('mousedown', function (event) {
      if (event.target.closest('button')) event.preventDefault();
    });
    var act = function (id, fn) {
      Muse.$(id).addEventListener('click', function () {
        if (writer) fn(writer);
      });
    };
    act('muse-ch-bold', function (w) {
      w.wrap('**');
    });
    act('muse-ch-italic', function (w) {
      w.wrap('*');
    });
    act('muse-ch-heading', function (w) {
      w.heading();
    });
    act('muse-ch-break', function (w) {
      w.sceneBreak();
    });
    act('muse-ch-link', function (w) {
      w.mention();
    });
    act('muse-ch-undo', function (w) {
      w.undo();
    });
    act('muse-ch-redo', function (w) {
      w.redo();
    });
    Muse.$('muse-ch-image').addEventListener('click', function () {
      showImages(Muse.$('muse-ch-images').classList.contains('hidden'));
    });
    Muse.$('muse-ch-full').addEventListener('click', function () {
      full(!fullScreen);
    });
    Muse.$('muse-ch-close-full').addEventListener('click', function () {
      full(false);
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && fullScreen && !event.defaultPrevented) {
        event.preventDefault();
        full(false);
      }
    });

    adder = Muse.photos.adder(Muse.$('muse-ch-images-add'), {
      id: 'muse-ch-im',
      multiple: false,
      describe: describeImage,
      onAdd: insertImages,
      chosen: function () {
        return Muse.manuscripts.imagesOf(textNow());
      },
    });
    Muse.$('muse-ch-im-fetch').addEventListener('click', importByLink);
    Muse.$('muse-ch-im-url').addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        importByLink();
      }
    });

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', keepBar);
      window.visualViewport.addEventListener('scroll', keepBar);
    }
    // Leaving the tab or the page: what is unsaved is saved.
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden' && writing) flush();
    });
    window.addEventListener('pagehide', function () {
      if (writing) flush();
    });
    // Done asks first only when a save has failed and the text is still unsaved.
    Muse.editing.unsaved('chapter', function () {
      return writing && failing && unsaved();
    });
  }

  Muse.chapterPage = {
    blocksOf: blocksOf,
    blockNodes: blockNodes,

    // The chapter editor while writing, or null (for the page checks).
    writer: function () {
      return writer;
    },

    init: function () {
      loadReading();
      applyReading();
      // Measured whenever the bar shows, wraps or changes: it has no height
      // while the page is hidden.
      new window.ResizeObserver(stickyOffsets).observe(Muse.$('muse-ch-readbar'));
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
      wireWriting();
      Muse.$('muse-ch-bookmark').addEventListener('click', addBookmark);
      // The reader, at the line being read (RD1).
      Muse.$('muse-ch-read').addEventListener('click', function () {
        Muse.reader.fromChapter();
        Muse.go(Muse.reader.hash(manuscript.id, { chapter: chapter.id, line: readingLine() }));
      });
      watchPlace();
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
    // project isn't there. `at` is the address's line, for a page that opens
    // for editing there.
    show: function (projectId, manuscriptId, chapterId, at) {
      Muse.say(Muse.$('muse-ch-error'), '');
      aimed = /^\d+$/.test(at || '') ? Number(at) : null;
      // The chapter being written, drawn again (a line in its address): left
      // as it is.
      if (writing && chapter && chapter.id === chapterId && manuscript.id === manuscriptId) {
        return Promise.resolve(true);
      }
      // Another chapter: the one being written is saved and closed first.
      var before = writing ? closeWriting() : null;
      return Promise.resolve(before)
        .then(function () {
          return Muse.project.load(projectId);
        })
        .then(function (found) {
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
              // Another chapter than the one left off at: this is where it is now.
              var kept = store.leftOff(manuscript.id);
              if (!chapter.retired && (!kept || kept.chapter !== chapter.id)) keepPlace(1);
              Muse.say(Muse.$('muse-ch-bm-error'), '');
              return true;
            }
          );
        });
    },

    // After the page is shown: to a line, or to the first paragraph linking
    // an element or a class, marked for a moment.
    opened: function (at) {
      aimed = null;
      if (!at || !chapter || writing) return;
      var block = blockAt(at);
      if (!block) return;
      keepPlace(Number(block.dataset.line) || 1);
      block.classList.add('muse-ch-here');
      if (block.scrollIntoView) block.scrollIntoView({ block: 'center' });
      window.setTimeout(function () {
        block.classList.remove('muse-ch-here');
      }, 2500);
    },
  };
})();
