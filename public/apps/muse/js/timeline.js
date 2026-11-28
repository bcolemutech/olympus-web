/* global module, window, require */
(function () {
  'use strict';

  // What an element puts on the timeline (planning/the-muse.md §3 TL2, EV1–EV7,
  // D12, D13; M-302 / #923), as plain data the page and the Muse connector
  // share (D11):
  //
  //   when         a date, or a range { from, to }, `to` a date or null (an
  //                epoch still going, or a relationship that is); dates are
  //                { year, month?, day?, hour?, minute?, circa? } (./calendar.js)
  //   timeline     the list of marks an element makes, in order, worked out by
  //                itemsOf and copied onto its index line (D13):
  //                  { key, when, significance, lane, partOf }
  //                `key` is null for an event's or epoch's own mark (always
  //                first) and a date field's key for a field marked "on the
  //                timeline" (EV5); a field that ends another makes one bar
  //                from the first's date to its own, under the first's key.
  //   lanes        the project's rows, { id, name, element }, in order (EV4)
  //
  // Checks take raw input (a form's or a tool call's) and give back { value }
  // or { error }.

  var calendar =
    typeof window !== 'undefined' && window.Muse && window.Muse.calendar
      ? window.Muse.calendar
      : require('./calendar.js');

  var SIGNIFICANCE = { min: 1, max: 5, normal: 3 };
  var LIMITS = { items: 31, lanes: 50, laneName: 60, laneId: 40 };
  var LANE_ID = /^[A-Za-z0-9_-]{1,40}$/;
  var RANGE_WORD = /\s+(?:–|—|-|to|until)\s+/;

  function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function isRange(when) {
    return isPlainObject(when) && Object.prototype.hasOwnProperty.call(when, 'from');
  }

  // ── Dates against each other ────────────────────
  var PARTS = ['year', 'month', 'day', 'hour', 'minute'];

  // Compares two dates, each read at its start (a part it leaves out is the
  // lowest) or at its end (the highest): "1492" starts on its first moment and
  // ends on its last. `aEnd` and `bEnd` say which.
  function compareAt(a, aEnd, b, bEnd) {
    for (var i = 0; i < PARTS.length; i++) {
      var x = a[PARTS[i]] === undefined ? (aEnd ? Infinity : -Infinity) : a[PARTS[i]];
      var y = b[PARTS[i]] === undefined ? (bEnd ? Infinity : -Infinity) : b[PARTS[i]];
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  }

  // A `when` as its first and last dates; `to` is null while it goes on.
  function spanOf(when) {
    if (isRange(when)) return { from: when.from, to: when.to || null };
    return { from: when, to: when };
  }

  // Whether a `when` falls, even in part, in `range` ({ from, to }, either
  // possibly null for no limit).
  function overlaps(when, range) {
    if (!when) return false;
    var span = spanOf(when);
    if (range && range.to && compareAt(span.from, false, range.to, true) > 0) return false;
    if (range && range.from && span.to && compareAt(span.to, true, range.from, false) < 0) {
      return false;
    }
    return true;
  }

  // Orders two marks (or whens) by where they start, then where they end,
  // an open end last.
  function compareWhen(a, b) {
    var x = spanOf(a);
    var y = spanOf(b);
    var starts = compareAt(x.from, false, y.from, false);
    if (starts) return starts;
    if (!x.to || !y.to) return x.to === y.to ? 0 : x.to ? -1 : 1;
    return compareAt(x.to, true, y.to, true);
  }

  // ── Checking a `when` ───────────────────────────
  // `mode`: 'event' (a date, or a range that has its end), 'epoch' (a range,
  // its end possibly open; a lone date is where it starts) or 'any' (a date or
  // a range, the end possibly open: a relationship's time, EV6). `raw` is a
  // date's numbers, a { from, to }, or text in the project's form ("3 Hammer
  // 1492", "1190 – 1210", "1190 – ongoing"). `kept` is the value stored now,
  // accepted as it is even where a change of calendar has made it misfit
  // (CA9). Gives { value }, null when nothing is set.
  function checkWhen(cal, raw, mode, kept) {
    if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) {
      return { value: null };
    }
    if (kept !== undefined && kept !== null && sameJson(raw, kept)) return { value: kept };
    var open = mode !== 'event';
    var read;
    if (isRange(raw) || (typeof raw === 'string' && RANGE_WORD.test(raw))) {
      read = calendar.parseRange(cal, raw, open);
      if (read.error) return read;
      if (mode === 'event' && read.value.to === null) {
        return { error: 'An event’s range needs its last date; an epoch can be open.' };
      }
      return read;
    }
    var date = calendar.parse(cal, raw);
    if (date.error || date.value === null) return date;
    if (mode === 'epoch') return { value: { from: date.value, to: null } };
    return date;
  }

  function sameJson(a, b) {
    return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
  }

  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (!isPlainObject(value)) return value;
    var out = {};
    Object.keys(value)
      .sort()
      .forEach(function (k) {
        out[k] = canonical(value[k]);
      });
    return out;
  }

  // A `when` in words, by the project's calendar; a range with no end says
  // "ongoing".
  function whenText(cal, when) {
    if (!when) return '';
    return isRange(when) ? calendar.writeRange(cal, when) : calendar.write(cal, when);
  }

  // Why a stored `when` doesn't fit the calendar (CA9), or null.
  function whenMisfit(cal, when) {
    if (!when) return null;
    var span = spanOf(when);
    return (
      calendar.misfit(cal, span.from) || (span.to ? calendar.misfit(cal, span.to) : null) || null
    );
  }

  // The events and epochs whose date no longer fits the calendar (CA9), for
  // its page and get_calendar to list, in the shape of calendar.misfits:
  // `elements` each { id, type, name, when }.
  function whenMisfits(cal, elements) {
    var out = [];
    (elements || []).forEach(function (el) {
      if ((el.type !== 'event' && el.type !== 'epoch') || !el.when) return;
      var why = whenMisfit(cal, el.when);
      if (!why) return;
      out.push({
        id: el.id,
        type: el.type,
        name: el.name,
        key: 'when',
        label: 'When',
        value: el.when,
        text: whenText(cal, el.when),
        why: why,
      });
    });
    return out;
  }

  // ── Significance, lanes and the epoch it is part of ──
  function checkSignificance(raw, fallback) {
    if (raw === undefined || raw === null || raw === '') {
      return { value: fallback === undefined ? SIGNIFICANCE.normal : fallback };
    }
    var n = typeof raw === 'number' ? raw : Number(String(raw).trim());
    if (!isFinite(n) || Math.floor(n) !== n || n < SIGNIFICANCE.min || n > SIGNIFICANCE.max) {
      return {
        error:
          'Significance is a whole number from ' +
          SIGNIFICANCE.min +
          ' to ' +
          SIGNIFICANCE.max +
          '.',
      };
    }
    return { value: n };
  }

  // Walks up from the epoch `partOf` names: it can't be `id` itself or one of
  // its own parts' parts (EV3). `parentOf(id)` gives the epoch an element is
  // part of, or null.
  function checkPartOf(id, partOf, parentOf) {
    if (!partOf) return { value: null };
    if (id && partOf === id) return { error: 'An epoch can’t be part of itself.' };
    var seen = {};
    var at = partOf;
    for (var step = 0; at && step < 200; step++) {
      if (id && at === id) return { error: 'An epoch can’t be part of one of its own parts.' };
      if (seen[at]) break;
      seen[at] = true;
      at = parentOf ? parentOf(at) : null;
    }
    return { value: partOf };
  }

  // The project's lanes (EV4): `raw` a list of { id?, name, element? }; one
  // without an id is new. `context`: elementType(id) → a live element's type
  // or null; `kept` the lanes stored now, whose links are accepted as they
  // are even once the element is retired; `random()` for a new id.
  function checkLanes(raw, context) {
    context = context || {};
    if (raw === undefined || raw === null) return { value: [] };
    if (!Array.isArray(raw)) return { error: 'Lanes must be a list.' };
    if (raw.length > LIMITS.lanes) return { error: 'At most ' + LIMITS.lanes + ' lanes.' };
    var ids = {};
    raw.forEach(function (lane) {
      if (isPlainObject(lane) && lane.id) ids[lane.id] = true;
    });
    var names = {};
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var lane = raw[i];
      if (!isPlainObject(lane)) return { error: 'A lane must be an object.' };
      var name = String(lane.name === undefined || lane.name === null ? '' : lane.name)
        .replace(/\s+/g, ' ')
        .trim();
      if (!name) return { error: 'Every lane needs a name.' };
      if (name.length > LIMITS.laneName) {
        return { error: 'A lane’s name is at most ' + LIMITS.laneName + ' characters.' };
      }
      if (names[name.toLowerCase()]) return { error: 'Two lanes are called “' + name + '”.' };
      names[name.toLowerCase()] = true;
      var id = lane.id ? String(lane.id) : '';
      if (id && !LANE_ID.test(id)) return { error: 'A lane’s id is not one we made.' };
      if (!id) {
        id = makeLaneId(ids, context.random);
        ids[id] = true;
      }
      var element = lane.element ? String(lane.element).trim() : '';
      var was = laneIn(context.kept, id);
      if (
        element &&
        !(was && was.element === element) &&
        context.elementType &&
        !context.elementType(element)
      ) {
        return { error: 'The lane “' + name + '” links to an element that isn’t in this project.' };
      }
      out.push({ id: id, name: name, element: element || null });
    }
    var seen = {};
    for (var j = 0; j < out.length; j++) {
      if (seen[out[j].id]) return { error: 'Two lanes share an id.' };
      seen[out[j].id] = true;
    }
    return { value: out };
  }

  function makeLaneId(taken, random) {
    for (var n = 0; n < 1000; n++) {
      var tail = random ? String(random()) : Math.random().toString(36).slice(2, 8);
      var id =
        'l' +
        tail
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '')
          .slice(0, 8);
      if (id.length > 1 && !taken[id] && LANE_ID.test(id)) return id;
    }
    return 'l' + Date.now().toString(36);
  }

  function laneIn(lanes, id) {
    for (var i = 0; i < (lanes || []).length; i++) if (lanes[i].id === id) return lanes[i];
    return null;
  }

  // ── What an element puts on the timeline ────────
  // An event's or epoch's `when` (its own mark, first), then each date field
  // marked on the timeline (EV5): a point at its date, or, when another marked
  // field ends it, a bar to that field's date. `defs` are the type's field
  // definitions; `element` has `type`, `when`, `significance`, `lane`,
  // `partOf` and `fields`. Gives [] for an element that marks nothing.
  function itemsOf(element, defs) {
    var out = [];
    var own = element.type === 'event' || element.type === 'epoch';
    if (own && element.when) {
      out.push({
        key: null,
        when: element.when,
        significance: element.significance || SIGNIFICANCE.normal,
        lane: element.lane || null,
        partOf: element.partOf || null,
      });
    }
    var values = element.fields || {};
    var marked = (defs || []).filter(function (def) {
      return def.kind === 'date' && def.timeline && isPlainObject(values[def.key]);
    });
    var closer = {};
    marked.forEach(function (def) {
      if (def.timeline.ends) closer[def.timeline.ends] = def;
    });
    marked.forEach(function (def) {
      var end = closer[def.key];
      if (end && isPlainObject(values[end.key])) {
        var from = values[def.key];
        var to = values[end.key];
        if (compareAt(from, false, to, true) <= 0) {
          out.push(item(def.key, { from: from, to: to }, def.timeline.significance));
          return;
        }
      }
      // A field that closes another is drawn as its own point only when the
      // one it closes has no date to start from.
      if (def.timeline.ends) {
        var start = marked.filter(function (d) {
          return d.key === def.timeline.ends;
        })[0];
        if (
          start &&
          isPlainObject(values[start.key]) &&
          compareAt(values[start.key], false, values[def.key], true) <= 0
        ) {
          return;
        }
      }
      out.push(item(def.key, values[def.key], def.timeline.significance));
    });
    return out;
  }

  function item(key, when, significance) {
    return {
      key: key,
      when: when,
      significance: significance || SIGNIFICANCE.normal,
      lane: null,
      partOf: null,
    };
  }

  // An element's own mark (an event's or epoch's), or null.
  function ownOf(timeline) {
    var list = timeline || [];
    return list.length && list[0].key === null ? list[0] : null;
  }

  var api = {
    SIGNIFICANCE: SIGNIFICANCE,
    LIMITS: LIMITS,
    isRange: isRange,
    compareAt: compareAt,
    spanOf: spanOf,
    overlaps: overlaps,
    compareWhen: compareWhen,
    checkWhen: checkWhen,
    whenText: whenText,
    whenMisfit: whenMisfit,
    whenMisfits: whenMisfits,
    sameJson: sameJson,
    checkSignificance: checkSignificance,
    checkPartOf: checkPartOf,
    checkLanes: checkLanes,
    laneIn: laneIn,
    itemsOf: itemsOf,
    ownOf: ownOf,
  };

  if (typeof window !== 'undefined') {
    window.Muse = window.Muse || {};
    window.Muse.timeline = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
