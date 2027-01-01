(function () {
  'use strict';

  // The Muse's start and its routes (M-101 / #889; M-102 / #890):
  //   #/                  the home page: your projects
  //   #/p/<id>            a project's home
  //   #/p/<id>/settings   its settings (M-602)
  //   #/p/<id>/t/<type>   a list of one type's elements
  //   #/p/<id>/e/<el>     an element's page
  //   #/p/<id>/e/<el>/m/<schematic>[/<point>]  its page, open at a schematic (M-202)
  //   #/p/<id>/c/<class>  a class's page (M-201)
  //   #/p/<id>/s/<words>  every element whose text holds the words (M-106)
  //   #/p/<id>/calendar   the project's calendar (M-301)
  //   #/p/<id>/timeline[/<element|->[/<pick>]]  its timeline (M-303)
  //   #/p/<id>/manuscripts  its manuscripts (M-501)
  //   #/p/<id>/ms/<m>       a manuscript's contents (M-501)
  //   #/p/<id>/ms/<m>/<c>[/<line|element>]  a chapter, open at a line (M-501)
  //   #/p/<id>/read/<m>[/<c>[/<line>[.<char>]]]  the reader (M-702)
  // and, inside a project, the search box in the header (M-103). Every page
  // opens read-only, with one Edit in its header (./editing.js, M-601).

  var Muse = window.Muse;
  var state = Muse.state;
  var VIEWS = [
    'home',
    'project',
    'settings',
    'type',
    'element',
    'class',
    'text',
    'calendar',
    'timeline',
    'manuscripts',
    'manuscript',
    'chapter',
    'reader',
    'missing',
  ];

  // Shows one view, then tells the page's editing (M-601) which page it is:
  // a new page opens read-only, the same one drawn again stays as it was.
  function view(name, hash) {
    VIEWS.forEach(function (v) {
      Muse.show(Muse.$('muse-' + v), v === name);
    });
    if (name !== 'reader') Muse.reader.leave();
    window.scrollTo(0, 0);
    Muse.editing.shown(name, hash);
  }

  // Routes run one after another, so one finishing late never draws over
  // (or swaps the open project or element under) the one after it.
  var routing = Promise.resolve();

  function route() {
    routing = routing.then(go, go);
    return routing;
  }

  function go() {
    var hash = window.location.hash || '#/';
    // A new page's long sections start folded on a phone (M-603).
    Muse.fold.reset();
    var cal = /^#\/p\/([^/]+)\/calendar\/?$/.exec(hash);
    if (cal) {
      return Muse.calendarPage.show(decodeURIComponent(cal[1])).then(function (ok) {
        view(ok ? 'calendar' : 'missing', hash);
        Muse.search.sync(!!ok);
      });
    }
    var tl = /^#\/p\/([^/]+)\/timeline(?:\/([^/]+)(?:\/([^/]+))?)?\/?$/.exec(hash);
    if (tl) {
      var pick = tl[3] && decodeURIComponent(tl[3]);
      return Muse.timelinePage
        .show(decodeURIComponent(tl[1]), tl[2] && decodeURIComponent(tl[2]))
        .then(function (ok) {
          view(ok ? 'timeline' : 'missing', hash);
          Muse.search.sync(!!ok);
          if (ok) Muse.timelinePage.opened(pick);
        });
    }
    var ml = /^#\/p\/([^/]+)\/manuscripts\/?$/.exec(hash);
    if (ml) {
      return Muse.manuscriptsPage.showList(decodeURIComponent(ml[1])).then(function (ok) {
        view(ok ? 'manuscripts' : 'missing', hash);
        Muse.search.sync(!!ok);
      });
    }
    var ms = /^#\/p\/([^/]+)\/ms\/([^/]+)(?:\/([^/]+)(?:\/([^/]+))?)?\/?$/.exec(hash);
    if (ms) {
      var pid = decodeURIComponent(ms[1]);
      var mid = decodeURIComponent(ms[2]);
      if (!ms[3]) {
        return Muse.manuscriptsPage.show(pid, mid).then(function (ok) {
          view(ok ? 'manuscript' : 'missing', hash);
          Muse.search.sync(!!ok);
        });
      }
      return Muse.chapterPage.show(pid, mid, decodeURIComponent(ms[3]), ms[4]).then(function (ok) {
        view(ok ? 'chapter' : 'missing', hash);
        Muse.search.sync(!!ok);
        if (ok) Muse.chapterPage.opened(ms[4] && decodeURIComponent(ms[4]));
      });
    }
    var rd = /^#\/p\/([^/]+)\/read\/([^/]+)(?:\/([^/]+)(?:\/(\d+(?:\.\d+)?))?)?\/?$/.exec(hash);
    if (rd) {
      return Muse.reader
        .show(decodeURIComponent(rd[1]), decodeURIComponent(rd[2]))
        .then(function (ok) {
          view(ok ? 'reader' : 'missing', hash);
          Muse.search.sync(!!ok);
          if (ok) Muse.reader.opened(rd[3] && decodeURIComponent(rd[3]), rd[4]);
        });
    }
    var set = /^#\/p\/([^/]+)\/settings\/?$/.exec(hash);
    if (set) {
      return Muse.settingsPage.show(decodeURIComponent(set[1])).then(function (ok) {
        view(ok ? 'settings' : 'missing', hash);
        Muse.search.sync(!!ok);
      });
    }
    var m = /^#\/p\/([^/]+)(?:\/(t|e|c|s)\/([^/]+)(?:\/m\/([^/]+)(?:\/([^/]+))?)?)?\/?$/.exec(hash);
    if (m) {
      var id = decodeURIComponent(m[1]);
      var shown =
        m[2] === 't'
          ? Muse.typeList.show(id, decodeURIComponent(m[3])).then(function (ok) {
              return ok && 'type';
            })
          : m[2] === 'e'
            ? Muse.element
                .show(id, decodeURIComponent(m[3]), {
                  schematic: m[4] && decodeURIComponent(m[4]),
                  point: m[5] && decodeURIComponent(m[5]),
                })
                .then(function (ok) {
                  return ok && 'element';
                })
            : m[2] === 'c'
              ? Muse.classPage.show(id, decodeURIComponent(m[3])).then(function (ok) {
                  return ok && 'class';
                })
              : m[2] === 's'
                ? Muse.textSearch.show(id, decodeURIComponent(m[3])).then(function (ok) {
                    return ok && 'text';
                  })
                : Muse.project.show(id).then(function (ok) {
                    return ok && 'project';
                  });
      return shown.then(function (name) {
        view(name || 'missing', hash);
        Muse.search.sync(!!name);
      });
    }
    document.title = 'The Muse — Olympus';
    view('home', hash);
    Muse.search.sync(false);
    return Muse.home.show();
  }

  Muse.app = {
    route: route,

    init: function (user) {
      state.db = firebase.firestore();
      state.uid = user.uid;

      // The muse claim opens the app (MU1). The rules enforce it; the page
      // explains it.
      return user.getIdTokenResult().then(function (token) {
        var apps = Array.isArray(token.claims.apps) ? token.claims.apps : [];
        if (apps.indexOf('muse') === -1) {
          Muse.show(Muse.$('muse-denied'), true);
          return;
        }
        // First, so leaving a page with something unsaved can stop the
        // other files hearing of it.
        Muse.editing.init();
        Muse.home.init();
        Muse.project.init();
        Muse.settingsPage.init();
        Muse.fieldEditor.init();
        Muse.lanes.init();
        Muse.fold.init();
        Muse.typeList.init();
        Muse.gallery.init();
        Muse.schematicPage.init();
        Muse.element.init();
        Muse.classifications.init();
        Muse.classPage.init();
        Muse.manuscriptsPage.init();
        Muse.chapterPage.init();
        Muse.reader.init();
        Muse.relationships.init();
        Muse.search.init();
        Muse.textSearch.init();
        Muse.calendarPage.init();
        Muse.timelinePage.init();
        Muse.print.init();
        document.addEventListener('click', function (event) {
          // An element link in a text (muse:el/<id>) opens its page, and a
          // class link (muse:cl/<id>, M-201) the class's.
          var a = event.target.closest && event.target.closest('a.muse-el-link');
          if (a) {
            event.preventDefault();
            var id = a.dataset.cl || a.dataset.el;
            if (state.project && id) {
              Muse.go(
                '#/p/' +
                  encodeURIComponent(state.project.id) +
                  (a.dataset.cl ? '/c/' : '/e/') +
                  encodeURIComponent(id)
              );
            }
          }
        });
        window.addEventListener('hashchange', route);
        return route();
      });
    },
  };
})();
