(function () {
  'use strict';

  var Pantheon = (window.Pantheon = window.Pantheon || {});

  // The roles each app allows (P-101); a copy of functions/app-roles.js, which
  // setUserAppRole checks against. A test fails if the two differ.
  Pantheon.APP_ROLES = {
    palaestra: ['admin'],
  };

  Pantheon.state = {
    db: null,
    functions: null,
    currentUser: null,
    activeTab: 'users',

    users: {
      list: [],
      nextPageToken: null,
      loading: false,
      emailPrefix: '',
    },

    audit: {
      last: null, // the last entry shown, where the next page starts
      loading: false,
    },
  };

  Pantheon.init = function (user) {
    Pantheon.state.db = firebase.firestore();
    Pantheon.state.functions = firebase.functions();
    Pantheon.state.currentUser = user;
  };
})();
