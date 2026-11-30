(function () {
  'use strict';

  // The events on an element's page (planning/the-muse.md §3 EV3, TV1; M-302
  // / #923), from the index's timelines alone (D13): an epoch's parts, in date
  // order, and every element's events and epochs, in date order: those
  // related to it, or in a lane linked to it. Each hidden when empty. Each
  // opens the timeline there (M-303): narrowed to what concerns this element,
  // with that event picked; and "On the timeline" opens it narrowed so.

  var Muse = window.Muse;
  var state = Muse.state;
  var T = Muse.timeline;

  function timelineHash(pick) {
    return (
      '#/p/' +
      encodeURIComponent(state.project.id) +
      '/timeline/' +
      encodeURIComponent(state.element.id) +
      (pick ? '/' + encodeURIComponent(pick) : '')
    );
  }

  function row(entry, id, own, note) {
    var a = Muse.el('a', 'muse-el-row');
    a.href = timelineHash(id);
    a.dataset.id = id;
    a.appendChild(Muse.el('span', 'muse-el-row-name', entry.name));
    var cal = Muse.calendar.of(state.project);
    var parts = [Muse.TYPE[entry.type].one, T.whenText(cal, own.when), own.significance + ' of 5'];
    if (note) parts.push(note);
    a.appendChild(Muse.el('span', 'muse-el-row-aliases', parts.join(' · ')));
    return a;
  }

  function fill(sectionId, listId, items) {
    var list = Muse.$(listId);
    list.textContent = '';
    items.forEach(function (item) {
      list.appendChild(row(item.entry, item.id, item.own, item.note));
    });
    Muse.show(Muse.$(sectionId), items.length > 0);
  }

  function compare(a, b) {
    return (
      T.compareWhen(a.own.when, b.own.when) ||
      a.entry.name.localeCompare(b.entry.name, undefined, { sensitivity: 'base' })
    );
  }

  Muse.elementEvents = {
    // Draws the open element's parts and events.
    show: function () {
      var me = state.element;
      var entries = (state.index && state.index.entries) || {};
      if (!me || !state.project) return Promise.resolve();
      var related = {};
      Muse.relationships.current().forEach(function (rel) {
        related[rel.a === me.id ? rel.b : rel.a] = true;
      });
      var lanes = {};
      (state.project.lanes || []).forEach(function (lane) {
        if (lane.element === me.id) lanes[lane.id] = lane.name;
      });
      var parts = [];
      var events = [];
      Object.keys(entries).forEach(function (id) {
        var own = T.ownOf(entries[id].timeline);
        if (!own || id === me.id) return;
        var item = { id: id, entry: entries[id], own: own, note: '' };
        if (own.partOf === me.id) {
          parts.push(item);
          return;
        }
        var via = [];
        if (related[id]) via.push('related');
        if (own.lane && lanes[own.lane]) via.push('in ' + lanes[own.lane]);
        if (!via.length) return;
        item.note = via.join(', ');
        events.push(item);
      });
      fill('muse-e-parts', 'muse-ep-list', me.type === 'epoch' ? parts.sort(compare) : []);
      fill('muse-e-events', 'muse-ev-list', events.sort(compare));
      // The timeline, narrowed to it: when it has a mark of its own, or
      // anything to show there; at its own mark when it has one.
      var mine = (entries[me.id] && entries[me.id].timeline) || [];
      var link = Muse.$('muse-e-timeline');
      link.href = timelineHash(T.ownOf(mine) ? me.id : null);
      Muse.show(link, !me.retired && (mine.length > 0 || parts.length > 0 || events.length > 0));
      return Promise.resolve();
    },
  };
})();
