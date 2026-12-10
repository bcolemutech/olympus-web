(function () {
  'use strict';

  // The live scorer (planning/the-palaestra-design.md §6.2, §13.1, §13.2;
  // RA8, MA3, MA4, MA6; P-302 / #1015): two big halves, one per player, a tap
  // awards that player the rack. Race pips across each half, who breaks this
  // rack (breaks.js), the score in big digits.
  //
  // A tap is held on the phone for five seconds, with a toast to undo it and
  // a sheet of the rack's stats (break-and-run, the money ball on the break, a
  // scratch on the money ball, who broke). Left alone, the rack is sent when
  // the toast runs out; touched, it waits for Done; the next tap, Finish or
  // leaving sends it at once. So the toast's undo never needs the server, and
  // a rack is written once, whole (`palaestraRecordGame`, keyed by its number
  // and a request ID, so a retry can't score it twice). A rack scored on the
  // other phone first comes back refused, and is dropped with a notice.
  // While it is open the scorer listens to the match, so the other phone's
  // racks show as they are scored. Undo last rack takes one back later
  // (`palaestraUndoGame`). Finish unlocks when someone reaches their race.

  var Palaestra = window.Palaestra;
  var state = Palaestra.state;
  var config = Palaestra.config;
  var breaks = Palaestra.breaks;
  var el = Palaestra.el;
  var call = Palaestra.call;

  var HOLD_MS = 5000; // the toast's time, and how long a tap waits to be sent
  var FLAG_WORDS = {
    breakAndRun: 'Break-and-run',
    breakIn: 'Money ball on the break',
    moneyScratch: 'Scratch on the money ball',
  };

  var unsubscribe = null;
  var active = null; // the open scorer's flush, so leaving it sends what's held

  function button(text, className) {
    var node = el('button', 'pal-btn ' + (className || ''), text);
    node.type = 'button';
    return node;
  }

  function requestId() {
    var bytes = window.crypto.getRandomValues(new Uint8Array(12));
    return Array.prototype.map
      .call(bytes, function (b) {
        return ('0' + b.toString(16)).slice(-2);
      })
      .join('');
  }

  function tally(match, games) {
    var score = {};
    match.playerIds.forEach(function (id) {
      score[id] = 0;
    });
    games.forEach(function (g) {
      if (g && Object.prototype.hasOwnProperty.call(score, g.winnerId)) score[g.winnerId]++;
    });
    return score;
  }

  function code(err) {
    return String((err && err.code) || '').replace(/^functions\//, '');
  }

  // Stops listening, after sending a held rack (another screen is drawn).
  function stop() {
    if (active) active();
    active = null;
    if (unsubscribe) unsubscribe();
    unsubscribe = null;
  }

  /**
   * Draws the scorer into `body`. `ctx`:
   *   id, match            the match and its ID (live, the user may score it)
   *   nameOf(id), tierText(rating), strongFirst(match)
   *   say(text), fail(text) the match screen's status and error lines
   *   finish(score)        asks, then records the final score
   *   quick()              shows the quick result's steppers instead
   editGames()          opens the games editor (games.js), once what is held is sent
   *   changed()            the match is no longer live: draw it again
   */
  function mount(body, ctx) {
    stop();
    var id = ctx.id;
    var match = ctx.match;
    var nameOf = ctx.nameOf;
    var held = null; // { rack, winnerId, flags, brokeId, requestId, touched }
    var outgoing = []; // racks sent and not yet answered, in order
    var timer = null;
    var sending = Promise.resolve();

    var wrap = el('div', 'pal-live');
    wrap.id = 'pal-live';
    var breakLine = el('p', 'pal-live-break');
    breakLine.id = 'pal-live-break';
    breakLine.setAttribute('aria-live', 'polite');
    wrap.appendChild(breakLine);
    var halves = el('div', 'pal-halves');
    wrap.appendChild(halves);

    var sheet = el('div', 'pal-sheet hidden');
    sheet.id = 'pal-live-sheet';
    sheet.setAttribute('role', 'group');
    wrap.appendChild(sheet);

    var toast = el('div', 'pal-toast hidden');
    toast.id = 'pal-live-toast';
    toast.setAttribute('role', 'status');
    var toastText = el('span', 'pal-toast-text');
    var undo = button('Undo', 'pal-toast-undo');
    undo.dataset.action = 'undo-tap';
    toast.appendChild(toastText);
    toast.appendChild(undo);
    wrap.appendChild(toast);

    var actions = el('div', 'pal-actions');
    var finish = button('Finish match', 'pal-btn-primary');
    finish.dataset.action = 'finish';
    var undoLast = button('Undo last rack');
    undoLast.dataset.action = 'undo-last';
    var editGames = button('Edit games');
    editGames.dataset.action = 'edit-games';
    var quick = button('Enter the final score instead');
    quick.dataset.action = 'quick';
    actions.appendChild(finish);
    actions.appendChild(undoLast);
    actions.appendChild(editGames);
    actions.appendChild(quick);
    wrap.appendChild(actions);
    body.appendChild(wrap);

    // The server's racks, then those on their way (shown as scored).
    function basis() {
      var list = Array.isArray(match.games) ? match.games.slice() : [];
      outgoing.forEach(function (g) {
        if (g.rack > list.length) list.push(g);
      });
      return list;
    }

    // And the rack held on the phone.
    function games() {
      var list = basis();
      if (held) list.push({ winnerId: held.winnerId, brokeId: held.brokeId || undefined });
      return list;
    }

    function over(score) {
      return match.playerIds.filter(function (pid) {
        return score[pid] >= match.race[pid];
      })[0];
    }

    function half(pid, score, done) {
      var node = el('button', 'pal-half');
      node.type = 'button';
      node.dataset.player = pid;
      node.disabled = !!done;
      node.appendChild(el('span', 'pal-half-name', nameOf(pid)));
      var rating = match.race.ratings ? match.race.ratings[pid] : null;
      node.appendChild(
        el(
          'span',
          'pal-half-race',
          (rating !== null && rating !== undefined ? ctx.tierText(rating) + ' · ' : '') +
            'races to ' +
            match.race[pid]
        )
      );
      node.appendChild(el('span', 'pal-half-score', String(score[pid])));
      var pips = el('span', 'pal-pips');
      for (var i = 0; i < match.race[pid]; i++) {
        pips.appendChild(el('span', 'pal-pip' + (i < score[pid] ? ' pal-pip-won' : '')));
      }
      node.appendChild(pips);
      node.setAttribute(
        'aria-label',
        'Rack to ' +
          nameOf(pid) +
          ': ' +
          score[pid] +
          ' of ' +
          match.race[pid] +
          ' games' +
          (done ? '' : '. Tap to give them the rack.')
      );
      node.addEventListener('click', function () {
        tap(pid);
      });
      return node;
    }

    function draw() {
      var list = games();
      var score = tally(match, list);
      var done = over(score);
      var next = breaks.next(match, list);
      halves.textContent = '';
      ctx.strongFirst(match).forEach(function (pid) {
        halves.appendChild(half(pid, score, done));
      });
      breakLine.textContent = done
        ? nameOf(done) + ' has reached their race. Finish the match.'
        : next
          ? nameOf(next) + ' breaks rack ' + (list.length + 1) + '.'
          : 'Rack ' + (list.length + 1) + '.';
      finish.setAttribute('aria-disabled', done ? 'false' : 'true');
      var scored = (match.games || []).length;
      Palaestra.show(undoLast, scored > 0 && !held);
      Palaestra.show(editGames, scored > 0 && !held);
      Palaestra.show(quick, scored === 0 && !held && outgoing.length === 0);
    }

    // ── A tap, held five seconds ──
    function tap(pid) {
      var list = games();
      if (over(tally(match, list))) return;
      if (held) send();
      held = {
        rack: list.length + 1,
        winnerId: pid,
        flags: [],
        brokeId: null,
        requestId: requestId(),
        touched: false,
      };
      drop(pid);
      drawSheet();
      toastText.textContent = 'Rack ' + held.rack + ' to ' + nameOf(pid) + '.';
      Palaestra.show(toast, true);
      window.clearTimeout(timer);
      timer = setTimeout(function () {
        if (held && !held.touched) send();
      }, HOLD_MS);
      draw();
    }

    // The one animation (§13.1): a ball drops into the winner's half.
    function drop(pid) {
      var target = halves.querySelector('[data-player="' + pid + '"]');
      if (!target) return;
      var ball = el('span', 'pal-ball');
      ball.setAttribute('aria-hidden', 'true');
      target.appendChild(ball);
      setTimeout(function () {
        ball.remove();
      }, 700);
    }

    function drawSheet() {
      sheet.textContent = '';
      if (!held) {
        Palaestra.show(sheet, false);
        return;
      }
      var rack = held;
      sheet.setAttribute('aria-label', 'Rack ' + rack.rack + ' stats');
      sheet.appendChild(
        el('p', 'pal-sheet-title', 'Rack ' + rack.rack + ' to ' + nameOf(rack.winnerId))
      );
      var flags = el('fieldset', 'pal-checks');
      flags.appendChild(el('legend', 'pal-label', 'Anything to note? (optional)'));
      config.GAME_FLAGS.forEach(function (flag) {
        var wrapFlag = el('label', 'pal-check');
        var box = el('input');
        box.type = 'checkbox';
        box.name = 'pal-flag';
        box.value = flag;
        box.checked = rack.flags.indexOf(flag) >= 0;
        box.addEventListener('change', function () {
          rack.touched = true;
          rack.flags = config.GAME_FLAGS.filter(function (f) {
            return sheet.querySelector('input[name="pal-flag"][value="' + f + '"]').checked;
          });
        });
        wrapFlag.appendChild(box);
        wrapFlag.appendChild(el('span', '', FLAG_WORDS[flag] || flag));
        flags.appendChild(wrapFlag);
      });
      sheet.appendChild(flags);

      // Who broke, worked out, and changed here if the table did otherwise.
      var worked = breaks.next(match, basis());
      var who = el('fieldset', 'pal-checks');
      who.appendChild(el('legend', 'pal-label', 'Who broke'));
      ctx.strongFirst(match).forEach(function (pid) {
        var wrapWho = el('label', 'pal-check');
        var radio = el('input');
        radio.type = 'radio';
        radio.name = 'pal-broke';
        radio.value = pid;
        radio.checked = (rack.brokeId || worked) === pid;
        radio.addEventListener('change', function () {
          rack.touched = true;
          rack.brokeId = pid === worked ? null : pid;
          draw();
        });
        wrapWho.appendChild(radio);
        wrapWho.appendChild(el('span', '', nameOf(pid)));
        who.appendChild(wrapWho);
      });
      sheet.appendChild(who);
      var done = button('Done', 'pal-btn-primary');
      done.dataset.action = 'sheet-done';
      done.addEventListener('click', function () {
        send();
      });
      sheet.appendChild(done);
      Palaestra.show(sheet, true);
    }

    function hideHeld() {
      window.clearTimeout(timer);
      Palaestra.show(toast, false);
      drawSheet();
    }

    undo.addEventListener('click', function () {
      if (!held) return;
      ctx.say('Took back rack ' + held.rack + '.');
      held = null;
      hideHeld();
      draw();
    });

    // ── Sending ──
    function send() {
      if (!held) return sending;
      var rack = held;
      held = null;
      hideHeld();
      var game = { rack: rack.rack, winnerId: rack.winnerId, flags: rack.flags };
      if (rack.brokeId) game.brokeId = rack.brokeId;
      outgoing.push(game);
      var data = {
        matchId: id,
        rack: rack.rack,
        winnerId: rack.winnerId,
        flags: rack.flags,
        requestId: rack.requestId,
      };
      if (rack.brokeId) data.brokeId = rack.brokeId;
      draw();
      function settled() {
        outgoing = outgoing.filter(function (g) {
          return g !== game;
        });
      }
      sending = sending
        .then(function () {
          return call('palaestraRecordGame', data);
        })
        .then(
          function (result) {
            settled();
            var reply = result.data || {};
            if (reply.data && reply.data.match) match = reply.data.match;
          },
          function (err) {
            // Taken back from the page; the server's match is read again.
            settled();
            if (code(err) === 'already-exists') {
              ctx.say((err.message || 'That rack is scored already.') + ' Yours was dropped.');
            } else {
              ctx.fail(err.message || 'That rack didn’t go through.');
            }
            return reread();
          }
        )
        .then(draw);
      return sending;
    }

    function reread() {
      return state.db
        .collection(Palaestra.COLLECTIONS.matches)
        .doc(id)
        .get()
        .then(function (doc) {
          if (doc.exists) take(doc.data());
        })
        .catch(function () {});
    }

    // The server's match, from a read or the listener.
    function take(data) {
      if (data.status !== 'live') {
        stop();
        ctx.changed();
        return;
      }
      match = data;
      var scored = basis().length;
      if (held && scored >= held.rack) {
        // The other phone scored this rack first.
        ctx.say(
          'Rack ' +
            held.rack +
            ' was scored on another phone: ' +
            nameOf(basis()[held.rack - 1].winnerId) +
            ' won it. Yours was dropped.'
        );
        held = null;
        hideHeld();
      }
      draw();
    }

    finish.addEventListener('click', function () {
      send().then(function () {
        var score = tally(match, basis());
        if (!over(score)) {
          ctx.say('Nobody has reached their race yet.');
          return;
        }
        ctx.finish(score);
      });
    });

    undoLast.addEventListener('click', function () {
      var last = (match.games || []).length;
      if (!last) return;
      undoLast.disabled = true;
      send()
        .then(function () {
          return call('palaestraUndoGame', { matchId: id, rack: last });
        })
        .then(
          function (result) {
            var reply = result.data || {};
            if (reply.data && reply.data.match) match = reply.data.match;
            ctx.say(reply.message || 'Took back rack ' + last + '.');
          },
          function (err) {
            ctx.fail(err.message || 'That didn’t work.');
            return reread();
          }
        )
        .then(function () {
          undoLast.disabled = false;
          draw();
        });
    });

    // The editor starts from the server's racks, so what is held or on its way is sent first.
    editGames.addEventListener('click', function () {
      editGames.disabled = true;
      send().then(function () {
        stop();
        ctx.editGames();
      });
    });

    quick.addEventListener('click', function () {
      stop();
      ctx.quick();
    });

    active = function () {
      send();
    };
    var doc = state.db.collection(Palaestra.COLLECTIONS.matches).doc(id);
    if (typeof doc.onSnapshot === 'function') {
      unsubscribe = doc.onSnapshot(
        function (snap) {
          if (snap.exists) take(snap.data());
        },
        function () {}
      );
    }
    draw();
  }

  // Leaving the match's address (another tab, another screen) stops it.
  var at = null;
  window.addEventListener('hashchange', function () {
    if (at !== null && window.location.hash !== at) {
      at = null;
      stop();
    }
  });

  Palaestra.live = {
    mount: function (body, ctx) {
      mount(body, ctx);
      at = window.location.hash;
    },
    stop: stop,
  };
})();
