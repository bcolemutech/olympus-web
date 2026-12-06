(function () {
  'use strict';

  // The home screen (planning/the-palaestra-design.md §13.2, §13.3; P-102 /
  // #957): the leagues the user is in or runs, an empty state that teaches
  // where there are none, and, for an app admin, the admin entry points: the
  // Players screen (P-201, players.js) and the Leagues screen (P-202,
  // leagues.js). Each league's name opens its page (league.js).

  var Palaestra = window.Palaestra;
  var state = Palaestra.state;

  // Every league an app admin sees; a member sees those they are in or run.
  var LIMIT = 100;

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
    item.appendChild(tags);
    return item;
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
      return Promise.all(leagueQueries())
        .then(function (snapshots) {
          state.leagues = merge(snapshots);
          draw();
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
