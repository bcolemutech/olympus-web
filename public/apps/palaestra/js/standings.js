(function () {
  'use strict';

  // A league's standings (planning/the-palaestra-design.md §7.4, §13.2; P-206
  // / #963): the table the server rebuilds after each result, edit and void
  // (`standings/{playerId}`, ranked by match wins, then points, then game win
  // %). A sticky header; rank, the player with their tier badge, match wins,
  // points, W–L, game W–L and rating. On a phone, game W–L and rating fold
  // into a row that a button under each player opens. Tiers and provisional
  // ratings are said in words, never by colour alone. Forfeits (P-402) are shown in the detail: matches won by a forfeit and matches forfeited. Behind (P-401) is each
  // player's pairings owing a past cycle, written by the server with the
  // table; on a phone it folds with games and rating, and a player behind
  // says so under their name too, in words.

  var Palaestra = window.Palaestra;
  var state = Palaestra.state;
  var config = Palaestra.config;
  var $ = Palaestra.$;
  var el = Palaestra.el;

  var LIMIT = 200;
  var reading = 0; // the latest read: an older one that answers late draws nothing

  // The tier as a badge: its number, with its name for a screen reader and on
  // hover (`Tier 5, Barracuda`).
  function tierBadge(tierNumber) {
    var tier = config.TIERS.filter(function (t) {
      return t.tier === tierNumber;
    })[0];
    var badge = el('span', 'pal-tier', tier ? String(tier.tier) : '–');
    var words = tier ? 'Tier ' + tier.tier + ', ' + tier.name : 'No tier';
    badge.title = words;
    var wrap = el('span', 'pal-tier-wrap');
    wrap.appendChild(badge);
    wrap.appendChild(el('span', 'pal-sr', words + ': '));
    return wrap;
  }

  function percent(won, lost) {
    return won + lost ? Math.round((won / (won + lost)) * 100) + '%' : '–';
  }

  function ratingText(row) {
    if (typeof row.displayRating !== 'number') return '–';
    var text = String(Math.round(row.displayRating));
    if (row.provisional) text += ' (provisional)';
    return text;
  }

  function cell(tag, className, text) {
    var node = el(tag, className, text);
    if (tag === 'th') node.scope = 'col';
    return node;
  }

  function table(leagueId, rows) {
    var wrap = el('div', 'pal-standings-wrap');
    var t = el('table', 'pal-table pal-standings');
    t.appendChild(el('caption', '', 'Ranked by match wins, then points, then game win %.'));
    var head = el('thead');
    var tr = el('tr');
    [
      ['#', 'pal-col-rank'],
      ['Player', ''],
      ['Wins', 'pal-num'],
      ['Points', 'pal-num'],
      ['W–L', 'pal-num'],
      ['Behind', 'pal-num pal-fold'],
      ['Games', 'pal-num pal-fold'],
      ['Rating', 'pal-num pal-fold'],
    ].forEach(function (c) {
      tr.appendChild(cell('th', c[1], c[0]));
    });
    head.appendChild(tr);
    t.appendChild(head);
    var body = el('tbody');
    rows.forEach(function (row) {
      var line = el('tr', 'pal-standing');
      line.dataset.player = row.id;
      line.appendChild(el('td', 'pal-col-rank', String(row.rank || '–')));
      var who = el('th', 'pal-standing-player');
      who.scope = 'row';
      var name = el('div', 'pal-standing-name');
      name.appendChild(tierBadge(row.tier));
      var link = el('a', 'pal-standing-link', row.name);
      link.href = '#league/' + leagueId + '/players/' + row.id;
      name.appendChild(link);
      who.appendChild(name);
      if (row.behind) {
        who.appendChild(
          el('span', 'pal-tag pal-tag-inline pal-tag-overdue', '⚠ ' + row.behind + ' overdue')
        );
      }
      // On a phone, games and rating fold under the player; this opens them.
      var more = el('button', 'pal-fold-toggle', 'More');
      more.type = 'button';
      more.setAttribute('aria-expanded', 'false');
      more.setAttribute('aria-controls', 'pal-standing-more-' + row.id);
      more.setAttribute('aria-label', 'More about ' + row.name);
      who.appendChild(more);
      line.appendChild(who);
      line.appendChild(el('td', 'pal-num', String(row.mw || 0)));
      line.appendChild(el('td', 'pal-num', String(row.points || 0)));
      line.appendChild(el('td', 'pal-num', (row.mw || 0) + '–' + (row.ml || 0)));
      line.appendChild(el('td', 'pal-num pal-fold', String(row.behind || 0)));
      line.appendChild(el('td', 'pal-num pal-fold', (row.gw || 0) + '–' + (row.gl || 0)));
      line.appendChild(el('td', 'pal-num pal-fold', ratingText(row)));
      body.appendChild(line);

      var detail = el('tr', 'pal-standing-more');
      detail.id = 'pal-standing-more-' + row.id;
      detail.hidden = true;
      var td = el('td');
      td.colSpan = 5;
      var list = el('dl', 'pal-facts');
      [
        [
          'Games',
          (row.gw || 0) + '–' + (row.gl || 0) + ' (' + percent(row.gw || 0, row.gl || 0) + ')',
        ],
        ['Rating', ratingText(row)],
        ['Hill losses', String(row.hillLosses || 0)],
        [
          'Behind',
          row.behind
            ? row.behind + (row.behind === 1 ? ' overdue pairing' : ' overdue pairings')
            : 'Nothing overdue',
        ],
        [
          'Forfeits',
          (row.forfeitsFor || 0) + ' won by forfeit, ' + (row.forfeitsAgainst || 0) + ' forfeited',
        ],
      ].forEach(function (pair) {
        list.appendChild(el('dt', '', pair[0]));
        list.appendChild(el('dd', '', pair[1]));
      });
      td.appendChild(list);
      detail.appendChild(td);
      body.appendChild(detail);

      more.addEventListener('click', function () {
        var open = more.getAttribute('aria-expanded') !== 'true';
        more.setAttribute('aria-expanded', open ? 'true' : 'false');
        more.textContent = open ? 'Less' : 'More';
        detail.hidden = !open;
      });
    });
    t.appendChild(body);
    wrap.appendChild(t);
    return wrap;
  }

  Palaestra.standings = {
    // The league page shows the tab with its league: { id, data, members, admin }.
    show: function (league) {
      // Read each time the tab opens: a result recorded on the Matches tab
      // changes it.
      var holder = $('pal-standings');
      var mine = ++reading;
      Palaestra.show($('pal-standings-empty'), false);
      Palaestra.show($('pal-standings-hint'), false);
      return state.db
        .collection(Palaestra.COLLECTIONS.leagues)
        .doc(league.id)
        .collection('standings')
        .limit(LIMIT)
        .get()
        .then(function (snapshot) {
          if (mine !== reading) return;
          holder.textContent = '';
          var rows = [];
          snapshot.forEach(function (doc) {
            var row = doc.data();
            row.id = doc.id;
            rows.push(row);
          });
          rows.sort(function (a, b) {
            return (
              (a.rank || 1e9) - (b.rank || 1e9) || String(a.name).localeCompare(String(b.name))
            );
          });
          Palaestra.show($('pal-standings-empty'), rows.length === 0);
          var played = rows.some(function (r) {
            return (r.mw || 0) + (r.ml || 0) > 0;
          });
          Palaestra.show($('pal-standings-hint'), rows.length > 0 && !played);
          if (rows.length) holder.appendChild(table(league.id, rows));
        })
        .catch(function (err) {
          Palaestra.say(
            $('pal-league-error'),
            'The standings couldn’t be loaded: ' + (err.message || err)
          );
        });
    },
  };
})();
