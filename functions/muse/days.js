/* global module, window */
(function () {
  'use strict';

  // Words written each day (planning/the-muse.md §3 MS4, "M-500 details":
  // ST1, ST2; M-503 / #1006), as plain data. This file is the same, byte for
  // byte, in functions/muse/days.js (a test fails if the copies differ), so
  // the page and the Muse connector keep the same days: Claude's writes count
  // on the writer's day.
  //
  //   muse_projects/{p}/days/{yyyy-mm-dd}
  //     start   the manuscripts' words at the day's first write
  //     words   the manuscripts' words after the latest write
  //
  // Today's words are `words - start`, never below 0 (ST1): net, so deleting
  // what was written takes it off again, and a day with more cut than written
  // shows nothing. There is no goal (ST2). A day runs midnight to midnight in
  // the project's time zone (`timeZone` on the project, an IANA name such as
  // "Europe/London", set by the page from the device; UTC until it is).
  //
  // A write that changes the manuscripts' words also writes its day, in the
  // same batch: `planDay` makes the write, from the words before the change
  // and the change (`wordsChange` works it out from a plan's writes).

  var ID = /^\d{4}-\d{2}-\d{2}$/;
  var DELETE_MARK = 'delete';
  var LIMITS = { words: 100000000, bars: 30 };

  function dayPath(projectId, key) {
    return 'muse_projects/' + projectId + '/days/' + key;
  }

  // Whether a name is a time zone this runtime knows.
  function zoneOk(timeZone) {
    if (typeof timeZone !== 'string' || !timeZone || timeZone.length > 64) return false;
    try {
      new Intl.DateTimeFormat('en-CA', { timeZone: timeZone });
      return true;
    } catch {
      return false;
    }
  }

  // The day (yyyy-mm-dd) a moment (milliseconds, or a Date) falls on in a
  // time zone; UTC when the zone is none we know.
  function dayKey(moment, timeZone) {
    var date = moment instanceof Date ? moment : new Date(moment);
    var zone = zoneOk(timeZone) ? timeZone : 'UTC';
    var parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    var got = {};
    parts.forEach(function (p) {
      got[p.type] = p.value;
    });
    return got.year + '-' + got.month + '-' + got.day;
  }

  // The day a number of days before another.
  function before(key, n) {
    var parts = key.split('-').map(Number);
    var at = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] - n));
    return at.toISOString().slice(0, 10);
  }

  function intOf(value) {
    return typeof value === 'number' && isFinite(value) && value >= 0 ? Math.floor(value) : 0;
  }

  // A day as stored.
  function read(key, data) {
    data = data || {};
    return { key: key, start: intOf(data.start), words: intOf(data.words) };
  }

  // The words written on a day: net, never below 0.
  function wordsOf(day) {
    return day ? Math.max(0, intOf(day.words) - intOf(day.start)) : 0;
  }

  // The write that brings a day up to date when the manuscripts' words go from
  // `from` to `to`. `existing` is the day as read ({ start, words }) or none:
  // the first write of a day keeps `from` as its start. None when nothing
  // changed.
  function planDay(projectId, key, existing, from, to) {
    from = intOf(from);
    to = intOf(to);
    if (!ID.test(key)) return [];
    if (!existing) {
      return from === to
        ? []
        : [{ op: 'set', path: dayPath(projectId, key), data: { start: from, words: to } }];
    }
    return intOf(existing.words) === to
      ? []
      : [{ op: 'update', path: dayPath(projectId, key), data: { words: to } }];
  }

  // The change in the manuscripts' words a plan's writes make. `manuscripts`
  // are the manuscripts as they stand (each { id, contents }, as
  // ./manuscripts.js reads them): a line merged into a manuscript's contents
  // changes its words from the line's before to its after (a deleted line to
  // none), and a manuscript deleted takes its lines' words away.
  function wordsChange(manuscripts, writes) {
    var byId = {};
    (manuscripts || []).forEach(function (m) {
      byId[m.id] = m.contents || {};
    });
    var delta = 0;
    (writes || []).forEach(function (write) {
      var at = /\/manuscripts\/([^/]+)$/.exec(write.path || '');
      if (!at) return;
      var old = byId[at[1]] || {};
      if (write.op === 'delete') {
        Object.keys(old).forEach(function (key) {
          delta -= intOf(old[key] && old[key].words);
        });
        return;
      }
      var lines = write.data && write.data.contents;
      if (!lines || typeof lines !== 'object') return;
      Object.keys(lines).forEach(function (key) {
        var was = Object.prototype.hasOwnProperty.call(old, key) ? intOf(old[key].words) : 0;
        var line = lines[key];
        var now;
        if (!line || line.__muse === DELETE_MARK) now = 0;
        else if (typeof line.words === 'number') now = intOf(line.words);
        else now = was;
        delta += now - was;
      });
    });
    return delta;
  }

  // The last `n` days up to and including `today`, oldest first, each
  // { key, words } (0 for a day with none), from the days as read (a map of
  // key to { start, words }, or a list of them).
  function recent(days, today, n) {
    var map = {};
    if (Array.isArray(days)) {
      days.forEach(function (d) {
        map[d.key] = d;
      });
    } else {
      Object.keys(days || {}).forEach(function (key) {
        map[key] = days[key];
      });
    }
    n = Math.max(1, Math.min(366, n || LIMITS.bars));
    var out = [];
    for (var i = n - 1; i >= 0; i--) {
      var key = before(today, i);
      out.push({ key: key, words: wordsOf(map[key]) });
    }
    return out;
  }

  var api = {
    ID: ID,
    LIMITS: LIMITS,
    dayPath: dayPath,
    zoneOk: zoneOk,
    dayKey: dayKey,
    before: before,
    read: read,
    wordsOf: wordsOf,
    planDay: planDay,
    wordsChange: wordsChange,
    recent: recent,
  };

  if (typeof window !== 'undefined') {
    window.Muse = window.Muse || {};
    window.Muse.days = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
