(function () {
  'use strict';

  // The scorer's outbox (planning/the-palaestra-design.md §13.1; MA6, MA7;
  // P-304 / #1017): bar Wi-Fi drops, so the live scorer's calls (a rack,
  // its undo, Finish) are kept on the phone, in order, and sent one at a time
  // when there is a connection. The queue is in localStorage, per user, so it
  // survives a reload. A call whose answer is lost (no connection, a timeout,
  // the server busy) is sent again after a wait, and again, never dropped:
  // each call carries a request ID, so one the server already took is answered
  // as done. A call the server refuses (the other phone scored that rack, the
  // score is no longer at the race) is dropped, with the calls queued after it
  // for the same match, since they were made on top of it; the refusal is told
  // to whoever listens, and kept for the match's screen if nobody does.
  //
  // The sign: "Syncing (n)" while calls wait, "Offline" with no connection,
  // gone once all is sent.
  //
  //   Palaestra.outbox.start(uid)           load the user's queue and send it
  //   Palaestra.outbox.add(name, data)      queue a call: returns its item
  //   Palaestra.outbox.items(matchId)       the queued calls of a match, in order
  //   Palaestra.outbox.cancel(id)           take back a call not yet on its way
  //   Palaestra.outbox.on(fn)               told { type: 'change' | 'sent' | 'refused', … }
  //   Palaestra.outbox.notice(matchId)      a refusal nobody heard, said once
  //   Palaestra.outbox.offline()            whether the browser says there's no connection

  var Palaestra = window.Palaestra;

  var KEY = 'palaestra.outbox.';
  var RETRY_FIRST = 1000;
  var RETRY_MOST = 30000;
  // Codes that mean the answer didn't come, not that the server said no.
  var TRANSIENT = [
    '',
    'internal',
    'unavailable',
    'deadline-exceeded',
    'unknown',
    'cancelled',
    'resource-exhausted',
    'unauthenticated',
  ];

  var uid = null;
  var queue = []; // [{ id, name, matchId, data, at }]
  var notices = {}; // matchId → text, a refusal nobody heard
  var inflight = null; // the item on its way
  var retryTimer = null;
  var retryWait = 0;
  var leaving = false; // the page is going away: send nothing new
  var stayTimer = null;
  var STAY_AFTER = 10000;
  var listeners = [];
  var sign = null;

  var offline = Palaestra.offline;

  function code(err) {
    return String((err && err.code) || '').replace(/^functions\//, '');
  }

  function load() {
    try {
      var raw = window.localStorage.getItem(KEY + uid);
      var stored = raw ? JSON.parse(raw) : null;
      queue = stored && Array.isArray(stored.queue) ? stored.queue : [];
      notices =
        stored && stored.notices && typeof stored.notices === 'object' ? stored.notices : {};
    } catch {
      queue = [];
      notices = {};
    }
  }

  function save() {
    if (!uid) return;
    try {
      if (queue.length || Object.keys(notices).length) {
        window.localStorage.setItem(KEY + uid, JSON.stringify({ queue: queue, notices: notices }));
      } else {
        window.localStorage.removeItem(KEY + uid);
      }
    } catch {
      // Storage full or blocked: the queue still works until the page closes.
    }
  }

  function emit(event) {
    drawSign();
    listeners.slice().forEach(function (fn) {
      try {
        fn(event);
      } catch (err) {
        window.console.error(err);
      }
    });
  }

  function drawSign() {
    if (!sign) sign = document.getElementById('pal-sync');
    if (!sign) return;
    var n = queue.length;
    var text = '';
    if (offline()) text = n ? 'Offline · ' + n + ' waiting' : 'Offline';
    else if (n) text = 'Syncing (' + n + ')';
    sign.textContent = text;
    sign.classList.toggle('hidden', !text);
    sign.classList.toggle('pal-sync-offline', offline());
  }

  function id() {
    var bytes = window.crypto.getRandomValues(new Uint8Array(12));
    return Array.prototype.map
      .call(bytes, function (b) {
        return ('0' + b.toString(16)).slice(-2);
      })
      .join('');
  }

  // Sends the first call, then the next, while there is a connection and the
  // page isn't going away.
  function pump() {
    if (!uid || inflight || !queue.length || retryTimer || leaving || offline()) return;
    var item = queue[0];
    inflight = item;
    Palaestra.call(item.name, item.data).then(
      function (result) {
        inflight = null;
        retryWait = 0;
        queue = queue.filter(function (q) {
          return q.id !== item.id;
        });
        save();
        emit({ type: 'sent', item: item, result: result });
        pump();
      },
      function (err) {
        inflight = null;
        if (TRANSIENT.indexOf(code(err)) >= 0) {
          // Lost on the way: wait, then send it again (the server knows it if it came).
          retryWait = retryWait ? Math.min(RETRY_MOST, retryWait * 2) : RETRY_FIRST;
          retryTimer = setTimeout(function () {
            retryTimer = null;
            pump();
          }, retryWait);
          emit({ type: 'change' });
          return;
        }
        // Refused: dropped, with what was queued on top of it for this match.
        retryWait = 0;
        var dropped = queue.filter(function (q) {
          return q.id !== item.id && q.matchId === item.matchId;
        });
        queue = queue.filter(function (q) {
          return q.matchId !== item.matchId;
        });
        var event = { type: 'refused', item: item, err: err, dropped: dropped, heard: false };
        emit(event);
        if (!event.heard) notices[item.matchId] = noticeOf(item, err, dropped);
        save();
        pump();
      }
    );
  }

  // A refusal in words: the server's, then what went with it.
  function noticeOf(item, err, dropped) {
    var text = (err && err.message) || 'That wasn’t taken.';
    var what = item.name === 'palaestraRecordResult' ? 'Your result' : 'Yours';
    text += ' ' + what + ' was dropped';
    if (dropped.length) {
      text +=
        ', and the ' +
        (dropped.length === 1 ? 'call' : dropped.length + ' calls') +
        ' queued after it';
    }
    return text + '.';
  }

  // A page going away (a reload, another page) starts no call (#1062): its
  // answer would come to nobody, so the next page would send it again, and
  // the browser can say it is online for a moment as it goes. Set from
  // beforeunload, since an online event can come between it and pagehide. If
  // the leaving is called off, the page sends again at its next call queued,
  // or after a while; one back from the back-forward cache sends at once.
  function leave() {
    leaving = true;
    window.clearTimeout(stayTimer);
    stayTimer = setTimeout(stay, STAY_AFTER);
  }
  function stay() {
    window.clearTimeout(stayTimer);
    stayTimer = null;
    leaving = false;
    pump();
  }
  window.addEventListener('beforeunload', leave);
  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) stay();
  });

  window.addEventListener('online', function () {
    // Back: try at once, whatever the wait was.
    window.clearTimeout(retryTimer);
    retryTimer = null;
    retryWait = 0;
    emit({ type: 'change' });
    pump();
  });
  window.addEventListener('offline', function () {
    emit({ type: 'change' });
  });
  // Another tab of the page changed the queue: take its copy. Both may send a
  // call; the server takes it once.
  window.addEventListener('storage', function (event) {
    if (!uid || event.key !== KEY + uid) return;
    load();
    emit({ type: 'change' });
    pump();
  });

  Palaestra.outbox = {
    start: function (user) {
      uid = user;
      load();
      drawSign();
      pump();
    },
    // `data` carries the call's own request ID where the server keys on one.
    add: function (name, data) {
      var item = {
        id: id(),
        name: name,
        matchId: data.matchId,
        data: data,
        at: Date.now(),
      };
      queue.push(item);
      save();
      emit({ type: 'change' });
      // Scoring on the page means it stayed: a leaving called off is over.
      if (leaving) stay();
      else pump();
      return item;
    },
    items: function (matchId) {
      return queue.filter(function (q) {
        return q.matchId === matchId;
      });
    },
    // A call can be taken back while it waits, not once it's on its way.
    cancel: function (itemId) {
      var item = queue.filter(function (q) {
        return q.id === itemId;
      })[0];
      if (!item || (inflight && inflight.id === item.id)) return false;
      queue = queue.filter(function (q) {
        return q.id !== item.id;
      });
      save();
      emit({ type: 'change' });
      return true;
    },
    sending: function (itemId) {
      return !!inflight && inflight.id === itemId;
    },
    on: function (fn) {
      listeners.push(fn);
      return function () {
        listeners = listeners.filter(function (l) {
          return l !== fn;
        });
      };
    },
    notice: function (matchId) {
      var text = notices[matchId] || '';
      if (text) {
        delete notices[matchId];
        save();
      }
      return text;
    },
    noticeOf: noticeOf,
    count: function () {
      return queue.length;
    },
    offline: offline,
  };
})();
