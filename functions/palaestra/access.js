'use strict';

const { HttpsError } = require('firebase-functions/v2/https');

/**
 * Who is calling the Palaestra (planning/the-palaestra-design.md §9, D6;
 * P-201 / #958): a signed-in user with the `palaestra` app claim. An app admin
 * is one whose `roles.palaestra` is 'admin' (P-101), as the rules read it; a
 * league admin is named in a league's `admins`, which only a league says, so
 * each write checks the leagues it touches (`canManage`).
 *
 * A caller is `{ uid, appAdmin }`; the connector (P-207) makes the same shape,
 * with `actor: 'mcp:<uid>'`, which its audit entries name (`actorOf`).
 */

function callerOf(request) {
  if (!request || !request.auth || !request.auth.uid) {
    throw new HttpsError('unauthenticated', 'You must be signed in to use The Palaestra.');
  }
  const token = request.auth.token || {};
  const apps = Array.isArray(token.apps) ? token.apps : [];
  if (!apps.includes('palaestra')) {
    throw new HttpsError('permission-denied', "You don't have access to The Palaestra.");
  }
  const roles = token.roles && typeof token.roles === 'object' ? token.roles : {};
  return { uid: request.auth.uid, appAdmin: roles.palaestra === 'admin' };
}

// Whether the caller may manage what belongs to these leagues (league
// documents, or nulls for ones that are gone): an app admin always; a league
// admin where they run at least one of them.
function canManage(caller, leagues) {
  if (caller.appAdmin) return true;
  return leagues.some(
    (league) =>
      league && Array.isArray(league.admins) && league.admins.includes(caller.uid) === true
  );
}

// Who an audit entry names: the connector's `mcp:<uid>`, else the uid.
function actorOf(caller) {
  return typeof caller.actor === 'string' && caller.actor ? caller.actor : caller.uid;
}

module.exports = { callerOf, canManage, actorOf };
