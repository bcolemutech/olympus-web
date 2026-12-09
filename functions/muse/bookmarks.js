/* global module, window */
(function () {
  'use strict';

  // Named bookmarks in a manuscript (planning/the-muse.md §3 MS3, "M-500
  // details"; M-503 / #1006), as plain data. This file is the same, byte for
  // byte, in functions/muse/bookmarks.js (a test fails if the copies differ),
  // so the page and the Muse connector make the same bookmarks.
  //
  //   muse_projects/{p}/bookmarks/{id}
  //     manuscript  the manuscript it is in
  //     chapter     the chapter
  //     line        the line, from 1 (as the editor and the reading count it)
  //     name        what it is called, "The ford"
  //     text        the line's first words, so a bookmark whose line has moved
  //                 (text written above it since) is found again by them
  //
  // Where you left off is not here: it is kept on each device (MS3), by the
  // page alone.

  var LIMITS = { name: 100, text: 80, words: 8, line: 400001, count: 500 };
  var ID = /^[A-Za-z0-9_-]{1,128}$/;

  function bookmarkPath(projectId, id) {
    return 'muse_projects/' + projectId + '/bookmarks/' + id;
  }

  function tidy(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/\s+/g, ' ')
      .trim();
  }

  // A bookmark as stored, with its id.
  function read(id, data) {
    data = data || {};
    return {
      id: id,
      manuscript: typeof data.manuscript === 'string' ? data.manuscript : '',
      chapter: typeof data.chapter === 'string' ? data.chapter : '',
      line: typeof data.line === 'number' && data.line >= 1 ? Math.floor(data.line) : 1,
      name: typeof data.name === 'string' ? data.name : '',
      text: typeof data.text === 'string' ? data.text : '',
    };
  }

  // A line's first words as a reader reads them: Markdown's marks, links'
  // targets and images set aside, the first eight words, at most 80
  // characters.
  function firstWords(line) {
    var plain = String(line === undefined || line === null ? '' : line)
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d{1,9}[.)]\s+)/, '')
      .replace(/[*_~`]+/g, '');
    var found = tidy(plain).split(' ').filter(Boolean).slice(0, LIMITS.words).join(' ');
    return found.slice(0, LIMITS.text).trim();
  }

  // A bookmark's own fields, checked: { value: { name, line } } or { error }.
  function check(input) {
    input = input || {};
    var name = tidy(input.name);
    if (!name) return { error: 'Name the bookmark.' };
    if (name.length > LIMITS.name) {
      return { error: 'A bookmark’s name is at most ' + LIMITS.name + ' characters.' };
    }
    var line = Number(input.line);
    if (!isFinite(line) || Math.floor(line) !== line || line < 1 || line > LIMITS.line) {
      return { error: 'A line is a whole number from 1.' };
    }
    return { value: { name: name, line: line } };
  }

  // A new bookmark, or one moved (`id` the same): at `line` of a chapter,
  // whose text at that line is `lineText`. `count` is how many the project has.
  function planSet(projectId, id, manuscriptId, chapterId, line, lineText, name, count) {
    if (!ID.test(id || '')) return { error: 'That isn’t a bookmark.' };
    if (!ID.test(manuscriptId || '') || !ID.test(chapterId || '')) {
      return { error: 'A bookmark is in a chapter of a manuscript.' };
    }
    var checked = check({ name: name, line: line });
    if (checked.error) return checked;
    if (count >= LIMITS.count) {
      return { error: 'A project has at most ' + LIMITS.count + ' bookmarks.' };
    }
    return {
      value: [
        {
          op: 'set',
          path: bookmarkPath(projectId, id),
          data: {
            manuscript: manuscriptId,
            chapter: chapterId,
            line: checked.value.line,
            name: checked.value.name,
            text: firstWords(lineText),
          },
        },
      ],
    };
  }

  function planRename(projectId, id, name) {
    var checked = check({ name: name, line: 1 });
    if (checked.error) return checked;
    return {
      value: [
        { op: 'update', path: bookmarkPath(projectId, id), data: { name: checked.value.name } },
      ],
    };
  }

  function planRemove(projectId, id) {
    return { value: [{ op: 'delete', path: bookmarkPath(projectId, id) }] };
  }

  // Where a bookmark is in a chapter's text now: { line, found, moved }. Its
  // line when the words are still there; else the line nearest to it that
  // begins with them; else, with those words gone, its own line as far as the
  // text goes (found: false).
  function locate(chapterText, bookmark) {
    var lines = String(chapterText === undefined || chapterText === null ? '' : chapterText)
      .replace(/\r\n?/g, '\n')
      .split('\n');
    var stored = Math.min(Math.max(1, bookmark.line || 1), lines.length);
    var words = bookmark.text || '';
    if (!words) return { line: stored, found: true, moved: false };
    if (firstWords(lines[stored - 1]) === words) return { line: stored, found: true, moved: false };
    var best = 0;
    for (var i = 0; i < lines.length; i++) {
      if (firstWords(lines[i]) !== words) continue;
      if (!best || Math.abs(i + 1 - stored) < Math.abs(best - stored)) best = i + 1;
    }
    return best
      ? { line: best, found: true, moved: true }
      : { line: stored, found: false, moved: false };
  }

  var api = {
    LIMITS: LIMITS,
    ID: ID,
    bookmarkPath: bookmarkPath,
    read: read,
    firstWords: firstWords,
    check: check,
    planSet: planSet,
    planRename: planRename,
    planRemove: planRemove,
    locate: locate,
  };

  if (typeof window !== 'undefined') {
    window.Muse = window.Muse || {};
    window.Muse.bookmarks = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
