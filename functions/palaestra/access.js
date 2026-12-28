'use strict';

const { HttpsError } = require('firebase-functions/v2/https');
const { isStrongSession, strongSessionRequired } = require('../admin/strong');

/**
 * Who is calling the Palaestra (planning/the-palaestra-design.md §9, D6;
 * P-201 / #958): a signed-in user with the `palaestra` app claim. An app admin
 * is one whose `roles.palaestra` is 'admin' (P-101), as the rules read it; a
 * league admin is named in a league's `admins`, which only a league says, so
 * each write checks the leagues it touches (`canManage`).
 *
 * The app admin's role counts only in a strong session (S-406): in another,
 * its holder is `{ appAdmin: false, weakAdmin: true }`, a player or a league
 * admin like any other, and `serve` tells them what a refusal was for.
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
  const caller = { uid: request.auth.uid, appAdmin: false };
  if (roles.palaestra !== 'admin') return caller;
  return isStrongSession(token) ? { ...caller, appAdmin: true } : { ...caller, weakAdmin: true };
}

// Runs a callable's work, `work(caller, data)`. What an app admin is refused
// only for want of a strong session is said to be that.
async function serve(request, work) {
  const caller = callerOf(request);
  try {
    return await work(caller, request.data || {});
  } catch (err) {
    if (caller.weakAdmin && err instanceof HttpsError && err.code === 'permission-denied') {
      throw strongSessionRequired();
    }
    throw err;
  }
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

module.exports = { callerOf, serve, canManage, actorOf };
