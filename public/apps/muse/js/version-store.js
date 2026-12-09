(function () {
  'use strict';

  // Versions on the page (planning/the-muse.md §3 VR1–VR4; M-105 / #893,
  // M-401 / #992): keeping one (the thing as it is stored now, not as a form
  // shows it, with ./versions.js's plan done as one batch, so the oldest past
  // the last 50 goes in the same write), listing a thing's versions, what
  // changed since one, and reverting to one (./revert.js's plan: the present
  // kept first, then the thing as kept, in one batch).
  //
  // A target is { projectId, collection, id }: `collection` is 'elements',
  // 'classes', 'schematics', 'manuscripts' or 'chapters' (M-501) with the
  // thing's `id`, or none for the project.

  var Muse = window.Muse;
  var state = Muse.state;

  function thingRef(projectId, collection, id) {
    var project = Muse.elements.projectRef(projectId);
    return collection ? project.collection(collection).doc(id) : project;
  }

  function versionsOf(projectId, of) {
    return Muse.elements.projectRef(projectId).collection('versions').where('of', '==', of).get();
  }

  function millis(at) {
    if (!at) return 0;
    if (typeof at.toMillis === 'function') return at.toMillis();
    return typeof at === 'number' ? at : 0;
  }

  // `collection` is 'elements' with the element's `id`, or none for the
  // project itself. Gives { id, dropped }.
  function save(projectId, collection, id, name) {
    var thing = thingRef(projectId, collection, id);
    var of = Muse.versions.ofPath(projectId, collection, id);
    var versions = Muse.elements.projectRef(projectId).collection('versions');
    return Promise.all([thing.get(), versionsOf(projectId, of)]).then(function (got) {
      if (!got[0].exists) throw new Error('It is no longer there.');
      var plan = Muse.versions.planSave({
        projectId: projectId,
        id: versions.doc().id,
        of: of,
        data: got[0].data(),
        existing: got[1].docs.map(function (doc) {
          return { id: doc.id, at: doc.data().at };
        }),
        by: 'page',
        name: name,
      });
      if (plan.error) throw new Error(plan.error);
      return Muse.elements.commit(plan.writes).then(function () {
        return { id: plan.id, dropped: plan.dropped };
      });
    });
  }

  // A thing's versions, the newest first: [{ id, of, snapshot, name, by, at }].
  function list(target) {
    var of = Muse.versions.ofPath(target.projectId, target.collection, target.id);
    return versionsOf(target.projectId, of).then(function (snap) {
      return snap.docs
        .map(function (doc) {
          return Object.assign({ id: doc.id }, doc.data());
        })
        .sort(function (a, b) {
          return millis(b.at) - millis(a.at);
        });
    });
  }

  // The thing as stored now, with its id (null when it's gone).
  function current(target) {
    return thingRef(target.projectId, target.collection, target.id)
      .get()
      .then(function (doc) {
        return doc.exists ? Object.assign({}, doc.data(), { id: doc.id }) : null;
      });
  }

  // What comparing and reverting need of the project as the page holds it.
  function contextFor(now) {
    var entries = (state.index && state.index.entries) || {};
    var context = now && now.type ? Muse.elements.contextFor(now.type) : {};
    return Object.assign(
      {
        calendar: Muse.calendar.of(state.project),
        lanes: (state.project && state.project.lanes) || [],
        tree: state.tree,
        elementType: Muse.elements.typeOf,
        elementName: function (id) {
          return entries[id] ? entries[id].name : null;
        },
        className: function (id) {
          return state.tree && state.tree.classes[id]
            ? Muse.classes.pathText(state.tree, id) || state.tree.classes[id].name
            : null;
        },
      },
      context
    );
  }

  // contextFor, with a chapter's manuscript as it is now (M-501), which its
  // revert writes its contents line into.
  function contextNow(now) {
    var context = contextFor(now);
    if (!now || typeof now.manuscript !== 'string' || !now.manuscript) {
      return Promise.resolve(context);
    }
    return Muse.manuscriptStore.get(now.manuscript).then(function (m) {
      return Object.assign(context, { manuscript: m });
    });
  }

  // What changed since `version`: { now, changes } (./revert.js compare).
  function compare(target, version) {
    return current(target).then(function (now) {
      if (!now) throw new Error('It is no longer there.');
      var thing = Muse.revert.thingOf(version.of);
      return {
        now: now,
        changes: Muse.revert.compare(thing.kind, version.snapshot, now, contextFor(now)),
      };
    });
  }

  // The studio images a version names that are still there, as a test.
  function photosStillThere(snapshot) {
    var ids = []
      .concat(Array.isArray(snapshot.images) ? snapshot.images : [])
      .concat(snapshot.cover ? [snapshot.cover] : [])
      .concat(snapshot.image ? [snapshot.image] : []);
    return Promise.all(
      ids.map(function (id) {
        return Muse.photos.info(id).then(function (found) {
          return found ? id : null;
        });
      })
    ).then(function (found) {
      var there = {};
      found.forEach(function (id) {
        if (id) there[id] = true;
      });
      return function (id) {
        return !!there[id];
      };
    });
  }

  // Reverts the target to `version` (VR4). Gives { left, dropped }: what was
  // left out, and the versions deleted past the last 50.
  function revert(target, version) {
    var of = Muse.versions.ofPath(target.projectId, target.collection, target.id);
    var keepId = Muse.elements.projectRef(target.projectId).collection('versions').doc().id;
    return Promise.all([current(target), versionsOf(target.projectId, of)])
      .then(function (got) {
        var now = got[0];
        if (!now) throw new Error('It is no longer there.');
        return Promise.all([photosStillThere(version.snapshot || {}), contextNow(now)]).then(
          function (found) {
            var context = Object.assign(found[1], { photoExists: found[0] });
            var plan = Muse.revert.planRevert({
              projectId: target.projectId,
              version: version,
              current: now,
              keepId: keepId,
              existing: got[1].docs.map(function (doc) {
                return { id: doc.id, at: doc.data().at };
              }),
              by: 'page',
              context: context,
            });
            if (plan.error) throw new Error(plan.error);
            return Muse.elements.commit(plan.writes).then(function () {
              return plan;
            });
          }
        );
      })
      .then(function (plan) {
        if (!plan.followUp) return plan;
        // The project as kept: read again, then its events in lanes it no
        // longer has left in none, and timelines brought up to its fields.
        return Muse.project
          .load(target.projectId)
          .then(function () {
            return plan.followUp.removedLanes.length
              ? Muse.lanes.clear(plan.followUp.removedLanes)
              : 0;
          })
          .then(function (cleared) {
            if (cleared) {
              plan.left.push(
                (cleared === 1 ? 'An event' : cleared + ' events and epochs') +
                  ' in a lane it didn’t have then ' +
                  (cleared === 1 ? 'is' : 'are') +
                  ' now in none.'
              );
            }
            return plan.followUp.fieldTypes.reduce(function (chain, type) {
              return chain.then(function () {
                return Muse.elements.refreshTimelines(target.projectId, type);
              });
            }, Promise.resolve());
          })
          .then(function () {
            return plan;
          });
      })
      .then(function (plan) {
        return { left: plan.left, dropped: plan.dropped };
      });
  }

  Muse.versionStore = {
    save: save,
    list: list,
    compare: compare,
    revert: revert,
  };
})();
