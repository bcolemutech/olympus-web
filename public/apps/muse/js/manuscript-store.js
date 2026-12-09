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

  function run(plan) {
    if (plan.error) return Promise.reject(new Error(plan.error));
    return Muse.elements.commit(plan.value).then(function () {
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
        .then(function (snap) {
          return run(
            M.planDeleteChapter(
              state.project.id,
              ch,
              snap.docs.map(function (doc) {
                return doc.id;
              })
            )
          );
        });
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
