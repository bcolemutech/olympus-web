(function () {
  'use strict';

  // The games editor (planning/the-palaestra-design.md §6.2, §13.1; MA5;
  // P-303 / #1016): a match scored rack by rack has its racks in a list; each
  // rack's winner, flags and breaker can be changed and racks added or taken
  // out, then saved whole by `palaestraEditGames`. The two players use it while
  // the match is live, the admins once it is final (LG4). It is held to the
  // race as the server holds it: nobody past a target, no rack after someone
  // has reached theirs, and a final match must still end with a winner. The
  // save names the version of the racks it was made from (`gamesVersion`), so
  // an edit made while another phone scored is refused and the racks opened
  // again. Needs a connection: nothing is queued.

  var Palaestra = window.Palaestra;
  var config = Palaestra.config;
  var breaks = Palaestra.breaks;
  var el = Palaestra.el;
  var call = Palaestra.call;

  var FLAG_WORDS = {
    breakAndRun: 'Break-and-run',
    breakIn: 'Money ball on the break',
    moneyScratch: 'Scratch on the money ball',
  };

  function button(text, className) {
    var node = el('button', 'pal-btn ' + (className || ''), text);
    node.type = 'button';
    return node;
  }

  function code(err) {
    return String((err && err.code) || '').replace(/^functions\//, '');
  }

  function tally(match, list) {
    var score = {};
    match.playerIds.forEach(function (id) {
      score[id] = 0;
    });
    list.forEach(function (g) {
      if (g && Object.prototype.hasOwnProperty.call(score, g.winnerId)) score[g.winnerId]++;
    });
    return score;
  }

  /**
   * Draws the editor into `body`. `ctx`:
   *   match, nameOf(id), strongFirst(match)
   *   fail(text)           the screen's error line
   *   saved(result)        the callable's answer: draw the match again
   *   reopen()             the racks moved on: read them again and draw the editor again
   *   cancel()             leave without saving
   */
  function mount(body, ctx) {
    var match = ctx.match;
    var nameOf = ctx.nameOf;
    var ids = ctx.strongFirst(match);
    var version = match.gamesVersion || 0;
    var final = match.status === 'final';
    var racks = (Array.isArray(match.games) ? match.games : []).map(function (g) {
      return {
        winnerId: g.winnerId,
        flags: (g.flags || []).slice(),
        brokeId: g.brokeId || null,
      };
    });

    var wrap = el('div', 'pal-games');
    wrap.id = 'pal-games';
    wrap.appendChild(el('h3', 'pal-games-title', 'Edit games'));
    wrap.appendChild(
      el(
        'p',
        'pal-hint',
        'Change who won a rack, its stats and who broke, or add and take out racks. ' +
          (final
            ? 'The score and the ratings follow what you save. '
            : 'The score follows what you save. ') +
          'This needs a connection.'
      )
    );
    var list = el('ol', 'pal-racks');
    list.id = 'pal-racks';
    wrap.appendChild(list);
    var add = button('Add a rack');
    add.dataset.action = 'add-rack';
    wrap.appendChild(add);

    var score = el('p', 'pal-games-score');
    score.id = 'pal-games-score';
    score.setAttribute('aria-live', 'polite');
    wrap.appendChild(score);
    var problem = el('p', 'pal-error pal-games-problem hidden');
    problem.id = 'pal-games-problem';
    problem.setAttribute('role', 'status');
    wrap.appendChild(problem);

    var actions = el('div', 'pal-actions');
    var save = button('Save games', 'pal-btn-primary');
    save.dataset.action = 'save-games';
    var cancel = button('Cancel');
    cancel.dataset.action = 'cancel-games';
    actions.appendChild(save);
    actions.appendChild(cancel);
    wrap.appendChild(actions);
    body.appendChild(wrap);

    // What is wrong with the racks as they stand, in words (the server's
    // checks, so a save the page lets through isn't refused for these).
    function problems() {
      var done = [];
      for (var i = 0; i < racks.length; i++) {
        var r = racks[i];
        var n = i + 1;
        if (!r.winnerId) return 'Rack ' + n + ' needs a winner.';
        var before = tally(match, done);
        var over = ids.filter(function (id) {
          return before[id] >= match.race[id];
        })[0];
        if (over) {
          return (
            nameOf(over) +
            ' reached their race (' +
            match.race[over] +
            ') at rack ' +
            done.length +
            ': rack ' +
            n +
            ' can’t follow it.'
          );
        }
        if (r.flags.indexOf('moneyScratch') >= 0 && r.flags.length > 1) {
          return (
            'Rack ' +
            n +
            ': a scratch on the money ball loses the rack, so it can’t also be a break-and-run or the money ball on the break.'
          );
        }
        var broke =
          r.brokeId ||
          breaks.next(match, done) ||
          (r.flags.indexOf('breakAndRun') >= 0 || r.flags.indexOf('breakIn') >= 0
            ? r.winnerId
            : null);
        if (broke && broke !== r.winnerId) {
          if (r.flags.indexOf('breakAndRun') >= 0) {
            return (
              'Rack ' +
              n +
              ': a break-and-run is won by whoever broke: ' +
              nameOf(broke) +
              ' broke this rack.'
            );
          }
          if (r.flags.indexOf('breakIn') >= 0) {
            return (
              'Rack ' +
              n +
              ': the money ball on the break wins for whoever broke: ' +
              nameOf(broke) +
              ' broke this rack.'
            );
          }
        }
        done.push({ winnerId: r.winnerId, brokeId: r.brokeId || undefined });
      }
      if (final) {
        var counted = tally(match, done);
        var at = ids.filter(function (id) {
          return counted[id] === match.race[id];
        });
        if (at.length === 0) {
          return (
            'Nobody has won yet: ' +
            ids
              .map(function (id) {
                return nameOf(id) + ' needs ' + match.race[id];
              })
              .join(' and ') +
            '. A recorded match must end with a winner.'
          );
        }
      }
      return '';
    }

    // The racks before one, as the breaker is worked out from them.
    function before(i) {
      return racks.slice(0, i).map(function (r) {
        return { winnerId: r.winnerId, brokeId: r.brokeId || undefined };
      });
    }

    function rackItem(r, i) {
      var n = i + 1;
      var item = el('li', 'pal-rack');
      item.dataset.rack = String(n);
      var head = el('div', 'pal-rack-head');
      head.appendChild(el('span', 'pal-rack-title', 'Rack ' + n));
      var remove = button('Take out', 'pal-rack-remove');
      remove.dataset.action = 'remove-rack';
      remove.setAttribute('aria-label', 'Take out rack ' + n);
      remove.addEventListener('click', function () {
        racks.splice(i, 1);
        draw('add-rack');
      });
      head.appendChild(remove);
      item.appendChild(head);

      var winners = el('div', 'pal-rack-winners');
      winners.setAttribute('role', 'group');
      winners.setAttribute('aria-label', 'Rack ' + n + ' winner');
      ids.forEach(function (pid) {
        var pick = button(nameOf(pid), 'pal-rack-winner');
        pick.dataset.player = pid;
        pick.dataset.key = 'w' + n + pid;
        pick.setAttribute('aria-pressed', r.winnerId === pid ? 'true' : 'false');
        pick.addEventListener('click', function () {
          r.winnerId = pid;
          draw(pick.dataset.key);
        });
        winners.appendChild(pick);
      });
      item.appendChild(winners);

      var more = el('details', 'pal-rack-more');
      var summary = el(
        'summary',
        '',
        'Stats and break' + (r.flags.length ? ' (' + r.flags.length + ')' : '')
      );
      more.appendChild(summary);
      if (r.open) more.open = true;
      more.addEventListener('toggle', function () {
        r.open = more.open;
      });
      var flags = el('fieldset', 'pal-checks');
      flags.appendChild(el('legend', 'pal-label', 'Anything to note?'));
      config.GAME_FLAGS.forEach(function (flag) {
        var label = el('label', 'pal-check');
        var box = el('input');
        box.type = 'checkbox';
        box.name = 'pal-rack-' + n + '-flag';
        box.value = flag;
        box.dataset.key = 'f' + n + flag;
        box.checked = r.flags.indexOf(flag) >= 0;
        box.addEventListener('change', function () {
          r.flags = config.GAME_FLAGS.filter(function (f) {
            return f === flag ? box.checked : r.flags.indexOf(f) >= 0;
          });
          draw(box.dataset.key);
        });
        label.appendChild(box);
        label.appendChild(el('span', '', FLAG_WORDS[flag] || flag));
        flags.appendChild(label);
      });
      more.appendChild(flags);

      var worked = breaks.next(match, before(i));
      var who = el('fieldset', 'pal-checks');
      who.appendChild(el('legend', 'pal-label', 'Who broke'));
      ids.forEach(function (pid) {
        var label = el('label', 'pal-check');
        var radio = el('input');
        radio.type = 'radio';
        radio.name = 'pal-rack-' + n + '-broke';
        radio.value = pid;
        radio.dataset.key = 'b' + n + pid;
        radio.checked = (r.brokeId || worked) === pid;
        radio.addEventListener('change', function () {
          r.brokeId = pid === worked ? null : pid;
          draw(radio.dataset.key);
        });
        label.appendChild(radio);
        label.appendChild(el('span', '', nameOf(pid)));
        who.appendChild(label);
      });
      more.appendChild(who);
      item.appendChild(more);
      return item;
    }

    // Redraws, giving focus back to the control the user was on.
    function draw(focusKey) {
      list.textContent = '';
      racks.forEach(function (r, i) {
        list.appendChild(rackItem(r, i));
      });
      var counted = tally(
        match,
        racks.filter(function (r) {
          return r.winnerId;
        })
      );
      score.textContent = ids
        .map(function (id) {
          return nameOf(id) + ' ' + counted[id];
        })
        .join(' : ');
      var why = problems();
      problem.textContent = why;
      Palaestra.show(problem, !!why);
      save.setAttribute('aria-disabled', why ? 'true' : 'false');
      if (focusKey === 'add-rack') {
        add.focus();
      } else if (focusKey) {
        var again = wrap.querySelector('[data-key="' + focusKey + '"]');
        if (again) again.focus();
      }
    }

    add.addEventListener('click', function () {
      racks.push({ winnerId: null, flags: [], brokeId: null, open: false });
      draw();
      var last = list.lastElementChild;
      var first = last && last.querySelector('.pal-rack-winner');
      if (first) first.focus();
    });

    cancel.addEventListener('click', function () {
      ctx.cancel();
    });

    save.addEventListener('click', function () {
      var why = problems();
      if (why) {
        problem.textContent = why;
        Palaestra.show(problem, true);
        return;
      }
      if (window.navigator && window.navigator.onLine === false) {
        ctx.fail('Saving racks needs a connection. Try again when you are back online.');
        return;
      }
      var data = {
        matchId: ctx.id,
        version: version,
        games: racks.map(function (r, i) {
          var game = { winnerId: r.winnerId, flags: r.flags };
          if (r.brokeId && r.brokeId !== breaks.next(match, before(i))) game.brokeId = r.brokeId;
          return game;
        }),
      };
      save.disabled = cancel.disabled = true;
      call('palaestraEditGames', data).then(
        function (result) {
          ctx.saved(result);
        },
        function (err) {
          ctx.fail(err.message || 'The racks weren’t saved.');
          if (code(err) === 'aborted') {
            ctx.reopen();
            return;
          }
          save.disabled = cancel.disabled = false;
        }
      );
    });

    draw();
  }

  Palaestra.games = { mount: mount };
})();
