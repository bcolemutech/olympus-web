(function () {
  'use strict';

  // The live scorer (planning/the-palaestra-design.md §6.2, §13.1, §13.2;
  // RA8, MA3, MA4, MA6, MA7; P-302 / #1015, P-304 / #1017): two big halves,
  // one per player, a tap awards that player the rack. Race pips across each
  // half, who breaks this rack (breaks.js), the score in big digits.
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
  //
  // Sending is the outbox's (outbox.js, P-304): racks, undos and Finish are
  // queued on the phone, in order, and go when there is a connection, so the
  // scorer scores on with none. Queued racks show as scored, their pips
  // marked as waiting; a queued Finish holds the scorer at its result until
  // it is sent. Undo last rack takes back a queued rack from the queue itself.

  var Palaestra = window.Palaestra;
  var state = Palaestra.state;
  var config = Palaestra.config;
  var breaks = Palaestra.breaks;
  var outbox = Palaestra.outbox;
  var el = Palaestra.el;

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

  // Stops listening, after queuing a held rack (another screen is drawn).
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
   *   finish(score, queue) asks, then `queue()` queues Finish (a promise)
   *   done(result)         Finish was sent: the callable's answer
   *   quick()              shows the quick result's steppers instead
   *   editGames()          opens the games editor (games.js), once all is sent
   *   changed()            the match is no longer live: draw it again
   */
  function mount(body, ctx) {
    stop();
    var id = ctx.id;
    var match = ctx.match;
    var nameOf = ctx.nameOf;
    var held = null; // { rack, winnerId, flags, brokeId, requestId, touched }
    var timer = null;
    var wantEdit = false; // Edit games pressed: open it once the queue is sent

    var wrap = el('div', 'pal-live');
    wrap.id = 'pal-live';
    var breakLine = el('p', 'pal-live-break');
    breakLine.id = 'pal-live-break';
    breakLine.setAttribute('aria-live', 'polite');
    wrap.appendChild(breakLine);
    var halves = el('div', 'pal-halves');
    wrap.appendChild(halves);
    var waiting = el('p', 'pal-hint pal-live-waiting hidden');
    waiting.id = 'pal-live-waiting';
    wrap.appendChild(waiting);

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

    // The request that scored a rack, which tells it from another scored since
    // under its number (#1079). Null for one the games editor wrote.
    function requestOf(rack) {
      return rack.requestId || null;
    }

    // The server's racks, with the queue's calls laid over them in order: a
    // queued rack shows as scored (waiting), a queued undo takes off the rack
    // it was made for. A queued rack the server already has (sent, or the
    // other phone's) adds nothing, and an undo whose rack was scored again
    // since takes nothing off; their answers decide.
    function basis() {
      var list = Array.isArray(match.games) ? match.games.slice() : [];
      outbox.items(id).forEach(function (item) {
        var d = item.data;
        if (item.name === 'palaestraRecordGame' && d.rack === list.length + 1) {
          list.push({
            rack: d.rack,
            winnerId: d.winnerId,
            flags: d.flags || [],
            brokeId: d.brokeId || undefined,
            requestId: d.requestId,
            item: item.id,
          });
        } else if (
          item.name === 'palaestraUndoGame' &&
          list.length &&
          d.rack === list.length &&
          (d.requestId === undefined || d.requestId === requestOf(list[list.length - 1]))
        ) {
          list.pop();
        }
      });
      return list;
    }

    // A Finish waiting in the queue, if any.
    function finishing() {
      return outbox.items(id).filter(function (item) {
        return item.name === 'palaestraRecordResult';
      })[0];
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

    function half(pid, score, queued, done) {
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
      var sure = score[pid] - queued[pid]; // the wins the server has
      for (var i = 0; i < match.race[pid]; i++) {
        var cls = 'pal-pip';
        if (i < score[pid]) cls += ' pal-pip-won';
        if (i >= sure && i < score[pid]) cls += ' pal-pip-waiting';
        pips.appendChild(el('span', cls));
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
          (queued[pid] ? ', ' + queued[pid] + ' waiting to be sent' : '') +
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
      // The racks the server doesn't have yet: queued ones, and the held one.
      var queued = tally(
        match,
        list.filter(function (g) {
          return g.item;
        })
      );
      if (held) queued[held.winnerId]++;
      var ending = finishing();
      var done = over(score) || (ending ? true : null);
      var next = breaks.next(match, list);
      halves.textContent = '';
      ctx.strongFirst(match).forEach(function (pid) {
        halves.appendChild(half(pid, score, queued, done));
      });
      breakLine.textContent = ending
        ? 'Finished. The result is waiting to be sent.'
        : over(score)
          ? nameOf(over(score)) + ' has reached their race. Finish the match.'
          : next
            ? nameOf(next) + ' breaks rack ' + (list.length + 1) + '.'
            : 'Rack ' + (list.length + 1) + '.';

      // What is on the phone and not yet with the server.
      var racks = list.filter(function (g) {
        return g.item;
      }).length;
      var parts = [];
      if (racks) parts.push(racks === 1 ? '1 rack' : racks + ' racks');
      if (ending) parts.push('the result');
      var undos = outbox.items(id).filter(function (item) {
        return item.name === 'palaestraUndoGame';
      }).length;
      if (undos) parts.push(undos === 1 ? 'an undo' : undos + ' undos');
      Palaestra.say(
        waiting,
        parts.length
          ? 'Waiting to be sent: ' +
              parts.join(', ') +
              (outbox.offline() ? '. They go when you are back online.' : '.')
          : ''
      );

      finish.setAttribute('aria-disabled', over(score) && !ending ? 'false' : 'true');
      Palaestra.show(finish, !ending);
      var scored = list.length;
      Palaestra.show(undoLast, scored > 0 && !held && !ending);
      Palaestra.show(editGames, scored > 0 && !held && !ending);
      editGames.disabled = wantEdit;
      Palaestra.show(
        quick,
        (match.games || []).length === 0 && scored === 0 && !held && !outbox.items(id).length
      );
    }

    // ── A tap, held five seconds ──
    function tap(pid) {
      var list = games();
      if (over(tally(match, list)) || finishing()) return;
      if (held) send();
      list = games();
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

    // ── Queuing ──
    // The held rack goes to the outbox, which sends it when it can.
    function send() {
      if (!held) return;
      var rack = held;
      held = null;
      hideHeld();
      var data = {
        matchId: id,
        rack: rack.rack,
        winnerId: rack.winnerId,
        flags: rack.flags,
        requestId: rack.requestId,
      };
      if (rack.brokeId) data.brokeId = rack.brokeId;
      outbox.add('palaestraRecordGame', data);
      draw();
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

    // What the outbox says about this match's calls.
    function heard(event) {
      if (event.type === 'change') {
        draw();
        return;
      }
      if (!event.item || event.item.matchId !== id) return;
      if (event.type === 'sent') {
        var reply = (event.result && event.result.data) || {};
        if (event.item.name === 'palaestraRecordResult') {
          stop();
          ctx.done(event.result);
          return;
        }
        if (reply.data && reply.data.match && reply.data.match.status === 'live') {
          match = reply.data.match;
        }
        if (event.item.name === 'palaestraUndoGame') {
          ctx.say(reply.message || 'Took back rack ' + event.item.data.rack + '.');
        }
        draw();
        if (wantEdit && !outbox.items(id).length) openEditor();
        return;
      }
      if (event.type === 'refused') {
        // Dropped, with what was queued on top of it: the server's match is read again.
        event.heard = true;
        wantEdit = false;
        ctx.say(outbox.noticeOf(event.item, event.err, event.dropped));
        reread().then(draw);
      }
    }

    finish.addEventListener('click', function () {
      send();
      var score = tally(match, basis());
      if (!over(score)) {
        ctx.say('Nobody has reached their race yet.');
        return;
      }
      ctx.finish(score, function () {
        outbox.add('palaestraRecordResult', { matchId: id, score: score, requestId: requestId() });
        if (outbox.offline()) {
          ctx.say('The result is saved on this phone. It goes when you are back online.');
        }
        draw();
        return Promise.resolve();
      });
    });

    undoLast.addEventListener('click', function () {
      var list = basis();
      var last = list[list.length - 1];
      if (!last) return;
      // A rack still in the queue is taken back from it; one sent is undone on the server.
      if (last.item && outbox.cancel(last.item)) {
        ctx.say('Took back rack ' + last.rack + '.');
      } else {
        // By its request, so an undo that arrives late, or twice, can't take
        // back a rack the other phone scored in its place (#1079).
        outbox.add('palaestraUndoGame', {
          matchId: id,
          rack: list.length,
          requestId: requestOf(last),
        });
      }
      draw();
    });

    // The editor starts from the server's racks and needs a connection (MA7):
    // what is held or queued is sent first.
    function openEditor() {
      wantEdit = false;
      stop();
      ctx.editGames();
    }
    editGames.addEventListener('click', function () {
      if (outbox.offline()) {
        ctx.fail('Editing racks needs a connection. Try again when you are back online.');
        return;
      }
      send();
      if (!outbox.items(id).length) {
        openEditor();
        return;
      }
      wantEdit = true;
      draw();
    });

    quick.addEventListener('click', function () {
      stop();
      ctx.quick();
    });

    active = function () {
      send();
    };
    var off = outbox.on(heard);
    var doc = state.db.collection(Palaestra.COLLECTIONS.matches).doc(id);
    var unlisten = null;
    if (typeof doc.onSnapshot === 'function') {
      unlisten = doc.onSnapshot(
        function (snap) {
          if (snap.exists) take(snap.data());
        },
        function () {}
      );
    }
    unsubscribe = function () {
      off();
      if (unlisten) unlisten();
    };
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
