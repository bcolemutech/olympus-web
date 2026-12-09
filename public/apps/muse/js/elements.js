(function () {
  'use strict';

  // Elements on the page (M-102 / #890): the index, read once per project
  // and kept in memory, and the plans from ./model.js done as Firestore
  // batches, so an element and its index line are always written together
  // (the rules refuse either alone).

  var Muse = window.Muse;
  var state = Muse.state;
  var model = Muse.model;

  function projectRef(projectId) {
    return state.db.collection('muse_projects').doc(projectId);
  }

  // A plan's sentinels as Firestore's. The server's time is told by its shape
  // (./versions.js isNow), as plans from ./versions.js carry their own.
  function toFirestore(value) {
    if (Muse.versions.isNow(value)) return firebase.firestore.FieldValue.serverTimestamp();
    // DELETE is told by its shape too, as ./manuscripts.js carries its own.
    if (value === model.DELETE || (value && value.__muse === 'delete')) {
      return firebase.firestore.FieldValue.delete();
    }
    if (Array.isArray(value)) return value.map(toFirestore);
    if (value && typeof value === 'object' && value.constructor === Object) {
      var out = {};
      Object.keys(value).forEach(function (key) {
        out[key] = toFirestore(value[key]);
      });
      return out;
    }
    return value;
  }

  function docAt(path) {
    var parts = path.split('/');
    var ref = state.db.collection(parts[0]).doc(parts[1]);
    for (var i = 2; i < parts.length; i += 2) ref = ref.collection(parts[i]).doc(parts[i + 1]);
    return ref;
  }

  // Does a plan in one batch; the index in memory follows once it's done.
  function commit(writes) {
    var batch = state.db.batch();
    writes.forEach(function (write) {
      var ref = docAt(write.path);
      var data = toFirestore(write.data);
      if (write.op === 'delete') batch.delete(ref);
      else if (write.op === 'set') batch.set(ref, data);
      else if (write.op === 'merge') batch.set(ref, data, { merge: true });
      else batch.update(ref, data);
    });
    return batch.commit().then(function () {
      if (state.index) model.applyToIndex(state.index, writes);
      // Classifications and classes (M-201) follow the same way.
      if (state.tree) Muse.classes.applyToTree(state.tree, writes);
      state.matcher = null;
    });
  }

  function fromDoc(doc) {
    var data = doc.data() || {};
    return {
      id: doc.id,
      type: data.type,
      name: data.name || '',
      aliases: Array.isArray(data.aliases) ? data.aliases : [],
      bio: data.bio || '',
      fields: data.fields && typeof data.fields === 'object' ? data.fields : {},
      images: Array.isArray(data.images) ? data.images : [],
      primary: data.primary === undefined ? null : data.primary,
      mentions: Array.isArray(data.mentions) ? data.mentions : [],
      classes: Array.isArray(data.classes) ? data.classes : [],
      appearance: data.appearance || '',
      residence: data.residence || null,
      when: data.when || null,
      significance: data.significance || 3,
      lane: data.lane || null,
      partOf: data.partOf || null,
      timeline: Array.isArray(data.timeline) ? data.timeline : [],
      first: typeof data.first === 'string' ? data.first : '',
      shard: data.shard,
      retired: data.retired === true,
      createdAt: data.createdAt || null,
      updatedAt: data.updatedAt || null,
    };
  }

  // A live element's type, or null: for links and their checks.
  function typeOf(id) {
    var entry = state.index && state.index.entries[id];
    return entry ? entry.type : null;
  }

  function nameOf(id) {
    var entry = state.index && state.index.entries[id];
    return entry ? entry.name : null;
  }

  // The epoch a live element is part of, from the index (M-302).
  function parentOf(id) {
    var entry = state.index && state.index.entries[id];
    var own = entry ? Muse.timeline.ownOf(entry.timeline) : null;
    return own ? own.partOf : null;
  }

  // What checking an element needs of the project besides its fields.
  function timelineContext() {
    return { lanes: (state.project && state.project.lanes) || [], parentOf: parentOf };
  }

  function defsFor(type) {
    var all = (state.project && state.project.fields) || {};
    return all[type] || [];
  }

  // Live elements of a type, from the index, sorted by name.
  function listOf(type) {
    var entries = (state.index && state.index.entries) || {};
    return Object.keys(entries)
      .filter(function (id) {
        return !type || entries[id].type === type;
      })
      .map(function (id) {
        return Object.assign({ id: id }, entries[id]);
      })
      .sort(function (a, b) {
        return (
          a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || (a.id < b.id ? -1 : 1)
        );
      });
  }

  function counts() {
    var out = {};
    listOf().forEach(function (entry) {
      out[entry.type] = (out[entry.type] || 0) + 1;
    });
    return out;
  }

  // The index's lines and the classes' (M-201), as one map: the names the
  // text links and the instant search finds.
  function withClasses() {
    return Object.assign(
      {},
      Muse.classes.entriesOf(state.tree),
      state.index ? state.index.entries : {}
    );
  }

  // The names the text can link to, rebuilt when the index changes (EL6),
  // classes' among them (D5).
  function matcher() {
    if (!state.matcher) {
      state.matcher = Muse.links.buildMatcher(withClasses(), {
        escape: Muse.markdown.escape,
      });
    }
    return state.matcher;
  }
  Muse.markdown.useMatcher(matcher);

  // Names and aliases matching `query`, best first (EL5); with `classes`,
  // classes by name too (M-201: the header's box and @-links).
  function search(query, options) {
    var entries =
      options && options.classes ? withClasses() : state.index ? state.index.entries : {};
    return Muse.links.search(entries, query, options);
  }

  // The live elements whose texts link to `id` (EL6), and the classes whose
  // descriptions do (M-201, D5; with type 'class'), by name. At most 100 of
  // each are read, which `more` says.
  var MENTIONS_READ = 100;
  function mentionedIn(projectId, id) {
    var read = function (collection) {
      return projectRef(projectId)
        .collection(collection)
        .where('mentions', 'array-contains', id)
        .limit(MENTIONS_READ)
        .get();
    };
    // And the live chapters (M-501, ME1), after them, by manuscript and number.
    var written = Muse.manuscriptStore
      ? Muse.manuscriptStore.mentioning(id).catch(function () {
          return { chapters: [], more: false };
        })
      : Promise.resolve({ chapters: [], more: false });
    return Promise.all([read('elements'), read('classes'), written]).then(function (got) {
      var found = got[0].docs
        .map(fromDoc)
        .filter(function (e) {
          return e.id !== id && !e.retired && state.index && state.index.entries[e.id];
        })
        .concat(
          got[1].docs
            .filter(function (doc) {
              return doc.id !== id;
            })
            .map(function (doc) {
              return { id: doc.id, type: 'class', name: doc.data().name || '' };
            })
        )
        .sort(function (a, b) {
          return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        });
      return {
        elements: found.concat(got[2].chapters),
        more:
          got[0].docs.length >= MENTIONS_READ || got[1].docs.length >= MENTIONS_READ || got[2].more,
      };
    });
  }

  Muse.elements = {
    commit: commit,
    matcher: matcher,
    search: search,
    mentionedIn: mentionedIn,
    projectRef: projectRef,
    typeOf: typeOf,

    // What checking an element of `type` needs of the project (./model.js
    // checkElement's context), for a revert (M-401, ./revert.js).
    contextFor: function (type) {
      return Object.assign(
        {
          defs: defsFor(type),
          elementType: typeOf,
          tree: state.tree,
          calendar: Muse.calendar.of(state.project),
        },
        timelineContext()
      );
    },
    parentOf: parentOf,
    nameOf: nameOf,
    defsFor: defsFor,
    listOf: listOf,
    counts: counts,

    // Reads a project's index into state.index.
    loadIndex: function (projectId) {
      return projectRef(projectId)
        .collection('index')
        .get()
        .then(function (snap) {
          state.index = model.readIndex(
            snap.docs.map(function (doc) {
              return { id: doc.id, data: doc.data() };
            })
          );
          state.indexOf = projectId;
          state.matcher = null;
          return state.index;
        });
    },

    // Every live element of a project, whole, in one read: for the print view
    // of the project (M-402). Retired ones are left out, as the index leaves
    // them out.
    all: function (projectId) {
      return projectRef(projectId)
        .collection('elements')
        .get()
        .then(function (snap) {
          return snap.docs.map(fromDoc).filter(function (e) {
            return !e.retired && e.type;
          });
        });
    },

    get: function (projectId, id) {
      return projectRef(projectId)
        .collection('elements')
        .doc(id)
        .get()
        .then(function (doc) {
          return doc.exists ? fromDoc(doc) : null;
        });
    },

    // Makes an element from `input` (name and the rest); gives its id.
    create: function (projectId, type, input) {
      var checked = model.checkElement(
        type,
        input,
        Object.assign(
          {
            defs: defsFor(type),
            elementType: typeOf,
            calendar: Muse.calendar.of(state.project),
          },
          timelineContext()
        )
      );
      if (checked.error) return Promise.reject(new Error(checked.error));
      var id = projectRef(projectId).collection('elements').doc().id;
      return commit(model.planCreate(projectId, id, type, checked.value, state.index)).then(
        function () {
          return id;
        }
      );
    },

    // Saves changes to an element (its name, aliases, bio, fields, classes
    // and, for a character, appearance and residence).
    update: function (projectId, current, input) {
      var checked = model.checkElement(
        current.type,
        input,
        Object.assign(
          {
            defs: defsFor(current.type),
            elementType: typeOf,
            current: current,
            tree: state.tree,
            calendar: Muse.calendar.of(state.project),
          },
          timelineContext()
        )
      );
      if (checked.error) return Promise.reject(new Error(checked.error));
      return commit(model.planUpdate(projectId, current, checked.value));
    },

    // Brings the timeline of every live element of `type` up to date with
    // the project's fields (D13), a few at a time; `progress(done, total)`
    // follows. Gives how many were changed.
    refreshTimelines: function (projectId, type, progress) {
      var defs = defsFor(type);
      var ids = Object.keys((state.index && state.index.entries) || {}).filter(function (id) {
        return state.index.entries[id].type === type;
      });
      var next = 0;
      var done = 0;
      var changed = 0;
      function one() {
        if (next >= ids.length) return Promise.resolve();
        var id = ids[next++];
        return Muse.elements
          .get(projectId, id)
          .then(function (el) {
            if (!el || el.retired) return;
            var items = Muse.timeline.itemsOf(el, defs);
            if (Muse.timeline.sameJson(items, el.timeline)) return;
            changed += 1;
            return commit(model.planUpdate(projectId, el, { timeline: items }));
          })
          .then(function () {
            done += 1;
            if (progress) progress(done, ids.length);
            return one();
          });
      }
      var pool = [];
      for (var i = 0; i < Math.min(4, ids.length); i++) pool.push(one());
      return Promise.all(pool).then(function () {
        return changed;
      });
    },

    // Saves an element's photo library: its studio image ids in order, and
    // which is primary (IM1). The index line follows when the primary moves.
    setPhotos: function (projectId, current, photos) {
      var checked = model.checkPhotos(photos);
      if (checked.error) return Promise.reject(new Error(checked.error));
      return commit(model.planUpdate(projectId, current, checked.value));
    },

    retire: function (projectId, current) {
      return commit(model.planRetire(projectId, current));
    },

    restore: function (projectId, current) {
      return commit(model.planRestore(projectId, current));
    },
  };
})();
