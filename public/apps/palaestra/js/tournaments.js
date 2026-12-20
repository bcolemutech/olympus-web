(function () {
  'use strict';

  // The Tournaments tab (planning/the-palaestra-design.md §8.3, §13; P-504 /
  // #1083). Four screens on one address pattern, all read straight from
  // `palaestra_tournaments` (and the tournament's matches); every change is a
  // callable's, and the page says what came back, in words:
  //   '#league/<id>/tournaments'                  the league's tournaments
  //   '.../tournaments/new'                       a new one's settings (admins)
  //   '.../tournaments/<tournamentId>'            its setup, or its bracket
  //   '.../tournaments/<tournamentId>/<nodeId>'   play a ready match
  //
  // The bracket is drawn from the stored plan with bracket.js (the server's
  // own bytes): rounds side by side, scrolling sideways with snap points;
  // double elimination has winners' and losers' tabs and the grand final and
  // its reset below. A match's state is said in words with an icon, never by
  // colour alone. A ready match unplayed past the tournament's `waitDays` reads
  // "Waiting n days" for everyone, and the admins get a list of them (TO10).

  var Palaestra = window.Palaestra;
  var state = Palaestra.state;
  var config = Palaestra.config;
  var races = Palaestra.race;
  var bracket = Palaestra.bracket;
  var $ = Palaestra.$;
  var el = Palaestra.el;
  var call = Palaestra.call;

  var DAY = 86400000;
  var GAMES = [8, 9, 10];
  var WAIT_DEFAULT = 7;
  var WAIT_MAX = 90;
  var NAME_MAX = 80;
  var STATUS_WORDS = {
    live: '● Live',
    setup: '✎ Setting up',
    done: '✔ Done',
    cancelled: '✖ Cancelled',
  };
  var STATUS_ORDER = ['live', 'setup', 'done', 'cancelled'];
  var FORMAT_WORDS = { single: 'Single elimination', double: 'Double elimination' };
  var STAGE_WORDS = { early: 'early rounds', semifinals: 'semifinals', finals: 'finals' };

  var league = null; // the league page's: { id, data, members, pairings, admin }
  var names = {}; // player id → player, members first
  var notice = ''; // said once on the next screen drawn
  var side = ''; // the bracket's tab: 'winners' or 'losers'

  // ── Small helpers ───────────────────────────────
  function host() {
    return $('pal-tournaments');
  }

  function button(text, className) {
    var node = el('button', 'pal-btn ' + (className || ''), text);
    node.type = 'button';
    return node;
  }

  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many || one + 's');
  }

  function go(sub) {
    window.location.hash = '#league/' + league.id + '/tournaments' + (sub ? '/' + sub : '');
  }

  // The member the user plays as, if any.
  function me() {
    for (var i = 0; i < league.members.length; i++) {
      if (league.members[i].uid && league.members[i].uid === state.uid) return league.members[i];
    }
    return null;
  }

  function nameOf(id) {
    return names[id] ? names[id].name : 'A former player';
  }

  function tierText(id) {
    var p = names[id];
    if (!p || typeof p.displayRating !== 'number') return '';
    var tier = config.tierFor(p.displayRating);
    return tier ? 'Tier ' + tier.tier : '';
  }

  function learnNames(ids) {
    var missing = ids.filter(function (id) {
      return id && id !== bracket.BYE && !names[id];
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

  function millis(stamp) {
    if (stamp && typeof stamp.toMillis === 'function') return stamp.toMillis();
    return typeof stamp === 'number' ? stamp : 0;
  }

  function requestId() {
    var bytes = window.crypto.getRandomValues(new Uint8Array(12));
    return Array.prototype.map
      .call(bytes, function (n) {
        return ('0' + n.toString(16)).slice(-2);
      })
      .join('');
  }

  function ordinal(n) {
    var rest = n % 100;
    if (rest >= 11 && rest <= 13) return n + 'th';
    return n + (['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  }

  function problem(text) {
    var node = el('p', 'pal-error', text);
    node.setAttribute('role', 'alert');
    return node;
  }

  // ── Waiting (TO10) ──────────────────────────────
  // Whole days a ready match has waited since it became ready, or null.
  function daysWaiting(node, at) {
    if (typeof node.readyAt !== 'number') return null;
    return Math.max(0, Math.floor((at - node.readyAt) / DAY));
  }

  function waitingLong(node, t, at) {
    var days = daysWaiting(node, at);
    return days !== null && days > (t.waitDays || WAIT_DEFAULT);
  }

  function waitText(node, at) {
    return '⏳ Waiting ' + plural(daysWaiting(node, at), 'day');
  }

  // The matches both of whose players are there, undecided, that a player is in.
  function readyFor(t, playerId) {
    if (!t || t.status !== 'live' || !t.bracket) return [];
    return bracket.ready(t.bracket, t.withdrawnIds || []).filter(function (nd) {
      return nd.slotA === playerId || nd.slotB === playerId;
    });
  }

  // ── Asking first ────────────────────────────────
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

  // Runs a callable and reloads the screen with what the server said; a
  // refusal is said in the error line and rejects, so the buttons come back.
  function act(name, data, error, then) {
    if (Palaestra.offline()) {
      var wait = new Error('This needs a connection. Try again when you are back online.');
      Palaestra.say(error, wait.message);
      return Promise.reject(wait);
    }
    Palaestra.say(error, '');
    return call(name, data).then(
      function (result) {
        var reply = result.data || {};
        then(reply);
      },
      function (err) {
        Palaestra.say(error, err.message || 'That didn’t work.');
        throw err;
      }
    );
  }

  // ── The list ────────────────────────────────────
  function canMake() {
    return league.admin && league.data.status !== 'archived';
  }

  function tournamentCard(id, t) {
    var item = el('li', 'pal-card pal-tournament');
    item.dataset.id = id;
    item.dataset.status = t.status;
    var link = el('a', 'pal-match-link');
    link.href = '#league/' + league.id + '/tournaments/' + id;
    link.appendChild(el('span', 'pal-match-title', t.name));
    item.appendChild(link);
    var tags = el('p', 'pal-league-tags');
    tags.appendChild(el('span', 'pal-tag', STATUS_WORDS[t.status] || t.status));
    tags.appendChild(el('span', 'pal-tag', FORMAT_WORDS[t.format] || t.format));
    tags.appendChild(el('span', 'pal-tag', t.gameType + '-ball'));
    tags.appendChild(el('span', 'pal-tag', plural((t.entrantIds || []).length, 'player')));
    if (t.status === 'done' && t.winnerId) {
      tags.appendChild(el('span', 'pal-tag', '🏆 ' + nameOf(t.winnerId)));
    }
    if (t.status === 'live' && t.bracket) {
      var readyN = bracket.ready(t.bracket, t.withdrawnIds || []).length;
      if (readyN) tags.appendChild(el('span', 'pal-tag pal-tag-quiet', readyN + ' ready to play'));
    }
    item.appendChild(tags);
    return item;
  }

  function showList() {
    var node = host();
    var head = el('div', 'pal-bar');
    head.appendChild(el('h2', 'pal-subheading', 'Tournaments'));
    if (canMake()) {
      var make = el('a', 'pal-btn pal-btn-primary', 'New tournament');
      make.href = '#league/' + league.id + '/tournaments/new';
      make.id = 'pal-tournament-new';
      head.appendChild(make);
    }
    node.appendChild(head);
    var status = el('p', 'pal-status hidden');
    status.setAttribute('role', 'status');
    node.appendChild(status);
    if (notice) {
      Palaestra.say(status, notice);
      notice = '';
    }
    var list = el('ul', 'pal-leagues pal-tournament-list');
    list.id = 'pal-tournament-list';
    node.appendChild(list);
    var empty = el('div', 'pal-card pal-empty hidden');
    empty.id = 'pal-tournaments-empty';
    empty.appendChild(el('p', 'pal-empty-title', 'No tournaments yet.'));
    empty.appendChild(
      el(
        'p',
        '',
        canMake()
          ? 'Start one with New tournament: pick the format and the game, choose who plays, and the bracket is drawn when you start it.'
          : 'This league’s tournaments, each with its bracket, show here once an admin sets one up.'
      )
    );
    node.appendChild(empty);

    return state.db
      .collection(Palaestra.COLLECTIONS.tournaments)
      .where('leagueId', '==', league.id)
      .get()
      .then(function (snapshot) {
        var rows = [];
        snapshot.forEach(function (doc) {
          rows.push({ id: doc.id, t: doc.data() });
        });
        rows.sort(function (x, y) {
          return (
            STATUS_ORDER.indexOf(x.t.status) - STATUS_ORDER.indexOf(y.t.status) ||
            millis(y.t.createdAt) - millis(x.t.createdAt)
          );
        });
        var ids = [];
        rows.forEach(function (r) {
          if (r.t.winnerId) ids.push(r.t.winnerId);
        });
        return learnNames(ids).then(function () {
          rows.forEach(function (r) {
            list.appendChild(tournamentCard(r.id, r.t));
          });
          Palaestra.show(empty, rows.length === 0);
        });
      })
      .catch(function (err) {
        node.appendChild(problem('The tournaments couldn’t be loaded: ' + (err.message || err)));
      });
  }

  // ── A new tournament's settings ─────────────────
  // What the field makes, said once for the setup and the new form.
  function shapeText(n, format) {
    if (n < bracket.MIN_ENTRANTS || n > bracket.MAX_ENTRANTS) {
      return (
        'A tournament needs ' +
        bracket.MIN_ENTRANTS +
        ' to ' +
        bracket.MAX_ENTRANTS +
        ' entrants: this has ' +
        n +
        '.'
      );
    }
    var shape = bracket.shape(n, format);
    var rounds =
      format === 'double'
        ? shape.rounds.winners +
          ' winners’ rounds, ' +
          shape.rounds.losers +
          ' losers’ rounds, then the grand final and its reset'
        : plural(shape.rounds.winners, 'round');
    return (
      plural(n, 'entrant') +
      ': a bracket of ' +
      shape.size +
      ' with ' +
      plural(shape.byes, 'bye') +
      ' (a bye is a walkover), ' +
      rounds +
      '.'
    );
  }

  function showNew() {
    var node = host();
    node.appendChild(backButton());
    if (!canMake()) {
      node.appendChild(
        problem(
          league.data.status === 'archived'
            ? 'This league is archived: it can’t hold a tournament.'
            : 'Only a league’s admins set up a tournament.'
        )
      );
      return Promise.resolve();
    }
    var form = el('form', 'pal-form');
    form.id = 'pal-tournament-form';
    form.noValidate = true;
    form.appendChild(el('h2', 'pal-form-title', 'New tournament'));
    var name = Palaestra.input('text', '', {
      maxlength: NAME_MAX,
      autocomplete: 'off',
      placeholder: 'Spring Open',
    });
    form.appendChild(Palaestra.field('pal-t-name', 'Name', name));

    var format = el('fieldset', 'pal-checks');
    format.appendChild(el('legend', 'pal-label', 'Format'));
    bracket.FORMATS.forEach(function (f) {
      var wrap = el('label', 'pal-check');
      var radio = el('input');
      radio.type = 'radio';
      radio.name = 'pal-t-format';
      radio.value = f;
      radio.checked = f === 'single';
      radio.addEventListener('change', drawShape);
      wrap.appendChild(radio);
      wrap.appendChild(el('span', '', FORMAT_WORDS[f]));
      format.appendChild(wrap);
    });
    form.appendChild(format);

    var games = el('fieldset', 'pal-checks');
    games.appendChild(el('legend', 'pal-label', 'Game'));
    GAMES.forEach(function (n) {
      var wrap = el('label', 'pal-check');
      var radio = el('input');
      radio.type = 'radio';
      radio.name = 'pal-t-game';
      radio.value = String(n);
      radio.checked = n === 8;
      wrap.appendChild(radio);
      wrap.appendChild(el('span', '', n + '-ball'));
      games.appendChild(wrap);
    });
    form.appendChild(games);

    // Longer races for later rounds (TO5), added to the base race.
    var bonuses = el('fieldset', 'pal-checks pal-bonuses');
    bonuses.appendChild(el('legend', 'pal-label', 'Round bonuses: games added to every race'));
    var boxes = {};
    bracket.STAGES.forEach(function (stage) {
      var box = Palaestra.input('number', config.DEFAULT_ROUND_BONUSES[stage], {
        min: 0,
        max: races.ROUND_BONUS_MAX,
        step: 1,
        inputmode: 'numeric',
      });
      boxes[stage] = box;
      bonuses.appendChild(
        Palaestra.field(
          'pal-t-bonus-' + stage,
          stage === 'early' ? 'Early rounds' : stage === 'semifinals' ? 'Semifinals' : 'Finals',
          box
        )
      );
    });
    bonuses.appendChild(
      el(
        'p',
        'pal-hint',
        'Single elimination: the semifinals and the final take their bonus; every round before takes the early one. Double elimination: the grand final and its reset take the finals bonus; the winners’ final and the losers’ final, which decide who reaches it, take the semifinals bonus; every other match takes the early one.'
      )
    );
    form.appendChild(bonuses);

    var wait = Palaestra.input('number', WAIT_DEFAULT, {
      min: 1,
      max: WAIT_MAX,
      step: 1,
      inputmode: 'numeric',
    });
    form.appendChild(
      Palaestra.field(
        'pal-t-wait',
        'Days before a ready match shows as waiting',
        wait,
        'A match both players are ready for, still unplayed after this many days, reads “Waiting n days” for everyone and is listed for the admins.'
      )
    );

    var shape = el('p', 'pal-hint pal-shape');
    shape.id = 'pal-t-shape';
    form.appendChild(shape);
    function drawShape() {
      var picked = form.querySelector('input[name="pal-t-format"]:checked');
      shape.textContent =
        'All ' +
        plural(league.members.length, 'player') +
        ' start entered; you can leave some out on the next screen. ' +
        shapeText(league.members.length, picked ? picked.value : 'single');
    }
    drawShape();

    var error = el('p', 'pal-error hidden');
    error.id = 'pal-t-error';
    error.setAttribute('role', 'alert');
    form.appendChild(error);
    var actions = el('div', 'pal-actions');
    var create = el('button', 'pal-btn pal-btn-primary', 'Create tournament');
    create.type = 'submit';
    var cancel = button('Cancel');
    cancel.addEventListener('click', function () {
      go('');
    });
    actions.appendChild(create);
    actions.appendChild(cancel);
    form.appendChild(actions);

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (!name.value.trim()) {
        Palaestra.say(error, 'Give the tournament a name.');
        name.focus();
        return;
      }
      var roundBonus = {};
      bracket.STAGES.forEach(function (stage) {
        roundBonus[stage] = Number(boxes[stage].value);
      });
      create.disabled = cancel.disabled = true;
      act(
        'palaestraCreateTournament',
        {
          leagueId: league.id,
          name: name.value.trim(),
          format: form.querySelector('input[name="pal-t-format"]:checked').value,
          gameType: Number(form.querySelector('input[name="pal-t-game"]:checked').value),
          roundBonus: roundBonus,
          waitDays: Number(wait.value),
        },
        error,
        function (reply) {
          notice = reply.message || 'Created.';
          var made = reply.data && reply.data.tournament;
          go(made ? made.id : '');
        }
      ).catch(function () {
        create.disabled = cancel.disabled = false;
      });
    });
    form.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') go('');
    });
    node.appendChild(form);
    name.focus();
    return Promise.resolve();
  }

  function backButton(text) {
    var back = el('button', 'pal-back', text || '← Tournaments');
    back.type = 'button';
    back.addEventListener('click', function () {
      go('');
    });
    return back;
  }

  // ── One tournament ──────────────────────────────
  function showOne(id, nodeId) {
    var node = host();
    var holder = el('div', 'pal-tournament-view');
    holder.dataset.id = id;
    node.appendChild(holder);
    return state.db
      .collection(Palaestra.COLLECTIONS.tournaments)
      .doc(id)
      .get()
      .then(function (doc) {
        if (!doc.exists) throw new Error('There is no such tournament.');
        var t = doc.data();
        if (t.leagueId !== league.id) throw new Error('There is no such tournament here.');
        var ids = (t.entrantIds || []).concat(t.withdrawnIds || [], t.excludedIds || []);
        if (t.winnerId) ids.push(t.winnerId);
        return Promise.all([learnNames(ids), readMatches(id)]).then(function (results) {
          var again = function () {
            host().textContent = '';
            return showOne(id, nodeId);
          };
          if (nodeId && t.status === 'live') return drawPlay(holder, id, t, nodeId, results[1]);
          if (t.status === 'setup') return drawSetup(holder, id, t, again);
          return drawBracket(holder, id, t, results[1], again);
        });
      })
      .catch(function (err) {
        holder.textContent = '';
        holder.appendChild(backButton());
        holder.appendChild(problem('The tournament couldn’t be loaded: ' + (err.message || err)));
      });
  }

  // The tournament's matches by id, for scores and forfeits. Not being able
  // to read them leaves the bracket as the plan alone.
  function readMatches(id) {
    return state.db
      .collection(Palaestra.COLLECTIONS.matches)
      .where('leagueId', '==', league.id)
      .where('tournamentId', '==', id)
      .get()
      .then(function (snapshot) {
        var out = {};
        snapshot.forEach(function (doc) {
          out[doc.id] = doc.data();
        });
        return out;
      })
      .catch(function () {
        return {};
      });
  }

  function titleBlock(holder, t, extraTags) {
    holder.appendChild(backButton());
    var head = el('div', 'pal-card pal-tournament-head');
    head.appendChild(el('h2', 'pal-race-line', t.name));
    var tags = el('p', 'pal-league-tags');
    tags.appendChild(el('span', 'pal-tag', STATUS_WORDS[t.status] || t.status));
    tags.appendChild(el('span', 'pal-tag', FORMAT_WORDS[t.format] || t.format));
    tags.appendChild(el('span', 'pal-tag', t.gameType + '-ball'));
    (extraTags || []).forEach(function (text) {
      tags.appendChild(el('span', 'pal-tag', text));
    });
    head.appendChild(tags);
    var bonus = t.roundBonus || {};
    head.appendChild(
      el(
        'p',
        'pal-hint',
        'Round bonuses: early +' +
          (bonus.early || 0) +
          ', semifinals +' +
          (bonus.semifinals || 0) +
          ', finals +' +
          (bonus.finals || 0) +
          '. A ready match unplayed after ' +
          plural(t.waitDays || WAIT_DEFAULT, 'day') +
          ' shows as waiting.'
      )
    );
    holder.appendChild(head);
    var status = el('p', 'pal-status hidden');
    status.setAttribute('role', 'status');
    status.id = 'pal-t-status';
    holder.appendChild(status);
    if (notice) {
      Palaestra.say(status, notice);
      notice = '';
    }
    return head;
  }

  // ── Setup (D16): the field, then Start ──────────
  function drawSetup(holder, id, t, again) {
    var admin = league.admin;
    titleBlock(holder, t, [plural((t.entrantIds || []).length, 'entrant')]);

    var card = el('div', 'pal-card pal-setup-card');
    card.id = 'pal-t-setup';
    card.appendChild(el('h3', 'pal-subheading', 'Who plays'));
    var preview = el('p', 'pal-hint pal-shape');
    preview.id = 'pal-t-preview';
    var saved = (t.entrantIds || []).slice().sort();
    var boxes = [];
    var list = el('fieldset', 'pal-checks pal-entrants');
    list.appendChild(el('legend', 'pal-label', 'Entrants'));
    league.members.forEach(function (p) {
      var wrap = el('label', 'pal-check');
      var box = el('input');
      box.type = 'checkbox';
      box.value = p.id;
      box.checked = (t.entrantIds || []).indexOf(p.id) !== -1;
      box.disabled = !admin;
      box.addEventListener('change', sync);
      boxes.push(box);
      wrap.appendChild(box);
      wrap.appendChild(el('span', '', p.name + (tierText(p.id) ? ' · ' + tierText(p.id) : '')));
      list.appendChild(wrap);
    });
    card.appendChild(list);
    card.appendChild(preview);
    holder.appendChild(card);

    var error = el('p', 'pal-error hidden');
    error.id = 'pal-t-error';
    error.setAttribute('role', 'alert');
    holder.appendChild(error);

    var actions = el('div', 'pal-actions');
    var save = button('Save entrants');
    save.dataset.action = 'save';
    var start = button('Start tournament', 'pal-btn-primary');
    start.dataset.action = 'start';
    var drop = button('Delete tournament…', 'pal-btn-danger');
    drop.dataset.action = 'delete';
    if (admin) {
      actions.appendChild(start);
      actions.appendChild(save);
      actions.appendChild(drop);
    } else {
      holder.appendChild(
        el('p', 'pal-hint', 'This tournament is being set up. An admin will start it.')
      );
    }
    holder.appendChild(actions);

    function chosen() {
      return boxes
        .filter(function (box) {
          return box.checked;
        })
        .map(function (box) {
          return box.value;
        });
    }
    function changed() {
      return chosen().slice().sort().join() !== saved.join();
    }
    function fits() {
      var n = chosen().length;
      return n >= bracket.MIN_ENTRANTS && n <= bracket.MAX_ENTRANTS;
    }
    function sync() {
      preview.textContent = shapeText(chosen().length, t.format);
      save.disabled = !changed();
      start.disabled = !fits();
    }
    sync();

    function saveField() {
      return act(
        'palaestraSetEntrants',
        { tournamentId: id, entrantIds: chosen() },
        error,
        function (reply) {
          notice = reply.message || 'Saved.';
          saved = chosen().slice().sort();
        }
      );
    }
    save.addEventListener('click', function () {
      save.disabled = true;
      saveField().then(again, sync);
    });
    start.addEventListener('click', function () {
      var n = chosen().length;
      confirm(
        actions.parentNode,
        'Start ' +
          t.name +
          '? The bracket is drawn at random with ' +
          plural(n, 'entrant') +
          ' (' +
          shapeText(n, t.format).replace(/^\d+ entrants?: /, '') +
          ') and the field is locked: nobody can be added or taken out after.',
        'Start tournament',
        function () {
          var first = changed() ? saveField() : Promise.resolve();
          return first.then(function () {
            return act('palaestraStartTournament', { tournamentId: id }, error, function (reply) {
              notice = reply.message || 'Started.';
              again();
            });
          });
        }
      );
    });
    drop.addEventListener('click', function () {
      confirm(
        actions.parentNode,
        'Delete ' + t.name + '? It hasn’t started, so only its settings and field are lost.',
        'Delete tournament',
        function () {
          return act('palaestraCancelTournament', { tournamentId: id }, error, function (reply) {
            notice = reply.message || 'Deleted.';
            go('');
          });
        },
        null,
        true
      );
    });
    return Promise.resolve();
  }

  // ── The bracket (§8.3) ──────────────────────────
  function roundName(plan, nd) {
    var k = Math.round(Math.log(plan.size) / Math.LN2);
    if (nd.side === 'final') return 'Grand final';
    if (nd.side === 'losers') {
      return nd.round === 2 * (k - 1) ? 'Losers’ final' : 'Losers’ round ' + nd.round;
    }
    if (plan.format === 'double') {
      return nd.round === k ? 'Winners’ final' : 'Winners’ round ' + nd.round;
    }
    if (nd.round === k) return 'Final';
    if (nd.round === k - 1) return 'Semifinals';
    if (nd.round === k - 2) return 'Quarterfinals';
    return 'Round ' + nd.round;
  }

  function slotRow(nd, slot, from, withdrawn) {
    var row = el('p', 'pal-slot');
    if (slot === bracket.BYE) {
      row.classList.add('pal-slot-bye');
      row.textContent = 'Bye';
      return row;
    }
    if (!slot) {
      row.classList.add('pal-slot-open');
      row.textContent = from
        ? (from.as === 'winner' ? 'Winner of ' : 'Loser of ') + from.node
        : 'To be decided';
      return row;
    }
    var won = nd.done && nd.winnerId === slot;
    if (won) row.classList.add('pal-slot-won');
    row.appendChild(el('span', 'pal-slot-name', (won ? '✔ ' : '') + nameOf(slot)));
    var tier = tierText(slot);
    if (tier) row.appendChild(el('span', 'pal-slot-tier', tier));
    if (withdrawn.indexOf(slot) !== -1) row.appendChild(el('span', 'pal-slot-tier', 'withdrawn'));
    return row;
  }

  function raceFor(t, nd) {
    var a = names[nd.slotA];
    var b = names[nd.slotB];
    if (!a || !b || typeof a.displayRating !== 'number' || typeof b.displayRating !== 'number') {
      return null;
    }
    try {
      return races.race(a.displayRating, b.displayRating, {
        settings: league.data.settings,
        roundBonus: nd.bonus || 0,
      });
    } catch {
      return null;
    }
  }

  function raceText(nd, result) {
    var ids = [nd.slotA, nd.slotB];
    var strong = result.weaker === 0 ? 1 : 0;
    var weak = 1 - strong;
    return (
      nameOf(ids[strong]) +
      ' ' +
      result.targets[strong] +
      ' : ' +
      result.targets[weak] +
      ' ' +
      nameOf(ids[weak])
    );
  }

  function bonusText(nd) {
    return nd.bonus > 0 ? ' (+' + nd.bonus + ' for the ' + STAGE_WORDS[nd.stage] + ')' : '';
  }

  // May the user play, or forfeit, this match: its players, and the admins.
  function mayAct(nd) {
    if (league.admin) return true;
    var mine = me();
    return !!mine && (nd.slotA === mine.id || nd.slotB === mine.id);
  }

  function nodeCard(id, t, nd, matches, at, again) {
    var item = el('li', 'pal-card pal-node');
    item.dataset.node = nd.id;
    var withdrawn = t.withdrawnIds || [];
    var head = el('p', 'pal-node-head');
    head.appendChild(el('span', 'pal-node-id', nd.id));
    if (nd.bonus > 0) {
      head.appendChild(el('span', 'pal-tag pal-tag-quiet', '+' + nd.bonus + ' race'));
    }
    item.appendChild(head);
    item.appendChild(slotRow(nd, nd.slotA, nd.fromA, withdrawn));
    item.appendChild(slotRow(nd, nd.slotB, nd.fromB, withdrawn));

    var match = nd.matchId ? matches[nd.matchId] : null;
    var both =
      typeof nd.slotA === 'string' &&
      nd.slotA !== bracket.BYE &&
      typeof nd.slotB === 'string' &&
      nd.slotB !== bracket.BYE;
    var live = !!match && match.status === 'live';
    var line = el('p', 'pal-node-state');
    line.setAttribute('role', 'status');
    var ready = !nd.done && both && withdrawn.indexOf(nd.slotA) === -1;
    ready = ready && withdrawn.indexOf(nd.slotB) === -1;
    if (nd.dropped) {
      line.textContent = '⊘ Not needed';
    } else if (nd.done && nd.walkover) {
      line.textContent = '↷ Walkover';
    } else if (nd.done && ((match && match.status === 'forfeit') || nd.forfeitRequestId)) {
      line.textContent = '⚑ Forfeit';
    } else if (nd.done) {
      var score =
        match && match.status === 'final' && match.winnerId === nd.winnerId && match.score;
      var other = nd.winnerId === nd.slotA ? nd.slotB : nd.slotA;
      line.textContent = '✔ Final' + (score ? ' ' + score[nd.winnerId] + '–' + score[other] : '');
    } else if (live) {
      line.textContent = '● Live';
    } else if (ready) {
      line.textContent = '▶ Ready';
    } else {
      line.textContent = '… Waiting for players';
    }
    item.appendChild(line);

    if (ready && t.status === 'live') {
      if (!live) {
        var result = raceFor(t, nd);
        if (result) {
          var race = el('p', 'pal-race-line pal-node-race', raceText(nd, result));
          item.appendChild(race);
          if (nd.bonus > 0) item.appendChild(el('p', 'pal-hint', 'Race' + bonusText(nd) + '.'));
        }
      }
      if (waitingLong(nd, t, at)) {
        var late = el('p', 'pal-tag pal-tag-overdue pal-waiting', waitText(nd, at));
        late.dataset.waiting = String(daysWaiting(nd, at));
        item.appendChild(late);
      }
      if (mayAct(nd)) {
        var actions = el('div', 'pal-actions');
        var play = el('a', 'pal-btn pal-btn-primary', live ? 'Open match' : 'Play');
        play.dataset.action = 'play';
        play.href = live
          ? '#league/' + league.id + '/matches/' + nd.matchId
          : '#league/' + league.id + '/tournaments/' + id + '/' + nd.id;
        actions.appendChild(play);
        var forfeit = button('Forfeit…', 'pal-btn-danger');
        forfeit.dataset.action = 'forfeit';
        forfeit.addEventListener('click', function () {
          askForfeit(item, id, t, nd, again);
        });
        actions.appendChild(forfeit);
        item.appendChild(actions);
      }
    }
    return item;
  }

  // Forfeit a match (TO7, CY4): a player for themselves, an admin for either.
  function askForfeit(container, id, t, nd, again) {
    var picks = [nd.slotA, nd.slotB];
    var mine = me();
    var error = container.querySelector('.pal-forfeit-error');
    if (!error) {
      error = el('p', 'pal-error pal-forfeit-error hidden');
      error.setAttribute('role', 'alert');
      container.appendChild(error);
    }
    var extra = null;
    var radios = {};
    if (league.admin) {
      extra = el('fieldset', 'pal-checks');
      extra.appendChild(el('legend', 'pal-label', 'Who forfeits'));
      picks.forEach(function (pid, i) {
        var wrap = el('label', 'pal-check');
        var radio = el('input');
        radio.type = 'radio';
        radio.name = 'pal-forfeit-' + nd.id;
        radio.value = pid;
        radio.checked = i === 0 && !(mine && picks.indexOf(mine.id) !== -1);
        if (mine && pid === mine.id) radio.checked = true;
        radios[pid] = radio;
        wrap.appendChild(radio);
        wrap.appendChild(el('span', '', nameOf(pid)));
        extra.appendChild(wrap);
      });
    }
    var who = league.admin ? null : mine.id;
    function chosenId() {
      if (who) return who;
      return picks.filter(function (pid) {
        return radios[pid].checked;
      })[0];
    }
    confirm(
      container,
      'Forfeit ' +
        nd.id +
        ' of ' +
        t.name +
        '? ' +
        (league.admin ? 'The player you choose' : nameOf(mine.id)) +
        ' loses the match and the other goes on' +
        (t.format === 'double' && nd.side === 'winners'
          ? '; a forfeiter from the winners’ side drops to the losers’ side'
          : '') +
        '. A live match is conceded with its games kept. Only an admin can correct it afterwards.',
      'Forfeit',
      function () {
        return act(
          'palaestraTournamentForfeit',
          { tournamentId: id, playerId: chosenId(), nodeId: nd.id, requestId: requestId() },
          error,
          function (reply) {
            notice = reply.message || 'Forfeited.';
            again();
          }
        );
      },
      extra,
      true
    );
  }

  function placesCard(t) {
    var card = el('div', 'pal-card pal-places');
    card.id = 'pal-t-places';
    var title = t.winnerId ? '🏆 ' + nameOf(t.winnerId) + ' wins ' + t.name : t.name + ' is over';
    card.appendChild(el('h3', 'pal-subheading', title));
    var list = el('ol', 'pal-places-list');
    (t.places || []).forEach(function (p) {
      var place = ordinal(p.place) + (p.through > p.place ? '–' + ordinal(p.through) : '');
      list.appendChild(el('li', '', place + ' · ' + nameOf(p.playerId)));
    });
    card.appendChild(list);
    return card;
  }

  function drawBracket(holder, id, t, matches, again) {
    var plan = t.bracket;
    var at = Date.now();
    var tags = [];
    if (plan) tags.push(plural((t.entrantIds || []).length, 'entrant'));
    titleBlock(holder, t, tags);
    var error = el('p', 'pal-error hidden');
    error.id = 'pal-t-error';
    error.setAttribute('role', 'alert');

    if (t.status === 'cancelled') {
      holder.appendChild(
        el('p', 'pal-hint', 'This tournament was cancelled. The bracket is kept as it stood.')
      );
    }
    if (t.status === 'done') holder.appendChild(placesCard(t));
    if (!plan) {
      holder.appendChild(problem('This tournament has no bracket.'));
      return Promise.resolve();
    }
    var withdrawn = t.withdrawnIds || [];
    var live = t.status === 'live';

    // The user's next match, at the top (D20).
    var mine = me();
    var next = mine ? readyFor(t, mine.id) : [];
    if (live && next.length) {
      var nd0 = next[0];
      var rival = nd0.slotA === mine.id ? nd0.slotB : nd0.slotA;
      var pill = el('a', 'pal-mynext');
      pill.dataset.pal = 'my-next';
      pill.href = nd0.matchId
        ? '#league/' + league.id + '/matches/' + nd0.matchId
        : '#league/' + league.id + '/tournaments/' + id + '/' + nd0.id;
      pill.appendChild(el('span', 'pal-mynext-label', '▶ My next match'));
      pill.appendChild(el('span', 'pal-mynext-text', 'v ' + nameOf(rival) + ' · ' + nd0.id));
      if (waitingLong(nd0, t, at)) pill.appendChild(el('span', 'pal-tag', waitText(nd0, at)));
      holder.appendChild(pill);
    }

    // Admins: matches ready and waiting too long (TO10).
    if (live && league.admin) {
      var long = bracket.ready(plan, withdrawn).filter(function (nd) {
        return waitingLong(nd, t, at);
      });
      if (long.length) {
        var wait = el('div', 'pal-card pal-waiting-list');
        wait.id = 'pal-t-waiting';
        wait.appendChild(el('h3', 'pal-subheading', 'Waiting too long'));
        var ul = el('ul', 'pal-waiting-items');
        long.forEach(function (nd) {
          ul.appendChild(
            el(
              'li',
              '',
              nd.id + ' · ' + nameOf(nd.slotA) + ' v ' + nameOf(nd.slotB) + ' · ' + waitText(nd, at)
            )
          );
        });
        wait.appendChild(ul);
        holder.appendChild(wait);
      }
    }

    // Winners' and losers' sides on tabs (double elimination).
    var double = plan.format === 'double';
    if (double && !side) {
      side =
        next.length &&
        plan.nodes.filter(function (n) {
          return n.id === next[0].id && n.side === 'losers';
        }).length
          ? 'losers'
          : 'winners';
    }
    if (!double) side = 'winners';
    var area = el('div', 'pal-bracket');
    area.id = 'pal-t-bracket';
    function drawSide() {
      area.textContent = '';
      var nodes = plan.nodes.filter(function (nd) {
        return nd.side === side;
      });
      var rounds = {};
      nodes.forEach(function (nd) {
        (rounds[nd.round] = rounds[nd.round] || []).push(nd);
      });
      var scroller = el('div', 'pal-rounds');
      scroller.tabIndex = 0;
      scroller.setAttribute('role', 'region');
      scroller.setAttribute('aria-label', 'Rounds: scroll sideways');
      Object.keys(rounds)
        .map(Number)
        .sort(function (a, b) {
          return a - b;
        })
        .forEach(function (r) {
          var col = el('section', 'pal-round');
          col.dataset.round = String(r);
          col.appendChild(el('h3', 'pal-round-title', roundName(plan, rounds[r][0])));
          var ol = el('ol', 'pal-nodes');
          rounds[r]
            .sort(function (a, b) {
              return a.match - b.match;
            })
            .forEach(function (nd) {
              ol.appendChild(nodeCard(id, t, nd, matches, at, again));
            });
          col.appendChild(ol);
          scroller.appendChild(col);
        });
      area.appendChild(scroller);
    }
    if (double) {
      var tabs = el('div', 'pal-tabs');
      tabs.setAttribute('role', 'tablist');
      tabs.id = 'pal-t-sides';
      [
        ['winners', 'Winners’ side'],
        ['losers', 'Losers’ side'],
      ].forEach(function (pair) {
        var tab = el('button', 'pal-tab', pair[1]);
        tab.type = 'button';
        tab.setAttribute('role', 'tab');
        tab.dataset.side = pair[0];
        tab.setAttribute('aria-selected', pair[0] === side ? 'true' : 'false');
        tab.addEventListener('click', function () {
          side = pair[0];
          Array.prototype.forEach.call(tabs.children, function (other) {
            other.setAttribute('aria-selected', other.dataset.side === side ? 'true' : 'false');
          });
          drawSide();
        });
        tabs.appendChild(tab);
      });
      holder.appendChild(tabs);
    }
    holder.appendChild(area);
    drawSide();

    if (double) {
      var last = el('section', 'pal-final');
      last.id = 'pal-t-final';
      last.appendChild(el('h3', 'pal-subheading', 'Grand final'));
      var fl = el('ol', 'pal-nodes pal-nodes-final');
      plan.nodes
        .filter(function (nd) {
          return nd.side === 'final';
        })
        .forEach(function (nd) {
          var card = nodeCard(id, t, nd, matches, at, again);
          if (nd.id === 'GF2') {
            card.insertBefore(
              el('p', 'pal-hint', 'The reset, played if the losers’ side wins the grand final.'),
              card.children[1]
            );
          }
          fl.appendChild(card);
        });
      last.appendChild(fl);
      holder.appendChild(last);
    }

    holder.appendChild(error);
    if (live) drawManage(holder, id, t, error, again);
    return Promise.resolve();
  }

  // Withdraw and cancel (TO7, D19).
  function drawManage(holder, id, t, error, again) {
    var withdrawn = t.withdrawnIds || [];
    var inPlay = function (pid) {
      return withdrawn.indexOf(pid) === -1 && !!bracket.nextFor(t.bracket, pid);
    };
    var mine = me();
    var box = el('div', 'pal-card pal-manage');
    box.id = 'pal-t-manage';
    var any = false;

    function withdrawFor(pid, you) {
      return function () {
        confirm(
          box,
          (you ? 'Withdraw from ' : 'Withdraw ' + nameOf(pid) + ' from ') +
            t.name +
            '? Every match ' +
            (you ? 'you have' : 'they have') +
            ' left becomes a walkover for the other player, now and as each comes up. A match going now is conceded.',
          'Withdraw',
          function () {
            return act(
              'palaestraTournamentForfeit',
              { tournamentId: id, playerId: pid, withdraw: true, requestId: requestId() },
              error,
              function (reply) {
                notice = reply.message || 'Withdrawn.';
                again();
              }
            );
          },
          null,
          true
        );
      };
    }

    if (mine && inPlay(mine.id)) {
      any = true;
      var out = button('Withdraw from the tournament…', 'pal-btn-danger');
      out.dataset.action = 'withdraw';
      out.addEventListener('click', withdrawFor(mine.id, true));
      box.appendChild(out);
    }
    if (league.admin) {
      var others = (t.entrantIds || []).filter(function (pid) {
        return inPlay(pid) && !(mine && pid === mine.id);
      });
      if (others.length) {
        any = true;
        var pick = el('select', 'pal-input');
        pick.id = 'pal-t-withdraw-who';
        others.forEach(function (pid) {
          var option = el('option', '', nameOf(pid));
          option.value = pid;
          pick.appendChild(option);
        });
        box.appendChild(Palaestra.field('pal-t-withdraw-who', 'Withdraw a player', pick));
        var wd = button('Withdraw player…', 'pal-btn-danger');
        wd.dataset.action = 'withdraw-player';
        wd.addEventListener('click', function () {
          withdrawFor(pick.value, false)();
        });
        box.appendChild(wd);
      }
      any = true;
      var cancel = button('Cancel tournament…', 'pal-btn-danger');
      cancel.dataset.action = 'cancel';
      cancel.addEventListener('click', function () {
        confirm(
          box,
          'Cancel ' +
            t.name +
            '? It stops here: matches being played are voided and nothing more can be played. Results already recorded stay.',
          'Cancel tournament',
          function () {
            return act('palaestraCancelTournament', { tournamentId: id }, error, function (reply) {
              notice = reply.message || 'Cancelled.';
              again();
            });
          },
          null,
          true
        );
      });
      box.appendChild(cancel);
    }
    if (any) holder.appendChild(box);
  }

  // ── Play a ready match ──────────────────────────
  function drawPlay(holder, id, t, nodeId, matches) {
    var plan = t.bracket;
    var nd = plan
      ? plan.nodes.filter(function (n) {
          return n.id === nodeId;
        })[0]
      : null;
    var back = el('button', 'pal-back', '← ' + t.name);
    back.type = 'button';
    back.addEventListener('click', function () {
      go(id);
    });
    holder.appendChild(back);
    var withdrawn = t.withdrawnIds || [];
    var isReady =
      nd &&
      bracket.ready(plan, withdrawn).some(function (r) {
        return r.id === nd.id;
      });
    if (!isReady) {
      holder.appendChild(
        problem('Match ' + nodeId + ' isn’t ready to play: it may be decided or still waiting.')
      );
      return Promise.resolve();
    }
    if (nd.matchId && matches[nd.matchId] && matches[nd.matchId].status === 'live') {
      window.location.hash = '#league/' + league.id + '/matches/' + nd.matchId;
      return Promise.resolve();
    }
    if (!mayAct(nd)) {
      holder.appendChild(problem('Only the two players, or an admin, start this match.'));
      return Promise.resolve();
    }
    var form = el('form', 'pal-form');
    form.id = 'pal-t-play';
    form.appendChild(el('h2', 'pal-form-title', 'Play ' + nd.id + ' · ' + t.name));
    form.appendChild(
      el(
        'p',
        'pal-hint',
        roundName(plan, nd) + ' · ' + t.gameType + '-ball, set by the tournament.'
      )
    );

    var preview = el('div', 'pal-card pal-race-card');
    preview.id = 'pal-t-race';
    var result = raceFor(t, nd);
    if (result) {
      preview.appendChild(el('p', 'pal-race-line', raceText(nd, result)));
      if (nd.bonus > 0) preview.appendChild(el('p', 'pal-hint', 'Race' + bonusText(nd) + '.'));
      var strong = result.weaker === 0 ? 1 : 0;
      var ids = [nd.slotA, nd.slotB];
      preview.appendChild(
        el(
          'p',
          'pal-race-odds',
          result.weaker === null
            ? 'Even odds.'
            : nameOf(ids[1 - strong]) + '’s chance: ' + races.percent(result.oddsWeaker) + '.'
        )
      );
    } else {
      preview.appendChild(el('p', 'pal-hint', 'The race is set when the match starts.'));
    }
    form.appendChild(preview);

    // A coin to flip, in place of a lag at the table: nothing is kept.
    var coin = el('div', 'pal-card pal-coin-card');
    var face = el('span', 'pal-coin', '?');
    face.setAttribute('aria-hidden', 'true');
    var says = el('p', 'pal-coin-says', 'Lag at the table, or flip a coin. Nothing is kept.');
    says.setAttribute('role', 'status');
    var flip = button('Flip a coin');
    flip.addEventListener('click', function () {
      var heads = (window.crypto.getRandomValues(new Uint32Array(1))[0] & 1) === 1;
      face.classList.remove('pal-coin-spin');
      void face.offsetWidth;
      face.classList.add('pal-coin-spin');
      face.textContent = heads ? 'H' : 'T';
      says.textContent = heads ? 'Heads' : 'Tails';
    });
    coin.appendChild(face);
    coin.appendChild(says);
    coin.appendChild(flip);
    form.appendChild(coin);

    var breaker = '';
    var breakBox = el('fieldset', 'pal-checks pal-breaks');
    breakBox.id = 'pal-t-breaks';
    breakBox.appendChild(el('legend', 'pal-label', 'Breaks first'));
    [nd.slotA, nd.slotB].forEach(function (pid) {
      var wrap = el('label', 'pal-check');
      var radio = el('input');
      radio.type = 'radio';
      radio.name = 'pal-t-break';
      radio.value = pid;
      radio.addEventListener('change', function () {
        breaker = pid;
        start.disabled = false;
      });
      wrap.appendChild(radio);
      wrap.appendChild(el('span', '', nameOf(pid)));
      breakBox.appendChild(wrap);
    });
    form.appendChild(breakBox);

    var error = el('p', 'pal-error hidden');
    error.id = 'pal-t-error';
    error.setAttribute('role', 'alert');
    form.appendChild(error);
    var actions = el('div', 'pal-actions');
    var start = el('button', 'pal-btn pal-btn-primary', 'Start match');
    start.type = 'submit';
    start.disabled = true;
    var cancel = button('Cancel');
    cancel.addEventListener('click', function () {
      go(id);
    });
    actions.appendChild(start);
    actions.appendChild(cancel);
    form.appendChild(actions);

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (!breaker) {
        Palaestra.say(error, 'Pick who breaks first.');
        return;
      }
      start.disabled = cancel.disabled = true;
      act(
        'palaestraStartMatch',
        {
          tournamentId: id,
          nodeId: nd.id,
          playerIds: [nd.slotA, nd.slotB],
          firstBreak: breaker,
        },
        error,
        function (reply) {
          var match = reply.data && reply.data.match;
          window.location.hash =
            '#league/' + league.id + (match ? '/matches/' + match.id : '/tournaments/' + id);
        }
      ).catch(function () {
        start.disabled = cancel.disabled = false;
      });
    });
    form.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') go(id);
    });
    holder.appendChild(form);
    return Promise.resolve();
  }

  // ── The tab ─────────────────────────────────────
  Palaestra.tournaments = {
    // The league page shows the tab: `sub` is '' (the list), 'new' or a
    // tournament ID, and `nodeId` a ready match to play.
    show: function (current, sub, nodeId) {
      if (!league || league.id !== current.id || league.members !== current.members) {
        names = {};
        current.members.forEach(function (m) {
          names[m.id] = m;
        });
        side = '';
      }
      league = current;
      var node = host();
      node.textContent = '';
      if (!sub) return showList();
      if (sub === 'new') return showNew();
      return showOne(sub, nodeId || '');
    },
    // For home (D20): whole days a match has waited, whether that is past the
    // tournament's `waitDays`, how to say it, and a player's ready matches.
    daysWaiting: daysWaiting,
    waitingLong: waitingLong,
    waitText: waitText,
    readyFor: readyFor,
  };
})();
