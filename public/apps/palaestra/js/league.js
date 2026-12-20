(function () {
  'use strict';

  // A league's page (planning/the-palaestra-design.md §13.2, §13.3; P-202 /
  // #959): tabs Standings · Matches · Players · Tournaments, and for its
  // admins (an app admin, or one named in the league's `admins`) a Settings
  // tab. Standings is standings.js's (P-206) and Matches matches.js's
  // (P-205); Tournaments is tournaments.js's (P-504). Players lists the members with
  // their tier, each opening their profile (profile.js, P-206), and lets an
  // admin add and remove them. The page only reads; every change
  // is a callable's (§9), and the page says what came back, in words.
  //
  // Under the title, where the league is in its cycle (P-401 / #1028; §7.1):
  // the cycle, how many of its pairings are played and when it moves on, or
  // "All cycles played" at its limit (CY6), worked out by cycles.js from the
  // pairings, which are read again each time a tab opens. Settings has
  // **Advance cycle** for its admins, which asks first. Its admins also have a
  // Maintenance tab (maintenance.js, P-402 / #1029): the overdue sweep.

  var Palaestra = window.Palaestra;
  var state = Palaestra.state;
  var config = Palaestra.config;
  var $ = Palaestra.$;
  var el = Palaestra.el;
  var field = Palaestra.field;
  var input = Palaestra.input;
  var call = Palaestra.call;

  var LIMITS = config.LEAGUE_LIMITS;
  var MEMBERS_LIMIT = 200;
  var PICKER_LIMIT = 500;
  var TABS = ['standings', 'matches', 'players', 'tournaments', 'maintenance', 'audit', 'settings'];
  var ADMIN_TABS = ['maintenance', 'audit', 'settings'];

  var current = null; // { id, data, members, pairings, admin } while a league is shown
  var tab = 'standings';
  var sub = ''; // Matches: '' the list, 'new' the setup, or a match ID; Players: a profile; Tournaments: 'new' or a tournament ID
  var extra = ''; // the opponent chosen in the setup (from Play next)

  function plural(n, one, many) {
    return n === 1 ? '1 ' + one : n + ' ' + (many || one + 's');
  }

  function tierText(player) {
    var tier = config.tierFor(player.displayRating);
    return tier ? 'Tier ' + tier.tier + ' · ' + tier.name : '';
  }

  // ── Loading ─────────────────────────────────────
  function load(id) {
    var leagueRef = state.db.collection(Palaestra.COLLECTIONS.leagues).doc(id);
    var leagueRead = leagueRef.get();
    var membersRead = state.db
      .collection(Palaestra.COLLECTIONS.players)
      .where('leagueIds', 'array-contains', id)
      .limit(MEMBERS_LIMIT)
      .get();
    var pairingsRead = leagueRef.collection('pairings').get();
    return Promise.all([leagueRead, membersRead, pairingsRead]).then(function (results) {
      var doc = results[0];
      if (!doc.exists) throw new Error('There is no such league.');
      var data = doc.data();
      var members = [];
      results[1].forEach(function (p) {
        var player = p.data();
        player.id = p.id;
        members.push(player);
      });
      members.sort(function (a, b) {
        return String(a.name).localeCompare(String(b.name));
      });
      current = {
        id: id,
        data: data,
        members: members,
        pairings: pairingsOf(results[2]),
        admin:
          state.roles.appAdmin ||
          (Array.isArray(data.admins) && data.admins.indexOf(state.uid) !== -1),
      };
    });
  }

  function pairingsOf(snapshot) {
    var list = [];
    snapshot.forEach(function (doc) {
      var p = doc.data();
      p.id = doc.id;
      list.push(p);
    });
    return list;
  }

  // The league and its pairings read again, for the cycle line and the match
  // setup: a result on the Matches tab moves them on.
  function refresh() {
    if (!current) return Promise.resolve();
    var shown = current;
    var leagueRef = state.db.collection(Palaestra.COLLECTIONS.leagues).doc(shown.id);
    return Promise.all([leagueRef.get(), leagueRef.collection('pairings').get()]).then(
      function (results) {
        if (current !== shown) return;
        if (results[0].exists) shown.data = results[0].data();
        shown.pairings = pairingsOf(results[1]);
        drawCycle();
        drawCycleAdmin();
      }
    );
  }

  // ── Drawing ─────────────────────────────────────
  // Where the league is in its cycle, in words, with a bar for the share.
  function drawCycle() {
    var node = $('pal-league-cycle');
    node.textContent = '';
    var p = Palaestra.cycles.progress(current.data, current.pairings || []);
    Palaestra.show(node, p.total > 0);
    if (!p.total) return;
    var pct = function (n) {
      return Math.round(n * 100) + '%';
    };
    var text;
    if (p.complete) {
      text =
        'All ' +
        plural(p.limit, 'cycle') +
        ' played.' +
        (current.data.status === 'archived' ? '' : ' An admin can archive the league.');
    } else {
      text =
        'Cycle ' +
        p.cycle +
        (p.limit !== null ? ' of ' + p.limit : '') +
        ' · ' +
        p.settled +
        ' of ' +
        plural(p.total, 'pairing') +
        ' played (' +
        pct(p.share) +
        ')' +
        (p.limit !== null && p.cycle >= p.limit
          ? ' · the last cycle'
          : ' · moves on at ' + pct(p.threshold));
    }
    node.appendChild(el('span', '', text));
    if (!p.complete) {
      var bar = el('progress');
      bar.max = p.total;
      bar.value = p.settled;
      bar.setAttribute('aria-hidden', 'true'); // said in words above
      node.appendChild(bar);
    }
  }

  // Settings' card to move the cycle on by hand, for the league's admins:
  // one cycle, asked first, never past the limit (D8, CY6).
  function drawCycleAdmin() {
    var node = $('pal-cycle-admin');
    node.textContent = '';
    var p = Palaestra.cycles.progress(current.data, current.pairings || []);
    var atLimit = p.limit !== null && p.cycle >= p.limit;
    var open = current.admin && current.data.status !== 'archived';
    Palaestra.show(node, open);
    if (!open) return;
    node.appendChild(el('h2', 'pal-form-title', 'Cycle'));
    node.appendChild(
      el(
        'p',
        'pal-hint',
        atLimit
          ? 'The league is in its last cycle (' +
              p.limit +
              '). Raise the cycle limit below to play on.'
          : 'The league is in cycle ' +
              p.cycle +
              ' and moves on by itself when ' +
              Math.round(p.threshold * 100) +
              '% of its pairings are played. Move it on now if you would rather not wait: every pairing then owes one more cycle.'
      )
    );
    if (atLimit) return;
    var actions = el('div', 'pal-actions');
    var go = el('button', 'pal-btn', 'Advance to cycle ' + (p.cycle + 1));
    go.type = 'button';
    go.id = 'pal-cycle-advance';
    go.addEventListener('click', function () {
      actions.textContent = '';
      actions.appendChild(
        el(
          'p',
          'pal-hint',
          'Move ' +
            String(current.data.name || 'the league') +
            ' on to cycle ' +
            (p.cycle + 1) +
            ' now, with ' +
            p.settled +
            ' of ' +
            p.total +
            ' pairings played? It can’t be moved back.'
        )
      );
      var yes = el('button', 'pal-btn pal-btn-primary pal-btn-small', 'Advance');
      yes.type = 'button';
      yes.id = 'pal-cycle-confirm';
      var no = el('button', 'pal-btn pal-btn-small', 'Not now');
      no.type = 'button';
      no.addEventListener('click', drawCycleAdmin);
      yes.addEventListener('click', function () {
        yes.disabled = no.disabled = true;
        Palaestra.say($('pal-league-error'), '');
        call('palaestraAdvanceCycle', { leagueId: current.id }).then(
          function (result) {
            var reply = result.data || {};
            return reopen().then(function () {
              Palaestra.say($('pal-league-status'), reply.message || 'Moved on.');
            });
          },
          function (err) {
            drawCycleAdmin();
            Palaestra.say($('pal-league-error'), err.message || 'That didn’t work.');
          }
        );
      });
      actions.appendChild(yes);
      actions.appendChild(no);
      no.focus();
    });
    actions.appendChild(go);
    node.appendChild(actions);
  }

  function drawHead() {
    var data = current.data;
    $('pal-league-title').textContent = String(data.name || 'Unnamed league');
    var tags = $('pal-league-tags');
    tags.textContent = '';
    var role = state.roles.appAdmin ? 'App admin' : current.admin ? 'League admin' : 'Player';
    tags.appendChild(el('span', 'pal-tag', role));
    tags.appendChild(el('span', 'pal-tag', data.status === 'archived' ? 'Archived' : 'Active'));
    tags.appendChild(el('span', 'pal-tag', plural(current.members.length, 'player')));
    $('pal-league-back').textContent = state.roles.appAdmin ? '← Leagues' : '← The Palaestra';
    drawCycle();
  }

  function drawTabs() {
    var shown = TABS.indexOf(tab) !== -1 && (ADMIN_TABS.indexOf(tab) === -1 || current.admin);
    if (!shown) tab = 'standings';
    document.querySelectorAll('#pal-league-tabs [data-tab]').forEach(function (button) {
      var name = button.dataset.tab;
      var visible = ADMIN_TABS.indexOf(name) === -1 || current.admin;
      Palaestra.show(button, visible);
      var selected = name === tab;
      button.setAttribute('aria-selected', selected ? 'true' : 'false');
      button.tabIndex = selected ? 0 : -1;
      Palaestra.show($('pal-tab-' + name), selected);
    });
    if (tab === 'standings') Palaestra.standings.show(current);
    if (tab === 'matches') Palaestra.matches.show(current, sub, extra);
    if (tab === 'tournaments') Palaestra.tournaments.show(current, sub, extra);
    if (tab === 'maintenance') Palaestra.maintenance.show(current);
    if (tab === 'audit') Palaestra.audit.showLeague(current);
    var profile = tab === 'players' && !!sub;
    Palaestra.show($('pal-members-view'), !profile);
    Palaestra.show($('pal-profile'), profile);
    if (profile) Palaestra.profile.show(current, sub);
  }

  function memberCard(player) {
    var item = el('li', 'pal-card pal-player');
    item.dataset.id = player.id;
    var head = el('div', 'pal-player-head');
    var title = el('h3', 'pal-player-name');
    var link = el('a', 'pal-link', player.name);
    link.href = '#league/' + current.id + '/players/' + player.id;
    title.appendChild(link);
    head.appendChild(title);
    if (player.nickname) head.appendChild(el('span', 'pal-nickname', '“' + player.nickname + '”'));
    item.appendChild(head);
    var tags = el('p', 'pal-league-tags');
    tags.appendChild(el('span', 'pal-tag', tierText(player)));
    tags.appendChild(el('span', 'pal-tag', Math.round(player.displayRating) + ' rating'));
    var games = player.games || 0;
    // Provisional is said in words, never by colour alone (§13.1).
    if (games < config.PROVISIONAL_GAMES) {
      tags.appendChild(
        el('span', 'pal-tag', 'Provisional · ' + games + '/' + config.PROVISIONAL_GAMES + ' games')
      );
    }
    item.appendChild(tags);
    if (current.admin && current.data.status !== 'archived') {
      var actions = el('div', 'pal-actions');
      var remove = el('button', 'pal-btn pal-btn-small', 'Remove');
      remove.type = 'button';
      remove.dataset.action = 'remove';
      remove.setAttribute('aria-label', 'Remove ' + player.name + ' from the league');
      remove.addEventListener('click', function () {
        confirmRemove(item, player);
      });
      actions.appendChild(remove);
      item.appendChild(actions);
    }
    return item;
  }

  // Leaving a league can't be undone with a click, so it asks first (§13.1),
  // in the card, and says what it does.
  function confirmRemove(item, player) {
    var old = item.querySelector('.pal-actions');
    var ask = el('div', 'pal-confirm');
    ask.setAttribute('role', 'group');
    ask.appendChild(
      el(
        'p',
        'pal-hint',
        'Remove ' +
          player.name +
          '? Their unplayed pairings are waived and they leave the standings. Matches they played stay, and they can be added back.'
      )
    );
    var buttons = el('div', 'pal-actions');
    var yes = el('button', 'pal-btn pal-btn-danger pal-btn-small', 'Remove ' + player.name);
    yes.type = 'button';
    yes.dataset.action = 'confirm-remove';
    var no = el('button', 'pal-btn pal-btn-small', 'Keep');
    no.type = 'button';
    no.addEventListener('click', function () {
      ask.remove();
      old.classList.remove('hidden');
    });
    yes.addEventListener('click', function () {
      yes.disabled = no.disabled = true;
      setPlayers({ remove: [player.id] }).catch(function (err) {
        yes.disabled = no.disabled = false;
        Palaestra.say($('pal-league-error'), err.message || 'That didn’t work.');
      });
    });
    buttons.appendChild(yes);
    buttons.appendChild(no);
    ask.appendChild(buttons);
    old.classList.add('hidden');
    item.appendChild(ask);
    no.focus();
  }

  function drawMembers() {
    var list = $('pal-league-members');
    list.textContent = '';
    current.members.forEach(function (player) {
      list.appendChild(memberCard(player));
    });
    var empty = $('pal-league-members-empty');
    Palaestra.show(empty, current.members.length === 0);
    empty.textContent = current.admin
      ? 'No players yet. Add the players: every pair of them becomes a pairing, and any pairing may be played.'
      : 'No players in this league yet.';
    Palaestra.show($('pal-league-add'), current.admin && current.data.status !== 'archived');
    Palaestra.show($('pal-league-archived'), current.admin && current.data.status === 'archived');
  }

  function draw() {
    drawHead();
    drawTabs();
    drawMembers();
    drawSettings();
    drawCycleAdmin();
    Palaestra.show($('pal-league-tabs'), true);
  }

  // ── Doing things ────────────────────────────────
  // Adds or removes players; the page then shows the league as it is.
  function setPlayers(change) {
    Palaestra.say($('pal-league-error'), '');
    return call('palaestraSetLeaguePlayers', Object.assign({ leagueId: current.id }, change)).then(
      function (result) {
        var reply = result.data || {};
        closePicker();
        return reopen().then(function () {
          Palaestra.say($('pal-league-status'), reply.message || 'Done.');
        });
      }
    );
  }

  function reopen() {
    return load(current.id).then(draw);
  }

  // ── The add-players picker ──────────────────────
  var candidates = []; // players not in the league

  function closePicker() {
    var node = $('pal-league-picker');
    node.textContent = '';
    Palaestra.show(node, false);
  }

  function openPicker() {
    closePicker();
    var node = $('pal-league-picker');
    node.appendChild(el('h2', 'pal-form-title', 'Add players'));
    var search = input('search', '', { autocomplete: 'off', placeholder: 'Name or nickname' });
    node.appendChild(field('pal-f-pick-search', 'Search players', search));
    var list = el('ul', 'pal-picks');
    list.id = 'pal-picks';
    node.appendChild(list);
    var error = el('p', 'pal-error hidden');
    error.setAttribute('role', 'alert');
    node.appendChild(error);
    var buttons = el('div', 'pal-actions');
    var submit = el('button', 'pal-btn pal-btn-primary', 'Add players');
    submit.type = 'submit';
    submit.disabled = true;
    var cancel = el('button', 'pal-btn', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', closePicker);
    buttons.appendChild(submit);
    buttons.appendChild(cancel);
    node.appendChild(buttons);

    function chosen() {
      return Array.prototype.map.call(list.querySelectorAll('input:checked'), function (box) {
        return box.value;
      });
    }
    function sync() {
      var n = chosen().length;
      submit.disabled = n === 0;
      submit.textContent = n ? 'Add ' + plural(n, 'player') : 'Add players';
    }
    function drawList() {
      var text = search.value.trim().toLowerCase();
      var keep = {};
      chosen().forEach(function (id) {
        keep[id] = true;
      });
      list.textContent = '';
      var shown = 0;
      candidates.forEach(function (player) {
        var hay = (player.name + ' ' + (player.nickname || '')).toLowerCase();
        if (text && hay.indexOf(text) === -1 && !keep[player.id]) return;
        shown++;
        var row = el('li', 'pal-pick');
        var label = el('label', 'pal-check');
        var box = el('input');
        box.type = 'checkbox';
        box.value = player.id;
        box.checked = !!keep[player.id];
        box.addEventListener('change', sync);
        label.appendChild(box);
        label.appendChild(el('span', '', player.name + ' · ' + tierText(player)));
        row.appendChild(label);
        list.appendChild(row);
      });
      if (!shown) {
        list.appendChild(
          el(
            'li',
            'pal-hint',
            candidates.length
              ? 'No player matches “' + search.value.trim() + '”.'
              : 'Every player is in this league already. Add new players on the Players screen.'
          )
        );
      }
      sync();
    }
    search.addEventListener('input', drawList);

    node.onsubmit = function (event) {
      event.preventDefault();
      var ids = chosen();
      if (!ids.length) return;
      Palaestra.say(error, '');
      var all = node.querySelectorAll('button');
      all.forEach(function (b) {
        b.disabled = true;
      });
      setPlayers({ add: ids }).catch(function (err) {
        all.forEach(function (b) {
          b.disabled = false;
        });
        sync();
        Palaestra.say(error, err.message || 'That didn’t work.');
      });
    };
    node.onkeydown = function (event) {
      if (event.key === 'Escape') closePicker();
    };
    Palaestra.show(node, true);
    search.focus();
    if (node.scrollIntoView) node.scrollIntoView({ block: 'nearest' });

    return state.db
      .collection(Palaestra.COLLECTIONS.players)
      .orderBy('name')
      .limit(PICKER_LIMIT)
      .get()
      .then(function (snapshot) {
        var inLeague = {};
        current.members.forEach(function (p) {
          inLeague[p.id] = true;
        });
        candidates = [];
        snapshot.forEach(function (doc) {
          if (inLeague[doc.id]) return;
          var data = doc.data();
          data.id = doc.id;
          candidates.push(data);
        });
        drawList();
      })
      .catch(function (err) {
        Palaestra.say(error, 'The players couldn’t be loaded: ' + (err.message || err));
      });
  }

  // ── The settings form (admins) ──────────────────
  function numberInput(value, limits, step) {
    return input('number', value, { min: limits.min, max: limits.max, step: step });
  }

  function select(options, value) {
    var node = el('select', 'pal-input');
    options.forEach(function (pair) {
      var option = el('option', '', pair[1]);
      option.value = pair[0];
      node.appendChild(option);
    });
    node.value = value;
    return node;
  }

  function drawSettings() {
    var node = $('pal-league-settings');
    node.textContent = '';
    if (!current.admin) return;
    var data = current.data;
    var s = Object.assign({}, config.DEFAULT_LEAGUE_SETTINGS, data.settings);
    var f = {};

    node.appendChild(el('h2', 'pal-form-title', 'League settings'));
    f.name = input('text', data.name, { required: 'required', maxlength: 60, autocomplete: 'off' });
    node.appendChild(field('pal-s-name', 'Name', f.name));
    f.status = select(
      [
        ['active', 'Active'],
        ['archived', 'Archived'],
      ],
      data.status === 'archived' ? 'archived' : 'active'
    );
    node.appendChild(
      field(
        'pal-s-status',
        'Status',
        f.status,
        'An archived league keeps its results but its players can’t be changed.'
      )
    );

    node.appendChild(el('h3', 'pal-subheading', 'Races'));
    f.raceBase = numberInput(s.raceBase, LIMITS.raceBase, 1);
    node.appendChild(
      field(
        'pal-s-base',
        'Race',
        f.raceBase,
        'Games each of two even players must win. A rating gap gives the stronger player more and the weaker fewer.'
      )
    );
    f.raceShort = numberInput(s.raceShort, LIMITS.raceShort, 1);
    node.appendChild(
      field(
        'pal-s-short',
        'Shorter race',
        f.raceShort,
        'The race instead, when both players are at or below the rating under it.'
      )
    );
    f.raceShortAt = numberInput(s.raceShortAtOrBelow, LIMITS.raceShortAtOrBelow, 1);
    node.appendChild(
      field(
        'pal-s-short-at',
        'Shorter race at or below rating',
        f.raceShortAt,
        'Set the shorter race to the race to turn it off.'
      )
    );
    f.raceMin = numberInput(s.raceMin, LIMITS.raceMin, 1);
    node.appendChild(
      field('pal-s-min', 'Shortest race', f.raceMin, 'No player races to fewer games.')
    );
    f.raceMax = numberInput(s.raceMax, LIMITS.raceMax, 1);
    node.appendChild(
      field(
        'pal-s-max',
        'Longest race',
        f.raceMax,
        'No player races to more games, except by a tournament round’s bonus.'
      )
    );
    node.appendChild(racePreview(f));
    f.breakFormat = select(
      [
        ['alternate', 'Alternate breaks'],
        ['winner', 'Winner breaks'],
      ],
      s.breakFormat
    );
    node.appendChild(
      field('pal-s-break', 'Break format', f.breakFormat, 'Who breaks after the first rack.')
    );

    node.appendChild(el('h3', 'pal-subheading', 'Cycles'));
    f.advance = numberInput(
      Math.round(s.advanceThreshold * 100),
      {
        min: LIMITS.advanceThreshold.min * 100,
        max: LIMITS.advanceThreshold.max * 100,
      },
      5
    );
    node.appendChild(
      field(
        'pal-s-advance',
        'Move the cycle on at (%)',
        f.advance,
        'The share of pairings played this cycle that starts the next one.'
      )
    );
    f.overdue = numberInput(s.overdueThreshold, LIMITS.overdueThreshold, 1);
    node.appendChild(
      field(
        'pal-s-overdue',
        'Overdue after (cycles)',
        f.overdue,
        'The past cycles a pairing owes before the maintenance sweep lists it.'
      )
    );
    f.cycleLimit = numberInput(s.cycleLimit, LIMITS.cycleLimit, 1);
    node.appendChild(
      field(
        'pal-s-limit',
        'Cycle limit',
        f.cycleLimit,
        'Leave it empty for a league with no end. Not below the cycle it is in.'
      )
    );

    node.appendChild(el('h3', 'pal-subheading', 'Admins'));
    var admins = Array.isArray(data.admins) ? data.admins : [];
    var group = el('fieldset', 'pal-checks');
    group.appendChild(el('legend', 'pal-label', 'League admins, from the players with an account'));
    var linked = {};
    current.members.forEach(function (p) {
      if (!p.uid) return;
      linked[p.uid] = true;
      group.appendChild(adminBox(p.uid, p.name, admins.indexOf(p.uid) !== -1));
    });
    // Admins who are no member, or whose player isn't listed: kept unless unticked.
    admins.forEach(function (uid) {
      if (linked[uid]) return;
      group.appendChild(adminBox(uid, 'Another account (' + uid.slice(0, 8) + ')', true));
    });
    if (!group.querySelector('input')) {
      group.appendChild(el('p', 'pal-hint', 'No player in this league has an account yet.'));
    }
    node.appendChild(group);
    f.extra = input('text', '', { autocomplete: 'off', placeholder: 'Email or user ID' });
    node.appendChild(
      field(
        'pal-s-extra',
        'Add another admin',
        f.extra,
        'Any account that has The Palaestra. Invite a person from the Players screen first.'
      )
    );

    var error = el('p', 'pal-error hidden');
    error.id = 'pal-settings-error';
    error.setAttribute('role', 'alert');
    node.appendChild(error);
    var buttons = el('div', 'pal-actions');
    var save = el('button', 'pal-btn pal-btn-primary', 'Save settings');
    save.type = 'submit';
    buttons.appendChild(save);
    node.appendChild(buttons);

    node.onsubmit = function (event) {
      event.preventDefault();
      Palaestra.say(error, '');
      var ids = Array.prototype.map.call(group.querySelectorAll('input:checked'), function (box) {
        return box.value;
      });
      var extra = f.extra.value.trim();
      if (extra) ids.push(extra);
      var cycle = f.cycleLimit.value.trim();
      save.disabled = true;
      call('palaestraUpdateLeague', {
        leagueId: current.id,
        name: f.name.value.trim(),
        status: f.status.value,
        settings: {
          raceBase: Number(f.raceBase.value),
          raceShort: Number(f.raceShort.value),
          raceShortAtOrBelow: Number(f.raceShortAt.value),
          raceMin: Number(f.raceMin.value),
          raceMax: Number(f.raceMax.value),
          breakFormat: f.breakFormat.value,
          advanceThreshold: Number(f.advance.value) / 100,
          overdueThreshold: Number(f.overdue.value),
          cycleLimit: cycle === '' ? null : Number(cycle),
        },
        admins: ids,
      }).then(
        function (result) {
          var reply = result.data || {};
          return reopen().then(function () {
            Palaestra.say($('pal-league-status'), reply.message || 'Saved.');
          });
        },
        function (err) {
          save.disabled = false;
          Palaestra.say(error, err.message || 'That didn’t work.');
        }
      );
    };
  }

  // The live race preview (§13.3, P-204): §5.2's pairs under the race
  // settings being typed, worked out by race.js, the same code the server
  // locks a match's race with. It follows every change to the race settings,
  // and says so when they are out of range or out of order.
  function racePreview(f) {
    var wrap = el('div', 'pal-race-preview');
    wrap.id = 'pal-race-preview';
    var inputs = [f.raceBase, f.raceShort, f.raceShortAt, f.raceMin, f.raceMax];

    function settingsTyped() {
      var settings = {
        raceBase: Number(f.raceBase.value),
        raceShort: Number(f.raceShort.value),
        raceShortAtOrBelow: Number(f.raceShortAt.value),
        raceMin: Number(f.raceMin.value),
        raceMax: Number(f.raceMax.value),
      };
      // Every race setting is a whole number; an empty box is 0, below every range.
      var within = function (value, limits) {
        return isFinite(value) && value % 1 === 0 && value >= limits.min && value <= limits.max;
      };
      var ok =
        Object.keys(settings).every(function (key) {
          return within(settings[key], LIMITS[key]);
        }) &&
        settings.raceMin <= settings.raceShort &&
        settings.raceShort <= settings.raceBase &&
        settings.raceBase <= settings.raceMax;
      return ok ? settings : null;
    }

    function cell(tag, text) {
      return el(tag, '', text);
    }

    function draw() {
      wrap.textContent = '';
      var settings = settingsTyped();
      if (!settings) {
        wrap.appendChild(
          el(
            'p',
            'pal-hint',
            'The race preview shows once the race settings are in range, in order: the shortest race, then the shorter race, the race, and the longest.'
          )
        );
        return;
      }
      var table = el('table', 'pal-table');
      table.appendChild(el('caption', '', 'Races under these settings'));
      var head = el('tr');
      ['Ratings', 'Base', 'Race', 'Weaker player’s odds'].forEach(function (text) {
        var th = cell('th', text);
        th.scope = 'col';
        head.appendChild(th);
      });
      var thead = el('thead');
      thead.appendChild(head);
      table.appendChild(thead);
      var body = el('tbody');
      Palaestra.race.PREVIEW_PAIRS.forEach(function (pair) {
        var result = Palaestra.race.race(pair[0], pair[1], { settings: settings });
        var row = el('tr');
        row.appendChild(cell('td', pair[0] + ' vs ' + pair[1]));
        row.appendChild(cell('td', String(result.base)));
        row.appendChild(cell('td', Palaestra.race.label(result)));
        var odds = cell('td', Palaestra.race.percent(result.oddsWeaker));
        // A long-odds race is said in words, never by colour alone (§13.1).
        if (result.warning) {
          odds.appendChild(el('span', 'pal-warn', ' ⚠ under 35%'));
        }
        row.appendChild(odds);
        body.appendChild(row);
      });
      table.appendChild(body);
      wrap.appendChild(table);
    }

    inputs.forEach(function (i) {
      i.addEventListener('input', draw);
    });
    draw();
    return wrap;
  }

  function adminBox(uid, label, checked) {
    var wrap = el('label', 'pal-check');
    var box = el('input');
    box.type = 'checkbox';
    box.value = uid;
    box.checked = checked;
    wrap.appendChild(box);
    wrap.appendChild(el('span', '', label));
    return wrap;
  }

  // ── The screen ──────────────────────────────────
  var wired = false;
  function wire() {
    if (wired) return;
    wired = true;
    $('pal-league-back').addEventListener('click', function () {
      window.location.hash = state.roles.appAdmin ? '#leagues' : '';
    });
    document.querySelectorAll('#pal-league-tabs [data-tab]').forEach(function (button) {
      button.addEventListener('click', function () {
        if (current) window.location.hash = '#league/' + current.id + '/' + button.dataset.tab;
      });
    });
    $('pal-league-add').addEventListener('click', openPicker);
  }

  Palaestra.league = {
    // What the page should say when it opens (set by the Leagues screen after
    // making a league), once.
    notice: '',
    // Leaving the page forgets the league, so coming back reads it afresh.
    forget: function () {
      current = null;
    },
    // The league and its pairings read again (the match setup, before it
    // offers opponents).
    refresh: refresh,
    show: function (id, wantedTab, wantedSub, wantedExtra) {
      wire();
      closePicker();
      Palaestra.say($('pal-league-error'), '');
      Palaestra.say($('pal-league-status'), Palaestra.league.notice);
      Palaestra.league.notice = '';
      tab = wantedTab || 'standings';
      sub = wantedSub || '';
      extra = wantedExtra || '';
      // The same league, only another tab: no need to read it again.
      if (current && current.id === id) {
        drawHead();
        drawTabs();
        // The cycle may have moved since: read it again, quietly.
        return refresh().catch(function () {});
      }
      current = null;
      $('pal-league-title').textContent = '';
      $('pal-league-tags').textContent = '';
      Palaestra.show($('pal-league-tabs'), false);
      TABS.forEach(function (name) {
        Palaestra.show($('pal-tab-' + name), false);
      });
      return load(id)
        .then(draw)
        .catch(function (err) {
          Palaestra.say(
            $('pal-league-error'),
            'The league couldn’t be loaded: ' + (err.message || err)
          );
        });
    },
  };
})();
