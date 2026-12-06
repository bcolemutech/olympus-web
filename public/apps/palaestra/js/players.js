(function () {
  'use strict';

  // The Players screen (planning/the-palaestra-design.md §13.3; P-201 / #958),
  // for an app admin: search, add a player with a seed slider that shows the
  // tier live, edit, merge a duplicate into a keeper, link an Olympus account
  // and invite a person by email. The page only reads players; every change is
  // a callable's (§9), and the screen says what came back, in words.

  var Palaestra = window.Palaestra;
  var state = Palaestra.state;
  var config = Palaestra.config;
  var $ = Palaestra.$;
  var el = Palaestra.el;

  // The most players listed; a league has a few dozen (§1).
  var LIMIT = 500;
  var SEED_STEP = 5;
  var CALLABLES = {
    create: 'palaestraCreatePlayer',
    update: 'palaestraUpdatePlayer',
    merge: 'palaestraMergePlayers',
    link: 'palaestraLinkPlayerAccount',
    invite: 'palaestraInvitePlayer',
  };

  var all = []; // the players, by name
  var form = null; // { mode, player } while a form is open

  // ── The list ────────────────────────────────────
  function load() {
    return state.db
      .collection(Palaestra.COLLECTIONS.players)
      .orderBy('name')
      .limit(LIMIT)
      .get()
      .then(function (snapshot) {
        all = [];
        snapshot.forEach(function (doc) {
          var data = doc.data();
          data.id = doc.id;
          all.push(data);
        });
        draw();
      })
      .catch(function (err) {
        Palaestra.say(
          $('pal-players-error'),
          'The players couldn’t be loaded: ' + (err.message || err)
        );
      });
  }

  function matches(player, text) {
    if (!text) return true;
    var hay = (player.name + ' ' + (player.nickname || '')).toLowerCase();
    return hay.indexOf(text) !== -1;
  }

  function tierText(player) {
    var tier = config.tierFor(player.displayRating);
    return tier ? 'Tier ' + tier.tier + ' · ' + tier.name : '';
  }

  function card(player) {
    var item = el('li', 'pal-card pal-player');
    item.dataset.id = player.id;

    var head = el('div', 'pal-player-head');
    head.appendChild(el('h3', 'pal-player-name', player.name));
    if (player.nickname) head.appendChild(el('span', 'pal-nickname', '“' + player.nickname + '”'));
    item.appendChild(head);

    var tags = el('p', 'pal-league-tags');
    tags.appendChild(el('span', 'pal-tag', tierText(player)));
    tags.appendChild(el('span', 'pal-tag', String(Math.round(player.displayRating)) + ' rating'));
    // Provisional is said in words, never by colour alone (§13.1).
    var games = player.games || 0;
    tags.appendChild(
      el(
        'span',
        'pal-tag',
        games < config.PROVISIONAL_GAMES
          ? 'Provisional · ' + games + '/' + config.PROVISIONAL_GAMES + ' games'
          : games + ' games'
      )
    );
    tags.appendChild(el('span', 'pal-tag', player.uid ? 'Linked to an account' : 'No account'));
    var leagues = (player.leagueIds || []).length;
    tags.appendChild(el('span', 'pal-tag', leagues === 1 ? '1 league' : leagues + ' leagues'));
    item.appendChild(tags);

    var actions = el('div', 'pal-actions');
    [
      ['edit', 'Edit'],
      ['merge', 'Merge'],
      ['link', player.uid ? 'Account' : 'Link account'],
      ['invite', 'Invite'],
    ].forEach(function (pair) {
      if (pair[0] === 'invite' && player.uid) return; // already has an account
      var button = el('button', 'pal-btn pal-btn-small', pair[1]);
      button.type = 'button';
      button.dataset.action = pair[0];
      button.setAttribute('aria-label', pair[1] + ': ' + player.name);
      button.addEventListener('click', function () {
        openForm(pair[0], player);
      });
      actions.appendChild(button);
    });
    item.appendChild(actions);
    return item;
  }

  function draw() {
    var text = $('pal-players-search').value.trim().toLowerCase();
    var list = $('pal-players-list');
    list.textContent = '';
    var shown = all.filter(function (p) {
      return matches(p, text);
    });
    shown.forEach(function (p) {
      list.appendChild(card(p));
    });
    var empty = $('pal-players-empty');
    Palaestra.show(empty, shown.length === 0);
    empty.textContent = all.length
      ? 'No player matches “' + $('pal-players-search').value.trim() + '”.'
      : 'No players yet. Add one: a name and a seed rating is all it takes, no login needed.';
    $('pal-players-count').textContent = all.length === 1 ? '1 player' : all.length + ' players';
  }

  // ── The form ────────────────────────────────────
  function field(id, labelText, input, hint) {
    var wrap = el('div', 'pal-field');
    var label = el('label', 'pal-label', labelText);
    label.htmlFor = id;
    input.id = id;
    wrap.appendChild(label);
    wrap.appendChild(input);
    if (hint) {
      var note = el('p', 'pal-hint', hint);
      note.id = id + '-hint';
      input.setAttribute('aria-describedby', note.id);
      wrap.appendChild(note);
    }
    return wrap;
  }

  function textInput(type, value, extra) {
    var input = el('input', 'pal-input');
    input.type = type;
    // The limits first: a range input clamps its value to the limits it has
    // when the value is set.
    Object.keys(extra || {}).forEach(function (key) {
      input.setAttribute(key, extra[key]);
    });
    input.value = value || '';
    return input;
  }

  // The seed slider, with the rating and tier it picks beside it, live.
  function seedField(player) {
    var established = player && (player.games || 0) >= config.PROVISIONAL_GAMES;
    var value = player ? player.seedRating : config.DEFAULT_SEED;
    var slider = textInput('range', String(value), {
      min: config.SEED_MIN,
      max: config.SEED_MAX,
      step: SEED_STEP,
    });
    slider.className = 'pal-slider';
    var out = el('output', 'pal-seed-out');
    out.setAttribute('for', 'pal-f-seed');
    out.setAttribute('aria-live', 'polite');
    function show() {
      var n = Number(slider.value);
      var tier = config.tierFor(n);
      out.textContent = n + ' · Tier ' + tier.tier + ' ' + tier.name + ' — ' + tier.tagline;
    }
    slider.addEventListener('input', show);
    show();
    var wrap = field(
      'pal-f-seed',
      'Seed rating',
      slider,
      established
        ? 'Established (' +
            config.PROVISIONAL_GAMES +
            ' games or more): the rating comes from their results now, so the seed is fixed.'
        : 'Where they start. It fades out over their first ' + config.PROVISIONAL_GAMES + ' games.'
    );
    if (established) slider.disabled = true;
    wrap.appendChild(out);
    return { wrap: wrap, slider: slider, disabled: established };
  }

  function closeForm() {
    form = null;
    var node = $('pal-player-form');
    node.textContent = '';
    Palaestra.show(node, false);
  }

  function title(mode, player) {
    return {
      create: 'Add a player',
      edit: 'Edit ' + (player && player.name),
      merge: 'Merge ' + (player && player.name) + ' into another player',
      link: 'Link ' + (player && player.name) + ' to an Olympus account',
      invite: 'Invite ' + (player && player.name) + ' by email',
    }[mode];
  }

  function openForm(mode, player) {
    closeForm();
    form = { mode: mode, player: player || null };
    var node = $('pal-player-form');
    var error = el('p', 'pal-error hidden');
    error.id = 'pal-form-error';
    error.setAttribute('role', 'alert');
    var fields = {};
    var danger = false;
    var submitText = 'Save';
    var extra = null;

    node.appendChild(el('h2', 'pal-form-title', title(mode, player)));

    if (mode === 'create' || mode === 'edit') {
      fields.name = textInput('text', player ? player.name : '', {
        required: 'required',
        maxlength: 60,
        autocomplete: 'off',
      });
      node.appendChild(field('pal-f-name', 'Name', fields.name));
      fields.nickname = textInput('text', player ? player.nickname : '', {
        maxlength: 40,
        autocomplete: 'off',
      });
      node.appendChild(field('pal-f-nickname', 'Nickname (optional)', fields.nickname));
      fields.seed = seedField(player);
      node.appendChild(fields.seed.wrap);
      submitText = mode === 'create' ? 'Add player' : 'Save changes';
    } else if (mode === 'merge') {
      var select = el('select', 'pal-input');
      all.forEach(function (p) {
        if (p.id === player.id) return;
        var option = el('option', '', p.name + (p.nickname ? ' “' + p.nickname + '”' : ''));
        option.value = p.id;
        select.appendChild(option);
      });
      fields.keeper = select;
      node.appendChild(
        field(
          'pal-f-keeper',
          'Keep this player',
          select,
          player.name +
            ' is deleted. Their matches, league places, standings and rating history move to the player you keep.'
        )
      );
      submitText = 'Merge and delete ' + player.name;
      danger = true;
    } else if (mode === 'link') {
      fields.account = textInput('text', '', {
        autocomplete: 'off',
        placeholder: 'Email or user ID',
      });
      node.appendChild(
        field(
          'pal-f-account',
          'Olympus account',
          fields.account,
          player.uid
            ? 'Linked to account ' + player.uid + '. Unlink it before linking another.'
            : 'An account links to one player. Linking doesn’t give them The Palaestra: invite them for that.'
        )
      );
      submitText = 'Link account';
      if (player.uid) {
        fields.account.disabled = true;
        submitText = null;
        extra = { text: 'Unlink account', run: unlinkCurrent };
      }
    } else if (mode === 'invite') {
      fields.email = textInput('email', '', { required: 'required', autocomplete: 'off' });
      node.appendChild(
        field(
          'pal-f-email',
          'Email address',
          fields.email,
          'A new person gets an email to set a password, with The Palaestra and nothing else. Someone with an Olympus account is given The Palaestra and linked.'
        )
      );
      submitText = 'Send invitation';
    }

    node.appendChild(error);
    var buttons = el('div', 'pal-actions');
    if (submitText) {
      var submit = el(
        'button',
        'pal-btn pal-btn-primary' + (danger ? ' pal-btn-danger' : ''),
        submitText
      );
      submit.type = 'submit';
      buttons.appendChild(submit);
    }
    if (extra) {
      var other = el('button', 'pal-btn', extra.text);
      other.type = 'button';
      other.addEventListener('click', function () {
        run(extra.run(), error);
      });
      buttons.appendChild(other);
    }
    var cancel = el('button', 'pal-btn', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', closeForm);
    buttons.appendChild(cancel);
    node.appendChild(buttons);

    node.onsubmit = function (event) {
      event.preventDefault();
      run(submitForm(mode, player, fields), error);
    };
    node.onkeydown = function (event) {
      if (event.key === 'Escape') closeForm();
    };
    Palaestra.show(node, true);
    var first = node.querySelector('input:not(:disabled), select');
    if (first) first.focus();
    if (node.scrollIntoView) node.scrollIntoView({ block: 'nearest' });
  }

  // ── Doing it ────────────────────────────────────
  function call(name, data) {
    return state.functions.httpsCallable(name)(data);
  }

  function submitForm(mode, player, fields) {
    var name = fields.name && fields.name.value.trim();
    if (mode === 'create') {
      return call(CALLABLES.create, {
        name: name,
        nickname: fields.nickname.value.trim() || null,
        seedRating: Number(fields.seed.slider.value),
      });
    }
    if (mode === 'edit') {
      var data = {
        playerId: player.id,
        name: name,
        nickname: fields.nickname.value.trim() || null,
      };
      if (!fields.seed.disabled) data.seedRating = Number(fields.seed.slider.value);
      return call(CALLABLES.update, data);
    }
    if (mode === 'merge') {
      return call(CALLABLES.merge, { keeperId: fields.keeper.value, duplicateId: player.id });
    }
    if (mode === 'link') {
      var account = fields.account.value.trim();
      var by = account.indexOf('@') !== -1 ? { email: account } : { uid: account };
      return call(CALLABLES.link, Object.assign({ playerId: player.id }, by));
    }
    return call(CALLABLES.invite, { playerId: player.id, email: fields.email.value.trim() });
  }

  function unlinkCurrent() {
    return call(CALLABLES.link, { playerId: form.player.id, uid: null });
  }

  // Runs a call: buttons off while it goes, its words on success or its error.
  function run(promise, errorNode) {
    var buttons = $('pal-player-form').querySelectorAll('button');
    Palaestra.say(errorNode, '');
    buttons.forEach(function (b) {
      b.disabled = true;
    });
    return promise.then(
      function (result) {
        var reply = result.data || {};
        closeForm();
        Palaestra.say($('pal-players-status'), reply.message || 'Done.');
        return load();
      },
      function (err) {
        buttons.forEach(function (b) {
          b.disabled = false;
        });
        Palaestra.say(errorNode, err.message || 'That didn’t work.');
      }
    );
  }

  // ── The screen ──────────────────────────────────
  var wired = false;
  function wire() {
    if (wired) return;
    wired = true;
    $('pal-players-search').addEventListener('input', draw);
    $('pal-players-add').addEventListener('click', function () {
      openForm('create', null);
    });
  }

  Palaestra.players = {
    show: function () {
      wire();
      closeForm();
      Palaestra.say($('pal-players-error'), '');
      Palaestra.say($('pal-players-status'), '');
      return load();
    },
  };
})();
