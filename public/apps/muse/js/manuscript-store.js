(function () {
  'use strict';

  // Manuscripts and chapters on the page (planning/the-muse.md §3 MS1–MS5,
  // "M-500 details": MN1–MN4, ME1; M-501 / #1004): read from Firestore when a
  // page opens, and ./manuscripts.js's plans done as one batch each
  // (./elements.js commit), so a chapter and its line in its manuscript's
  // contents are written together. Nothing is kept in memory but what the
  // open page holds.

  var Muse = window.Muse;
  var state = Muse.state;
  var M = Muse.manuscripts;
  var D = Muse.days;
  var B = Muse.bookmarks;

  var MENTIONS_READ = 100;

  function project() {
    return Muse.elements.projectRef(state.project.id);
  }

  function manuscripts() {
    return project().collection('manuscripts');
  }

  function chapters() {
    return project().collection('chapters');
  }

  function days() {
    return project().collection('days');
  }

  function bookmarks() {
    return project().collection('bookmarks');
  }

  // The project's time zone: its own, or, until it has one, this device's
  // (M-503; ST1). The page writes it once, with the first words it counts.
  function deviceZone() {
    try {
      var zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
      return D.zoneOk(zone) ? zone : null;
    } catch {
      return null;
    }
  }

  function zone() {
    return D.zoneOk(state.project.timeZone) ? state.project.timeZone : deviceZone();
  }

  function totalWords(list) {
    return list.reduce(function (sum, m) {
      return (
        sum +
        Object.keys(m.contents || {}).reduce(function (n, key) {
          return n + ((m.contents[key] && m.contents[key].words) || 0);
        }, 0)
      );
    }, 0);
  }

  // The day, as stored: { key, start, words } or null.
  function dayDoc(key) {
    return days()
      .doc(key)
      .get()
      .then(function (doc) {
        return doc.exists ? D.read(doc.id, doc.data()) : null;
      });
  }

  // The writes that put a plan's change of words on its day (M-503): the
  // day's words, and the project's time zone the first time. None when the
  // plan changes no words, or the day can't be read (offline): the words
  // are still saved.
  function dayWrites(writes) {
    if (
      !writes.some(function (w) {
        return /\/manuscripts\/[^/]+$/.test(w.path);
      })
    ) {
      return Promise.resolve([]);
    }
    return all()
      .then(function (list) {
        var delta = D.wordsChange(list, writes);
        if (!delta) return [];
        var own = D.zoneOk(state.project.timeZone);
        var key = D.dayKey(Date.now(), zone());
        return dayDoc(key).then(function (existing) {
          var from = totalWords(list);
          var out = D.planDay(state.project.id, key, existing, from, Math.max(0, from + delta));
          if (!own && zone()) {
            out.push({
              op: 'update',
              path: 'muse_projects/' + state.project.id,
              data: { timeZone: zone(), updatedAt: { __muse: 'now' } },
            });
          }
          return out;
        });
      })
      .catch(function () {
        return [];
      });
  }

  function run(plan) {
    if (plan.error) return Promise.reject(new Error(plan.error));
    return dayWrites(plan.value)
      .then(function (more) {
        return Muse.elements.commit(plan.value.concat(more)).then(function () {
          more.forEach(function (w) {
            if (w.data && w.data.timeZone) state.project.timeZone = w.data.timeZone;
          });
        });
      })
      .then(function () {
        return plan;
      });
  }

  function all() {
    return manuscripts()
      .get()
      .then(function (snap) {
        return M.inOrder(
          snap.docs.map(function (doc) {
            return M.read(doc.id, doc.data());
          })
        );
      });
  }

  function get(id) {
    return manuscripts()
      .doc(id)
      .get()
      .then(function (doc) {
        return doc.exists ? M.read(doc.id, doc.data()) : null;
      })
      .catch(function () {
        return null;
      });
  }

  function chapter(id) {
    return chapters()
      .doc(id)
      .get()
      .then(function (doc) {
        return doc.exists ? M.readChapter(doc.id, doc.data()) : null;
      })
      .catch(function () {
        return null;
      });
  }

  Muse.manuscriptStore = {
    all: all,
    get: get,
    chapter: chapter,

    // Hears of a chapter's changes made elsewhere (M-502, ED3): `fn(chapter)`
    // with it as stored, or null once it is gone; not for this page's own
    // writes still on their way. Gives the function that stops it.
    watchChapter: function (id, fn) {
      return chapters()
        .doc(id)
        .onSnapshot(
          function (doc) {
            if (doc.metadata && doc.metadata.hasPendingWrites) return;
            fn(doc.exists ? M.readChapter(doc.id, doc.data()) : null);
          },
          function () {
            // Not heard now (offline): the editor's own saves still win.
          }
        );
    },

    // A manuscript's live chapters, each with its text, by id (M-504: the book).
    live: function (manuscriptId) {
      return chapters()
        .where('manuscript', '==', manuscriptId)
        .where('retired', '==', false)
        .get()
        .then(function (snap) {
          var out = {};
          snap.docs.forEach(function (doc) {
            out[doc.id] = M.readChapter(doc.id, doc.data());
          });
          return out;
        });
    },

    // A manuscript's retired chapters, last changed first.
    retired: function (manuscriptId) {
      return chapters()
        .where('manuscript', '==', manuscriptId)
        .where('retired', '==', true)
        .get()
        .then(function (snap) {
          return snap.docs
            .map(function (doc) {
              return M.readChapter(doc.id, doc.data());
            })
            .sort(function (a, b) {
              return Muse.millis(b.updatedAt) - Muse.millis(a.updatedAt);
            });
        });
    },

    // Starts a manuscript after the others; gives its id.
    create: function (input, siblings) {
      var id = manuscripts().doc().id;
      return run(M.planCreate(state.project.id, id, input, siblings)).then(function () {
        return id;
      });
    },

    update: function (current, changes) {
      return run(M.planUpdate(state.project.id, current, changes));
    },

    setActs: function (current, list) {
      return run(M.planSetActs(state.project.id, current, list));
    },

    // Moves a manuscript earlier (-1) or later (1) among the project's.
    move: function (siblings, id, direction) {
      return run(M.planMove(state.project.id, siblings, id, direction));
    },

    // Deletes a manuscript, refused while it holds any chapter, live or retired.
    remove: function (current) {
      return chapters()
        .where('manuscript', '==', current.id)
        .limit(1)
        .get()
        .then(function (snap) {
          return run(M.planDelete(state.project.id, current, snap.docs.length));
        });
    },

    // Adds a chapter at the end of an act; gives its id.
    addChapter: function (current, input) {
      var id = chapters().doc().id;
      return run(M.planCreateChapter(state.project.id, current, id, input)).then(function () {
        return id;
      });
    },

    updateChapter: function (current, ch, changes) {
      return run(M.planUpdateChapter(state.project.id, current, ch, changes));
    },

    // `to`: { act?, position?, direction? } (./manuscripts.js planMoveChapter).
    moveChapter: function (current, id, to) {
      return run(M.planMoveChapter(state.project.id, current, id, to));
    },

    retireChapter: function (current, ch) {
      return run(M.planRetireChapter(state.project.id, current, ch));
    },

    restoreChapter: function (current, ch) {
      return run(M.planRestoreChapter(state.project.id, current, ch));
    },

    // Deletes a retired chapter for good, with its versions.
    deleteChapter: function (ch) {
      var of = Muse.versions.ofPath(state.project.id, 'chapters', ch.id);
      return project()
        .collection('versions')
        .where('of', '==', of)
        .get()
        .then(function (versions) {
          return bookmarks()
            .where('chapter', '==', ch.id)
            .get()
            .then(function (marks) {
              var plan = M.planDeleteChapter(
                state.project.id,
                ch,
                versions.docs.map(function (doc) {
                  return doc.id;
                })
              );
              if (!plan.error) {
                marks.docs.forEach(function (doc) {
                  plan.value.push(B.planRemove(state.project.id, doc.id).value[0]);
                });
              }
              return run(plan);
            });
        });
    },

    // ── Words a day (M-503) ───────────────────────

    // Today's words and the manuscripts' total: { key, start, words, total },
    // `start` the day's, or the total now when nothing was written today.
    today: function () {
      return all().then(function (list) {
        var key = D.dayKey(Date.now(), zone());
        var total = totalWords(list);
        return dayDoc(key).then(function (day) {
          var start = day ? day.start : total;
          return { key: key, start: start, words: Math.max(0, total - start), total: total };
        });
      });
    },

    // The last `n` days (30), oldest first: [{ key, words }], today last.
    days: function (n) {
      return days()
        .get()
        .then(function (snap) {
          var list = snap.docs.map(function (doc) {
            return D.read(doc.id, doc.data());
          });
          return D.recent(list, D.dayKey(Date.now(), zone()), n);
        });
    },

    totalWords: totalWords,

    // ── Bookmarks (M-503) ─────────────────────────

    // A manuscript's bookmarks (or all of a project's), by chapter number and
    // line, each with the chapter's title and number; only those in live
    // chapters of manuscripts still there.
    bookmarks: function (manuscriptId) {
      return Promise.all([
        manuscriptId
          ? bookmarks().where('manuscript', '==', manuscriptId).get()
          : bookmarks().get(),
        all(),
      ]).then(function (got) {
        var byId = {};
        got[1].forEach(function (m) {
          byId[m.id] = m;
        });
        var out = [];
        got[0].docs.forEach(function (doc) {
          var b = B.read(doc.id, doc.data());
          var m = byId[b.manuscript];
          var at = m ? M.neighbours(m, b.chapter) : null;
          if (!at) return;
          out.push({
            id: b.id,
            manuscript: b.manuscript,
            manuscriptTitle: m.title,
            chapter: b.chapter,
            chapterTitle: (m.contents[b.chapter] && m.contents[b.chapter].title) || '',
            number: at.number,
            line: b.line,
            name: b.name,
            text: b.text,
          });
        });
        return out.sort(function (a, b) {
          return (
            a.manuscriptTitle.localeCompare(b.manuscriptTitle) ||
            a.number - b.number ||
            a.line - b.line
          );
        });
      });
    },

    // A bookmark at `line` of a chapter whose text is `text`; gives its id.
    // A line of a chapter that has one already is moved, not doubled.
    setBookmark: function (current, ch, line, text, name) {
      return bookmarks()
        .get()
        .then(function (snap) {
          var id = bookmarks().doc().id;
          var lines = M.linesOf(text);
          var at = Math.min(Math.max(1, line), lines.length);
          return run(
            B.planSet(
              state.project.id,
              id,
              current.id,
              ch.id,
              at,
              lines[at - 1],
              name || ch.title + ' · line ' + at,
              snap.size
            )
          ).then(function () {
            return id;
          });
        });
    },

    renameBookmark: function (id, name) {
      return run(B.planRename(state.project.id, id, name));
    },

    removeBookmark: function (id) {
      return run(B.planRemove(state.project.id, id));
    },

    // Where a bookmark is in its chapter's text now (./bookmarks.js locate).
    locate: function (bookmark) {
      return chapter(bookmark.chapter).then(function (ch) {
        return ch ? B.locate(ch.text, bookmark) : { line: bookmark.line, found: false };
      });
    },

    // ── Where you left off (M-503; MS3): on this device, per manuscript ──
    leftOff: function (manuscriptId) {
      try {
        var kept = JSON.parse(
          window.localStorage.getItem('muse.left.' + state.project.id + '.' + manuscriptId) ||
            'null'
        );
        if (kept && typeof kept.chapter === 'string' && kept.line >= 1) {
          return { chapter: kept.chapter, line: Math.floor(kept.line) };
        }
      } catch {
        // No storage: nowhere kept.
      }
      return null;
    },

    keepPlace: function (manuscriptId, chapterId, line) {
      try {
        window.localStorage.setItem(
          'muse.left.' + state.project.id + '.' + manuscriptId,
          JSON.stringify({ chapter: chapterId, line: Math.max(1, Math.floor(line) || 1) })
        );
      } catch {
        // Not kept: the page works without it.
      }
    },

    // The live chapters whose text links to `id` (ME1): [{ id, type:
    // 'chapter', name, manuscript: { id, title }, number }], by manuscript
    // and number, and whether there may be more.
    mentioning: function (id) {
      return chapters()
        .where('mentions', 'array-contains', id)
        .limit(MENTIONS_READ)
        .get()
        .then(function (snap) {
          var live = snap.docs.filter(function (doc) {
            return doc.data().retired !== true;
          });
          if (!live.length) return { chapters: [], more: false };
          return all().then(function (list) {
            var byId = {};
            list.forEach(function (m) {
              byId[m.id] = m;
            });
            var found = live
              .map(function (doc) {
                var data = doc.data();
                var m = byId[data.manuscript];
                var at = m ? M.neighbours(m, doc.id) : null;
                return {
                  id: doc.id,
                  type: 'chapter',
                  name: data.title || '',
                  manuscript: m ? { id: m.id, title: m.title } : null,
                  number: at ? at.number : null,
                };
              })
              .filter(function (c) {
                return c.manuscript && c.number;
              })
              .sort(function (a, b) {
                return a.manuscript.title.localeCompare(b.manuscript.title) || a.number - b.number;
              });
            return { chapters: found, more: snap.docs.length >= MENTIONS_READ };
          });
        });
    },

    // A chapter's page, open at a line or at the first that links `at`.
    hash: function (manuscriptId, chapterId, at) {
      return (
        '#/p/' +
        encodeURIComponent(state.project.id) +
        '/ms/' +
        encodeURIComponent(manuscriptId) +
        (chapterId
          ? '/' + encodeURIComponent(chapterId) + (at ? '/' + encodeURIComponent(at) : '')
          : '')
      );
    },
  };
})();
