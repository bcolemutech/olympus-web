/* global module, window */
(function () {
  'use strict';

  // What the chapter editor styles in a Markdown text (planning/the-muse.md
  // §3 MS1, "M-500 details": ED4, ED5; M-502 / #1005), as plain data: where
  // headings, quotes, lists, scene breaks, emphasis, @-links and images fall.
  // The editor (./editor.js, CodeMirror) turns these into its decorations, so
  // where they fall is tested here without a browser.
  //
  //   scan(text) → marks, in order of `from`, each { kind, from, to, … }:
  //     heading   a line: level, and `markTo` where its #s and space end
  //     quote     a line: `markTo` where its > and space end
  //     list      a line: `markTo` where its marker and space end
  //     break     a line of *** (a scene break)
  //     fence     a line of a fenced code block, its ``` lines too
  //     strong, em, strike, code   a run, its marks included; `inner` the
  //               run without them ({ from, to })
  //     link      an @-link, [Name](muse:el/<id>) or (muse:cl/<id>): id, type
  //               ('el' or 'cl'), name, and the name's own `labelFrom`,
  //               `labelTo`
  //     weblink   [text](https://…) or (mailto:…): `labelFrom`, `labelTo`
  //     image     ![caption](muse:im/<id>): id, caption
  //   An image with any other target is not marked (the reading shows it as
  //   text), nor is anything inside code.
  //
  //   mentionToken(before) → { start, query } or null: the @ being typed at
  //     the end of `before` (a line up to the caret), as ./suggest.js reads it.

  var IMAGE = /!\[([^\]\n]*)\]\(([^)\s]+)\)/g;
  var LINK = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;
  var MUSE_LINK = /^muse:(el|cl)\/([A-Za-z0-9_-]{1,128})$/;
  var MUSE_IMAGE = /^muse:im\/([A-Za-z0-9_-]{1,200})$/;
  var WEB = /^(https?:\/\/|mailto:)[^\s<>"']+$/i;
  var HIDE = '\u0001';

  // The same text with [from, to) blanked, so later patterns skip it but
  // every position stays where it was.
  function blank(text, from, to) {
    return text.slice(0, from) + new Array(to - from + 1).join(HIDE) + text.slice(to);
  }

  // The inline marks of one line, `at` its place in the whole text.
  function inline(line, at, out) {
    var seen = line;
    var m;

    var code = /`[^`\n]+`/g;
    while ((m = code.exec(line))) {
      out.push({
        kind: 'code',
        from: at + m.index,
        to: at + m.index + m[0].length,
        inner: { from: at + m.index + 1, to: at + m.index + m[0].length - 1 },
      });
      seen = blank(seen, m.index, m.index + m[0].length);
    }

    IMAGE.lastIndex = 0;
    while ((m = IMAGE.exec(seen))) {
      var image = MUSE_IMAGE.exec(m[2]);
      if (image) {
        out.push({
          kind: 'image',
          from: at + m.index,
          to: at + m.index + m[0].length,
          id: image[1],
          caption: m[1].trim(),
        });
      }
      // Marked or not, an image's text is no link and holds no emphasis.
      seen = blank(seen, m.index, m.index + m[0].length);
    }

    LINK.lastIndex = 0;
    while ((m = LINK.exec(seen))) {
      var target = MUSE_LINK.exec(m[2]);
      var labelFrom = m.index + 1;
      var labelTo = labelFrom + m[1].length;
      var end = m.index + m[0].length;
      if (target) {
        out.push({
          kind: 'link',
          from: at + m.index,
          to: at + end,
          type: target[1],
          id: target[2],
          name: m[1],
          labelFrom: at + labelFrom,
          labelTo: at + labelTo,
        });
      } else if (WEB.test(m[2])) {
        out.push({
          kind: 'weblink',
          from: at + m.index,
          to: at + end,
          labelFrom: at + labelFrom,
          labelTo: at + labelTo,
        });
      } else {
        continue;
      }
      // The brackets and the target are no emphasis; the label may hold some.
      seen = blank(blank(seen, labelTo, end), m.index, labelFrom);
    }

    var runs = [
      { kind: 'strong', re: /\*\*([^*\n]+)\*\*/g, mark: 2 },
      { kind: 'strong', re: /(^|[^\w])__([^_\s][^_\n]*?)__(?!\w)/g, mark: 2, lead: true },
      { kind: 'strike', re: /~~([^~\n]+)~~/g, mark: 2 },
      { kind: 'em', re: /(^|[^*\w])\*([^*\s][^*\n]*?)\*(?!\w)/g, mark: 1, lead: true },
      { kind: 'em', re: /(^|[^_\w])_([^_\s][^_\n]*?)_(?!\w)/g, mark: 1, lead: true },
    ];
    runs.forEach(function (run) {
      run.re.lastIndex = 0;
      var found;
      while ((found = run.re.exec(seen))) {
        var start = found.index + (run.lead ? found[1].length : 0);
        var stop = found.index + found[0].length;
        out.push({
          kind: run.kind,
          from: at + start,
          to: at + stop,
          inner: { from: at + start + run.mark, to: at + stop - run.mark },
        });
        // A strong run's marks aren't an em's.
        if (run.kind === 'strong') {
          seen = blank(blank(seen, start, start + run.mark), stop - run.mark, stop);
        }
      }
    });
  }

  function scan(text) {
    var source = String(text === undefined || text === null ? '' : text);
    var out = [];
    var at = 0;
    var fenced = false;
    source.split('\n').forEach(function (line) {
      var from = at;
      var to = at + line.length;
      at = to + 1;
      var m;
      if (/^\s*```/.test(line)) {
        out.push({ kind: 'fence', from: from, to: to });
        fenced = !fenced;
        return;
      }
      if (fenced) {
        out.push({ kind: 'fence', from: from, to: to });
        return;
      }
      if (/^\s*(\*\s*){3,}$/.test(line)) {
        out.push({ kind: 'break', from: from, to: to });
        return;
      }
      if ((m = /^\s{0,3}(#{1,6})(\s+|$)/.exec(line))) {
        out.push({
          kind: 'heading',
          from: from,
          to: to,
          level: m[1].length,
          markTo: from + m[0].length,
        });
      } else if ((m = /^\s*>\s?/.exec(line))) {
        out.push({ kind: 'quote', from: from, to: to, markTo: from + m[0].length });
      } else if ((m = /^\s*(?:[-*+]|\d{1,9}[.)])\s+/.exec(line))) {
        out.push({ kind: 'list', from: from, to: to, markTo: from + m[0].length });
      }
      inline(line, from, out);
    });
    return out.sort(function (a, b) {
      return a.from - b.from || b.to - a.to;
    });
  }

  // The @ being typed: after a space, a bracket, a quote or the line's start,
  // with no space straight after it, and at most 40 characters on.
  function mentionToken(before) {
    var text = String(before || '');
    var at = text.lastIndexOf('@');
    if (at === -1) return null;
    var query = text.slice(at + 1);
    if (query.length > 40 || /^\s/.test(query)) return null;
    if (at > 0 && !/[\s(["']/.test(text.charAt(at - 1))) return null;
    return { start: at, query: query };
  }

  var api = { scan: scan, mentionToken: mentionToken };

  if (typeof window !== 'undefined') {
    window.Muse = window.Muse || {};
    window.Muse.editorMarks = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
