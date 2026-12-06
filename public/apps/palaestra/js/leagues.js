(function () {
  'use strict';

  // The Leagues screen (planning/the-palaestra-design.md §13.3; P-202 / #959),
  // for an app admin: every league, and a form to make one. A league is made
  // with a name on the default settings and then opened on its Players tab to
  // add its players; its settings are on its own page (league.js). The page
  // only reads leagues; the write is palaestraCreateLeague's (§9).

  var Palaestra = window.Palaestra;
  var state = Palaestra.state;
  var $ = Palaestra.$;
  var el = Palaestra.el;

  var LIMIT = 100;
  var all = []; // the leagues, by name

  function load() {
    return state.db
      .collection(Palaestra.COLLECTIONS.leagues)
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
          $('pal-leagues-page-error'),
          'The leagues couldn’t be loaded: ' + (err.message || err)
        );
      });
  }

  function plural(n, one, many) {
    return n === 1 ? '1 ' + one : n + ' ' + (many || one + 's');
  }

  function card(league) {
    var item = el('li', 'pal-card pal-league');
    item.dataset.id = league.id;
    var title = el('h3', 'pal-league-name');
    var link = el('a', 'pal-link', String(league.name || 'Unnamed league'));
    link.href = '#league/' + league.id;
    title.appendChild(link);
    item.appendChild(title);
    var tags = el('p', 'pal-league-tags');
    tags.appendChild(el('span', 'pal-tag', league.status === 'archived' ? 'Archived' : 'Active'));
    tags.appendChild(el('span', 'pal-tag', plural((league.playerIds || []).length, 'player')));
    tags.appendChild(el('span', 'pal-tag', plural((league.admins || []).length, 'admin')));
    item.appendChild(tags);
    return item;
  }

  function draw() {
    var list = $('pal-leagues-list');
    list.textContent = '';
    all.forEach(function (league) {
      list.appendChild(card(league));
    });
    Palaestra.show($('pal-leagues-page-empty'), all.length === 0);
    $('pal-leagues-count').textContent = plural(all.length, 'league');
  }

  // ── The new league form ─────────────────────────
  function closeForm() {
    var node = $('pal-league-new');
    node.textContent = '';
    Palaestra.show(node, false);
  }

  function openForm() {
    closeForm();
    var node = $('pal-league-new');
    node.appendChild(el('h2', 'pal-form-title', 'Make a league'));
    var name = Palaestra.input('text', '', {
      required: 'required',
      maxlength: 60,
      autocomplete: 'off',
    });
    node.appendChild(
      Palaestra.field(
        'pal-f-league-name',
        'Name',
        name,
        'It starts on the default settings, with nobody in it. Open it next to add its players and change its settings.'
      )
    );
    var error = el('p', 'pal-error hidden');
    error.setAttribute('role', 'alert');
    node.appendChild(error);

    var buttons = el('div', 'pal-actions');
    var submit = el('button', 'pal-btn pal-btn-primary', 'Make league');
    submit.type = 'submit';
    buttons.appendChild(submit);
    var cancel = el('button', 'pal-btn', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', closeForm);
    buttons.appendChild(cancel);
    node.appendChild(buttons);

    node.onsubmit = function (event) {
      event.preventDefault();
      Palaestra.say(error, '');
      var buttonsNow = node.querySelectorAll('button');
      buttonsNow.forEach(function (b) {
        b.disabled = true;
      });
      Palaestra.call('palaestraCreateLeague', { name: name.value.trim() }).then(
        function (result) {
          var reply = result.data || {};
          var league = reply.data && reply.data.league;
          closeForm();
          if (league && league.id) {
            // The league's page says what was done, on its Players tab.
            Palaestra.league.notice =
              (reply.message || 'Made the league.') + ' Add its players next.';
            window.location.hash = '#league/' + league.id + '/players';
          } else {
            Palaestra.say($('pal-leagues-page-status'), reply.message || 'Done.');
            load();
          }
        },
        function (err) {
          buttonsNow.forEach(function (b) {
            b.disabled = false;
          });
          Palaestra.say(error, err.message || 'That didn’t work.');
        }
      );
    };
    node.onkeydown = function (event) {
      if (event.key === 'Escape') closeForm();
    };
    Palaestra.show(node, true);
    name.focus();
    if (node.scrollIntoView) node.scrollIntoView({ block: 'nearest' });
  }

  // ── The screen ──────────────────────────────────
  var wired = false;
  function wire() {
    if (wired) return;
    wired = true;
    $('pal-leagues-add').addEventListener('click', openForm);
  }

  Palaestra.leagues = {
    show: function () {
      wire();
      closeForm();
      Palaestra.say($('pal-leagues-page-error'), '');
      Palaestra.say($('pal-leagues-page-status'), '');
      return load();
    },
  };
})();
