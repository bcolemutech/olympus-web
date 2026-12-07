(function () {
  'use strict';

  // The timeline's lanes, on the project's home (planning/the-muse.md §3 EV4;
  // M-302 / #923): rows the project names and orders (a kingdom, a character,
  // the war), each optionally linked to an element. Changes are a draft until
  // saved. A lane removed leaves its events and epochs in none: they are
  // saved again, one by one, once the lanes are.

  var Muse = window.Muse;
  var state = Muse.state;
  var T = Muse.timeline;

  var draft = []; // the lanes being edited: { id?, name, element }
  var dirty = false;

  function copy(list) {
    return (list || []).map(function (lane) {
      return { id: lane.id, name: lane.name, element: lane.element || null };
    });
  }

  function changed() {
    dirty = true;
    Muse.$('muse-l-save').disabled = false;
    Muse.$('muse-l-reset').disabled = false;
    Muse.say(Muse.$('muse-l-done'), '');
  }

  function button(text, label, onClick) {
    var b = Muse.el('button', 'muse-btn muse-btn-quiet muse-btn-small', text);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.addEventListener('click', onClick);
    return b;
  }

  // A select of the live elements, the stored one kept even when retired.
  function elementSelect(value, label) {
    var select = Muse.el('select', 'muse-input muse-select muse-l-element');
    select.setAttribute('aria-label', label);
    var none = Muse.el('option', '', '— No element —');
    none.value = '';
    select.appendChild(none);
    Muse.elements.listOf().forEach(function (entry) {
      var o = Muse.el('option', '', entry.name + ' (' + Muse.TYPE[entry.type].one + ')');
      o.value = entry.id;
      select.appendChild(o);
    });
    if (value && !Muse.elements.nameOf(value)) {
      var gone = Muse.el('option', '', 'A retired element');
      gone.value = value;
      select.appendChild(gone);
    }
    select.value = value || '';
    return select;
  }

  function draw() {
    var box = Muse.$('muse-l-list');
    box.textContent = '';
    draft.forEach(function (lane, i) {
      var row = Muse.el('div', 'muse-l-row');
      row.dataset.id = lane.id || '';
      var name = Muse.el('input', 'muse-input muse-l-name');
      name.value = lane.name;
      name.maxLength = T.LIMITS.laneName;
      name.setAttribute('aria-label', 'Lane name');
      name.addEventListener('input', function () {
        lane.name = name.value;
        changed();
      });
      row.appendChild(name);
      var select = elementSelect(lane.element, 'Element linked to ' + lane.name);
      select.addEventListener('change', function () {
        lane.element = select.value || null;
        changed();
      });
      row.appendChild(select);
      var up = button('↑', 'Move ' + lane.name + ' up', function () {
        draft.splice(i - 1, 0, draft.splice(i, 1)[0]);
        changed();
        draw();
      });
      up.disabled = i === 0;
      var down = button('↓', 'Move ' + lane.name + ' down', function () {
        draft.splice(i + 1, 0, draft.splice(i, 1)[0]);
        changed();
        draw();
      });
      down.disabled = i === draft.length - 1;
      row.appendChild(up);
      row.appendChild(down);
      row.appendChild(
        button('Remove', 'Remove ' + lane.name, function () {
          draft.splice(i, 1);
          changed();
          draw();
        })
      );
      box.appendChild(row);
    });
    Muse.show(Muse.$('muse-l-empty'), draft.length === 0);
  }

  function add() {
    var input = Muse.$('muse-l-new-name');
    var name = input.value.trim();
    if (!name) {
      Muse.say(Muse.$('muse-l-error'), 'A new lane needs a name.');
      return;
    }
    if (draft.length >= T.LIMITS.lanes) {
      Muse.say(Muse.$('muse-l-error'), 'At most ' + T.LIMITS.lanes + ' lanes.');
      return;
    }
    draft.push({ name: name, element: null });
    input.value = '';
    Muse.say(Muse.$('muse-l-error'), '');
    changed();
    draw();
    var names = Muse.$('muse-l-list').querySelectorAll('.muse-l-name');
    if (names.length) names[names.length - 1].focus();
  }

  // The events and epochs left in a lane that is gone are put in none.
  function clearLanes(removed) {
    var entries = (state.index && state.index.entries) || {};
    var ids = Object.keys(entries).filter(function (id) {
      var own = T.ownOf(entries[id].timeline);
      return own && removed.indexOf(own.lane) !== -1;
    });
    return ids
      .reduce(function (chain, id) {
        return chain.then(function () {
          return Muse.elements.get(state.project.id, id).then(function (el) {
            if (!el || el.retired) return;
            return Muse.elements.update(state.project.id, el, { lane: null });
          });
        });
      }, Promise.resolve())
      .then(function () {
        return ids.length;
      });
  }

  function save() {
    var p = state.project;
    var checked = T.checkLanes(draft, { elementType: Muse.elements.typeOf, kept: p.lanes });
    if (checked.error) {
      Muse.say(Muse.$('muse-l-error'), checked.error);
      return;
    }
    var saveButton = Muse.$('muse-l-save');
    saveButton.disabled = true;
    Muse.say(Muse.$('muse-l-error'), '');
    var kept = {};
    checked.value.forEach(function (lane) {
      kept[lane.id] = true;
    });
    var removed = (p.lanes || [])
      .map(function (lane) {
        return lane.id;
      })
      .filter(function (id) {
        return !kept[id];
      });
    Muse.projects
      .update(p.id, { lanes: checked.value })
      .then(function () {
        p.lanes = checked.value;
        draft = copy(checked.value);
        dirty = false;
        Muse.$('muse-l-reset').disabled = true;
        draw();
        Muse.say(Muse.$('muse-l-done'), 'Lanes saved.');
        return removed.length ? clearLanes(removed) : 0;
      })
      .then(function (cleared) {
        if (cleared) {
          Muse.say(
            Muse.$('muse-l-done'),
            'Lanes saved; ' +
              cleared +
              (cleared === 1 ? ' event is' : ' events are') +
              ' in no lane now.'
          );
        }
      })
      .catch(function (err) {
        saveButton.disabled = false;
        Muse.say(Muse.$('muse-l-error'), 'The lanes couldn’t be saved: ' + err.message);
      });
  }

  Muse.lanes = {
    // Leaves the events and epochs in lanes that are gone in none; gives
    // how many (a project reverted to a version, M-401).
    clear: clearLanes,
    init: function () {
      Muse.$('muse-l-add').addEventListener('click', add);
      Muse.$('muse-l-new-name').addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
          event.preventDefault();
          add();
        }
      });
      Muse.$('muse-l-save').addEventListener('click', save);
      Muse.$('muse-l-reset').addEventListener('click', Muse.lanes.show);
    },

    // Starts again from the project's saved lanes.
    show: function () {
      draft = copy(state.project && state.project.lanes);
      dirty = false;
      Muse.$('muse-l-save').disabled = true;
      Muse.$('muse-l-reset').disabled = true;
      Muse.say(Muse.$('muse-l-error'), '');
      Muse.say(Muse.$('muse-l-done'), '');
      draw();
    },

    dirty: function () {
      return dirty;
    },
  };
})();
