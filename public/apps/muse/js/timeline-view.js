/* global module, window, require */
(function () {
  'use strict';

  // The timeline view's plans (planning/the-muse.md §3 TV2, TV5, D14, D15;
  // M-303 / #924), as plain data the page draws from and the tests check:
  //
  //   scale        a project's calendar as one line of time, counted in years
  //                from the first moment of year 1 (t = 0): a date's start and
  //                end on it, and the date at a point of it
  //   significance by zoom (D14): the least significance shown for a view
  //                so many years wide
  //   ticks        the axis: eras, years, months, days or hours as the zoom
  //                allows, each with its label
  //   placeLabels  labels kept from overlapping, the less significant hidden
  //                first
  //   itemsOf      what the index puts on the timeline, one item per mark
  //   layout       the lanes as rows: epochs and lives as bars, packed so none
  //                overlap and an epoch's parts sit under it, then a row of
  //                points
  //
  // Nothing here touches the page, so the layout is worked out once for the
  // items and filters and only the drawing follows the zoom.

  var calendar =
    typeof window !== 'undefined' && window.Muse && window.Muse.calendar
      ? window.Muse.calendar
      : require('./calendar.js');
  var timeline =
    typeof window !== 'undefined' && window.Muse && window.Muse.timeline
      ? window.Muse.timeline
      : require('./timeline.js');

  // ── The scale ───────────────────────────────────
  // A calendar as a line of time in years. A date starts at its first moment
  // and ends at its last: "1492" covers all that year, "3 Hammer 1492" that
  // day. In a calendar with no months a date is its year.
  function makeScale(cal) {
    var months = (cal && cal.months) || [];
    var starts = [];
    var diy = 0;
    months.forEach(function (m) {
      starts.push(diy);
      diy += m.days;
    });
    var hpd = (cal && cal.hoursPerDay) || 24;
    var mph = (cal && cal.minutesPerHour) || 60;

    function start(date) {
      var t = date.year - 1;
      if (!diy || date.month === undefined) return t;
      var m = Math.min(date.month, months.length) - 1;
      var day = date.day === undefined ? 0 : date.day - 1;
      var hours = (date.hour || 0) + (date.minute || 0) / mph;
      return t + (starts[m] + day + hours / hpd) / diy;
    }

    // How long a date lasts, at its precision.
    function length(date) {
      if (!diy || date.month === undefined) return 1;
      var m = months[Math.min(date.month, months.length) - 1];
      if (date.day === undefined) return m.days / diy;
      if (date.hour === undefined) return 1 / diy;
      if (date.minute === undefined) return 1 / (diy * hpd);
      return 1 / (diy * hpd * mph);
    }

    function end(date) {
      return start(date) + length(date);
    }

    // The day a day count (from the first day of year 1, 0) falls on.
    function dayAt(index) {
      var year = Math.floor(index / diy) + 1;
      var doy = index - (year - 1) * diy;
      var m = 0;
      while (m + 1 < months.length && starts[m + 1] <= doy) m++;
      return { year: year, month: m + 1, day: doy - starts[m] + 1 };
    }

    // The date at a point of the line, to a precision: 'year', 'month',
    // 'day' or 'hour'.
    function at(t, precision) {
      var year = Math.floor(t) + 1;
      if (!diy || precision === 'year') return { year: year };
      var days = (t - (year - 1)) * diy;
      var index = Math.min(diy - 1, Math.max(0, Math.floor(days)));
      var date = dayAt((year - 1) * diy + index);
      if (precision === 'month') return { year: date.year, month: date.month };
      if (precision === 'day') return date;
      date.hour = Math.min(hpd - 1, Math.max(0, Math.floor((days - index) * hpd)));
      return date;
    }

    return {
      cal: cal,
      months: months,
      starts: starts,
      daysInYear: diy,
      hoursPerDay: hpd,
      minutesPerHour: mph,
      start: start,
      end: end,
      dayAt: dayAt,
      at: at,
    };
  }

  // The finest part of a date a tap can name, `ppy` pixels to a year: the
  // part about as wide as a fingertip, or wider.
  function precisionFor(scale, ppy) {
    if (!scale.daysInYear) return 'year';
    var dayPx = ppy / scale.daysInYear;
    if (dayPx / scale.hoursPerDay >= 20) return 'hour';
    if (dayPx >= 14) return 'day';
    if (ppy / scale.months.length >= 14) return 'month';
    return 'year';
  }

  // The narrowest view, in years: a few hours, or in a calendar with no
  // months, a few years (TV5: from the whole span down to hours).
  function minSpan(scale) {
    return scale.daysInYear ? 6 / (scale.daysInYear * scale.hoursPerDay) : 3;
  }

  // ── Significance by zoom (D14) ──────────────────
  // The wider the view, the higher the significance shown: [years across,
  // the least shown beyond it], widest first. Tuned in M-303: as decided.
  var ZOOM_SIGNIFICANCE = [
    [500, 5],
    [50, 4],
    [5, 3],
    [0.5, 2],
  ];

  function minSignificance(span) {
    for (var i = 0; i < ZOOM_SIGNIFICANCE.length; i++) {
      if (span > ZOOM_SIGNIFICANCE[i][0]) return ZOOM_SIGNIFICANCE[i][1];
    }
    return 1;
  }

  // The widest view that still shows a significance.
  function widestFor(significance) {
    for (var i = 0; i < ZOOM_SIGNIFICANCE.length; i++) {
      if (significance >= ZOOM_SIGNIFICANCE[i][1])
        return ZOOM_SIGNIFICANCE[i - 1] ? ZOOM_SIGNIFICANCE[i - 1][0] : Infinity;
    }
    return ZOOM_SIGNIFICANCE[ZOOM_SIGNIFICANCE.length - 1][0];
  }

  // ── The axis ────────────────────────────────────
  var MIN_GAP = 64; // pixels between labelled ticks

  function pad(n, width) {
    var s = String(Math.abs(n));
    while (s.length < width) s = '0' + s;
    return (n < 0 ? '-' : '') + s;
  }

  // 1, 2, 5, 10, 20, 50…: the first step at least MIN_GAP wide.
  function yearStep(ppy) {
    for (var p = 1; p < 1e12; p *= 10) {
      for (var i = 0; i < 3; i++) {
        var step = [1, 2, 5][i] * p;
        if (step * ppy >= MIN_GAP) return step;
      }
    }
    return 1e12;
  }

  // The steps an hour tick can take: the day's own divisors (24: 1, 2, 3, 4,
  // 6, 8, 12), so the ticks fall the same each day.
  function hourSteps(hpd) {
    var out = [];
    for (var s = 1; s < hpd; s++) if (hpd % s === 0) out.push(s);
    return out;
  }

  function yearLabel(cal, year) {
    return calendar.write(cal, { year: year });
  }

  // Year ticks, `step` apart in each era's own count (CA1): "1490 T.A.",
  // "1500 T.A."; a backward era's count runs down to its end.
  function yearTicks(cal, first, last, step) {
    var eras = (cal && cal.eras) || [];
    var out = [];
    function push(year) {
      if (year >= first && year <= last) out.push({ t: year - 1, label: yearLabel(cal, year) });
    }
    if (!eras.length) {
      for (var y = Math.ceil(first / step) * step; y <= last; y += step) push(y);
      return out;
    }
    eras.forEach(function (era, i) {
      var next = eras[i + 1];
      var lo = i === 0 ? first : Math.max(first, era.start);
      var hi = next ? Math.min(last, next.start - 1) : last;
      if (lo > hi) return;
      var k;
      if (era.backward && next) {
        // Era year = next.start - year: a multiple of the step.
        for (k = Math.ceil((next.start - hi) / step) * step; next.start - k >= lo; k += step) {
          if (k > 0) push(next.start - k);
        }
      } else {
        // Era year = year - era.start + 1.
        var base = era.start - 1;
        for (k = Math.ceil((lo - base) / step) * step; base + k <= hi; k += step) push(base + k);
      }
    });
    return out.sort(function (a, b) {
      return a.t - b.t;
    });
  }

  // The axis for the view from t0 to t1, `width` pixels across: `level`
  // (hour, day, month or year), the `minor` ticks at that level, the `major`
  // ones a level up (the first of them the one the view starts in, so its
  // label can stay at the left edge), and `eras`, where each era after the
  // first begins. Each tick is { t, label, priority }; a festival "month" of
  // a day or two gets its tick, its label the first to go when crowded.
  function ticks(scale, t0, t1, width) {
    var cal = scale.cal;
    var ppy = width / (t1 - t0);
    var out = { level: 'year', minor: [], major: [], eras: [] };
    var eras = (cal && cal.eras) || [];
    eras.forEach(function (era, i) {
      if (i === 0) return;
      var t = era.start - 1;
      if (t >= t0 && t <= t1) out.eras.push({ t: t, label: era.name, priority: 100 });
    });
    var diy = scale.daysInYear;
    var limit = 4000; // ticks drawn at most, whatever the view
    if (diy) {
      var dayPx = ppy / diy;
      var hourStep = hourSteps(scale.hoursPerDay).filter(function (s) {
        return (dayPx / scale.hoursPerDay) * s >= MIN_GAP;
      })[0];
      var dayStep = [1, 2, 5, 10].filter(function (s) {
        return dayPx * s >= MIN_GAP;
      })[0];
      var hpd = scale.hoursPerDay;
      var d, day, i;
      if (hourStep) {
        out.level = 'hour';
        var h0 = Math.floor(t0 * diy * hpd);
        var h1 = Math.ceil(t1 * diy * hpd);
        for (i = h0; i <= h1 && out.minor.length < limit; i++) {
          var hour = ((i % hpd) + hpd) % hpd;
          if (hour % hourStep) continue;
          out.minor.push({
            t: i / (diy * hpd),
            label: pad(hour, String(hpd - 1).length) + 'h',
            priority: 1,
          });
        }
        for (d = Math.floor(t0 * diy); d <= Math.ceil(t1 * diy) && out.major.length < limit; d++) {
          day = scale.dayAt(d);
          out.major.push({ t: d / diy, label: calendar.write(cal, day), priority: 1 });
        }
        return out;
      }
      if (dayStep) {
        out.level = 'day';
        for (d = Math.floor(t0 * diy); d <= Math.ceil(t1 * diy) && out.minor.length < limit; d++) {
          day = scale.dayAt(d);
          if ((day.day - 1) % dayStep) continue;
          // A step's last tick in a month is left out when the next month's
          // first comes less than half a step after it (no "31" beside "1").
          var left = scale.months[day.month - 1].days - day.day + 1;
          if (dayStep > 1 && day.day > 1 && left < dayStep / 2) continue;
          out.minor.push({ t: d / diy, label: String(day.day), priority: 1 });
        }
        monthTicks(scale, t0, t1, out.major, function (y, m) {
          return calendar.write(cal, { year: y, month: m });
        });
        return out;
      }
      if (ppy / scale.months.length >= MIN_GAP * 0.75) {
        out.level = 'month';
        monthTicks(scale, t0, t1, out.minor, function (y, m) {
          var month = scale.months[m - 1];
          return month.short || month.name;
        });
        for (var y = Math.floor(t0) + 1; y <= Math.floor(t1) + 1; y++) {
          out.major.push({ t: y - 1, label: yearLabel(cal, y), priority: 1 });
        }
        return out;
      }
    }
    out.level = 'year';
    var step = yearStep(ppy);
    out.minor = yearTicks(cal, Math.ceil(t0) + 1, Math.floor(t1) + 1, step).map(function (tick) {
      tick.priority = 1;
      return tick;
    });
    // A level up from years: the eras, starting with the one the view is in.
    if (eras.length) {
      var inside = calendar.eraOf(cal, Math.floor(t0) + 1);
      out.major.push({
        t: inside.index === 0 ? -Infinity : inside.era.start - 1,
        label: inside.era.name,
        priority: 100,
      });
      out.eras.forEach(function (tick) {
        if (tick.t > t0) out.major.push(tick);
      });
    }
    return out;
  }

  // Each month's start in the view (and the one it starts in), longer months
  // labelled first.
  function monthTicks(scale, t0, t1, into, label) {
    var diy = scale.daysInYear;
    for (var y = Math.floor(t0) + 1; y <= Math.floor(t1) + 1; y++) {
      for (var m = 0; m < scale.months.length; m++) {
        var t = y - 1 + scale.starts[m] / diy;
        var next = m + 1 < scale.months.length ? y - 1 + scale.starts[m + 1] / diy : y;
        if (next <= t0 || t > t1) continue;
        into.push({ t: t, label: label(y, m + 1), priority: scale.months[m].days });
      }
    }
  }

  // ── Labels ──────────────────────────────────────
  // Keeps the labels that fit: each { x, w, row, priority }, `row` any key
  // (labels in different rows never meet). The most significant are placed
  // first and keep their place; one overlapping a label already kept (with
  // `gap` pixels between) is hidden. `marks` are what is drawn that no label
  // may cover, each { x, w, row, owner }: the dots of the items, a label
  // passing over its own (`owner` the same as the label's). Sets each
  // label's `shown` and gives back those kept.
  function placeLabels(labels, gap, marks) {
    gap = gap === undefined ? 6 : gap;
    var walls = {};
    (marks || []).forEach(function (m) {
      var row = walls[m.row] || (walls[m.row] = { list: [], widest: 0 });
      row.list.push(m);
      row.widest = Math.max(row.widest, m.w);
    });
    Object.keys(walls).forEach(function (k) {
      walls[k].list.sort(function (p, q) {
        return p.x - q.x;
      });
    });
    var order = labels.slice().sort(function (p, q) {
      return q.priority - p.priority || p.x - q.x;
    });
    var rows = {};
    var kept = [];
    order.forEach(function (label) {
      var taken = rows[label.row] || (rows[label.row] = []);
      var a = label.x - gap;
      var b = label.x + label.w + gap;
      var clear = true;
      for (var i = 0; i < taken.length; i++) {
        if (a < taken[i].x + taken[i].w && taken[i].x < b) {
          clear = false;
          break;
        }
      }
      if (clear && walls[label.row]) clear = !covers(walls[label.row], label, gap / 2);
      label.shown = clear;
      if (clear) {
        taken.push(label);
        kept.push(label);
      }
    });
    return kept;
  }

  // Whether a label would cover a mark not its own: a search to the first
  // mark that could reach it, then on along the row while they start before
  // it ends.
  function covers(row, label, gap) {
    var a = label.x - gap;
    var b = label.x + label.w + gap;
    var list = row.list;
    var lo = 0;
    var hi = list.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (list[mid].x < a - row.widest) lo = mid + 1;
      else hi = mid;
    }
    for (var i = lo; i < list.length && list[i].x < b; i++) {
      var m = list[i];
      if (m.owner !== label.owner && m.x + m.w > a) return true;
    }
    return false;
  }

  // ── Items ───────────────────────────────────────
  // What the index's lines put on the timeline (D13): one item per mark,
  //   { uid, id, key, type, name, label, when, significance, lane, partOf,
  //     classes, circa, range, start, end, bar, depth }
  // `lane` is the mark's own lane while the project still has it; a date
  // field's mark goes in the lane linked to its element, if one is, as
  // M-302 left it. `bar` is 'epoch' for an epoch, 'life' for a date field's
  // bar (Born to Died), else null; an epoch still going ends at Infinity.
  // `depth` counts the epochs above it (EV3). Sorted by where they start.
  function itemsOf(entries, project, scale) {
    var lanes = (project && project.lanes) || [];
    var have = {};
    var linked = {};
    lanes.forEach(function (lane) {
      have[lane.id] = true;
      if (lane.element && !linked[lane.element]) linked[lane.element] = lane.id;
    });
    var fields = (project && project.fields) || {};
    var out = [];
    Object.keys(entries || {}).forEach(function (id) {
      var entry = entries[id];
      (entry.timeline || []).forEach(function (mark) {
        if (!mark || !mark.when) return;
        var own = mark.key === null || mark.key === undefined;
        var range = timeline.isRange(mark.when);
        var span = timeline.spanOf(mark.when);
        if (!span.from || typeof span.from.year !== 'number') return;
        var start = scale.start(span.from);
        var end = range ? (span.to ? scale.end(span.to) : Infinity) : scale.end(span.from);
        var lane = own ? (mark.lane && have[mark.lane] ? mark.lane : null) : linked[id] || null;
        out.push({
          uid: id + ':' + (own ? '' : mark.key),
          id: id,
          key: own ? null : mark.key,
          type: entry.type,
          name: entry.name,
          label: own
            ? entry.name
            : entry.name + ' · ' + fieldLabel(fields[entry.type], mark.key, range),
          when: mark.when,
          significance: mark.significance || timeline.SIGNIFICANCE.normal,
          lane: lane,
          partOf: own ? mark.partOf || null : null,
          classes: entry.classes || [],
          circa: !!(span.from.circa || (span.to && span.to.circa)),
          range: range,
          start: start,
          end: Math.max(end, start),
          bar: own && entry.type === 'epoch' ? 'epoch' : !own && range ? 'life' : null,
          depth: 0,
        });
      });
    });
    // How deep in epochs each sits, by the epochs it is part of.
    out.forEach(function (item) {
      var seen = {};
      for (var at = item.partOf; at && !seen[at] && item.depth < 50; ) {
        seen[at] = true;
        item.depth += 1;
        var parent = entries[at];
        var own = parent ? timeline.ownOf(parent.timeline) : null;
        at = own ? own.partOf : null;
      }
    });
    return out.sort(function (a, b) {
      return a.start - b.start || b.end - a.end || (a.uid < b.uid ? -1 : 1);
    });
  }

  // A date field's label, or for a bar the two it runs between ("Born –
  // Died").
  function fieldLabel(defs, key, range) {
    var def = null;
    var closer = null;
    (defs || []).forEach(function (d) {
      if (d.key === key) def = d;
      if (d.timeline && d.timeline.ends === key) closer = d;
    });
    if (!def) return key;
    return range && closer ? def.label + ' – ' + closer.label : def.label;
  }

  // The earliest start and latest end of items, an open end counted where it
  // starts; null with none.
  function extentOf(items) {
    var lo = Infinity;
    var hi = -Infinity;
    items.forEach(function (item) {
      lo = Math.min(lo, item.start);
      hi = Math.max(hi, isFinite(item.end) ? item.end : item.start);
    });
    return lo === Infinity ? null : { from: lo, to: hi };
  }

  // ── The layout ──────────────────────────────────
  // Sizes in CSS pixels: the axis at the top, then each lane: its name, its
  // rows of bars, and a row of points.
  var SIZE = {
    axis: 48,
    laneHead: 20,
    bar: 22, // a row of bars, from one to the next
    barFill: 16,
    thin: 6,
    points: 32,
    lanePad: 8,
  };

  // The lanes shown, in the project's order and then "No lane", and where
  // each item goes in them. `hidden` holds lane ids hidden ('' for "No
  // lane"). Bars (epochs and lives) are packed into rows by time, so two in a
  // row never overlap, each part of an epoch in the same lane in a row under
  // it (EV3); every other item goes in the lane's row of points. Sets each
  // item's `lane` row (`laneAt`, -1 when its lane is hidden) and `row` (-1
  // for points), and gives back { lanes: [{ id, name, element, top, height,
  // barRows, pointsAt }], height }, measured from the top of the lanes.
  function layout(items, projectLanes, hidden) {
    hidden = hidden || {};
    var lanes = [];
    (projectLanes || []).forEach(function (lane) {
      if (!hidden[lane.id]) lanes.push({ id: lane.id, name: lane.name, element: lane.element });
    });
    if (!hidden['']) lanes.push({ id: null, name: 'No lane', element: null });
    var at = {};
    lanes.forEach(function (lane, i) {
      at[lane.id === null ? '' : lane.id] = i;
      lane.rows = [];
    });
    var placed = {}; // an epoch's uid → its row, for its parts
    var bars = items
      .filter(function (item) {
        return item.bar;
      })
      .sort(function (a, b) {
        return a.depth - b.depth || a.start - b.start || b.end - a.end;
      });
    items.forEach(function (item) {
      var i = at[item.lane === null ? '' : item.lane];
      item.laneAt = i === undefined ? -1 : i;
      item.row = -1;
    });
    bars.forEach(function (item) {
      if (item.laneAt === -1) return;
      var lane = lanes[item.laneAt];
      var parent = item.partOf ? placed[item.partOf + ':'] : null;
      var from = parent && parent.laneAt === item.laneAt ? parent.row + 1 : 0;
      for (var r = from; ; r++) {
        var row = lane.rows[r] || (lane.rows[r] = []);
        var clear = row.every(function (other) {
          return !(item.start < other.end && other.start < item.end);
        });
        if (clear) {
          row.push(item);
          item.row = r;
          break;
        }
      }
      if (item.bar === 'epoch') placed[item.uid] = item;
    });
    var top = 0;
    lanes.forEach(function (lane) {
      lane.barRows = lane.rows.length;
      delete lane.rows;
      lane.top = top;
      lane.pointsAt = SIZE.laneHead + lane.barRows * SIZE.bar + SIZE.points / 2;
      lane.height = SIZE.laneHead + lane.barRows * SIZE.bar + SIZE.points + SIZE.lanePad;
      top += lane.height;
    });
    return { lanes: lanes, height: top };
  }

  // The lane at a height from the top of the lanes, or -1.
  function laneAtY(lanes, y) {
    for (var i = 0; i < lanes.length; i++) {
      if (y >= lanes[i].top && y < lanes[i].top + lanes[i].height) return i;
    }
    return -1;
  }

  var api = {
    SIZE: SIZE,
    ZOOM_SIGNIFICANCE: ZOOM_SIGNIFICANCE,
    MIN_GAP: MIN_GAP,
    makeScale: makeScale,
    precisionFor: precisionFor,
    minSpan: minSpan,
    minSignificance: minSignificance,
    widestFor: widestFor,
    yearStep: yearStep,
    ticks: ticks,
    placeLabels: placeLabels,
    itemsOf: itemsOf,
    extentOf: extentOf,
    layout: layout,
    laneAtY: laneAtY,
  };

  if (typeof window !== 'undefined') {
    window.Muse = window.Muse || {};
    window.Muse.timelineView = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
