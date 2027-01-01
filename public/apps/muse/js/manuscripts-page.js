(function () {
  'use strict';

  // A project's manuscripts (planning/the-muse.md §3 MS1, "M-500 details":
  // MN1–MN3; M-501 / #1004), two pages:
  //
  //   #/p/<id>/manuscripts   the list: each one's title, sneak peek, chapters
  //                          and words; New manuscript, and ↑ ↓, while editing
  //   #/p/<id>/ms/<m>        a manuscript: its sneak peek, then its contents
  //                          by act, each chapter with its number, status and
  //                          words
  //
  // Both open for reading (M-601). The manuscript's Edit opens its title and
  // sneak peek in place, and puts New chapter and New act, each act's name,
  // ↑ ↓ and delete (only when empty), each chapter's ↑ ↓, "Move to act" and
  // Retire, the retired chapters (to bring back or delete for good), its
  // versions and Delete on the page. Nothing is dragged (MN2).

  var Muse = window.Muse;
  var state = Muse.state;
  var M = Muse.manuscripts;
  var store = Muse.manuscriptStore;

  var list = []; // the project's manuscripts, as the list shows them
  var open = null; // the manuscript shown
  var retired = [];
  var versionBox = null;

  function projectHash() {
    return '#/p/' + encodeURIComponent(state.project.id);
  }

  function listHash() {
    return projectHash() + '/manuscripts';
  }

  function chaptersText(n) {
    return n === 1 ? '1 chapter' : n + ' chapters';
  }

  // "12 chapters · 48,200 words"
  function metaText(m) {
    var out = M.outline(m);
    return chaptersText(out.count) + ' · ' + Muse.words.text(out.words);
  }

  // Where this device left off in a manuscript (M-503; MS3): its chapter and
  // line, "Continue: Ch. 3, line 120", with the address; null with nothing
  // kept, or a chapter that isn't in it any more.
  function continueFor(m) {
    var kept = store.leftOff(m.id);
    if (!kept) return null;
    var at = M.neighbours(m, kept.chapter);
    if (!at) return null;
    return {
      text: 'Continue: Ch. ' + at.number + ', line ' + kept.line,
      hash: store.hash(m.id, kept.chapter, String(kept.line)),
    };
  }

  // ── The list ────────────────────────────────────

  function drawList() {
    var box = Muse.$('muse-ml-list');
    box.textContent = '';
    list.forEach(function (m, i) {
      var row = Muse.el('article', 'muse-card muse-ms-row');
      row.dataset.id = m.id;
      var head = Muse.el('div', 'muse-ms-row-head');
      var a = Muse.el('a', 'muse-ms-row-title', m.title);
      a.href = store.hash(m.id);
      head.appendChild(a);
      var tools = Muse.el('span', 'muse-ms-row-tools muse-edit-only');
      tools.appendChild(moveButton('↑', 'Move ' + m.title + ' up', i === 0, -1, m.id));
      tools.appendChild(
        moveButton('↓', 'Move ' + m.title + ' down', i === list.length - 1, 1, m.id)
      );
      head.appendChild(tools);
      row.appendChild(head);
      row.appendChild(Muse.el('p', 'muse-hint muse-ms-row-meta', metaText(m)));
      var back = continueFor(m);
      if (back) {
        var more = Muse.el('a', 'muse-ms-row-continue', back.text);
        more.href = back.hash;
        row.appendChild(more);
      }
      if (m.peek.trim()) {
        row.appendChild(Muse.markdown.into(Muse.el('div', 'muse-reading muse-ms-peek'), m.peek));
      }
      box.appendChild(row);
    });
    Muse.show(Muse.$('muse-ml-empty'), !list.length);
  }

  function moveButton(text, label, disabled, direction, id) {
    var b = Muse.el('button', 'muse-btn muse-btn-quiet muse-btn-small', text);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.disabled = disabled;
    b.addEventListener('click', function () {
      Muse.say(Muse.$('muse-ml-error'), '');
      store
        .move(list, id, direction)
        .then(reloadList)
        .catch(function (err) {
          Muse.say(Muse.$('muse-ml-error'), err.message);
        });
    });
    return b;
  }

  function reloadList() {
    return store.all().then(function (found) {
      list = found;
      drawList();
    });
  }

  function newManuscript(on) {
    Muse.show(Muse.$('muse-ml-new-form'), on);
    Muse.show(Muse.$('muse-ml-new-open'), !on);
    Muse.say(Muse.$('muse-ml-new-error'), '');
    if (on) {
      Muse.$('muse-ml-new-form').reset();
      Muse.$('muse-ml-new-title').focus();
    }
  }

  // ── A manuscript ────────────────────────────────

  function drawHead() {
    Muse.trail.set('muse-ms-trail', [
      { text: 'Manuscripts', hash: listHash() },
      { text: open.title },
    ]);
    document.title = open.title + ' — ' + state.project.title;
    Muse.$('muse-ms-title').textContent = open.title;
    Muse.$('muse-ms-meta').textContent = metaText(open);
    Muse.markdown.into(Muse.$('muse-ms-peek'), open.peek);
    Muse.$('muse-ms-peek-card').classList.toggle('muse-empty-section', !open.peek.trim());
  }

  function small(text, label, onClick, disabled) {
    var b = Muse.el('button', 'muse-btn muse-btn-quiet muse-btn-small', text);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    b.disabled = !!disabled;
    b.addEventListener('click', onClick);
    return b;
  }

  function contentsError(err) {
    Muse.say(Muse.$('muse-ms-contents-error'), err ? err.message || String(err) : '');
  }

  // Runs a change to the open manuscript, then reads it again and redraws.
  function change(promise) {
    contentsError(null);
    return promise.then(reload).catch(contentsError);
  }

  // Where ↑ or ↓ takes a chapter: within its act, or over into the act
  // before or after when it is first or last in its own.
  function stepTo(groups, g, i, direction) {
    var group = groups[g];
    if (direction < 0 && i > 0) return { direction: -1 };
    if (direction > 0 && i < group.chapters.length - 1) return { direction: 1 };
    var other = groups[g + direction];
    if (!other) return null;
    var act = other.act ? other.act.id : null;
    return direction < 0
      ? { act: act, position: other.chapters.length + 1 }
      : { act: act, position: 1 };
  }

  function actPicker(row, groups, current) {
    var select = Muse.el('select', 'muse-input muse-select muse-ms-move');
    select.setAttribute('aria-label', 'Move ' + row.title + ' to an act');
    var first = Muse.el('option', null, 'Move to…');
    first.value = '';
    select.appendChild(first);
    groups.forEach(function (g) {
      var key = g.act ? g.act.id : '-';
      if (key === (current || '-')) return;
      var opt = Muse.el('option', null, g.act ? g.act.title : 'No act');
      opt.value = key;
      select.appendChild(opt);
    });
    if (!open.acts.length || select.options.length < 2) select.disabled = true;
    select.addEventListener('change', function () {
      if (!select.value) return;
      var act = select.value === '-' ? null : select.value;
      change(store.moveChapter(open, row.id, { act: act }));
    });
    return select;
  }

  function chapterRow(row, groups, g, i) {
    var li = Muse.el('li', 'muse-ms-chapter');
    li.dataset.id = row.id;
    var a = Muse.el('a', 'muse-ms-chapter-link');
    a.href = store.hash(open.id, row.id);
    a.appendChild(Muse.el('span', 'muse-ms-chapter-number', String(row.number)));
    a.appendChild(Muse.el('span', 'muse-ms-chapter-title', row.title));
    li.appendChild(a);
    var meta = Muse.el('span', 'muse-ms-chapter-meta');
    var status = Muse.el('span', 'muse-ms-status muse-ms-status-' + row.status);
    status.textContent = M.STATUS_NAME[row.status];
    meta.appendChild(status);
    meta.appendChild(Muse.el('span', 'muse-ms-words', Muse.words.text(row.words)));
    li.appendChild(meta);
    var tools = Muse.el('span', 'muse-ms-tools muse-edit-only');
    var up = stepTo(groups, g, i, -1);
    var down = stepTo(groups, g, i, 1);
    tools.appendChild(
      small(
        '↑',
        'Move ' + row.title + ' up',
        function () {
          change(store.moveChapter(open, row.id, up));
        },
        !up
      )
    );
    tools.appendChild(
      small(
        '↓',
        'Move ' + row.title + ' down',
        function () {
          change(store.moveChapter(open, row.id, down));
        },
        !down
      )
    );
    tools.appendChild(actPicker(row, groups, row.act));
    tools.appendChild(
      small('Retire', 'Retire ' + row.title, function () {
        store
          .chapter(row.id)
          .then(function (ch) {
            if (!ch) throw new Error('That chapter is no longer there.');
            return change(store.retireChapter(open, ch));
          })
          .catch(contentsError);
      })
    );
    li.appendChild(tools);
    return li;
  }

  // An act's heading: its title, and while editing its name, ↑ ↓ and
  // Delete (only when it holds no chapter).
  function actHead(group, index) {
    var head = Muse.el('div', 'muse-ms-act');
    var title = Muse.el('h3', 'muse-ms-act-title' + (group.act ? ' muse-read-only' : ''));
    title.textContent = group.act ? group.act.title : 'Without an act';
    head.appendChild(title);
    head.appendChild(Muse.el('span', 'muse-hint muse-ms-act-words', Muse.words.text(group.words)));
    if (!group.act) return head;
    var act = group.act;
    var form = Muse.el('form', 'muse-ms-act-edit muse-edit-only');
    form.noValidate = true;
    var input = Muse.el('input', 'muse-input');
    input.value = act.title;
    input.maxLength = M.LIMITS.title;
    input.setAttribute('aria-label', 'The act’s title');
    form.appendChild(input);
    var save = Muse.el('button', 'muse-btn muse-btn-quiet muse-btn-small', 'Rename');
    save.type = 'submit';
    form.appendChild(save);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      change(
        store.setActs(
          open,
          open.acts.map(function (a) {
            return { id: a.id, title: a.id === act.id ? input.value : a.title };
          })
        )
      );
    });
    var n = index;
    form.appendChild(
      small(
        '↑',
        'Move ' + act.title + ' up',
        function () {
          change(store.setActs(open, swap(open.acts, n, n - 1)));
        },
        n === 0
      )
    );
    form.appendChild(
      small(
        '↓',
        'Move ' + act.title + ' down',
        function () {
          change(store.setActs(open, swap(open.acts, n, n + 1)));
        },
        n === open.acts.length - 1
      )
    );
    if (!group.chapters.length) {
      form.appendChild(
        small('Delete', 'Delete ' + act.title, function () {
          change(
            store.setActs(
              open,
              open.acts.filter(function (a) {
                return a.id !== act.id;
              })
            )
          );
        })
      );
    }
    head.insertBefore(form, head.lastChild);
    return head;
  }

  function swap(acts, a, b) {
    var out = acts.map(function (x) {
      return { id: x.id, title: x.title };
    });
    var t = out[a];
    out[a] = out[b];
    out[b] = t;
    return out;
  }

  function drawContents() {
    var box = Muse.$('muse-ms-groups');
    box.textContent = '';
    var out = M.outline(open);
    var actIndex = 0;
    out.groups.forEach(function (group, g) {
      var section = Muse.el('section', 'muse-ms-group');
      if (out.groups.length > 1 || group.act)
        section.appendChild(actHead(group, group.act ? actIndex++ : -1));
      var ol = Muse.el('ol', 'muse-ms-chapters');
      group.chapters.forEach(function (row, i) {
        ol.appendChild(chapterRow(row, out.groups, g, i));
      });
      section.appendChild(ol);
      if (!group.chapters.length && group.act) {
        section.appendChild(Muse.el('p', 'muse-empty muse-ms-act-empty', 'No chapters in it yet.'));
      }
      box.appendChild(section);
    });
    Muse.show(Muse.$('muse-ms-empty'), !out.count && !open.acts.length);
    drawActChoice();
  }

  // The act a new chapter goes into: the last, unless another is picked
  // (since the form was opened, unless `fresh`).
  function drawActChoice(fresh) {
    var select = Muse.$('muse-ms-chapter-act');
    var was = select.value;
    select.textContent = '';
    var none = Muse.el('option', null, 'No act');
    none.value = '';
    select.appendChild(none);
    open.acts.forEach(function (a) {
      var opt = Muse.el('option', null, a.title);
      opt.value = a.id;
      select.appendChild(opt);
    });
    var keep =
      !fresh &&
      open.acts.some(function (a) {
        return a.id === was;
      });
    select.value = keep ? was : open.acts.length ? open.acts[open.acts.length - 1].id : '';
    Muse.show(Muse.$('muse-ms-chapter-act-wrap'), open.acts.length > 0);
  }

  function drawRetired() {
    var box = Muse.$('muse-ms-retired-list');
    box.textContent = '';
    retired.forEach(function (ch) {
      var row = Muse.el('div', 'muse-el-row muse-ms-retired-row');
      row.dataset.id = ch.id;
      var a = Muse.el('a', 'muse-el-row-name', ch.title);
      a.href = store.hash(open.id, ch.id);
      row.appendChild(a);
      row.appendChild(Muse.el('span', 'muse-el-row-aliases', Muse.words.text(ch.words)));
      var tools = Muse.el('span', 'muse-ms-tools');
      tools.appendChild(
        small('Bring back', 'Bring ' + ch.title + ' back', function () {
          Muse.say(Muse.$('muse-ms-retired-error'), '');
          store
            .restoreChapter(open, ch)
            .then(reload)
            .catch(function (err) {
              Muse.say(Muse.$('muse-ms-retired-error'), err.message);
            });
        })
      );
      tools.appendChild(
        small('Delete for good', 'Delete ' + ch.title + ' for good', function () {
          if (
            !window.confirm(
              'Delete “' + ch.title + '” for good, with its versions? This can’t be undone.'
            )
          ) {
            return;
          }
          Muse.say(Muse.$('muse-ms-retired-error'), '');
          store
            .deleteChapter(ch)
            .then(reload)
            .catch(function (err) {
              Muse.say(Muse.$('muse-ms-retired-error'), err.message);
            });
        })
      );
      row.appendChild(tools);
      box.appendChild(row);
    });
    Muse.show(Muse.$('muse-ms-retired'), retired.length > 0);
  }

  // "Continue", the words and the bookmarks (M-503); the words and the
  // bookmarks are read, so they come in after the page.
  function drawContinue() {
    Muse.$('muse-ms-read').href = Muse.reader.hash(open.id);
    Muse.show(Muse.$('muse-ms-read-wrap'), M.outline(open).count > 0);
    var back = continueFor(open);
    Muse.show(Muse.$('muse-ms-continue-wrap'), !!back);
    if (!back) return;
    Muse.$('muse-ms-continue').textContent = back.text;
    Muse.$('muse-ms-continue').href = back.hash;
  }

  function dayName(key) {
    var at = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
    if (!at) return key;
    var date = new Date(Date.UTC(Number(at[1]), Number(at[2]) - 1, Number(at[3])));
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }

  function drawBars(bars) {
    var box = Muse.$('muse-ms-bars');
    box.textContent = '';
    var most = bars.reduce(function (n, b) {
      return Math.max(n, b.words);
    }, 0);
    bars.forEach(function (b, i) {
      var col = Muse.el('span', 'muse-bar-col');
      col.dataset.day = b.key;
      var fill = Muse.el('span', 'muse-bar-fill');
      fill.style.height =
        (most ? Math.max(b.words ? 4 : 0, Math.round((b.words / most) * 100)) : 0) + '%';
      col.title = dayName(b.key) + ': ' + Muse.words.text(b.words);
      if (i === bars.length - 1) col.classList.add('muse-bar-today');
      col.appendChild(fill);
      box.appendChild(col);
    });
    var week = bars.slice(-7).reduce(function (n, b) {
      return n + b.words;
    }, 0);
    box.setAttribute(
      'aria-label',
      'Words a day, the last ' + bars.length + ' days: ' + Muse.words.text(week) + ' in the last 7'
    );
  }

  function drawWords() {
    var id = open.id;
    return Promise.all([store.today(), store.days(30)])
      .then(function (got) {
        if (!open || open.id !== id) return;
        Muse.$('muse-ms-words').textContent =
          Muse.words.text(M.outline(open).words) +
          ' in this manuscript · ' +
          Muse.words.text(got[0].words) +
          ' written today';
        drawBars(got[1]);
      })
      .catch(function () {
        Muse.$('muse-ms-words').textContent = Muse.words.text(M.outline(open).words);
        Muse.$('muse-ms-bars').textContent = '';
      });
  }

  function drawBookmarks() {
    var id = open.id;
    return store
      .bookmarks(id)
      .then(Muse.bookmarkList.located)
      .then(function (items) {
        if (!open || open.id !== id) return;
        Muse.show(Muse.$('muse-ms-bms-card'), items.length > 0);
        Muse.bookmarkList.draw(Muse.$('muse-ms-bms'), items, {
          change: drawBookmarks,
          error: function (err) {
            Muse.say(Muse.$('muse-ms-bms-error'), 'It couldn’t be changed: ' + err.message);
          },
        });
      })
      .catch(function () {
        Muse.show(Muse.$('muse-ms-bms-card'), false);
      });
  }

  function draw() {
    drawHead();
    drawContinue();
    drawContents();
    drawRetired();
    drawWords();
    drawBookmarks();
  }

  // Reads the open manuscript and its retired chapters again, and redraws.
  function reload() {
    if (!open) return Promise.resolve();
    var id = open.id;
    return Promise.all([store.get(id), store.retired(id)]).then(function (got) {
      if (!got[0] || !open || open.id !== id) return;
      open = got[0];
      retired = got[1];
      draw();
      if (Muse.editing.on()) Muse.editing.clean(Muse.$('muse-ms-form'));
    });
  }

  function edit(on) {
    var form = Muse.$('muse-ms-form');
    Muse.show(form, on);
    Muse.say(Muse.$('muse-ms-form-error'), '');
    Muse.editing.clean(form);
    if (on) {
      Muse.$('muse-ms-title-input').value = open.title;
      Muse.$('muse-ms-peek-input').value = open.peek;
    }
  }

  function newChapter(on) {
    Muse.show(Muse.$('muse-ms-chapter-form'), on);
    Muse.say(Muse.$('muse-ms-chapter-error'), '');
    if (on) {
      Muse.$('muse-ms-chapter-title').value = '';
      drawActChoice(true);
      newAct(false);
      Muse.$('muse-ms-chapter-title').focus();
    }
  }

  function newAct(on) {
    Muse.show(Muse.$('muse-ms-act-form'), on);
    Muse.say(Muse.$('muse-ms-act-error'), '');
    if (on) {
      Muse.$('muse-ms-act-title').value = '';
      newChapter(false);
      Muse.$('muse-ms-act-title').focus();
    }
  }

  function confirmDelete(on) {
    Muse.show(Muse.$('muse-ms-delete-confirm'), on);
    Muse.show(Muse.$('muse-ms-delete'), !on);
    Muse.say(Muse.$('muse-ms-delete-error'), '');
    if (on) {
      Muse.$('muse-ms-delete-name').textContent = open.title;
      Muse.$('muse-ms-delete-no').focus();
    }
  }

  // A form's submit: its button off while it runs, its error shown.
  function submitting(formId, buttonId, errorId, fn) {
    Muse.$(formId).addEventListener('submit', function (event) {
      event.preventDefault();
      var button = Muse.$(buttonId);
      button.disabled = true;
      Muse.say(Muse.$(errorId), '');
      Promise.resolve()
        .then(fn)
        .catch(function (err) {
          Muse.say(Muse.$(errorId), err.message);
        })
        .then(function () {
          button.disabled = false;
        });
    });
  }

  Muse.manuscriptsPage = {
    // The manuscript shown (for ./print.js).
    current: function () {
      return open;
    },

    init: function () {
      // ── The list ──
      Muse.$('muse-ml-new-open').addEventListener('click', function () {
        newManuscript(true);
      });
      Muse.$('muse-ml-new-cancel').addEventListener('click', function () {
        newManuscript(false);
      });
      submitting('muse-ml-new-form', 'muse-ml-new-btn', 'muse-ml-new-error', function () {
        return store.create({ title: Muse.$('muse-ml-new-title').value }, list).then(function (id) {
          newManuscript(false);
          Muse.editing.startNext();
          Muse.go(store.hash(id));
        });
      });
      Muse.editing.when('manuscripts', function (on) {
        if (!on) newManuscript(false);
      });

      // ── A manuscript ──
      Muse.$('muse-ms-cancel').addEventListener('click', function () {
        edit(true);
      });
      submitting('muse-ms-form', 'muse-ms-save', 'muse-ms-form-error', function () {
        return store
          .update(open, {
            title: Muse.$('muse-ms-title-input').value,
            peek: Muse.$('muse-ms-peek-input').value,
          })
          .then(reload)
          .then(function () {
            edit(Muse.editing.on());
          });
      });
      Muse.suggest.mention(Muse.$('muse-ms-peek-input'));

      Muse.$('muse-ms-chapter-open').addEventListener('click', function () {
        newChapter(true);
      });
      Muse.$('muse-ms-chapter-cancel').addEventListener('click', function () {
        newChapter(false);
      });
      submitting(
        'muse-ms-chapter-form',
        'muse-ms-chapter-btn',
        'muse-ms-chapter-error',
        function () {
          return store
            .addChapter(open, {
              title: Muse.$('muse-ms-chapter-title').value,
              act: Muse.$('muse-ms-chapter-act').value || null,
            })
            .then(function () {
              newChapter(false);
              return reload();
            });
        }
      );

      Muse.$('muse-ms-act-open').addEventListener('click', function () {
        newAct(true);
      });
      Muse.$('muse-ms-act-cancel').addEventListener('click', function () {
        newAct(false);
      });
      submitting('muse-ms-act-form', 'muse-ms-act-btn', 'muse-ms-act-error', function () {
        return store
          .setActs(
            open,
            open.acts
              .map(function (a) {
                return { id: a.id, title: a.title };
              })
              .concat([{ title: Muse.$('muse-ms-act-title').value }])
          )
          .then(function () {
            newAct(false);
            return reload();
          });
      });

      Muse.$('muse-ms-delete').addEventListener('click', function () {
        confirmDelete(true);
      });
      Muse.$('muse-ms-delete-no').addEventListener('click', function () {
        confirmDelete(false);
      });
      Muse.$('muse-ms-delete-yes').addEventListener('click', function () {
        var button = Muse.$('muse-ms-delete-yes');
        button.disabled = true;
        store
          .remove(open)
          .then(function () {
            Muse.go(listHash());
          })
          .catch(function (err) {
            Muse.say(Muse.$('muse-ms-delete-error'), err.message);
          })
          .then(function () {
            button.disabled = false;
          });
      });

      versionBox = Muse.versionForm.mount(
        Muse.$('muse-ms-versions-box'),
        function () {
          return { projectId: state.project.id, collection: 'manuscripts', id: open.id };
        },
        { onReverted: reload }
      );

      // The page's Edit (M-601).
      Muse.editing.when('manuscript', function (on) {
        if (!open) return;
        edit(on);
        if (on) return;
        newChapter(false);
        newAct(false);
        confirmDelete(false);
        contentsError(null);
        versionBox.reset();
      });
    },

    // Opens a project's list of manuscripts; false when the project isn't there.
    showList: function (projectId) {
      Muse.say(Muse.$('muse-ml-error'), '');
      return Muse.project.load(projectId).then(function (found) {
        if (!found) return false;
        newManuscript(false);
        Muse.trail.set('muse-ml-trail', [{ text: 'Manuscripts' }]);
        document.title = 'Manuscripts — ' + state.project.title;
        return store.all().then(function (got) {
          list = got;
          drawList();
          return true;
        });
      });
    },

    // Opens a manuscript; false when it or its project isn't there.
    show: function (projectId, id) {
      Muse.say(Muse.$('muse-ms-error'), '');
      return Muse.project.load(projectId).then(function (found) {
        if (!found) return false;
        return Promise.all([
          store.get(id),
          store.retired(id).catch(function () {
            return [];
          }),
        ]).then(function (got) {
          if (!got[0]) return false;
          open = got[0];
          retired = got[1];
          edit(false);
          newChapter(false);
          newAct(false);
          confirmDelete(false);
          contentsError(null);
          versionBox.reset();
          draw();
          return true;
        });
      });
    },

    // How many manuscripts a project has, for its tile.
    count: function () {
      return store.all().then(function (got) {
        return got.length;
      });
    },
  };
})();
