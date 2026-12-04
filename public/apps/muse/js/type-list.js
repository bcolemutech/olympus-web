(function () {
  'use strict';

  // A list of one type's elements (M-102 / #890), from the index, sorted by
  // name, with each one's aliases; and New, which makes one by its name and
  // opens its page. When the type has classifications (M-201, CL5, CL9), a
  // filter keeps the elements in a class or beneath it, from the index alone
  // (D3), and each row shows its own classes. It is made for reading (M-603,
  // QM6): each row has a thumbnail, the name and the first line of the bio
  // (./rows.js), from the index; the class filter is behind a Filter button;
  // New shows only while editing (M-601).

  var Muse = window.Muse;
  var state = Muse.state;
  var C = Muse.classes;
  var type = null;
  var filter = ''; // a class id, or none

  function projectHash() {
    return '#/p/' + encodeURIComponent(state.project.id);
  }

  function draw() {
    var t = Muse.TYPE[type];
    var box = Muse.$('muse-t-list');
    box.textContent = '';
    var items = Muse.elements.listOf(type);
    if (filter && state.tree.classes[filter]) {
      var members = C.membersOf(state.tree, state.index.entries, filter);
      items = items.filter(function (entry) {
        return members.indexOf(entry.id) !== -1;
      });
    }
    items.forEach(function (entry) {
      box.appendChild(Muse.rows.element(entry.id, { classes: true }));
    });
    Muse.say(
      Muse.$('muse-t-empty'),
      items.length
        ? ''
        : filter
          ? 'No ' + t.name.toLowerCase() + ' in ' + C.pathText(state.tree, filter) + '.'
          : 'No ' + t.name.toLowerCase() + ' yet.'
    );
  }

  // The class filter: every class of the type's classifications, indented,
  // grouped by classification. Hidden when the type has none.
  function drawFilter() {
    var select = Muse.$('muse-t-filter');
    select.textContent = '';
    var all = Muse.el('option', '', 'All ' + Muse.TYPE[type].name.toLowerCase());
    all.value = '';
    select.appendChild(all);
    var mine = C.classificationsOf(state.tree, type);
    mine.forEach(function (cf) {
      var group = Muse.el('optgroup');
      group.label = cf.name;
      C.flatten(state.tree, cf.id).forEach(function (c) {
        var option = Muse.el('option', '', new Array(c.depth).join('— ') + c.name);
        option.value = c.id;
        group.appendChild(option);
      });
      if (group.children.length) select.appendChild(group);
    });
    if (filter && !state.tree.classes[filter]) filter = '';
    select.value = filter;
    Muse.show(Muse.$('muse-t-filter-bar'), mine.length > 0);
    // Its choice stays shown when one is made; with none, it is closed.
    openFilter(mine.length > 0 && !!filter);
  }

  // The Filter button's words say what is filtered, so a closed filter is
  // never a hidden one.
  function openFilter(open) {
    var button = Muse.$('muse-t-filter-open');
    Muse.show(Muse.$('muse-t-filter-wrap'), open);
    button.setAttribute('aria-expanded', String(open));
    button.textContent =
      filter && state.tree.classes[filter]
        ? 'Filter · ' + C.pathText(state.tree, filter, true)
        : 'Filter';
  }

  function openForm(open) {
    Muse.show(Muse.$('muse-t-new-form'), open);
    Muse.show(Muse.$('muse-t-new-open'), !open);
    Muse.say(Muse.$('muse-t-new-error'), '');
    if (open) Muse.$('muse-t-new-name').focus();
  }

  function submit(event) {
    event.preventDefault();
    var name = Muse.$('muse-t-new-name').value;
    var checked = Muse.model.checkNames(name, []);
    if (checked.error) {
      Muse.say(Muse.$('muse-t-new-error'), checked.error);
      return;
    }
    var button = Muse.$('muse-t-new-btn');
    button.disabled = true;
    Muse.elements
      .create(state.project.id, type, { name: name })
      .then(function (id) {
        Muse.$('muse-t-new-form').reset();
        openForm(false);
        Muse.go(projectHash() + '/e/' + encodeURIComponent(id));
      })
      .catch(function (err) {
        Muse.say(Muse.$('muse-t-new-error'), 'It couldn’t be made: ' + err.message);
      })
      .then(function () {
        button.disabled = false;
      });
  }

  Muse.typeList = {
    init: function () {
      Muse.$('muse-t-filter-open').addEventListener('click', function () {
        openFilter(Muse.$('muse-t-filter-wrap').classList.contains('hidden'));
      });
      Muse.$('muse-t-filter').addEventListener('change', function (event) {
        filter = event.target.value;
        openFilter(true);
        draw();
      });
      Muse.$('muse-t-new-open').addEventListener('click', function () {
        openForm(true);
      });
      Muse.$('muse-t-new-cancel').addEventListener('click', function () {
        Muse.$('muse-t-new-form').reset();
        openForm(false);
      });
      Muse.$('muse-t-new-form').addEventListener('submit', submit);
      // New shows while the page's Edit is on (M-601); Done closes its form.
      Muse.editing.when('type', function (on) {
        if (on) return;
        Muse.$('muse-t-new-form').reset();
        openForm(false);
      });
    },

    // Opens a project's list of a type; false when either isn't there.
    show: function (projectId, typeId) {
      if (!Muse.TYPE[typeId]) return Promise.resolve(false);
      // The filter is kept while you come back to the same list.
      if (type !== typeId) filter = '';
      type = typeId;
      Muse.say(Muse.$('muse-t-error'), '');
      return Muse.project.load(projectId).then(function (found) {
        if (!found) return false;
        var t = Muse.TYPE[type];
        Muse.$('muse-t-title').textContent = t.name;
        Muse.$('muse-t-new-open').textContent = 'New ' + t.one.toLowerCase();
        Muse.trail.set('muse-t-trail', [{ text: t.name }]);
        document.title = t.name + ' — ' + state.project.title;
        Muse.$('muse-t-new-form').reset();
        openForm(false);
        drawFilter();
        draw();
        return true;
      });
    },
  };
})();
