(function () {
  'use strict';

  // The audit log on screen (planning/the-palaestra-design.md §13.3; CY7, D12;
  // P-403 / #1030). Every change the Palaestra makes is already an entry in
  // `palaestra_audit` (P-201 onwards); this reads them, read only, newest
  // first, 50 at a time with More:
  //
  //   Palaestra.audit.show()               // the Audit screen: app admins, every entry
  //   Palaestra.audit.showLeague(current)  // a league's Audit tab: its admins, its entries
  //
  // Filters: the league (the screen only), the action, who did it and a date
  // range, each a where clause with `at` descending, so each combination has an
  // index (firestore.indexes.json). The rules stay as they were (D1): a league's
  // admin must ask for their league's entries by `leagueId`, which the tab does.
  //
  // An entry says who (their linked player; "You"; `mcp:<uid>` as "Claude, by
  // the connector"), what in words, to what (linked to its league or match),
  // when, and the fields that changed from `before` to `after` (D12). A match's
  // per-rack entries (`match.game`, `match.undo`) fold under one line for the
  // match, opened to see them. Nothing is written from here.

  var Palaestra = window.Palaestra;
  var state = Palaestra.state;
  var $ = Palaestra.$;
  var el = Palaestra.el;

  var PAGE = 50; // entries shown at a time (one more is read, to know there are more)
  var PLAYER_LIMIT = 500;
  var LEAGUE_LIMIT = 100;
  var SHOWN_CHANGES = 8; // fields listed under an entry before "and N more"
  var NO_LEAGUE = '_none'; // the League filter's "Outside any league"

  // What each action did, as a phrase after who did it.
  var WORDS = {
    'league.create': 'made the league',
    'league.cycle': 'moved the cycle on',
    'league.players': 'changed who plays in the league',
    'league.sweep': 'swept the overdue pairings',
    'league.update': 'changed the league’s settings',
    'match.edit': 'corrected a score',
    'match.forfeit': 'recorded a forfeit',
    'match.game': 'scored a rack',
    'match.games': 'edited a match’s racks',
    'match.result': 'recorded a result',
    'match.start': 'started a match',
    'match.undo': 'undid a rack',
    'match.void': 'voided a match',
    'pairing.waive': 'waived a pairing',
    'player.create': 'added a player',
    'player.invite': 'invited a player',
    'player.link': 'linked a player to an account',
    'player.merge': 'merged two players',
    'player.unlink': 'unlinked a player’s account',
    'player.update': 'changed a player',
    'ratings.recompute': 'refitted the ratings',
  };

  var RACK_ACTIONS = ['match.game', 'match.undo'];

  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many || one + 's');
  }

  function words(action) {
    return WORDS[action] || 'did ' + action;
  }

  function capital(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  // The actions the Action filter offers, by their words.
  function actionOptions() {
    return Object.keys(WORDS)
      .map(function (action) {
        return { value: action, label: capital(words(action)) };
      })
      .sort(function (x, y) {
        return x.label.localeCompare(y.label);
      });
  }

  function millis(at) {
    if (at && typeof at.toMillis === 'function') return at.toMillis();
    return typeof at === 'number' ? at : 0;
  }

  // ── Values, as words ──────────────────────────────

  // A field's path as words; a part that is a player's id (a score's keys) is their name.
  function humanize(path, names) {
    return path
      .split('.')
      .map(function (part) {
        return names[part] || part.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
      })
      .join(' › ');
  }

  // An object as `[path, value]` pairs, its own objects opened to three deep;
  // arrays and scalars are values.
  function flatten(value, prefix, depth, out) {
    Object.keys(value).forEach(function (key) {
      var v = value[key];
      var path = prefix ? prefix + '.' + key : key;
      if (v && typeof v === 'object' && !Array.isArray(v) && depth < 3) {
        flatten(v, path, depth + 1, out);
      } else {
        out.push([path, v]);
      }
    });
    return out;
  }

  function flat(value) {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? flatten(value, '', 1, [])
      : [];
  }

  function clip(text, n) {
    return text.length > n ? text.slice(0, n - 1) + '…' : text;
  }

  // ── One reading of the log ────────────────────────

  function mount(host, opts) {
    var scope = opts.scope;
    var fixedLeague = opts.leagueId || '';
    var dir = { names: {}, uidNames: {}, leagues: {} };
    if (fixedLeague) dir.leagues[fixedLeague] = opts.leagueName || 'this league';
    var filters = { league: fixedLeague, action: '', actor: '', from: '', to: '' };
    var entries = [];
    var last = null; // the last entry's snapshot, where More carries on
    var more = false;
    var token = 0; // a newer read makes an older one's answer stale
    var controls = {};

    function id(name) {
      return 'pal-audit-' + scope + '-' + name;
    }

    // ── Who, what, to what ──
    function nameOf(playerId) {
      return dir.names[playerId] || 'a player';
    }

    function whoText(actor) {
      if (String(actor).indexOf('mcp:') === 0) return 'Claude, by the connector';
      if (actor === state.uid) return 'You';
      return dir.uidNames[actor] || 'Someone (' + String(actor).slice(0, 6) + ')';
    }

    // The two players an entry is about, where it says: a match's `playerIds`
    // or the keys of its score.
    function playersOf(entry) {
      var sides = [entry.after, entry.before];
      for (var i = 0; i < sides.length; i++) {
        var side = sides[i];
        if (!side || typeof side !== 'object') continue;
        if (Array.isArray(side.playerIds) && side.playerIds.length === 2) return side.playerIds;
        if (side.score && typeof side.score === 'object' && Object.keys(side.score).length === 2) {
          return Object.keys(side.score);
        }
        if (typeof side.a === 'string' && typeof side.b === 'string') return [side.a, side.b];
      }
      return null;
    }

    function versus(ids) {
      return nameOf(ids[0]) + ' v ' + nameOf(ids[1]);
    }

    function leagueName(leagueId) {
      return dir.leagues[leagueId] || 'a league';
    }

    // What an entry is about, as text, and where it links.
    function targetOf(entry) {
      var t = entry.target || {};
      var leagueId = entry.leagueId;
      if (t.type === 'match') {
        var ids = playersOf(entry);
        return {
          text: ids ? versus(ids) : 'a match',
          href: leagueId ? '#league/' + leagueId + '/matches/' + t.id : '',
        };
      }
      if (t.type === 'league') {
        return { text: leagueName(t.id), href: '#league/' + t.id };
      }
      if (t.type === 'pairing') {
        var parts = String(t.id).split('_');
        return {
          text: parts.length === 2 ? versus(parts) : 'a pairing',
          href: leagueId ? '#league/' + leagueId : '',
        };
      }
      if (t.type === 'player') {
        return { text: dir.names[t.id] || 'a player', href: '' };
      }
      if (t.type === 'ratings') return { text: 'every player’s rating', href: '' };
      return { text: '', href: '' };
    }

    // A value, as the page would say it: a player's id as their name.
    function say(value) {
      if (value === null || value === undefined) return 'nothing';
      if (typeof value === 'boolean') return value ? 'yes' : 'no';
      if (typeof value === 'number') return String(Math.round(value * 100) / 100);
      if (typeof value === 'string') return clip(dir.names[value] || value, 80);
      if (Array.isArray(value)) {
        if (!value.length) return 'none';
        return clip(
          value
            .map(function (v) {
              return v && typeof v === 'object' ? JSON.stringify(v) : say(v);
            })
            .join(', '),
          80
        );
      }
      return clip(JSON.stringify(value), 80);
    }

    // The fields that changed, `before` to `after` (D12), as lines.
    function changes(entry) {
      var before = {};
      var after = {};
      flat(entry.before).forEach(function (pair) {
        before[pair[0]] = pair[1];
      });
      flat(entry.after).forEach(function (pair) {
        after[pair[0]] = pair[1];
      });
      var keys = Object.keys(before)
        .concat(
          Object.keys(after).filter(function (k) {
            return !(k in before);
          })
        )
        .filter(function (k) {
          return JSON.stringify(before[k]) !== JSON.stringify(after[k]);
        });
      return keys.map(function (k) {
        var hadBefore = k in before;
        var hasAfter = k in after;
        var text;
        if (hadBefore && hasAfter) text = say(before[k]) + ' → ' + say(after[k]);
        else if (hasAfter) text = say(after[k]);
        else text = 'removed (was ' + say(before[k]) + ')';
        return { label: humanize(k, dir.names), text: text };
      });
    }

    // ── Drawing ──
    function entryNode(entry) {
      var item = el('li', 'pal-card pal-audit-entry');
      item.dataset.id = entry.id;
      item.dataset.action = entry.action;
      var line = el('p', 'pal-audit-line');
      line.appendChild(el('strong', 'pal-audit-who', whoText(entry.actor)));
      line.appendChild(document.createTextNode(' ' + words(entry.action)));
      var target = targetOf(entry);
      if (target.text && !(entry.target.type === 'ratings')) {
        line.appendChild(document.createTextNode(': '));
        if (target.href) {
          var link = el('a', 'pal-link pal-audit-target', target.text);
          link.href = target.href;
          line.appendChild(link);
        } else {
          line.appendChild(el('span', 'pal-audit-target', target.text));
        }
      }
      item.appendChild(line);

      var tags = el('p', 'pal-league-tags');
      if (scope === 'app') {
        tags.appendChild(
          el('span', 'pal-tag', entry.leagueId ? leagueName(entry.leagueId) : 'No league')
        );
      }
      var when = new Date(entry.ms);
      var time = el(
        'time',
        'pal-tag pal-audit-time',
        entry.ms
          ? when.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
          : 'just now'
      );
      if (entry.ms) time.setAttribute('datetime', when.toISOString());
      tags.appendChild(time);
      item.appendChild(tags);

      var changed = changes(entry);
      if (changed.length) {
        var list = el('ul', 'pal-audit-changes');
        changed.slice(0, SHOWN_CHANGES).forEach(function (c) {
          var row = el('li', 'pal-audit-change');
          row.appendChild(el('span', 'pal-audit-field', c.label + ': '));
          row.appendChild(document.createTextNode(c.text));
          list.appendChild(row);
        });
        if (changed.length > SHOWN_CHANGES) {
          list.appendChild(
            el('li', 'pal-hint', 'and ' + plural(changed.length - SHOWN_CHANGES, 'more change'))
          );
        }
        item.appendChild(list);
      }
      return item;
    }

    // The loaded entries in order, a match's rack entries (two or more) gathered
    // under one line at the newest of them.
    function groups() {
      var out = [];
      var folds = {};
      entries.forEach(function (entry) {
        var rack =
          RACK_ACTIONS.indexOf(entry.action) !== -1 &&
          entry.target &&
          entry.target.type === 'match';
        if (!rack) {
          out.push({ entry: entry });
          return;
        }
        var key = entry.target.id;
        if (!folds[key]) {
          folds[key] = { match: key, entries: [] };
          out.push(folds[key]);
        }
        folds[key].entries.push(entry);
      });
      return out.map(function (g) {
        return g.entries && g.entries.length === 1 ? { entry: g.entries[0] } : g;
      });
    }

    function foldNode(group) {
      var details = el('details', 'pal-card pal-audit-fold');
      details.dataset.match = group.match;
      var scored = group.entries.filter(function (e) {
        return e.action === 'match.game';
      }).length;
      var undone = group.entries.length - scored;
      var first = group.entries[0];
      var ids = null;
      group.entries.forEach(function (e) {
        ids = ids || playersOf(e);
      });
      var summary = el('summary', 'pal-audit-summary');
      summary.appendChild(
        el(
          'span',
          '',
          'Racks of ' +
            (ids ? versus(ids) : 'a match') +
            ': ' +
            scored +
            ' scored' +
            (undone ? ', ' + undone + ' undone' : '')
        )
      );
      if (scope === 'app' && first.leagueId) {
        summary.appendChild(el('span', 'pal-tag', leagueName(first.leagueId)));
      }
      details.appendChild(summary);
      var list = el('ul', 'pal-audit-list');
      group.entries.forEach(function (e) {
        list.appendChild(entryNode(e));
      });
      details.appendChild(list);
      return details;
    }

    function drawList() {
      controls.list.textContent = '';
      groups().forEach(function (g) {
        controls.list.appendChild(g.entry ? entryNode(g.entry) : foldNode(g));
      });
      var n = entries.length;
      controls.count.textContent = n
        ? plural(n, 'entry', 'entries') + ' shown' + (more ? '.' : ', all there are.')
        : '';
      Palaestra.show(controls.empty, !n && !controls.busy);
      Palaestra.show(controls.more, more);
      controls.more.disabled = false;
    }

    // Who the Who filter offers: the players linked to an account, "You", and
    // anyone else seen in what is loaded.
    function drawWho() {
      var keep = filters.actor;
      var seen = {};
      var options = [{ value: '', label: 'Anyone' }];
      function add(uid, label) {
        if (!uid || seen[uid]) return;
        seen[uid] = true;
        options.push({ value: uid, label: label });
      }
      add(state.uid, 'You');
      Object.keys(dir.uidNames)
        .sort(function (x, y) {
          return dir.uidNames[x].localeCompare(dir.uidNames[y]);
        })
        .forEach(function (uid) {
          add(uid, dir.uidNames[uid]);
        });
      entries.forEach(function (entry) {
        var uid = String(entry.actor).replace(/^mcp:/, '');
        add(uid, whoText(uid));
      });
      fill(controls.actor, options, keep);
    }

    function fill(select, options, value) {
      select.textContent = '';
      options.forEach(function (o) {
        var option = el('option', '', o.label);
        option.value = o.value;
        select.appendChild(option);
      });
      select.value = value;
      if (select.value !== value) select.value = '';
    }

    // The query for what is filtered, newest first (an index for each).
    function query() {
      var q = state.db.collection(Palaestra.COLLECTIONS.audit);
      if (filters.league === NO_LEAGUE) q = q.where('leagueId', '==', null);
      else if (filters.league) q = q.where('leagueId', '==', filters.league);
      if (filters.action) q = q.where('action', '==', filters.action);
      if (filters.actor) q = q.where('actor', 'in', [filters.actor, 'mcp:' + filters.actor]);
      if (filters.from) q = q.where('at', '>=', new Date(filters.from + 'T00:00:00'));
      if (filters.to) {
        var end = new Date(filters.to + 'T00:00:00');
        end.setDate(end.getDate() + 1);
        q = q.where('at', '<', end);
      }
      return q.orderBy('at', 'desc');
    }

    function load(append) {
      var mine = ++token;
      controls.busy = true;
      Palaestra.say(controls.error, '');
      controls.more.disabled = true;
      var q = query();
      if (append && last) q = q.startAfter(last);
      return q
        .limit(PAGE + 1)
        .get()
        .then(
          function (snapshot) {
            if (mine !== token) return;
            controls.busy = false;
            var docs = snapshot.docs.slice();
            more = docs.length > PAGE;
            if (more) docs = docs.slice(0, PAGE);
            if (!append) entries = [];
            docs.forEach(function (doc) {
              var data = doc.data();
              data.id = doc.id;
              data.ms = millis(data.at);
              entries.push(data);
            });
            last = docs.length ? docs[docs.length - 1] : append ? last : null;
            drawWho();
            drawList();
          },
          function (err) {
            if (mine !== token) return;
            controls.busy = false;
            Palaestra.say(
              controls.error,
              'The audit log couldn’t be read: ' + ((err && err.message) || err)
            );
            drawList();
          }
        );
    }

    function reload() {
      last = null;
      return load(false);
    }

    // ── The form ──
    function select(name, label, options, value, key) {
      var node = el('select', 'pal-input');
      fill(node, options, value);
      node.addEventListener('change', function () {
        filters[key] = node.value;
        reload();
      });
      controls[key] = node;
      return Palaestra.field(id(name), label, node);
    }

    function date(name, label, key) {
      var node = Palaestra.input('date', filters[key]);
      node.addEventListener('change', function () {
        filters[key] = node.value;
        reload();
      });
      controls[key] = node;
      return Palaestra.field(id(name), label, node);
    }

    function build() {
      host.textContent = '';
      var form = el('div', 'pal-card pal-form pal-audit-filters');
      form.setAttribute('role', 'group');
      form.setAttribute('aria-label', 'Filter the audit log');
      if (scope === 'app') {
        var leagues = [
          { value: '', label: 'Every league' },
          { value: NO_LEAGUE, label: 'Outside any league' },
        ];
        Object.keys(dir.leagues)
          .sort(function (x, y) {
            return dir.leagues[x].localeCompare(dir.leagues[y]);
          })
          .forEach(function (leagueId) {
            leagues.push({ value: leagueId, label: dir.leagues[leagueId] });
          });
        form.appendChild(select('league', 'League', leagues, filters.league, 'league'));
      }
      form.appendChild(
        select(
          'action',
          'Action',
          [{ value: '', label: 'Every action' }].concat(actionOptions()),
          filters.action,
          'action'
        )
      );
      form.appendChild(
        select('actor', 'Who', [{ value: '', label: 'Anyone' }], filters.actor, 'actor')
      );
      form.appendChild(date('from', 'From', 'from'));
      form.appendChild(date('to', 'To', 'to'));
      var clear = el('button', 'pal-btn', 'Clear filters');
      clear.type = 'button';
      clear.addEventListener('click', function () {
        filters = { league: fixedLeague, action: '', actor: '', from: '', to: '' };
        build();
        reload();
      });
      form.appendChild(clear);
      host.appendChild(form);

      controls.error = el('p', 'pal-error hidden');
      controls.error.setAttribute('role', 'alert');
      host.appendChild(controls.error);
      controls.count = el('p', 'pal-hint pal-audit-count');
      controls.count.id = id('count');
      controls.count.setAttribute('role', 'status');
      host.appendChild(controls.count);
      controls.list = el('ul', 'pal-audit-list');
      controls.list.id = id('list');
      host.appendChild(controls.list);
      controls.empty = el('div', 'pal-card pal-empty hidden');
      controls.empty.id = id('empty');
      controls.empty.appendChild(el('p', 'pal-empty-title', 'No entries match.'));
      controls.empty.appendChild(
        el('p', '', 'Every change the Palaestra makes is written here. Try other filters.')
      );
      host.appendChild(controls.empty);
      controls.more = el('button', 'pal-btn hidden', 'More');
      controls.more.type = 'button';
      controls.more.id = id('more');
      controls.more.addEventListener('click', function () {
        load(true);
      });
      host.appendChild(controls.more);
    }

    // ── Names, then the first page ──
    function names() {
      var reads = [state.db.collection(Palaestra.COLLECTIONS.players).limit(PLAYER_LIMIT).get()];
      if (scope === 'app') {
        reads.push(state.db.collection(Palaestra.COLLECTIONS.leagues).limit(LEAGUE_LIMIT).get());
      }
      return Promise.all(reads).then(
        function (snaps) {
          snaps[0].forEach(function (doc) {
            var data = doc.data();
            dir.names[doc.id] = data.name || 'a player';
            if (data.uid) dir.uidNames[data.uid] = data.name || 'a player';
          });
          if (snaps[1]) {
            snaps[1].forEach(function (doc) {
              dir.leagues[doc.id] = doc.data().name || 'a league';
            });
          }
        },
        function () {
          // Without names the entries still read, by what they say.
        }
      );
    }

    host.textContent = '';
    host.appendChild(el('p', 'pal-hint', 'Reading the audit log…'));
    return names().then(function () {
      build();
      drawWho();
      return reload();
    });
  }

  Palaestra.audit = {
    show: function () {
      return mount($('pal-audit-host'), { scope: 'app' });
    },
    showLeague: function (current) {
      return mount($('pal-audit-league'), {
        scope: 'league',
        leagueId: current.id,
        leagueName: current.data && current.data.name,
      });
    },
  };
})();
