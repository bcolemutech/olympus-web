// Passwords on the Account page and the reset page (S-402; the policy is LG2):
// at least 12 characters and at most 4096, no rules on character types, and a
// password that has leaked is refused. Google enforces the length on its side
// (`scripts/password-policy.cjs`); the breach check is ours, with Have I Been
// Pwned's range API: only the first 5 characters of the password's SHA-1 leave
// the browser (k-anonymity), and the reply is padded so its size tells nothing.
//
//   window.OlympusPassword.validate(password) → { ok, reason, message }
(function () {
  'use strict';

  var MIN = 12;
  var MAX = 4096;
  var RANGE_URL = 'https://api.pwnedpasswords.com/range/';

  var WORDS = {
    short: 'Use at least ' + MIN + ' characters. A few words in a row make a good one.',
    long: 'That is too long: ' + MAX + ' characters at most.',
    breached:
      'That password has appeared in a data breach, so anyone can try it. Choose a different one.',
  };

  // Length is what counts (NIST SP 800-63B): no rules on upper case or symbols.
  function check(password) {
    var length = String(password || '').length;
    if (length < MIN) return { ok: false, reason: 'short', message: WORDS.short };
    if (length > MAX) return { ok: false, reason: 'long', message: WORDS.long };
    return { ok: true, reason: null, message: '' };
  }

  // 0 (too short) to 3 (strong), by length, a step down for a password made of
  // very few different characters ("aaaaaaaaaaaaaaaa").
  function strength(password) {
    var text = String(password || '');
    if (text.length < MIN) return { score: 0, label: text ? 'Too short' : '' };
    var score = text.length >= 20 ? 3 : text.length >= 16 ? 2 : 1;
    if (new Set(text).size < 6) score = Math.max(1, score - 1);
    return { score: score, label: ['', 'Okay', 'Good', 'Strong'][score] };
  }

  async function sha1Hex(text) {
    var bytes = new TextEncoder().encode(text);
    var digest = await crypto.subtle.digest('SHA-1', bytes);
    return Array.from(new Uint8Array(digest))
      .map(function (b) {
        return b.toString(16).padStart(2, '0');
      })
      .join('')
      .toUpperCase();
  }

  // How many times the password is in the breach list, or null if the list
  // could not be asked (offline, blocked): the caller decides what that means.
  async function breachCount(password) {
    try {
      var hash = await sha1Hex(password);
      var res = await fetch(RANGE_URL + hash.slice(0, 5), { headers: { 'Add-Padding': 'true' } });
      if (!res.ok) return null;
      var suffix = hash.slice(5);
      var lines = (await res.text()).split(/\r?\n/);
      for (var i = 0; i < lines.length; i++) {
        var parts = lines[i].trim().split(':');
        if (parts[0] === suffix) return parseInt(parts[1], 10) || 0;
      }
      return 0;
    } catch {
      return null;
    }
  }

  // The whole check, for a new password. A breach list that cannot be reached
  // does not stop a password the length rule accepts (`checked: false`).
  async function validate(password) {
    var length = check(password);
    if (!length.ok) return Object.assign({ checked: true }, length);
    var count = await breachCount(password);
    if (count === null) return { ok: true, reason: null, message: '', checked: false };
    if (count > 0) return { ok: false, reason: 'breached', message: WORDS.breached, checked: true };
    return { ok: true, reason: null, message: '', checked: true };
  }

  // A meter under a password field: its bar and its word follow what is typed.
  function attachMeter(input, bar, label) {
    function update() {
      var result = strength(input.value);
      bar.setAttribute('data-score', String(result.score));
      bar.style.setProperty('--fill', (result.score / 3) * 100 + '%');
      label.textContent = result.label;
    }
    input.addEventListener('input', update);
    update();
  }

  window.OlympusPassword = {
    MIN: MIN,
    MAX: MAX,
    WORDS: WORDS,
    check: check,
    strength: strength,
    breachCount: breachCount,
    validate: validate,
    attachMeter: attachMeter,
  };
})();
