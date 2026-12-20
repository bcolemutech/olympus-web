(function () {
  'use strict';

  // The home screen (planning/the-palaestra-design.md §13.2, §13.3; P-102 /
  // #957): the leagues the user is in or runs, an empty state that teaches
  // where there are none, and, for an app admin, the admin entry points: the
  // Players screen (P-201, players.js) and the Leagues screen (P-202,
  // leagues.js). Each league's name opens its page (league.js).
  //
  // For a user linked to a player (P-206): each of their leagues' cards says
  // their rank and points, and **Play next** lists, for each active league,
  // the opponents they have played least, each with the race they would play
  // and their chance (race.js, as the server will lock it), and a Play button
  // that opens the match setup with that opponent chosen.
  //
  // With cycles (P-401 / #1028; §7.2, cycles.js): Play next lists overdue
  // opponents first, each with an icon and the word Overdue (never colour
  // alone), then due, then one ahead, and leaves off the ones that can't be
  // played; a card says the league's cycle and the user's behind count.
  //
  // With tournaments (P-504 / #1083; D20): a tournament match ready for the
  // user is listed first in Play next, with its bonus race and a Play button
  // to the tournament's match setup, and a **My next match** pill above it
  // opens the one that has waited longest. A ready match unplayed past the
  // tournament's `waitDays` reads `⏳ Waiting n days` (TO10), with its icon.

  var Palaestra = window.Palaestra;
  var state = Palaestra.state;

  // Every league an app admin sees; a member sees those they are in or run.
  var LIMIT = 100;
  var MINE_LIMIT = 10; // players linked to one account
  var MEMBERS_LIMIT = 200;
  var PLAY_NEXT = 5; // opponents per league
  var ORDER = { overdue: 0, due: 1, ahead: 2 };

  function leagueQueries() {
    var leagues = state.db.collection(Palaestra.COLLECTIONS.leagues);
    if (state.roles.appAdmin) return [leagues.limit(LIMIT).get()];
    return [
      leagues.where('memberUids', 'array-contains', state.uid).limit(LIMIT).get(),
      leagues.where('admins', 'array-contains', state.uid).limit(LIMIT).get(),
    ];
  }

  // The leagues from the queries' snapshots, each once, by name.
  function merge(snapshots) {
    var byId = {};
    snapshots.forEach(function (snapshot) {
      snapshot.forEach(function (doc) {
        var data = doc.data();
        byId[doc.id] = {
          id: doc.id,
          name: String(data.name || 'Unnamed league'),
          archived: data.status === 'archived',
          admin: Array.isArray(data.admins) && data.admins.indexOf(state.uid) !== -1,
          playerIds: Array.isArray(data.playerIds) ? data.playerIds : [],
          settings: data.settings || {},
          currentCycle: data.currentCycle,
          status: data.status,
        };
      });
    });
    return Object.keys(byId)
      .map(function (id) {
        return byId[id];
      })
      .sort(function (a, b) {
        return a.name.localeCompare(b.name);
      });
  }

  // What the user is in a league, in words (status is never colour alone).
  function roleOf(league) {
    if (state.roles.appAdmin) return 'App admin';
    return league.admin ? 'League admin' : 'Player';
  }

  function card(league) {
    var item = Palaestra.el('li', 'pal-card pal-league');
    item.dataset.id = league.id;
    var title = Palaestra.el('h3', 'pal-league-name');
    var link = Palaestra.el('a', 'pal-link', league.name);
    link.href = '#league/' + league.id;
    title.appendChild(link);
    item.appendChild(title);
    var tags = Palaestra.el('p', 'pal-league-tags');
    tags.appendChild(Palaestra.el('span', 'pal-tag', roleOf(league)));
    if (league.archived) tags.appendChild(Palaestra.el('span', 'pal-tag', 'Archived'));
    var row = league.standing;
    if (!league.archived) {
      tags.appendChild(
        Palaestra.el('span', 'pal-tag pal-tag-quiet', 'Cycle ' + Palaestra.cycles.cycleOf(league))
      );
    }
    if (row) {
      tags.appendChild(
        Palaestra.el('span', 'pal-tag', 'Rank ' + row.rank + ' of ' + league.playerIds.length)
      );
      tags.appendChild(
        Palaestra.el('span', 'pal-tag', row.points + (row.points === 1 ? ' point' : ' points'))
      );
      if (row.behind && !league.archived) {
        tags.appendChild(
          Palaestra.el(
            'span',
            'pal-tag pal-tag-overdue',
            '⚠ Behind on ' + row.behind + (row.behind === 1 ? ' pairing' : ' pairings')
          )
        );
      }
    }
    item.appendChild(tags);
    if (league.me && row && (row.mw || 0) + (row.ml || 0) === 0 && !league.archived) {
      // An empty state that teaches (§13.1).
      item.appendChild(
        Palaestra.el('p', 'pal-hint', 'No matches yet. Pick an opponent from Play next.')
      );
    }
    return item;
  }

  // ── Play next ───────────────────────────────────
  // The user's players (one account may be linked to more than one record).
  function myPlayers() {
    return state.db
      .collection(Palaestra.COLLECTIONS.players)
      .where('uid', '==', state.uid)
      .limit(MINE_LIMIT)
      .get()
      .then(function (snapshot) {
        var mine = [];
        snapshot.forEach(function (doc) {
          var p = doc.data();
          p.id = doc.id;
          mine.push(p);
        });
        return mine;
      });
  }

  // For one league the user plays in: their row of the standings and, if it
  // is active, their opponents with how often each pairing has been played.
  function readLeague(league) {
    var leagueRef = state.db.collection(Palaestra.COLLECTIONS.leagues).doc(league.id);
    var reads = [leagueRef.collection('standings').doc(league.me.id).get()];
    if (!league.archived) {
      reads.push(
        state.db
          .collection(Palaestra.COLLECTIONS.players)
          .where('leagueIds', 'array-contains', league.id)
          .limit(MEMBERS_LIMIT)
          .get(),
        leagueRef.collection('pairings').where('a', '==', league.me.id).get(),
        leagueRef.collection('pairings').where('b', '==', league.me.id).get(),
        state.db
          .collection(Palaestra.COLLECTIONS.tournaments)
          .where('leagueId', '==', league.id)
          .where('status', '==', 'live')
          .get()
      );
    }
    return Promise.all(reads).then(function (results) {
      league.standing = results[0].exists ? results[0].data() : null;
      league.tournamentMatches = [];
      if (league.archived) return;
      var members = {};
      results[1].forEach(function (doc) {
        members[doc.id] = doc.data();
      });
      results[4].forEach(function (doc) {
        var t = doc.data();
        Palaestra.tournaments.readyFor(t, league.me.id).forEach(function (nd) {
          var rivalId = nd.slotA === league.me.id ? nd.slotB : nd.slotA;
          league.tournamentMatches.push({
            tournamentId: doc.id,
            tournament: t,
            node: nd,
            rivalId: rivalId,
            rival: members[rivalId] || null,
          });
        });
      });
      // The one that has waited longest first.
      league.tournamentMatches.sort(function (a, b) {
        var x = typeof a.node.readyAt === 'number' ? a.node.readyAt : Infinity;
        var y = typeof b.node.readyAt === 'number' ? b.node.readyAt : Infinity;
        return x - y;
      });
      var pairings = {};
      [results[2], results[3]].forEach(function (snapshot) {
        snapshot.forEach(function (doc) {
          var p = doc.data();
          pairings[p.a === league.me.id ? p.b : p.a] = p;
        });
      });
      var opponents = [];
      results[1].forEach(function (doc) {
        if (doc.id === league.me.id) return;
        var pairing = pairings[doc.id];
        if (!pairing) return;
        // Only the ones that can be played now (cycles.js).
        var st = Palaestra.cycles.state(pairing, league);
        if (st === 'done') return;
        var p = doc.data();
        p.id = doc.id;
        p.played = pairing.played || 0;
        p.st = st;
        p.owed = Palaestra.cycles.owed(pairing, league);
        opponents.push(p);
      });
      opponents.sort(function (a, b) {
        return (
          ORDER[a.st] - ORDER[b.st] ||
          b.owed - a.owed ||
          String(a.name).localeCompare(String(b.name))
        );
      });
      league.opponents = opponents;
    });
  }

  function opponentRow(league, opp) {
    var me = league.me;
    var item = Palaestra.el('li', 'pal-card pal-next');
    item.dataset.player = opp.id;
    item.dataset.state = opp.st;
    var head = Palaestra.el('div', 'pal-next-head');
    head.appendChild(Palaestra.el('span', 'pal-next-name', opp.name));
    // Overdue with an icon and a word; due and one ahead in words (§13.1).
    if (opp.st === 'overdue') {
      head.appendChild(
        Palaestra.el(
          'span',
          'pal-tag pal-tag-overdue',
          '⚠ Overdue · ' + (opp.owed - 1) + (opp.owed - 1 === 1 ? ' cycle' : ' cycles')
        )
      );
    } else {
      head.appendChild(
        Palaestra.el('span', 'pal-tag pal-tag-quiet', opp.st === 'due' ? 'Due' : 'One ahead')
      );
    }
    var tier = Palaestra.config.tierFor(opp.displayRating);
    head.appendChild(
      Palaestra.el(
        'span',
        'pal-hint',
        (tier ? tier.name + ', ' : '') +
          Math.round(opp.displayRating) +
          ' · ' +
          (opp.played === 0 ? 'not played yet' : 'played ' + opp.played)
      )
    );
    item.appendChild(head);
    var plan = Palaestra.race.race(me.displayRating, opp.displayRating, {
      settings: league.settings,
    });
    var names = [me.name, opp.name];
    var strong = plan.weaker === 0 ? 1 : 0;
    var weak = 1 - strong;
    item.appendChild(
      Palaestra.el(
        'p',
        'pal-race-line',
        names[strong] + ' ' + plan.targets[strong] + ' : ' + plan.targets[weak] + ' ' + names[weak]
      )
    );
    var chance =
      plan.weaker === null
        ? 'Even odds.'
        : (plan.weaker === 0 ? 'Your chance: ' : opp.name + '’s chance: ') +
          Palaestra.race.percent(plan.oddsWeaker) +
          '.';
    item.appendChild(Palaestra.el('p', 'pal-race-odds', chance));
    if (plan.warning) {
      item.appendChild(
        Palaestra.el('p', 'pal-warn', '⚠ Under 35%: a wider gap than the race can even out.')
      );
    }
    var play = Palaestra.el('a', 'pal-btn pal-btn-primary pal-next-play', 'Play');
    play.href = '#league/' + league.id + '/matches/new/' + opp.id;
    play.setAttribute('aria-label', 'Play ' + opp.name + ' in ' + league.name);
    item.appendChild(play);
    return item;
  }

  // A tournament match ready for the user (D20): the rival, the race with the
  // round's bonus, how long it has waited, and Play to its setup.
  function tournamentRow(league, tm, at) {
    var tournaments = Palaestra.tournaments;
    var nd = tm.node;
    var rival = tm.rival;
    var rivalName = rival ? rival.name : 'A former player';
    var item = Palaestra.el('li', 'pal-card pal-next pal-next-tournament');
    item.dataset.tournament = tm.tournamentId;
    item.dataset.node = nd.id;
    var head = Palaestra.el('div', 'pal-next-head');
    head.appendChild(Palaestra.el('span', 'pal-next-name', rivalName));
    head.appendChild(
      Palaestra.el('span', 'pal-tag', 'Tournament · ' + tm.tournament.name + ' · ' + nd.id)
    );
    if (tournaments.waitingLong(nd, tm.tournament, at)) {
      var late = Palaestra.el('span', 'pal-tag pal-tag-overdue', tournaments.waitText(nd, at));
      late.dataset.waiting = String(tournaments.daysWaiting(nd, at));
      head.appendChild(late);
    } else {
      head.appendChild(Palaestra.el('span', 'pal-tag pal-tag-quiet', '▶ Ready'));
    }
    item.appendChild(head);
    if (rival && typeof rival.displayRating === 'number') {
      var plan = Palaestra.race.race(league.me.displayRating, rival.displayRating, {
        settings: league.settings,
        roundBonus: nd.bonus || 0,
      });
      var names = [league.me.name, rival.name];
      var strong = plan.weaker === 0 ? 1 : 0;
      var weak = 1 - strong;
      item.appendChild(
        Palaestra.el(
          'p',
          'pal-race-line',
          names[strong] +
            ' ' +
            plan.targets[strong] +
            ' : ' +
            plan.targets[weak] +
            ' ' +
            names[weak]
        )
      );
      if (nd.bonus > 0) {
        item.appendChild(Palaestra.el('p', 'pal-hint', 'Includes the round’s +' + nd.bonus + '.'));
      }
    }
    var play = Palaestra.el(
      'a',
      'pal-btn pal-btn-primary pal-next-play',
      nd.matchId ? 'Open match' : 'Play'
    );
    play.href = nd.matchId
      ? '#league/' + league.id + '/matches/' + nd.matchId
      : '#league/' + league.id + '/tournaments/' + tm.tournamentId + '/' + nd.id;
    play.setAttribute('aria-label', 'Play ' + rivalName + ' in ' + tm.tournament.name);
    item.appendChild(play);
    return item;
  }

  // The pill above Play next: the user's longest-waiting tournament match.
  function drawMyNext(at) {
    var pill = Palaestra.$('pal-my-next');
    var found = null;
    state.leagues.forEach(function (league) {
      (league.tournamentMatches || []).forEach(function (tm) {
        var x = typeof tm.node.readyAt === 'number' ? tm.node.readyAt : Infinity;
        var best =
          found && (typeof found.tm.node.readyAt === 'number' ? found.tm.node.readyAt : Infinity);
        if (!found || x < best) found = { league: league, tm: tm };
      });
    });
    pill.textContent = '';
    Palaestra.show(pill, !!found);
    if (!found) return;
    var nd = found.tm.node;
    pill.href = nd.matchId
      ? '#league/' + found.league.id + '/matches/' + nd.matchId
      : '#league/' + found.league.id + '/tournaments/' + found.tm.tournamentId + '/' + nd.id;
    pill.appendChild(Palaestra.el('span', 'pal-mynext-label', '▶ My next match'));
    pill.appendChild(
      Palaestra.el(
        'span',
        'pal-mynext-text',
        'v ' +
          (found.tm.rival ? found.tm.rival.name : 'A former player') +
          ' · ' +
          found.tm.tournament.name
      )
    );
    if (Palaestra.tournaments.waitingLong(nd, found.tm.tournament, at)) {
      pill.appendChild(
        Palaestra.el('span', 'pal-tag pal-tag-overdue', Palaestra.tournaments.waitText(nd, at))
      );
    }
  }

  function drawPlayNext() {
    var holder = Palaestra.$('pal-play-next-list');
    holder.textContent = '';
    var at = Date.now();
    drawMyNext(at);
    var groups = state.leagues.filter(function (league) {
      return (
        league.me &&
        ((league.opponents && league.opponents.length) ||
          (league.tournamentMatches && league.tournamentMatches.length))
      );
    });
    groups.forEach(function (league) {
      var group = Palaestra.el('section', 'pal-next-group');
      group.dataset.league = league.id;
      if (groups.length > 1) group.appendChild(Palaestra.el('h3', 'pal-subheading', league.name));
      var list = Palaestra.el('ul', 'pal-next-list');
      (league.tournamentMatches || []).forEach(function (tm) {
        list.appendChild(tournamentRow(league, tm, at));
      });
      (league.opponents || []).slice(0, PLAY_NEXT).forEach(function (opp) {
        list.appendChild(opponentRow(league, opp));
      });
      group.appendChild(list);
      if ((league.opponents || []).length > PLAY_NEXT) {
        var more = Palaestra.el(
          'a',
          'pal-link',
          'All ' + league.opponents.length + ' opponents in ' + league.name
        );
        more.href = '#league/' + league.id + '/matches/new';
        group.appendChild(more);
      }
      holder.appendChild(group);
    });
    Palaestra.show(Palaestra.$('pal-play-next'), groups.length > 0);
  }

  // The user's place in their leagues and who to play: drawn when read, and
  // the leagues' cards drawn again with their rank.
  function readMine() {
    return myPlayers().then(function (mine) {
      var reads = [];
      state.leagues.forEach(function (league) {
        league.me = mine.filter(function (p) {
          return league.playerIds.indexOf(p.id) !== -1;
        })[0];
        if (league.me) reads.push(readLeague(league));
      });
      return Promise.all(reads).then(function () {
        draw();
        drawPlayNext();
      });
    });
  }

  function draw() {
    var list = Palaestra.$('pal-leagues');
    list.textContent = '';
    state.leagues.forEach(function (league) {
      list.appendChild(card(league));
    });
    Palaestra.show(Palaestra.$('pal-leagues-empty'), state.leagues.length === 0);
    Palaestra.show(Palaestra.$('pal-admin'), state.roles.appAdmin);
  }

  Palaestra.home = {
    show: function () {
      Palaestra.say(Palaestra.$('pal-home-error'), '');
      // The admin entry points don't depend on the leagues loading.
      Palaestra.show(Palaestra.$('pal-admin'), state.roles.appAdmin);
      Palaestra.show(Palaestra.$('pal-play-next'), false);
      return Promise.all(leagueQueries())
        .then(function (snapshots) {
          state.leagues = merge(snapshots);
          draw();
          return readMine();
        })
        .catch(function (err) {
          Palaestra.say(
            Palaestra.$('pal-home-error'),
            'Your leagues couldn’t be loaded: ' + err.message
          );
        });
    },
  };
})();
