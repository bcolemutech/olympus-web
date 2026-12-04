'use strict';

/**
 * The roles each app allows in the `roles` custom claim (P-101 / #956,
 * planning/the-palaestra-design.md PL6, §9). `setUserAppRole` refuses any app
 * or role not listed here. The Pantheon keeps a copy for its role controls
 * (`public/apps/admin/js/state.js`); a test fails if the two differ.
 */
const APP_ROLES = {
  palaestra: ['admin'],
};

module.exports = { APP_ROLES };
