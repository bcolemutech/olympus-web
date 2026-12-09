(function () {
  'use strict';

  // A list of bookmarks (planning/the-muse.md §3 MS3, "M-500 details"; M-503 /
  // #1006), for a manuscript's page and a chapter's: each a link that opens
  // its chapter at the line the bookmark's words are on now, with the chapter
  // and the line, and, while editing, Rename and Remove. A bookmark whose
  // line has moved says so; one whose words are gone is kept at its own line
  // and says that too.

  var Muse = window.Muse;
  var store = Muse.manuscriptStore;
  var B = Muse.bookmarks;

  // `items` as ./manuscript-store.js bookmarks gives them, each with where
  // its words are now (`at`: { line, found, moved }).
  function located(items) {
    var texts = {};
    return Promise.all(
      items.map(function (b) {
        if (!texts[b.chapter]) texts[b.chapter] = store.chapter(b.chapter);
        return texts[b.chapter].then(function (ch) {
          return Object.assign({}, b, {
            at: ch ? B.locate(ch.text, b) : { line: b.line, found: false, moved: false },
          });
        });
      })
    );
  }

  function note(b) {
    if (!b.at.found) return 'Its words are gone: kept at line ' + b.at.line + '.';
    if (b.at.moved) return 'Moved to line ' + b.at.line + '.';
    return '';
  }

  function renameForm(b, done, failed) {
    var form = Muse.el('form', 'muse-bm-rename');
    var input = Muse.el('input', 'muse-input');
    input.value = b.name;
    input.maxLength = B.LIMITS.name;
    input.setAttribute('aria-label', 'Name of ' + b.name);
    var save = Muse.el('button', 'muse-btn muse-btn-small', 'Save');
    save.type = 'submit';
    var cancel = Muse.el('button', 'muse-btn muse-btn-quiet muse-btn-small', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', done);
    form.appendChild(input);
    form.appendChild(save);
    form.appendChild(cancel);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      store
        .renameBookmark(b.id, input.value)
        .then(done)
        .catch(function (err) {
          failed(err);
        });
    });
    window.setTimeout(function () {
      input.focus();
    }, 0);
    return form;
  }

  // Draws `items` into `box`; `change()` is called after a rename or a removal
  // for the page to read and draw again; `error(err)` shows a failure.
  function draw(box, items, options) {
    options = options || {};
    box.textContent = '';
    items.forEach(function (b) {
      var row = Muse.el('div', 'muse-bm-row');
      row.dataset.id = b.id;
      var link = Muse.el('a', 'muse-bm-link', b.name);
      link.href = store.hash(b.manuscript, b.chapter, String(b.at.line));
      row.appendChild(link);
      var where =
        (options.manuscript ? b.manuscriptTitle + ' · ' : '') +
        'Ch. ' +
        b.number +
        ' · line ' +
        b.at.line;
      var said = note(b);
      row.appendChild(
        Muse.el('span', 'muse-hint muse-bm-where', where + (said ? ' · ' + said : ''))
      );
      var tools = Muse.el('span', 'muse-bm-tools muse-edit-only');
      var rename = Muse.el('button', 'muse-btn muse-btn-quiet muse-btn-small', 'Rename');
      rename.type = 'button';
      rename.setAttribute('aria-label', 'Rename ' + b.name);
      rename.addEventListener('click', function () {
        var form = renameForm(b, options.change || function () {}, options.error || function () {});
        row.textContent = '';
        row.appendChild(form);
      });
      var remove = Muse.el('button', 'muse-btn muse-btn-quiet muse-btn-small', 'Remove');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove ' + b.name);
      remove.addEventListener('click', function () {
        remove.disabled = true;
        store
          .removeBookmark(b.id)
          .then(options.change || function () {})
          .catch(function (err) {
            remove.disabled = false;
            if (options.error) options.error(err);
          });
      });
      tools.appendChild(rename);
      tools.appendChild(remove);
      row.appendChild(tools);
      box.appendChild(row);
    });
  }

  Muse.bookmarkList = { located: located, draw: draw };
})();
