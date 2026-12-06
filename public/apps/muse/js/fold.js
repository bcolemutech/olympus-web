(function () {
  'use strict';

  // Long sections fold on a phone (planning/the-muse.md §3 QM8; M-603 /
  // #974). A section marked `data-fold-items="<selector>"` counts what that
  // selector finds in it and shows the count in its heading, "Relationships ·
  // 5 ▸". At 600 px wide or less, while reading, a section with FOLD_AT items
  // or more starts folded and its heading unfolds it with a tap; on a wider
  // screen, while editing (every part's tools must be in reach), and over a
  // schematic's full screen it is open and its heading is only a heading.
  //
  // `wire(section)` makes a section foldable (the page's own sections are
  // wired as it starts; one made later, like a schematic's list of points, by
  // its file): the heading becomes a button and what follows it a body. After
  // that the section follows its own changes, with nothing to call.
  // `reset()` folds them all again as a new page opens.

  var Muse = window.Muse;
  var PHONE = '(max-width: 600px)';
  var FOLD_AT = 3;
  var query = window.matchMedia ? window.matchMedia(PHONE) : null;
  var sections = [];

  function foldable() {
    return (
      !!query &&
      query.matches &&
      !Muse.$('app-main').classList.contains('muse-editing') &&
      !document.documentElement.classList.contains('muse-sc-locked')
    );
  }

  function refresh(section) {
    var button = section.querySelector('.muse-fold-btn');
    var count = section.querySelectorAll(section.dataset.foldItems).length;
    section.querySelector('.muse-fold-count').textContent = count ? ' · ' + count : '';
    var can = foldable() && count >= FOLD_AT;
    var folded = can && section.dataset.open !== 'true';
    section.classList.toggle('muse-folded', folded);
    button.disabled = !can;
    if (can) button.setAttribute('aria-expanded', String(!folded));
    else button.removeAttribute('aria-expanded');
    section.querySelector('.muse-fold-mark').textContent = can ? (folded ? ' ▸' : ' ▾') : '';
  }

  function refreshAll() {
    // A section made but not yet put in the page is kept; one that was in the
    // page and has gone (a schematic drawn again) is dropped.
    sections = sections.filter(function (section) {
      if (section.isConnected) section.museFoldSeen = true;
      return section.isConnected || !section.museFoldSeen;
    });
    sections.forEach(refresh);
  }

  function wire(section) {
    if (section.dataset.foldWired) return;
    var heading = section.querySelector('.muse-heading');
    if (!heading) return;
    section.dataset.foldWired = 'true';
    section.classList.add('muse-fold');
    var button = Muse.el('button', 'muse-fold-btn');
    button.type = 'button';
    button.appendChild(Muse.el('span', 'muse-fold-title', heading.textContent.trim()));
    button.appendChild(Muse.el('span', 'muse-fold-count'));
    button.appendChild(Muse.el('span', 'muse-fold-mark'));
    heading.textContent = '';
    heading.appendChild(button);
    // What follows the heading (or the bar that holds it) is the body.
    var head = heading.parentNode === section ? heading : heading.parentNode;
    var body = Muse.el('div', 'muse-fold-body');
    body.id = (section.id || 'muse-fold-' + sections.length) + '-body';
    button.setAttribute('aria-controls', body.id);
    while (head.nextSibling) body.appendChild(head.nextSibling);
    head.parentNode.appendChild(body);
    button.addEventListener('click', function () {
      section.dataset.open = section.classList.contains('muse-folded') ? 'true' : 'false';
      refresh(section);
    });
    // Its own count follows what is drawn in it.
    var queued = false;
    new window.MutationObserver(function () {
      if (queued) return;
      queued = true;
      Promise.resolve().then(function () {
        queued = false;
        refresh(section);
      });
    }).observe(body, { childList: true, subtree: true });
    sections.push(section);
    refresh(section);
  }

  Muse.fold = {
    FOLD_AT: FOLD_AT,
    wire: wire,

    // Folds every section again, as a new page opens.
    reset: function () {
      sections.forEach(function (section) {
        delete section.dataset.open;
      });
      refreshAll();
    },

    init: function () {
      document.querySelectorAll('[data-fold-items]').forEach(wire);
      if (query) {
        if (query.addEventListener) query.addEventListener('change', refreshAll);
        else if (query.addListener) query.addListener(refreshAll);
      }
      // Editing, and a schematic's full screen, put a class on <main> or <html>.
      var watch = new window.MutationObserver(refreshAll);
      watch.observe(Muse.$('app-main'), { attributes: true, attributeFilter: ['class'] });
      watch.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    },
  };
})();
