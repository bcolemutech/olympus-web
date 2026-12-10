(function () {
  'use strict';

  // "Mentioned in" on an element's page (planning/the-muse.md §3 EL6; M-103
  // / #891): the elements whose bio or appearance links to it with an @-link,
  // from their `mentions` (a query on the element, nothing to keep in step),
  // the classes, and the chapters whose text does (M-501, ME1). Hidden when
  // nothing links here.

  var Muse = window.Muse;
  var state = Muse.state;

  // A row for what links here: an element, a class (M-201) or a chapter
  // (M-501, ME1), which opens at the first line linking `target`.
  function row(e, target) {
    var a = Muse.el('a', 'muse-el-row');
    var base = '#/p/' + encodeURIComponent(state.project.id);
    a.href =
      e.type === 'chapter'
        ? Muse.manuscriptStore.hash(e.manuscript.id, e.id, target)
        : base + (e.type === 'class' ? '/c/' : '/e/') + encodeURIComponent(e.id);
    a.dataset.id = e.id;
    a.appendChild(Muse.el('span', 'muse-el-row-name', e.name));
    a.appendChild(
      Muse.el(
        'span',
        'muse-el-row-aliases',
        e.type === 'chapter'
          ? 'Chapter ' + e.number + ' of ' + e.manuscript.title
          : e.type === 'class'
            ? 'Class'
            : Muse.TYPE[e.type].one
      )
    );
    return a;
  }

  Muse.mentioned = {
    row: row,

    show: function () {
      var section = Muse.$('muse-e-mentions');
      var list = Muse.$('muse-m-list');
      list.textContent = '';
      Muse.show(section, false);
      Muse.show(Muse.$('muse-m-more'), false);
      var id = state.element.id;
      return Muse.elements
        .mentionedIn(state.project.id, id)
        .then(function (found) {
          if (state.element.id !== id) return;
          found.elements.forEach(function (e) {
            list.appendChild(row(e, id));
          });
          Muse.show(Muse.$('muse-m-more'), found.more);
          Muse.show(section, found.elements.length > 0);
        })
        .catch(function () {
          // Nothing to show is no worse than a broken page.
        });
    },
  };
})();
