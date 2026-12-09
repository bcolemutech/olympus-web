/* global module, window */
(function () {
  'use strict';

  // Counting words (planning/the-muse.md §3 MS4, "M-500 details"; M-501 /
  // #1004), as plain data. This file is the same, byte for byte, in
  // functions/muse/words.js (a test fails if the copies differ), so a
  // chapter's count is the same on the page, in its manuscript's contents and
  // over the connector.
  //
  // A text is counted as a reader reads it: Markdown's marks (#, >, *, _, `,
  // list markers, a *** scene break) are not words, a link counts by its words
  // and not its target, and an image (![caption](…)) counts nothing. A word is
  // a run of letters or digits, with an apostrophe or a hyphen inside it
  // ("don't", "well-known" are one each). Letters are any script's; a script
  // written without spaces (Chinese, Japanese) counts a run as one word.

  var WORD = /[\p{L}\p{N}\p{M}]+(?:['’‘\-‐][\p{L}\p{N}\p{M}]+)*/gu;

  // Markdown as a reader reads it, as one string of words and spaces.
  function readable(markdown) {
    return String(markdown === undefined || markdown === null ? '' : markdown)
      .replace(/\r\n?/g, '\n')
      .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, ' ')
      .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
      .replace(/<(?:https?|mailto):[^>\s]*>/gi, ' ')
      .replace(/https?:\/\/[^\s)]+/gi, ' ');
  }

  // The words in a Markdown text.
  function count(markdown) {
    var found = readable(markdown).match(WORD);
    return found ? found.length : 0;
  }

  // The sum of a list of counts (or of things' `words`).
  function total(list) {
    return (list || []).reduce(function (sum, item) {
      var n = typeof item === 'number' ? item : item && item.words;
      return sum + (typeof n === 'number' && isFinite(n) ? n : 0);
    }, 0);
  }

  // A count as a reader reads it: "1 word", "12,345 words".
  function text(n) {
    n = Math.max(0, Math.round(Number(n) || 0));
    return (n === 1 ? '1' : n.toLocaleString('en-GB')) + (n === 1 ? ' word' : ' words');
  }

  var api = { count: count, total: total, text: text };

  if (typeof window !== 'undefined') {
    window.Muse = window.Muse || {};
    window.Muse.words = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
