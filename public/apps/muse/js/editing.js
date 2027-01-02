(function () {
  'use strict';

  // One Edit for a page (planning/the-muse.md §3 QM9–QM14; M-601 / #972).
  // Every page of the Muse opens read-only. The Edit button in its header
  // (any `.muse-edit-toggle`) turns its editing on: `muse-editing` goes on
  // <main>, and every change control keys on it, so a control added later
  // needs no toggle of its own:
  //   .muse-edit-only   shown only while editing (muse.css)
  //   .muse-read-only   shown only while reading
  // A page's file is told when editing turns on or off, and after its page is
  // drawn again, by `Muse.editing.when(view, fn)`, to open or close its forms
  // in place. Done turns it off.
  //
  // Each part still saves on its own (QM11). A part is unsaved when:
  //   - a form (or a `[data-muse-part]`) shown in the page has been typed in
  //     since it was opened or saved: an input or change event in it marks
  //     it, and it is unmarked when it is hidden or `clean(node)` is called
  //     (after a save that leaves it open); or
  //   - a page's own check says so (`unsaved(view, fn)`), for the drafts
  //     with a Save of their own: lanes, custom fields and the calendar.
  // Done, or leaving the page, then asks first. Editing belongs to its page
  // (QM10): any other page opens read-only. A page is its route, less what
  // only moves about in it (an element's schematic and point, the
  // timeline's narrowing, the line a chapter is open at).

  var Muse = window.Muse;
  var on = false;
  var page = null; // the page editing belongs to
  var view = null; // the view shown
  var hooks = {}; // view → [fn(on)]
  var checks = {}; // view → [fn() → unsaved?]
  var marked = []; // parts typed in since they were opened or saved
  var startNext = false; // the next page drawn opens for editing
  var ASK = 'You have changes that aren’t saved. Leave them unsaved?';

  function main() {
    return Muse.$('app-main');
  }

  // The page a hash is: an element's page whatever schematic is open, and
  // the timeline whatever it is narrowed to.
  function pageOf(hash) {
    var h = (hash || '').replace(/\/+$/, '') || '#';
    var el = /^(#\/p\/[^/]+\/e\/[^/]+)/.exec(h);
    if (el) return el[1];
    var tl = /^(#\/p\/[^/]+\/timeline)/.exec(h);
    if (tl) return tl[1];
    // A chapter whatever line it is open at (M-501).
    var ch = /^(#\/p\/[^/]+\/ms\/[^/]+\/[^/]+)(?:\/[^/]+)?$/.exec(h);
    if (ch) return ch[1];
    // The reader, whatever page it is at (M-702).
    var rd = /^(#\/p\/[^/]+\/read\/[^/]+)/.exec(h);
    if (rd) return rd[1];
    return h === '#' ? '#/' : h;
  }

  function shown(node) {
    return node.isConnected && node.getClientRects().length > 0;
  }

  function unmark(node) {
    marked = marked.filter(function (part) {
      return part !== node && !(node && node.contains(part));
    });
  }

  // Parts no longer shown are no longer unsaved: closing a form drops it.
  function sweep() {
    marked = marked.filter(shown);
  }

  function paint() {
    var m = main();
    if (m) m.classList.toggle('muse-editing', on);
    document.querySelectorAll('.muse-edit-toggle').forEach(function (b) {
      b.textContent = on ? 'Done' : 'Edit';
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', on ? 'Done editing this page' : 'Edit this page');
    });
  }

  function run() {
    (hooks[view] || []).forEach(function (fn) {
      fn(on);
    });
  }

  function unsaved() {
    sweep();
    if (marked.length) return true;
    return (checks[view] || []).some(function (fn) {
      return !!fn();
    });
  }

  // Turns editing on or off, asking first when turning off would drop
  // something unsaved (unless `force`). Gives whether it is now as asked.
  function set(next, force) {
    next = !!next;
    if (next === on) return true;
    if (!next && !force && unsaved() && !window.confirm(ASK)) return false;
    on = next;
    if (!on) marked = [];
    paint();
    run();
    return true;
  }

  function onInput(event) {
    var t = event.target;
    if (!t || !t.closest) return;
    if (t.type === 'search' || t.closest('[data-muse-quiet], [role="search"]')) return;
    var part = t.closest('form, [data-muse-part]');
    if (part && main().contains(part) && marked.indexOf(part) === -1) marked.push(part);
  }

  Muse.editing = {
    pageOf: pageOf,

    // The page editing belongs to (as `pageOf` gives it): once it is the
    // address's, the router has drawn it.
    current: function () {
      return page;
    },

    // Whether the page shown is being edited.
    on: function () {
      return on;
    },

    // `fn(on)` runs when editing turns on or off on `viewName`, and after
    // that view is drawn again.
    when: function (viewName, fn) {
      (hooks[viewName] = hooks[viewName] || []).push(fn);
    },

    // `fn()` says whether a part of `viewName` is unsaved.
    unsaved: function (viewName, fn) {
      (checks[viewName] = checks[viewName] || []).push(fn);
    },

    // Whether anything on the page shown is unsaved.
    anyUnsaved: unsaved,

    // Marks a part as typed in, for a change no input or change event tells
    // (a class taken off with its ×).
    touch: function (node) {
      var part = node && node.closest && node.closest('form, [data-muse-part]');
      if (part && marked.indexOf(part) === -1) marked.push(part);
    },

    // A part was saved, or put back as it was: it is no longer unsaved.
    clean: function (node) {
      unmark(node);
    },

    set: set,

    // The next page drawn opens for editing (the timeline's "Edit it").
    startNext: function () {
      startNext = true;
    },

    // The router drew `viewName`, for `hash`: a new page opens read-only
    // (or for editing, when asked), and the view's files are told.
    shown: function (viewName, hash) {
      var key = pageOf(hash);
      if (key !== page) {
        page = key;
        on = startNext;
        marked = [];
      }
      startNext = false;
      view = viewName;
      paint();
      run();
    },

    init: function () {
      var m = main();
      m.addEventListener('input', onInput, true);
      m.addEventListener('change', onInput, true);
      if (window.MutationObserver) {
        new window.MutationObserver(function () {
          if (marked.length) sweep();
        }).observe(m, { attributes: true, attributeFilter: ['class'], subtree: true });
      }
      document.addEventListener('click', function (event) {
        var b = event.target.closest && event.target.closest('.muse-edit-toggle');
        if (b) set(!on);
      });
      // Leaving the page while a part is unsaved asks first; staying puts
      // the address back. Added before any other file's, so staying stops
      // them hearing of it.
      window.addEventListener('hashchange', function (event) {
        var next = pageOf(window.location.hash);
        if (!on || next === page) return;
        if (unsaved() && !window.confirm(ASK)) {
          event.stopImmediatePropagation();
          var back = String(event.oldURL || '');
          var at = back.indexOf('#');
          window.history.replaceState(null, '', at === -1 ? '#/' : back.slice(at));
          return;
        }
        on = false;
        marked = [];
        paint();
        run();
      });
      window.addEventListener('beforeunload', function (event) {
        if (on && unsaved()) {
          event.preventDefault();
          event.returnValue = '';
        }
      });
      paint();
    },
  };
})();
