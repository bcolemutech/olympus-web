(function () {
  'use strict';

  // A row for an element in a list, made for reading (planning/the-muse.md
  // §3 QM6; M-603 / #974): its primary photo as a small picture (or its first
  // letter), its name and aliases, and the first line of its bio, all from
  // the index, with no read per element. A type's list (./type-list.js) and a
  // class's page (./class-page.js) draw their elements with it.

  var Muse = window.Muse;
  var state = Muse.state;
  var C = Muse.classes;

  // The element's primary photo from the index (M-104), or its first letter.
  function thumb(entry) {
    var box = Muse.el('span', 'muse-el-thumb');
    box.appendChild(Muse.el('span', 'muse-el-thumb-letter', entry.name.charAt(0)));
    if (entry.primary) {
      Muse.photos.info(entry.primary).then(function (picture) {
        if (!picture) return;
        var img = Muse.el('img', 'muse-el-thumb-img');
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        Muse.photos.thumb(img, picture);
        box.appendChild(img);
      });
    }
    return box;
  }

  Muse.rows = {
    thumb: thumb,

    // A link to the element's page. `opts.note` is the words after its name
    // (its aliases when left out); `opts.classes` adds its classes' paths.
    element: function (id, opts) {
      opts = opts || {};
      var entry = state.index.entries[id];
      var a = Muse.el('a', 'muse-el-row muse-el-row-rich');
      a.href = '#/p/' + encodeURIComponent(state.project.id) + '/e/' + encodeURIComponent(id);
      a.dataset.id = id;
      a.appendChild(thumb(entry));
      var text = Muse.el('span', 'muse-el-row-text');
      var head = Muse.el('span', 'muse-el-row-head');
      head.appendChild(Muse.el('span', 'muse-el-row-name', entry.name));
      var note = opts.note !== undefined ? opts.note : entry.aliases.join(' · ');
      if (note) head.appendChild(Muse.el('span', 'muse-el-row-aliases', note));
      text.appendChild(head);
      if (entry.first) text.appendChild(Muse.el('span', 'muse-el-row-first', entry.first));
      if (opts.classes) {
        var held = (entry.classes || []).filter(function (cid) {
          return state.tree.classes[cid];
        });
        if (held.length) {
          text.appendChild(
            Muse.el(
              'span',
              'muse-el-row-classes',
              held
                .map(function (cid) {
                  return C.pathText(state.tree, cid, true);
                })
                .join(' · ')
            )
          );
        }
      }
      a.appendChild(text);
      return a;
    },
  };
})();
