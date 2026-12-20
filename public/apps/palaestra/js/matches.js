(function () {
  'use strict';

  // A league's matches (planning/the-palaestra-design.md §6.2, §6.3, §13.1,
  // §13.2; P-205 / #962): the Matches tab lists them, newest first; New match
  // sets one up (opponent, the race with its odds, the coin, who breaks, the
  // game) and starts it; a match shows its race as `Bob Marsh 5 : 3 Ann Lee`
  // with pips toward each target, and is scored rack by rack by the live
  // scorer (live.js, P-302) or by its final score with two steppers held to
  // the race, never both.
  // Its players void it while it's live; admins edit a final score (or, for a
  // match scored rack by rack, its racks in the games editor, games.js, P-303)
  // and void a recorded match. Every change is a
  // callable's (§9): the page reads, and says in words what came back.
  //
  // The setup offers only the opponents the player may play now (P-401 /
  // #1028; cycles.js): overdue and due first, then one ahead, each said in
  // words; one played a cycle ahead already, or at the cycle limit, isn't
  // offered, and a line says how many aren't and why.
  //
  // Forfeits (P-402 / #1029; CY3–CY5, D10): a player concedes a pairing, or
  // their live match, from the setup or the match; an admin picks who forfeits
  // (either or both). It asks first, naming who forfeits and what it does, and
  // is `palaestraForfeit`'s. A forfeit is a match with no score: it shows in
  // the list and on its own page, its racks (if a live match was conceded)
  // marked as not counted, and an admin may void it to give the pairing its
  // count back.
  //
  // Addresses: `#league/<id>/matches` the list, `.../matches/new` the setup,
  // `.../matches/<matchId>` one match.

  var Palaestra = window.Palaestra;
  var state = Palaestra.state;
  var config = Palaestra.config;
  var races = Palaestra.race;
  var $ = Palaestra.$;
  var el = Palaestra.el;
  var call = Palaestra.call;

  var LIST_LIMIT = 100;
  var GAMES = [8, 9, 10];
  var STATUS = {
    live: 'Live',
    final: 'Final',
    void: 'Void',
    setup: 'Setting up',
    forfeit: 'Forfeit',
  };

  var league = null; // the league page's: { id, data, members, pairings, admin }
  var STATE_WORDS = { overdue: '⚠ overdue', due: 'due', ahead: 'one ahead' };
  var STATE_ORDER = { overdue: 0, due: 1, ahead: 2 };
  var names = {}; // player id → { name, displayRating }, members first
  var notice = ''; // said once on the next screen drawn

  function button(text, className) {
    var node = el('button', 'pal-btn ' + (className || ''), text);
    node.type = 'button';
    return node;
  }

  function go(sub) {
    window.location.hash = '#league/' + league.id + '/matches' + (sub ? '/' + sub : '');
  }

  // The member the user plays as, if any.
  function me() {
    for (var i = 0; i < league.members.length; i++) {
      if (league.members[i].uid && league.members[i].uid === state.uid) return league.members[i];
    }
    return null;
  }

  // Whether the user may start or record a match between these players (D6).
  function mayPlay(playerIds) {
    if (league.admin) return true;
    var mine = me();
    return !!mine && playerIds.indexOf(mine.id) !== -1;
  }

  function nameOf(id) {
    return names[id] ? names[id].name : 'A former player';
  }

  // Names for players no longer in the league, read once.
  function learnNames(ids) {
    var missing = ids.filter(function (id) {
      return !names[id];
    });
    return Promise.all(
      missing.map(function (id) {
        return state.db
          .collection(Palaestra.COLLECTIONS.players)
          .doc(id)
          .get()
          .then(function (doc) {
            if (doc.exists) names[id] = doc.data();
          })
          .catch(function () {});
      })
    );
  }

  function when(stamp) {
    var ms = stamp && stamp.toMillis ? stamp.toMillis() : typeof stamp === 'number' ? stamp : null;
    if (!ms) return '';
    return new Date(ms).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  // `Bob Marsh 5 : 3 Ann Lee`, the stronger player first (§13.1).
  function raceLine(match) {
    var ids = strongFirst(match);
    return (
      nameOf(ids[0]) + ' ' + match.race[ids[0]] + ' : ' + match.race[ids[1]] + ' ' + nameOf(ids[1])
    );
  }

  // A bracket match says so, with its place in the bracket (P-504).
  function tournamentTag(match) {
    return 'Tournament' + (match.round ? ' · ' + match.round : '');
  }

  // `Ann Lee v Bob Marsh`: a match with no race (a forfeit).
  function versus(match) {
    return nameOf(match.playerIds[0]) + ' v ' + nameOf(match.playerIds[1]);
  }

  // Who forfeited, in words (P-402): one player, or both.
  function forfeitSays(match) {
    var by = (match.forfeit && match.forfeit.byIds) || [];
    if (by.length === 1) {
      var other = match.playerIds[0] === by[0] ? match.playerIds[1] : match.playerIds[0];
      return nameOf(by[0]) + ' forfeited to ' + nameOf(other);
    }
    return by.map(nameOf).join(' and ') + ' both forfeited';
  }

  // The two players, the one with the longer race first (A's first if equal).
  function strongFirst(match) {
    var a = match.playerIds[0];
    var b = match.playerIds[1];
    return match.race[b] > match.race[a] ? [b, a] : [a, b];
  }

  function weakerOf(match) {
    var a = match.playerIds[0];
    var b = match.playerIds[1];
    var ra = match.race.ratings ? match.race.ratings[a] : null;
    var rb = match.race.ratings ? match.race.ratings[b] : null;
    if (ra === rb) return null;
    return ra < rb ? a : b;
  }

  // ── A score, held to the race (§6.2) ────────────
  // What is wrong with a score, in words, or '' when it is a final score.
  function scoreProblem(match, score) {
    var a = match.playerIds[0];
    var b = match.playerIds[1];
    var atA = score[a] === match.race[a];
    var atB = score[b] === match.race[b];
    if (!atA && !atB) {
      return (
        'Nobody has won yet: ' +
        nameOf(a) +
        ' needs ' +
        match.race[a] +
        ' and ' +
        nameOf(b) +
        ' ' +
        match.race[b] +
        '.'
      );
    }
    if (atA && atB) {
      return 'Only one player can reach their target: the match ends when the first does.';
    }
    return '';
  }

  // ── The list ────────────────────────────────────
  function matchCard(id, match) {
    var item = el('li', 'pal-card pal-match');
    item.dataset.id = id;
    var link = el('a', 'pal-match-link');
    link.href = '#league/' + league.id + '/matches/' + id;
    link.appendChild(
      el(
        'span',
        'pal-match-title',
        match.race && match.status !== 'forfeit' ? raceLine(match) : versus(match)
      )
    );
    item.appendChild(link);
    var tags = el('p', 'pal-league-tags');
    tags.appendChild(el('span', 'pal-tag', STATUS[match.status] || match.status));
    if (match.gameType) tags.appendChild(el('span', 'pal-tag', match.gameType + '-ball'));
    if (match.tournamentId) tags.appendChild(el('span', 'pal-tag', tournamentTag(match)));
    if (match.status === 'forfeit') {
      tags.appendChild(el('span', 'pal-tag', forfeitSays(match)));
    }
    if (match.status === 'final' || (match.status === 'void' && match.winnerId)) {
      var w = match.winnerId;
      var l = match.playerIds[0] === w ? match.playerIds[1] : match.playerIds[0];
      tags.appendChild(
        el('span', 'pal-tag', nameOf(w) + ' won ' + match.score[w] + '–' + match.score[l])
      );
    }
    var date = when(match.finalAt || match.startedAt);
    if (date) tags.appendChild(el('span', 'pal-tag', date));
    item.appendChild(tags);
    return item;
  }

  function showList() {
    var list = $('pal-matches-list');
    var canStart = league.data.status !== 'archived' && (league.admin || !!me());
    Palaestra.show($('pal-match-new-bar'), canStart);
    $('pal-matches-empty-text').textContent = canStart
      ? 'Start one with New match: pick an opponent, see the race, and play.'
      : 'The league’s matches show here as they are played.';
    return state.db
      .collection(Palaestra.COLLECTIONS.matches)
      .where('leagueId', '==', league.id)
      .orderBy('startedAt', 'desc')
      .limit(LIST_LIMIT)
      .get()
      .then(function (snapshot) {
        var rows = [];
        snapshot.forEach(function (doc) {
          rows.push({ id: doc.id, match: doc.data() });
        });
        var ids = [];
        rows.forEach(function (r) {
          ids = ids.concat(r.match.playerIds || []);
        });
        return learnNames(ids).then(function () {
          list.textContent = '';
          rows.forEach(function (r) {
            list.appendChild(matchCard(r.id, r.match));
          });
          Palaestra.show($('pal-matches-empty'), rows.length === 0);
        });
      })
      .catch(function (err) {
        Palaestra.say(
          $('pal-league-error'),
          'The matches couldn’t be loaded: ' + (err.message || err)
        );
      });
  }

  // ── Setting up a match ──────────────────────────
  function select(id, options, value, placeholder) {
    var node = el('select', 'pal-input');
    if (placeholder) {
      var none = el('option', '', placeholder);
      none.value = '';
      node.appendChild(none);
    }
    options.forEach(function (p) {
      var option = el('option', '', p.label || p.name);
      option.value = p.id;
      node.appendChild(option);
    });
    node.value = value || '';
    if (node.value !== (value || '')) node.value = ''; // gone from the choices
    return node;
  }

  function tierText(rating) {
    var tier = config.tierFor(rating);
    return tier ? tier.name : '';
  }

  function showSetup(chosen) {
    var form = $('pal-match-setup');
    form.textContent = '';
    var mine = me();
    if (league.data.status === 'archived' || !(league.admin || mine)) {
      go('');
      return;
    }
    form.appendChild(el('h2', 'pal-form-title', 'New match'));

    var playerSelect = null;
    var playerId = mine ? mine.id : '';
    if (league.admin) {
      playerSelect = select('pal-setup-player', league.members, playerId, 'Choose a player');
      form.appendChild(Palaestra.field('pal-setup-player', 'Player', playerSelect));
    } else {
      form.appendChild(el('p', 'pal-setup-you', 'You play as ' + mine.name + '.'));
    }
    var opponentWrap = el('div');
    form.appendChild(opponentWrap);
    var opponent = null;

    var preview = el('div', 'pal-card pal-race-card');
    preview.id = 'pal-setup-race';
    form.appendChild(preview);

    // A coin to flip at the table, in place of a lag (MA1): nothing is sent or
    // kept. Heads or tails is said in words as well as drawn.
    var coin = el('div', 'pal-card pal-coin-card');
    var coinFace = el('span', 'pal-coin', '?');
    coinFace.setAttribute('aria-hidden', 'true');
    var coinSays = el('p', 'pal-coin-says', 'Lag at the table, or flip a coin. Nothing is kept.');
    coinSays.id = 'pal-setup-coin';
    coinSays.setAttribute('role', 'status');
    var flip = button('Flip a coin');
    flip.id = 'pal-setup-flip';
    flip.addEventListener('click', function () {
      var heads = (window.crypto.getRandomValues(new Uint32Array(1))[0] & 1) === 1;
      coinFace.classList.remove('pal-coin-spin');
      void coinFace.offsetWidth; // so a second flip spins again
      coinFace.classList.add('pal-coin-spin');
      coinFace.textContent = heads ? 'H' : 'T';
      coinSays.textContent = heads ? 'Heads' : 'Tails';
    });
    coin.appendChild(coinFace);
    coin.appendChild(coinSays);
    coin.appendChild(flip);
    form.appendChild(coin);

    // Who breaks the first rack, picked once both players are (MA2); who
    // breaks each rack after follows the league's break format.
    var breakBox = el('fieldset', 'pal-checks pal-breaks');
    breakBox.id = 'pal-setup-breaks';
    form.appendChild(breakBox);
    var breaker = '';

    var games = el('fieldset', 'pal-checks pal-games');
    games.appendChild(el('legend', 'pal-label', 'Game'));
    GAMES.forEach(function (n) {
      var wrap = el('label', 'pal-check');
      var radio = el('input');
      radio.type = 'radio';
      radio.name = 'pal-setup-game';
      radio.value = String(n);
      radio.checked = n === 8;
      wrap.appendChild(radio);
      wrap.appendChild(el('span', '', n + '-ball'));
      games.appendChild(wrap);
    });
    form.appendChild(games);

    var error = el('p', 'pal-error hidden');
    error.id = 'pal-setup-error';
    error.setAttribute('role', 'alert');
    form.appendChild(error);
    var actions = el('div', 'pal-actions');
    var startButton = el('button', 'pal-btn pal-btn-primary', 'Start match');
    startButton.type = 'submit';
    var cancel = button('Cancel');
    cancel.addEventListener('click', function () {
      go('');
    });
    actions.appendChild(startButton);
    actions.appendChild(cancel);
    form.appendChild(actions);

    // Instead of playing: concede the pairing (P-402). It names the two chosen.
    var forfeitHost = el('div', 'pal-forfeit-host');
    form.appendChild(forfeitHost);
    function drawForfeit(a, b) {
      forfeitHost.textContent = '';
      if (!(a && b)) return;
      forfeitHost.appendChild(
        forfeitPanel([a, b], false, function (message, matchId) {
          notice = message;
          go(matchId);
        })
      );
    }

    function current() {
      return playerSelect ? playerSelect.value : playerId;
    }

    // The pairings by the other player's id, for the player chosen.
    function pairingsFor(id) {
      var out = {};
      (league.pairings || []).forEach(function (pr) {
        if (pr.a === id) out[pr.b] = pr;
        if (pr.b === id) out[pr.a] = pr;
      });
      return out;
    }

    function drawOpponents() {
      var keep = opponent ? opponent.value : '';
      var p = current();
      var known = Array.isArray(league.pairings);
      var theirs = pairingsFor(p);
      var held = 0;
      var others = [];
      league.members.forEach(function (m) {
        if (m.id === p) return;
        if (!p || !known) {
          others.push(m);
          return;
        }
        var pairing = theirs[m.id];
        var st = pairing ? Palaestra.cycles.state(pairing, league.data) : 'done';
        if (st === 'done') {
          held++;
          return;
        }
        others.push({ id: m.id, name: m.name, label: m.name + ' · ' + STATE_WORDS[st], st: st });
      });
      others.sort(function (x, y) {
        return (
          (STATE_ORDER[x.st] || 0) - (STATE_ORDER[y.st] || 0) ||
          String(x.name).localeCompare(String(y.name))
        );
      });
      opponentWrap.textContent = '';
      opponent = select('pal-setup-opponent', others, keep, 'Choose an opponent');
      opponent.addEventListener('change', drawRace);
      opponentWrap.appendChild(Palaestra.field('pal-setup-opponent', 'Opponent', opponent));
      if (held) {
        var limit = Palaestra.cycles.limitOf(league.data);
        var note = el(
          'p',
          'pal-hint',
          (held === 1 ? '1 opponent isn’t' : held + ' opponents aren’t') +
            ' offered: ' +
            (limit !== null && Palaestra.cycles.cycleOf(league.data) >= limit
              ? 'played for every cycle of the league, or a cycle ahead already.'
              : 'played a cycle ahead already, until the league moves on.')
        );
        note.id = 'pal-setup-held';
        opponentWrap.appendChild(note);
      }
    }

    function ready() {
      startButton.disabled = !(current() && opponent.value && breaker);
    }

    function drawBreakers() {
      var ids = [current(), opponent.value];
      breakBox.textContent = '';
      breakBox.appendChild(el('legend', 'pal-label', 'Breaks first'));
      if (!(ids[0] && ids[1])) {
        breaker = '';
        breakBox.appendChild(el('p', 'pal-hint', 'Choose both players, then who breaks.'));
        return;
      }
      if (ids.indexOf(breaker) < 0) breaker = '';
      ids.forEach(function (id) {
        var wrap = el('label', 'pal-check');
        var radio = el('input');
        radio.type = 'radio';
        radio.name = 'pal-setup-break';
        radio.value = id;
        radio.checked = id === breaker;
        radio.addEventListener('change', function () {
          breaker = id;
          ready();
        });
        wrap.appendChild(radio);
        wrap.appendChild(el('span', '', nameOf(id)));
        breakBox.appendChild(wrap);
      });
    }

    // The race they would play, from their ratings now (race.js, as the
    // server will lock it when they start).
    function drawRace() {
      preview.textContent = '';
      var a = current();
      var b = opponent.value;
      drawBreakers();
      ready();
      drawForfeit(a, b);
      if (!(a && b)) {
        preview.appendChild(
          el('p', 'pal-hint', 'Choose both players to see the race: the games each must win.')
        );
        return;
      }
      var pa = names[a];
      var pb = names[b];
      var result = races.race(pa.displayRating, pb.displayRating, {
        settings: league.data.settings,
      });
      var strong = result.weaker === 0 ? 1 : 0;
      var ids = [a, b];
      var weak = 1 - strong;
      var line = el(
        'p',
        'pal-race-line',
        nameOf(ids[strong]) +
          ' ' +
          result.targets[strong] +
          ' : ' +
          result.targets[weak] +
          ' ' +
          nameOf(ids[weak])
      );
      preview.appendChild(line);
      preview.appendChild(
        el(
          'p',
          'pal-hint',
          nameOf(a) +
            ' (' +
            tierText(pa.displayRating) +
            ', ' +
            Math.round(pa.displayRating) +
            ') races to ' +
            result.targets[0] +
            '; ' +
            nameOf(b) +
            ' (' +
            tierText(pb.displayRating) +
            ', ' +
            Math.round(pb.displayRating) +
            ') to ' +
            result.targets[1] +
            '.'
        )
      );
      preview.appendChild(
        el(
          'p',
          'pal-race-odds',
          result.weaker === null
            ? 'Even odds.'
            : nameOf(ids[weak]) + '’s chance: ' + races.percent(result.oddsWeaker) + '.'
        )
      );
      if (result.warning) {
        preview.appendChild(
          el(
            'p',
            'pal-warn',
            '⚠ Under 35% even at the longest race: the gap is wider than a race this long can even out.'
          )
        );
      }
    }

    if (playerSelect) {
      playerSelect.addEventListener('change', function () {
        drawOpponents();
        drawRace();
      });
    }
    drawOpponents();
    if (chosen) {
      opponent.value = chosen;
      if (opponent.value !== chosen) opponent.value = ''; // not one of the choices
    }
    drawRace();

    form.onsubmit = function (event) {
      event.preventDefault();
      var a = current();
      var b = opponent.value;
      if (!(a && b)) return;
      if (!breaker) {
        Palaestra.say(error, 'Pick who breaks first.');
        return;
      }
      var game = Number(form.querySelector('input[name="pal-setup-game"]:checked').value);
      // The race is locked on the server, so a match starts online only (MA7).
      if (Palaestra.offline()) {
        Palaestra.say(
          error,
          'Starting a match needs a connection: the server sets the race. Try again when you are back online.'
        );
        return;
      }
      Palaestra.say(error, '');
      startButton.disabled = cancel.disabled = true;
      call('palaestraStartMatch', {
        leagueId: league.id,
        playerIds: [a, b],
        gameType: game,
        firstBreak: breaker,
      }).then(
        function (result) {
          var reply = result.data || {};
          notice = reply.message || 'Started.';
          go(reply.data && reply.data.match ? reply.data.match.id : '');
        },
        function (err) {
          ready();
          cancel.disabled = false;
          Palaestra.say(error, err.message || 'That didn’t work.');
        }
      );
    };
    form.onkeydown = function (event) {
      if (event.key === 'Escape') go('');
    };
    Palaestra.show(form, true);
    (playerSelect && !playerSelect.value ? playerSelect : opponent).focus();
  }

  // ── One match ───────────────────────────────────
  // A player's side: name, tier, target, pips toward it (§13.1), and either
  // their games or a stepper for them.
  function side(match, id, score, stepper) {
    var row = el('div', 'pal-side');
    row.dataset.player = id;
    var head = el('div', 'pal-side-head');
    head.appendChild(el('span', 'pal-side-name', nameOf(id)));
    var rating = match.race.ratings ? match.race.ratings[id] : null;
    head.appendChild(
      el(
        'span',
        'pal-side-race',
        (rating !== null && rating !== undefined ? tierText(rating) + ' · ' : '') +
          'races to ' +
          match.race[id]
      )
    );
    row.appendChild(head);
    var pips = el('div', 'pal-pips');
    pips.setAttribute('role', 'img');
    pips.setAttribute('aria-label', nameOf(id) + ': ' + score + ' of ' + match.race[id] + ' games');
    for (var i = 0; i < match.race[id]; i++) {
      pips.appendChild(el('span', 'pal-pip' + (i < score ? ' pal-pip-won' : '')));
    }
    row.appendChild(pips);
    if (stepper) {
      row.appendChild(stepper);
    } else {
      row.appendChild(el('span', 'pal-side-score', String(score)));
    }
    return row;
  }

  // Two steppers for a final score (§13.2's quick result), each held to its
  // player's target; `done(score)` runs with a score that fits the race.
  function scorer(match, start, label, done, onCancel, cancelText) {
    var wrap = el('div', 'pal-scorer');
    var score = {};
    match.playerIds.forEach(function (id) {
      score[id] = start ? start[id] || 0 : 0;
    });
    var sides = el('div', 'pal-sides');
    wrap.appendChild(sides);
    var problem = el('p', 'pal-hint pal-score-problem');
    problem.id = 'pal-score-problem';
    problem.setAttribute('role', 'status');
    wrap.appendChild(problem);
    var actions = el('div', 'pal-actions');
    var submit = button(label, 'pal-btn-primary');
    submit.dataset.action = 'submit-score';
    actions.appendChild(submit);
    if (onCancel) {
      var cancel = button(cancelText || 'Cancel');
      cancel.dataset.action = 'cancel-score';
      cancel.addEventListener('click', onCancel);
      actions.appendChild(cancel);
    }
    wrap.appendChild(actions);

    function draw() {
      sides.textContent = '';
      strongFirst(match).forEach(function (id) {
        var box = el('div', 'pal-stepper');
        var minus = button('−', 'pal-step');
        minus.setAttribute('aria-label', 'One fewer game for ' + nameOf(id));
        minus.dataset.step = 'down';
        minus.disabled = score[id] <= 0;
        var value = el('output', 'pal-step-value', String(score[id]));
        value.setAttribute('aria-label', nameOf(id) + '’s games');
        var plus = button('+', 'pal-step');
        plus.setAttribute('aria-label', 'One more game for ' + nameOf(id));
        plus.dataset.step = 'up';
        plus.disabled = score[id] >= match.race[id];
        minus.addEventListener('click', function () {
          score[id] = Math.max(0, score[id] - 1);
          draw();
          sides.querySelector('[data-player="' + id + '"] [data-step="down"]').focus();
        });
        plus.addEventListener('click', function () {
          score[id] = Math.min(match.race[id], score[id] + 1);
          draw();
          sides.querySelector('[data-player="' + id + '"] [data-step="up"]').focus();
        });
        box.appendChild(minus);
        box.appendChild(value);
        box.appendChild(plus);
        sides.appendChild(side(match, id, score[id], box));
      });
      var why = scoreProblem(match, score);
      problem.textContent = why;
      Palaestra.show(problem, !!why);
      submit.setAttribute('aria-disabled', why ? 'true' : 'false');
    }
    submit.addEventListener('click', function () {
      // The page refuses a score that doesn't fit the race, and says why.
      var why = scoreProblem(match, score);
      if (why) {
        problem.textContent = why;
        Palaestra.show(problem, true);
        return;
      }
      var pending = done(Object.assign({}, score));
      if (pending && pending.then) {
        submit.disabled = true;
        pending.catch(function () {
          submit.disabled = false;
        });
      }
    });
    draw();
    return wrap;
  }

  // Asks before something that can't be undone with a click (§13.1).
  // `danger` paints the yes button as a warning (voiding); recording isn't one.
  function confirm(container, text, yesText, onYes, extra, danger) {
    if (container.querySelector('.pal-confirm')) return;
    var ask = el('div', 'pal-confirm');
    ask.setAttribute('role', 'group');
    ask.appendChild(el('p', 'pal-hint', text));
    if (extra) ask.appendChild(extra);
    var buttons = el('div', 'pal-actions');
    var yes = button(yesText, danger ? 'pal-btn-danger' : 'pal-btn-primary');
    yes.dataset.action = 'confirm';
    var no = button(danger ? 'Keep it' : 'Not yet');
    no.addEventListener('click', function () {
      ask.remove();
    });
    yes.addEventListener('click', function () {
      yes.disabled = no.disabled = true;
      onYes().catch(function () {
        yes.disabled = no.disabled = false;
      });
    });
    buttons.appendChild(yes);
    buttons.appendChild(no);
    ask.appendChild(buttons);
    container.appendChild(ask);
    yes.focus();
  }

  // ── Forfeit (P-402; CY4, CY5) ───────────────────
  // A button that asks, naming who forfeits and what it does, then calls
  // palaestraForfeit. A player forfeits only for themselves; an admin picks
  // either player or both. `live` says it is a live match being conceded.
  // `done(message, matchId)` runs once it is recorded.
  function forfeitPanel(playerIds, live, done) {
    var wrap = el('div', 'pal-forfeit');
    wrap.dataset.pal = 'forfeit';
    var mine = me();
    var open = button('Forfeit…', 'pal-btn-danger');
    open.dataset.action = 'forfeit';
    var error = el('p', 'pal-error hidden');
    error.setAttribute('role', 'alert');
    var asking = null;

    function requestId() {
      var bytes = window.crypto.getRandomValues(new Uint8Array(12));
      return Array.prototype.map
        .call(bytes, function (n) {
          return ('0' + n.toString(16)).slice(-2);
        })
        .join('');
    }

    // What it does, in words, for those chosen.
    function sentence(by) {
      if (by.length === 2) {
        return (
          nameOf(by[0]) +
          ' and ' +
          nameOf(by[1]) +
          ' both forfeit: a loss for each, with no games counted.'
        );
      }
      var other = playerIds[0] === by[0] ? playerIds[1] : playerIds[0];
      return (
        nameOf(by[0]) +
        ' forfeits to ' +
        nameOf(other) +
        '. ' +
        nameOf(other) +
        ' is given the match (a win, 2 points) and ' +
        nameOf(by[0]) +
        ' a loss, with no games counted.'
      );
    }

    open.addEventListener('click', function () {
      if (asking) return;
      Palaestra.say(error, '');
      var picks = {};
      var ask = el('div', 'pal-confirm pal-forfeit-ask');
      ask.setAttribute('role', 'group');
      asking = ask;
      var text = el('p', 'pal-hint');
      ask.appendChild(text);
      var chosen = [];
      if (league.admin) {
        // An admin records either side, or both (CY4).
        var boxes = el('fieldset', 'pal-checks');
        boxes.appendChild(el('legend', 'pal-label', 'Who forfeits'));
        playerIds.forEach(function (pid) {
          var wrapBox = el('label', 'pal-check');
          var box = el('input');
          box.type = 'checkbox';
          box.value = pid;
          box.id = 'pal-forfeit-by-' + pid;
          box.addEventListener('change', draw);
          picks[pid] = box;
          wrapBox.appendChild(box);
          wrapBox.appendChild(el('span', '', nameOf(pid)));
          boxes.appendChild(wrapBox);
        });
        ask.appendChild(boxes);
      } else {
        chosen = [mine.id];
      }
      var buttons = el('div', 'pal-actions');
      var yes = button('Forfeit', 'pal-btn-danger');
      yes.dataset.action = 'confirm';
      var no = button('Not now');
      buttons.appendChild(yes);
      buttons.appendChild(no);
      ask.appendChild(buttons);

      function by() {
        return league.admin
          ? playerIds.filter(function (pid) {
              return picks[pid].checked;
            })
          : chosen;
      }
      function draw() {
        var who = by();
        text.textContent = who.length
          ? sentence(who) +
            (live ? ' The match being played becomes the forfeit.' : '') +
            ' Only an admin can void it.'
          : 'Choose who forfeits.';
        yes.disabled = !who.length;
      }
      no.addEventListener('click', function () {
        ask.remove();
        asking = null;
      });
      yes.addEventListener('click', function () {
        if (Palaestra.offline()) {
          Palaestra.say(
            error,
            'Forfeiting needs a connection. Try again when you are back online.'
          );
          return;
        }
        Palaestra.say(error, '');
        yes.disabled = no.disabled = true;
        call('palaestraForfeit', {
          leagueId: league.id,
          playerIds: playerIds.slice(),
          byIds: by(),
          requestId: requestId(),
        }).then(
          function (result) {
            var reply = result.data || {};
            done(
              reply.message || 'Forfeited.',
              reply.data && reply.data.match ? reply.data.match.id : ''
            );
          },
          function (err) {
            yes.disabled = no.disabled = false;
            draw();
            Palaestra.say(error, err.message || 'That didn’t work.');
          }
        );
      });
      draw();
      wrap.insertBefore(ask, error);
      (league.admin ? picks[playerIds[0]] : yes).focus();
    });

    wrap.appendChild(open);
    wrap.appendChild(error);
    return wrap;
  }

  // A bracket match is conceded through the tournament (P-503, P-504): one
  // player forfeits, themselves, or either for an admin, and the other goes on.
  // The live match becomes the forfeit, its games kept.
  function tournamentForfeitPanel(match, done) {
    var wrap = el('div', 'pal-forfeit');
    wrap.dataset.pal = 'forfeit';
    var open = button('Forfeit…', 'pal-btn-danger');
    open.dataset.action = 'forfeit';
    var error = el('p', 'pal-error hidden');
    error.setAttribute('role', 'alert');
    var mine = me();
    open.addEventListener('click', function () {
      var extra = null;
      var radios = {};
      if (league.admin) {
        extra = el('fieldset', 'pal-checks');
        extra.appendChild(el('legend', 'pal-label', 'Who forfeits'));
        match.playerIds.forEach(function (pid, i) {
          var label = el('label', 'pal-check');
          var radio = el('input');
          radio.type = 'radio';
          radio.name = 'pal-forfeit-who';
          radio.value = pid;
          radio.checked = mine ? pid === mine.id : i === 0;
          radios[pid] = radio;
          label.appendChild(radio);
          label.appendChild(el('span', '', nameOf(pid)));
          extra.appendChild(label);
        });
      }
      confirm(
        wrap,
        'Forfeit ' +
          (match.round || 'this match') +
          '? ' +
          (league.admin ? 'The player you choose' : nameOf(mine.id)) +
          ' loses it, keeping the games played, and the other goes on. Only an admin can correct it afterwards.',
        'Forfeit',
        function () {
          if (Palaestra.offline()) {
            Palaestra.say(
              error,
              'Forfeiting needs a connection. Try again when you are back online.'
            );
            return Promise.reject(new Error('offline'));
          }
          Palaestra.say(error, '');
          var who = league.admin
            ? match.playerIds.filter(function (pid) {
                return radios[pid].checked;
              })[0]
            : mine.id;
          return call('palaestraTournamentForfeit', {
            tournamentId: match.tournamentId,
            playerId: who,
            nodeId: match.round,
            requestId: Array.prototype.map
              .call(window.crypto.getRandomValues(new Uint8Array(12)), function (n) {
                return ('0' + n.toString(16)).slice(-2);
              })
              .join(''),
          }).then(
            function (result) {
              var reply = result.data || {};
              done(
                reply.message || 'Forfeited.',
                reply.data && reply.data.match ? reply.data.match.id : ''
              );
            },
            function (err) {
              Palaestra.say(error, err.message || 'That didn’t work.');
              throw err;
            }
          );
        },
        extra,
        true
      );
    });
    wrap.appendChild(open);
    wrap.appendChild(error);
    return wrap;
  }

  function showMatch(id) {
    var view = $('pal-match-view');
    view.textContent = '';
    Palaestra.show(view, true);
    return state.db
      .collection(Palaestra.COLLECTIONS.matches)
      .doc(id)
      .get()
      .then(function (doc) {
        if (!doc.exists) throw new Error('There is no such match.');
        var match = doc.data();
        return learnNames(match.playerIds).then(function () {
          drawMatch(id, match);
        });
      })
      .catch(function (err) {
        view.textContent = '';
        view.appendChild(backButton());
        var e = el('p', 'pal-error', 'The match couldn’t be loaded: ' + (err.message || err));
        e.setAttribute('role', 'alert');
        view.appendChild(e);
      });
  }

  function backButton() {
    var back = el('button', 'pal-back', '← Matches');
    back.type = 'button';
    back.addEventListener('click', function () {
      go('');
    });
    return back;
  }

  function drawMatch(id, match) {
    Palaestra.live.stop();
    var view = $('pal-match-view');
    view.textContent = '';
    view.appendChild(backButton());
    var card = el('div', 'pal-card pal-match-card');
    card.id = 'pal-match-card';
    var forfeited = match.status === 'forfeit';
    card.appendChild(el('h2', 'pal-race-line', forfeited ? versus(match) : raceLine(match)));
    var tags = el('p', 'pal-league-tags');
    tags.appendChild(el('span', 'pal-tag', STATUS[match.status] || match.status));
    if (match.gameType) tags.appendChild(el('span', 'pal-tag', match.gameType + '-ball'));
    if (match.tournamentId) tags.appendChild(el('span', 'pal-tag', tournamentTag(match)));
    var date = when(match.finalAt || match.startedAt);
    if (date) tags.appendChild(el('span', 'pal-tag', date));
    card.appendChild(tags);
    if (match.tournamentId) {
      var bracketLink = el('a', 'pal-link pal-match-bracket', 'View the bracket');
      bracketLink.href = '#league/' + league.id + '/tournaments/' + match.tournamentId;
      card.appendChild(bracketLink);
    }

    var weak = forfeited ? null : weakerOf(match);
    if (!forfeited) {
      card.appendChild(
        el(
          'p',
          'pal-hint',
          (weak === null
            ? 'Even odds'
            : nameOf(weak) + '’s chance ' + races.percent(match.race.oddsWeaker)) +
            ', locked when the match started.'
        )
      );
    }
    if (match.firstBreak && !forfeited) {
      var breakLine = el(
        'p',
        'pal-hint pal-match-breaks',
        nameOf(match.firstBreak) +
          ' broke first' +
          (match.breakFormat === 'winner'
            ? '; after that, the winner of each rack breaks.'
            : '; after that, they take turns.')
      );
      card.appendChild(breakLine);
    }

    var status = el('p', 'pal-status hidden');
    status.id = 'pal-match-status';
    status.setAttribute('role', 'status');
    var error = el('p', 'pal-error hidden');
    error.id = 'pal-match-error';
    error.setAttribute('role', 'alert');

    var body = el('div', 'pal-match-body');
    card.appendChild(body);
    view.appendChild(card);
    view.appendChild(status);
    view.appendChild(error);
    if (notice) {
      Palaestra.say(status, notice);
      notice = '';
    }
    // A queued call of this match the server refused while nobody was looking (P-304).
    var told = Palaestra.outbox.notice(id);
    if (told) Palaestra.say(error, told);

    function fail(err) {
      Palaestra.say(error, err.message || 'That didn’t work.');
      throw err;
    }
    // Only the scorer's racks and Finish wait for a connection (MA7); the rest say so.
    function online(what) {
      if (!Palaestra.offline()) return null;
      var err = new Error(what + ' needs a connection. Try again when you are back online.');
      Palaestra.say(error, err.message);
      return Promise.reject(err);
    }
    function after(result) {
      notice = (result.data && result.data.message) || 'Done.';
      return showMatch(id);
    }

    // A forfeit has no score: who forfeited and what it did, and any racks
    // the live match had, kept for the record and counted for nothing.
    function drawForfeit() {
      body.textContent = '';
      var by = (match.forfeit && match.forfeit.byIds) || [];
      var says = el('p', 'pal-result pal-forfeit-says', forfeitSays(match) + '.');
      body.appendChild(says);
      body.appendChild(
        el(
          'p',
          'pal-hint',
          (by.length === 1
            ? nameOf(match.winnerId) +
              ' is given a match win and 2 points, ' +
              nameOf(by[0]) +
              ' a loss'
            : 'Each has a match loss') +
            ', with no games counted and no change to the ratings. It settled cycle ' +
            ((match.forfeit && match.forfeit.cycle) || '?') +
            ' of the pairing' +
            (match.forfeit && match.forfeit.kind === 'sweep' ? ', in the admin’s sweep.' : '.')
        )
      );
      var racks = Array.isArray(match.games) ? match.games : [];
      if (racks.length) {
        var list = el('ol', 'pal-racks-kept');
        racks.forEach(function (g) {
          list.appendChild(el('li', '', 'Rack ' + g.rack + ': ' + nameOf(g.winnerId)));
        });
        var kept = el('div', 'pal-card pal-racks-card');
        kept.appendChild(el('p', 'pal-hint', 'Racks played before it was conceded: not counted.'));
        kept.appendChild(list);
        body.appendChild(kept);
      }
    }

    function drawScore() {
      if (match.status === 'forfeit') return drawForfeit();
      body.textContent = '';
      var sides = el('div', 'pal-sides');
      strongFirst(match).forEach(function (pid) {
        sides.appendChild(side(match, pid, (match.score || {})[pid] || 0, null));
      });
      body.appendChild(sides);
      if (match.status === 'final' && match.winnerId) {
        body.appendChild(el('p', 'pal-result', nameOf(match.winnerId) + ' won.'));
      }
      if (match.status === 'void') {
        body.appendChild(
          el('p', 'pal-hint', 'Voided' + (match.voidReason ? ': ' + match.voidReason : '.'))
        );
      }
    }

    function drawActions() {
      var actions = el('div', 'pal-actions');
      var scoredByRacks = Array.isArray(match.games) && match.games.length > 0;
      if (match.status === 'final' && league.admin && scoredByRacks) {
        // A match scored rack by rack is corrected in its racks (P-303, MA5).
        var gamesButton = button('Edit games');
        gamesButton.dataset.action = 'edit-games';
        gamesButton.addEventListener('click', function () {
          Palaestra.say(error, '');
          if (Palaestra.offline()) {
            Palaestra.say(
              error,
              'Editing racks needs a connection. Try again when you are back online.'
            );
            return;
          }
          openGames();
        });
        actions.appendChild(gamesButton);
      } else if (match.status === 'final' && league.admin) {
        var editButton = button('Edit score');
        editButton.dataset.action = 'edit';
        editButton.addEventListener('click', function () {
          Palaestra.say(error, '');
          body.textContent = '';
          body.appendChild(
            scorer(
              match,
              match.score,
              'Save score',
              function (score) {
                return (
                  online('Editing the score') ||
                  call('palaestraEditMatch', { matchId: id, score: score }).then(after, fail)
                );
              },
              function () {
                drawScore();
                drawActions();
              }
            )
          );
        });
        actions.appendChild(editButton);
      }
      // A live match is voided by whoever may record it (a wrong start, or
      // one left unfinished); a recorded one by the admins only.
      var mayVoid =
        match.status === 'live'
          ? mayPlay(match.playerIds)
          : (match.status === 'final' || match.status === 'forfeit') && league.admin;
      if (mayVoid) {
        var voidButton = button(match.status === 'forfeit' ? 'Void forfeit' : 'Void match');
        voidButton.dataset.action = 'void';
        voidButton.addEventListener('click', function () {
          var reason = Palaestra.input('text', '', { maxlength: 200, autocomplete: 'off' });
          confirm(
            card,
            match.status === 'final'
              ? 'Void this match? It stops counting for the ratings and the pairing, and the ratings are refitted.'
              : match.status === 'forfeit'
                ? 'Void this forfeit? It stops counting in the standings, and the pairing gets its count back.'
                : 'Void this match? Nothing has counted yet, and the pairing can be played again.',
            match.status === 'forfeit' ? 'Void forfeit' : 'Void match',
            function () {
              var data = { matchId: id };
              if (reason.value.trim()) data.reason = reason.value.trim();
              return (
                online('Voiding a match') || call('palaestraVoidMatch', data).then(after, fail)
              );
            },
            Palaestra.field('pal-void-reason', 'Reason (optional)', reason),
            true
          );
        });
        actions.appendChild(voidButton);
      }
      if (actions.children.length) body.appendChild(actions);
      // A live match is conceded by one of its players, or by an admin for either (CY4, CY5).
      if (match.status === 'live' && mayPlay(match.playerIds)) {
        var conceded = function (message, matchId) {
          notice = message;
          showMatch(matchId || id);
        };
        body.appendChild(
          match.tournamentId
            ? tournamentForfeitPanel(match, conceded)
            : forfeitPanel(match.playerIds, true, conceded)
        );
      }
    }

    // Asks, then records the final score: the scorer's through its queue
    // (`queue`, sent when there is a connection), the steppers' at once.
    function finishWith(score, queue) {
      var ids = strongFirst(match);
      confirm(
        card,
        'Record ' +
          nameOf(ids[0]) +
          ' ' +
          score[ids[0]] +
          '–' +
          score[ids[1]] +
          ' ' +
          nameOf(ids[1]) +
          ' as the final score? After this only an admin can change it.',
        'Record result',
        function () {
          if (queue) {
            return queue().then(function () {
              var asked = card.querySelector('.pal-confirm');
              if (asked) asked.remove();
            });
          }
          return (
            online('The final score') ||
            call('palaestraRecordResult', { matchId: id, score: score }).then(after, fail)
          );
        }
      );
    }

    // The games editor (P-303): the racks as the server holds them now, read
    // fresh, so what is edited is what is saved over (its version goes with it).
    function openGames() {
      return state.db
        .collection(Palaestra.COLLECTIONS.matches)
        .doc(id)
        .get()
        .then(function (doc) {
          if (!doc.exists) throw new Error('There is no such match.');
          match = doc.data();
          if (match.status === 'void') {
            return showMatch(id);
          }
          Palaestra.live.stop();
          body.textContent = '';
          Palaestra.games.mount(body, {
            id: id,
            match: match,
            nameOf: nameOf,
            strongFirst: strongFirst,
            fail: function (text) {
              Palaestra.say(error, text);
            },
            saved: after,
            reopen: openGames,
            cancel: function () {
              showMatch(id);
            },
          });
        })
        .catch(function (err) {
          Palaestra.say(error, err.message || 'The racks couldn’t be opened.');
        });
    }

    // A live match its players score rack by rack (P-302), or, until a rack
    // is scored, by its final score with the steppers (MA4).
    function showLive() {
      body.textContent = '';
      Palaestra.live.mount(body, {
        id: id,
        match: match,
        nameOf: nameOf,
        tierText: tierText,
        strongFirst: strongFirst,
        say: function (text) {
          Palaestra.say(error, '');
          Palaestra.say(status, text);
        },
        fail: function (text) {
          Palaestra.say(error, text);
        },
        finish: finishWith,
        done: after,
        quick: showQuick,
        editGames: openGames,
        changed: function () {
          showMatch(id);
        },
      });
      drawActions();
    }

    function showQuick() {
      body.textContent = '';
      body.appendChild(
        scorer(match, null, 'Finish match', finishWith, showLive, 'Score rack by rack')
      );
      drawActions();
    }

    if (match.status === 'live' && mayPlay(match.playerIds)) {
      showLive();
    } else {
      drawScore();
      if (match.status === 'live') {
        body.appendChild(el('p', 'pal-hint', 'Being played. Its players record the result.'));
      }
      drawActions();
    }
  }

  // ── The tab ─────────────────────────────────────
  var wired = false;
  Palaestra.matches = {
    // The league page shows the tab: `sub` is '' (the list), 'new' or a match ID.
    // `opponent` is chosen in the setup when it came from Play next.
    show: function (current, sub, opponent) {
      if (!wired) {
        wired = true;
        $('pal-match-new').addEventListener('click', function () {
          go('new');
        });
      }
      if (!league || league.id !== current.id || league.members !== current.members) {
        names = {};
        current.members.forEach(function (m) {
          names[m.id] = m;
        });
      }
      league = current;
      Palaestra.live.stop();
      Palaestra.show($('pal-matches-list-view'), !sub);
      Palaestra.show($('pal-match-setup'), false);
      Palaestra.show($('pal-match-view'), false);
      if (!sub) return showList();
      if (sub === 'new') {
        // Who may be played comes from the pairings as they are now.
        var draw = function () {
          if (league === current) showSetup(opponent);
        };
        return Palaestra.league.refresh().then(draw, draw);
      }
      return showMatch(sub);
    },
  };
})();
