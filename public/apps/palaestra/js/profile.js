(function () {
  'use strict';

  // A player's profile (planning/the-palaestra-design.md §13.2 item 6; P-206 /
  // #963), on a league's Players tab: `#league/<id>/players/<playerId>`. The
  // tier badge and name; the rating with a 90-day sparkline from the
  // player's history; provisional said in words, with its progress (18/30
  // games); games played and the stats; recent matches in the league; and
  // the head-to-head record against each league opponent. Every league
  // member sees every rating (PL3).

  var Palaestra = window.Palaestra;
  var state = Palaestra.state;
  var config = Palaestra.config;
  var $ = Palaestra.$;
  var el = Palaestra.el;

  var DAY = 86400000;
  var TREND_DAYS = 90;
  var MATCH_LIMIT = 200;
  var RECENT = 5;
  var reading = 0;

  function millis(t) {
    if (!t) return 0;
    if (typeof t.toMillis === 'function') return t.toMillis();
    if (t instanceof Date) return t.getTime();
    return typeof t === 'number' ? t : 0;
  }

  function when(t) {
    var ms = millis(t);
    return ms
      ? new Date(ms).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
      : '';
  }

  function pct(won, of) {
    return of ? ' (' + Math.round((won / of) * 100) + '%)' : '';
  }

  // The rating's line over the last 90 days: one point before the first
  // rated match in that time, then one after each.
  function sparkline(entries, rating) {
    var wrap = el('div', 'pal-trend');
    if (!entries.length) {
      wrap.appendChild(el('p', 'pal-hint', 'No rated matches in the last 90 days.'));
      return wrap;
    }
    var points = [];
    var first = entries[0];
    if (typeof first.ratingBefore === 'number') {
      points.push([millis(first.at), first.ratingBefore]);
    }
    entries.forEach(function (e) {
      points.push([millis(e.at), e.ratingAfter]);
    });
    var values = points.map(function (p) {
      return p[1];
    });
    var lo = Math.min.apply(null, values);
    var hi = Math.max.apply(null, values);
    // Evenly spaced, one step a match: the line reads as the rating's
    // course, match by match, whatever the days between.
    var W = 300;
    var H = 64;
    var PAD = 4;
    var xy = points.map(function (p, i) {
      var x = points.length > 1 ? PAD + (i / (points.length - 1)) * (W - 2 * PAD) : W / 2;
      var y = hi > lo ? PAD + (1 - (p[1] - lo) / (hi - lo)) * (H - 2 * PAD) : H / 2;
      return x.toFixed(1) + ',' + y.toFixed(1);
    });
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('class', 'pal-sparkline');
    svg.setAttribute('role', 'img');
    var from = Math.round(values[0]);
    var to = Math.round(values[values.length - 1]);
    var label =
      'Rating over the last 90 days: from ' +
      from +
      ' to ' +
      to +
      ', over ' +
      entries.length +
      (entries.length === 1 ? ' match.' : ' matches.');
    svg.setAttribute('aria-label', label);
    var line = document.createElementNS(NS, 'polyline');
    line.setAttribute('points', xy.join(' '));
    line.setAttribute('fill', 'none');
    line.setAttribute('class', 'pal-sparkline-line');
    svg.appendChild(line);
    var dot = document.createElementNS(NS, 'circle');
    var last = xy[xy.length - 1].split(',');
    dot.setAttribute('cx', last[0]);
    dot.setAttribute('cy', last[1]);
    dot.setAttribute('r', '3.5');
    dot.setAttribute('class', 'pal-sparkline-dot');
    svg.appendChild(dot);
    wrap.appendChild(svg);
    var change = to - from;
    wrap.appendChild(
      el(
        'p',
        'pal-hint',
        '90 days: ' +
          from +
          ' → ' +
          to +
          ' (' +
          (change > 0 ? 'up ' + change : change < 0 ? 'down ' + -change : 'no change') +
          ')' +
          (typeof rating === 'number' && Math.round(rating) !== to
            ? '; ' + Math.round(rating) + ' now'
            : '') +
          '.'
      )
    );
    return wrap;
  }

  function facts(pairs) {
    var list = el('dl', 'pal-facts');
    pairs.forEach(function (pair) {
      list.appendChild(el('dt', '', pair[0]));
      list.appendChild(el('dd', '', pair[1]));
    });
    return list;
  }

  function section(title) {
    var node = el('section', 'pal-card pal-profile-part');
    node.appendChild(el('h3', 'pal-subheading', title));
    return node;
  }

  function draw(league, id, player, history, matches) {
    var view = $('pal-profile');
    view.textContent = '';
    var back = el('button', 'pal-back', '← Players');
    back.type = 'button';
    back.addEventListener('click', function () {
      window.location.hash = '#league/' + league.id + '/players';
    });
    view.appendChild(back);

    // Who: the tier badge, the name, the rating.
    var tier = config.tierFor(player.displayRating);
    var head = el('div', 'pal-card pal-profile-head');
    var badge = el('div', 'pal-tier-large');
    badge.appendChild(el('span', 'pal-tier', tier ? String(tier.tier) : '–'));
    badge.appendChild(el('span', 'pal-tier-name', tier ? tier.name : 'No tier'));
    head.appendChild(badge);
    var title = el('div', 'pal-profile-title');
    title.appendChild(el('h2', 'pal-profile-name', player.name));
    if (player.nickname) title.appendChild(el('p', 'pal-nickname', '“' + player.nickname + '”'));
    if (tier) title.appendChild(el('p', 'pal-hint', 'Tier ' + tier.tier + ': ' + tier.tagline));
    head.appendChild(title);
    view.appendChild(head);

    var rating = section('Rating');
    rating.appendChild(
      el(
        'p',
        'pal-rating-big',
        typeof player.displayRating === 'number' ? String(Math.round(player.displayRating)) : '–'
      )
    );
    var games = player.games || 0;
    var need = config.PROVISIONAL_GAMES;
    if (games < need) {
      // Provisional, in words and with its progress (§13.1).
      var prov = el('div', 'pal-provisional');
      prov.appendChild(el('span', 'pal-tag', 'Provisional'));
      var bar = el('progress', 'pal-progress');
      bar.max = need;
      bar.value = games;
      bar.id = 'pal-profile-progress';
      bar.setAttribute('aria-label', 'Games toward an established rating');
      prov.appendChild(bar);
      prov.appendChild(
        el('span', 'pal-progress-text', games + '/' + need + ' games to an established rating')
      );
      rating.appendChild(prov);
    } else {
      rating.appendChild(el('p', 'pal-tag pal-tag-inline', 'Established'));
    }
    rating.appendChild(sparkline(history, player.displayRating));
    view.appendChild(rating);

    var stats = player.stats || {};
    var played = section('Games and stats');
    played.appendChild(
      facts([
        [
          'Games',
          games + ' played, ' + (player.gamesWon || 0) + ' won' + pct(player.gamesWon || 0, games),
        ],
        [
          'Matches',
          (stats.matches || 0) +
            ' played, ' +
            (stats.matchesWon || 0) +
            ' won' +
            pct(stats.matchesWon || 0, stats.matches || 0),
        ],
        ['Break-and-runs', String(stats.breakAndRuns || 0)],
        ['Break-ins', String(stats.breakIns || 0)],
        ['Money-ball scratches', String(stats.moneyScratches || 0)],
      ])
    );
    view.appendChild(played);

    // Recent matches in this league, and the record against each opponent.
    var finals = matches.filter(function (m) {
      return m.data.status === 'final';
    });
    var names = {};
    league.members.forEach(function (m) {
      names[m.id] = m.name;
    });
    var nameOf = function (pid) {
      return names[pid] || 'A former player';
    };
    var recent = section('Recent matches');
    if (!finals.length) {
      recent.appendChild(el('p', 'pal-hint', 'No matches in ' + league.data.name + ' yet.'));
    } else {
      var list = el('ul', 'pal-recent');
      finals.slice(0, RECENT).forEach(function (m) {
        var d = m.data;
        var other = d.playerIds[0] === id ? d.playerIds[1] : d.playerIds[0];
        var won = d.winnerId === id;
        var item = el('li', 'pal-recent-item');
        var link = el('a', 'pal-match-link');
        link.href = '#league/' + league.id + '/matches/' + m.id;
        link.textContent =
          (won ? 'Won ' : 'Lost ') +
          (d.score[id] || 0) +
          '–' +
          (d.score[other] || 0) +
          ' against ' +
          nameOf(other);
        item.appendChild(link);
        item.appendChild(
          el('span', 'pal-hint', [d.gameType + '-ball', when(d.finalAt || d.startedAt)].join(' · '))
        );
        list.appendChild(item);
      });
      recent.appendChild(list);
    }
    view.appendChild(recent);

    var record = {};
    league.members.forEach(function (m) {
      if (m.id !== id) record[m.id] = { mw: 0, ml: 0, gw: 0, gl: 0 };
    });
    finals.forEach(function (m) {
      var d = m.data;
      var other = d.playerIds[0] === id ? d.playerIds[1] : d.playerIds[0];
      var r = record[other];
      if (!r) return; // no longer in the league
      if (d.winnerId === id) r.mw++;
      else r.ml++;
      r.gw += d.score[id] || 0;
      r.gl += d.score[other] || 0;
    });
    var h2h = section('Head-to-head');
    var ids = Object.keys(record).sort(function (a, b) {
      var ra = record[a];
      var rb = record[b];
      return rb.mw + rb.ml - (ra.mw + ra.ml) || nameOf(a).localeCompare(nameOf(b));
    });
    if (!ids.length) {
      h2h.appendChild(el('p', 'pal-hint', 'No one else in the league yet.'));
    } else {
      var t = el('table', 'pal-table pal-h2h');
      var head2 = el('thead');
      var tr = el('tr');
      ['Opponent', 'Matches', 'Games'].forEach(function (c) {
        var th = el('th', c === 'Opponent' ? '' : 'pal-num', c);
        th.scope = 'col';
        tr.appendChild(th);
      });
      head2.appendChild(tr);
      t.appendChild(head2);
      var body = el('tbody');
      ids.forEach(function (pid) {
        var r = record[pid];
        var row = el('tr');
        row.dataset.player = pid;
        var who = el('th', '', nameOf(pid));
        who.scope = 'row';
        row.appendChild(who);
        row.appendChild(el('td', 'pal-num', r.mw + r.ml ? r.mw + '–' + r.ml : 'Not played'));
        row.appendChild(el('td', 'pal-num', r.mw + r.ml ? r.gw + '–' + r.gl : '–'));
        body.appendChild(row);
      });
      t.appendChild(body);
      h2h.appendChild(t);
    }
    view.appendChild(h2h);
  }

  Palaestra.profile = {
    // The league page shows a player: `league` is { id, data, members, admin }.
    show: function (league, id) {
      var view = $('pal-profile');
      var mine = ++reading;
      view.textContent = '';
      var member = league.members.filter(function (m) {
        return m.id === id;
      })[0];
      var players = state.db.collection(Palaestra.COLLECTIONS.players);
      var playerRead = member
        ? Promise.resolve(member)
        : players
            .doc(id)
            .get()
            .then(function (doc) {
              if (!doc.exists) throw new Error('There is no such player.');
              return doc.data();
            });
      var historyRead = players
        .doc(id)
        .collection('history')
        .where('at', '>=', new Date(Date.now() - TREND_DAYS * DAY))
        .orderBy('at')
        .get();
      var matchesRead = state.db
        .collection(Palaestra.COLLECTIONS.matches)
        .where('leagueId', '==', league.id)
        .where('playerIds', 'array-contains', id)
        .orderBy('startedAt', 'desc')
        .limit(MATCH_LIMIT)
        .get();
      return Promise.all([playerRead, historyRead, matchesRead])
        .then(function (results) {
          if (mine !== reading) return;
          var history = [];
          results[1].forEach(function (doc) {
            history.push(doc.data());
          });
          var matches = [];
          results[2].forEach(function (doc) {
            matches.push({ id: doc.id, data: doc.data() });
          });
          draw(league, id, results[0], history, matches);
        })
        .catch(function (err) {
          if (mine !== reading) return;
          view.textContent = '';
          var e = el('p', 'pal-error', 'The player couldn’t be loaded: ' + (err.message || err));
          e.setAttribute('role', 'alert');
          view.appendChild(e);
        });
    },
  };
})();
