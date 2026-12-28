(function () {
  'use strict';

  var Pantheon = (window.Pantheon = window.Pantheon || {});

  // The Audit tab (S-407): `admin_audit`, newest first, written by the admin
  // callables (functions/admin/audit.js) and read here under the rules.

  var PAGE = 50;

  function list(names) {
    return names && names.length ? names.join(', ') : 'none';
  }

  function minus(a, b) {
    return (a || []).filter(function (x) {
      return (b || []).indexOf(x) === -1;
    });
  }

  function accessChange(before, after) {
    var parts = [];
    var added = minus(after.apps, before.apps);
    var removed = minus(before.apps, after.apps);
    if (added.length) parts.push('gave ' + list(added));
    if (removed.length) parts.push('took away ' + list(removed));
    return parts.join('; ') || 'saved app access with no change';
  }

  // What an entry says was done, in words. The person it was done to is shown
  // beside it.
  var WORDS = {
    'admin.grant': function () {
      return 'made an admin';
    },
    'admin.remove': function () {
      return 'took away admin';
    },
    'access.set': accessChange,
    'role.set': function (before, after) {
      return after.role
        ? 'set the ' + after.appId + ' role to ' + after.role
        : 'took away the ' + after.appId + ' role';
    },
    'user.disable': function () {
      return 'disabled the account';
    },
    'user.enable': function () {
      return 'enabled the account';
    },
    'user.invite': function (before, after) {
      return 'invited, with apps: ' + list(after.apps);
    },
    'factors.reset': function (before) {
      return (
        'reset sign-in: authenticator ' +
        (before.authenticators ? 'removed' : 'none') +
        ', passkeys removed: ' +
        list(before.passkeys)
      );
    },
  };

  function cell(className, text) {
    var span = document.createElement('span');
    span.className = className;
    span.textContent = text;
    return span;
  }

  function name(who) {
    return (who && (who.email || who.uid)) || 'unknown';
  }

  Pantheon.auditTab = {
    describe: function (entry) {
      var words = WORDS[entry.action];
      return words ? words(entry.before || {}, entry.after || {}) : entry.action;
    },

    row: function (entry) {
      var li = document.createElement('li');
      li.className = 'audit-entry';
      li.appendChild(cell('audit-when', entry.at ? entry.at.toDate().toLocaleString() : ''));
      li.appendChild(cell('audit-target', name(entry.target)));
      var what = cell('audit-what', Pantheon.auditTab.describe(entry) + ' ');
      if (entry.failed) what.appendChild(cell('badge badge-error', 'Did not finish'));
      li.appendChild(what);
      li.appendChild(cell('audit-actor', 'by ' + name(entry.actor)));
      return li;
    },

    load: function (options) {
      var more = !!(options && options.more);
      var state = Pantheon.state.audit;
      if (state.loading) return;
      state.loading = true;

      var listEl = document.getElementById('audit-list');
      var loadingEl = document.getElementById('audit-loading');
      var errorEl = document.getElementById('audit-error');
      var moreBtn = document.getElementById('audit-load-more');
      loadingEl.classList.remove('hidden');
      errorEl.classList.add('hidden');
      moreBtn.classList.add('hidden');

      var query = Pantheon.state.db.collection('admin_audit').orderBy('at', 'desc');
      if (more && state.last) query = query.startAfter(state.last);
      query
        .limit(PAGE)
        .get()
        .then(function (snap) {
          if (!more) listEl.innerHTML = '';
          snap.docs.forEach(function (doc) {
            listEl.appendChild(Pantheon.auditTab.row(doc.data()));
          });
          state.last = snap.docs[snap.docs.length - 1] || state.last;
          if (!listEl.children.length) {
            var empty = document.createElement('li');
            empty.className = 'users-empty';
            empty.textContent = 'Nothing recorded yet.';
            listEl.appendChild(empty);
          }
          moreBtn.classList.toggle('hidden', snap.docs.length < PAGE);
        })
        .catch(function (err) {
          errorEl.textContent = 'Error loading the log: ' + (err.message || 'Unknown error');
          errorEl.classList.remove('hidden');
          // Whatever is listed stays, and can be asked for again.
          moreBtn.classList.toggle('hidden', !more);
        })
        .then(function () {
          state.loading = false;
          loadingEl.classList.add('hidden');
        });
    },
  };
})();
