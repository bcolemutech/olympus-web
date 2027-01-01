'use strict';

const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { onCall: firebaseOnCall, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { onTaskDispatched } = require('firebase-functions/v2/tasks');
const { runTurnPipeline, LoomTurnError } = require('./loom-turn');
const loomCanon = require('./loom-canon');
const frames = require('./loom-canon/frames');
const levels = require('./loom-canon/levels');
const { isPlayable, gradeWorld } = require('./loom-canon/grading');
const { withNeighbours } = require('./loom-turn/discovery');
const { arrivalPlace } = require('./loom-canon/town');
const maps = require('./loom-canon/maps');
const checks = require('./loom-canon/checks');
const combat = require('./loom-modules/combat');
const sheets = require('./loom-canon/sheets');
const creation = require('./loom-canon/creation');
const tokens = require('./loom-canon/tokens');
const { rollDie } = require('./loom-turn/adjudicate');
const itemActions = require('./loom-turn/item-actions');
const { read: readTrade } = require('./loom-turn/trading');
const { read: readService } = require('./loom-turn/services');
const { mapView } = require('./loom-turn/map-view');
const { firstLook, seenRef } = require('./loom-turn/seen');
const { seenTownRef } = require('./loom-turn/town-seen');
const { makeSave } = require('./loom-models');
const carried = require('./loom-modules/items/carried');
const { liveCallable, endSessions } = require('./admin/sessions');

initializeApp();

// Every callable refuses a session an admin has ended (S-407).
const onCall = liveCallable(firebaseOnCall, getAuth);

// ── Inbound MCP (Initiative 1) ─────────────────────────
// Streamable HTTP MCP server + OAuth discovery, served on the primary origin
// via Hosting rewrites. See planning/initiative-1-mcp-foundation.md.
exports.mcpServer = require('./mcp').mcpServer;

// ── The Cartographer (C-5) ─────────────────────────────
// Upload an Azgaar map → parse, map, and load it as a draft Loom world; then
// publish it to the Loom. See functions/cartographer/service.js.
const cartographer = require('./cartographer/service');
const { APP_ROLES } = require('./app-roles');
let _cartographerService;
function cartographerService() {
  if (!_cartographerService) {
    const { getStorage } = require('firebase-admin/storage');
    const { createFirestoreWorldWriter } = require('./mcp/apps/cartographer/writer');
    _cartographerService = cartographer.createCartographerService({
      db: getFirestore(),
      bucket: getStorage().bucket(),
      writer: createFirestoreWorldWriter(() => getFirestore()),
    });
  }
  return _cartographerService;
}

// Large maps parse and load in seconds, but allow headroom for big exports.
exports.cartographerImport = onCall({ memory: '1GiB', timeoutSeconds: 300 }, async (request) => {
  const uid = cartographer.requireCartographer(request);
  return cartographerService().importUpload(uid, request.data || {});
});

// New world (L-711): a draft from scratch with a brief, and a brief edited on
// the world's card.
exports.cartographerCreateWorld = onCall(async (request) => {
  const uid = cartographer.requireCartographer(request);
  return cartographerService().createWorld(uid, request.data || {});
});

exports.cartographerSetBrief = onCall(async (request) => {
  const uid = cartographer.requireCartographer(request);
  return cartographerService().setBrief(uid, request.data || {});
});

exports.cartographerPublish = onCall(async (request) => {
  const uid = cartographer.requireCartographer(request);
  return cartographerService().publishWorld(uid, request.data || {});
});

// A published world back to draft, kept whole (L-957).
exports.cartographerUnpublish = onCall(async (request) => {
  const uid = cartographer.requireCartographer(request);
  return cartographerService().unpublishWorld(uid, request.data || {});
});

// How built each world is (Layered Worlds, L-323 / #392), for the page.
exports.cartographerCompletion = onCall(async (request) => {
  cartographer.requireCartographer(request);
  return cartographerService().worldCompletion(request.data || {});
});

// A town's art (Layered Worlds, L-347 / #416): attach, replace or remove it.
exports.cartographerTownImage = onCall({ memory: '1GiB' }, async (request) => {
  const uid = cartographer.requireCartographer(request);
  return cartographerService().townImage(uid, request.data || {});
});

// A battle map's art (Layered Worlds, L-355 / #417): attach, replace or remove it.
exports.cartographerMapImage = onCall({ memory: '1GiB' }, async (request) => {
  const uid = cartographer.requireCartographer(request);
  return cartographerService().mapImage(uid, request.data || {});
});

// ── The image studio (L-700) ─────────────────────────────
// One shared library of images for Cartographer editors. See
// functions/studio/ and planning/the-image-studio.md.
let _studioService;
function studioService() {
  if (!_studioService) {
    const { getStorage } = require('firebase-admin/storage');
    const { FieldValue } = require('firebase-admin/firestore');
    _studioService = require('./studio/service').createStudioService({
      db: getFirestore(),
      bucket: getStorage().bucket(),
      FieldValue,
      auth: getAuth(),
      jobs: () => require('./studio').studio().jobs,
    });
  }
  return _studioService;
}

// Add an uploaded image (PNG, JPEG, WebP or SVG) to the library (L-701). It has
// room to make a big image's screen-sized copy (L-727), as the art callables do.
exports.studioUpload = onCall({ memory: '1GiB' }, async (request) => {
  const uid = cartographer.requireStudio(request);
  return studioService().upload(uid, request.data || {});
});

// An image by its link, brought into the library for the Muse's editor
// (M-502, ED5): the `muse` claim, by the code studio_import uses
// (functions/studio/import.js).
exports.museImportImage = onCall({ memory: '1GiB' }, async (request) => {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError('unauthenticated', 'You must be signed in.');
  }
  const apps = (request.auth.token && request.auth.token.apps) || [];
  if (!Array.isArray(apps) || !apps.includes('muse')) {
    throw new HttpsError('permission-denied', 'You do not have access to the Muse.');
  }
  return studioService().importUrl(request.auth.uid, request.data || {});
});

// The month's spending, for the studio page's header, panel and banner (L-706).
exports.studioCosts = onCall(async (request) => {
  const uid = cartographer.requireStudio(request);
  return studioService().costs(uid, request.data || {});
});

// The Muse's full-text search (M-106): a project's bios, appearances and text
// fields, for the page's "Search all text" box, by the code the connector's
// `search` tool uses (functions/muse/store.js, functions/muse/search.js).
let _museStore;
exports.museSearch = onCall(async (request) => {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError('unauthenticated', 'You must be signed in.');
  }
  const apps = (request.auth.token && request.auth.token.apps) || [];
  if (!Array.isArray(apps) || !apps.includes('muse')) {
    throw new HttpsError('permission-denied', 'You do not have access to the Muse.');
  }
  const { projectId, query, types, limit } = request.data || {};
  if (typeof query !== 'string' || !query.trim() || query.length > 200) {
    throw new HttpsError('invalid-argument', 'Say what to search for (up to 200 characters).');
  }
  if (!_museStore) {
    const { createMuseStore, studioImages } = require('./muse/store');
    const db = getFirestore();
    _museStore = createMuseStore({ db, FieldValue, images: studioImages(db) });
  }
  try {
    return await _museStore.search(request.auth.uid, projectId, query, {
      types: Array.isArray(types) ? types.filter((t) => typeof t === 'string') : undefined,
      limit: Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 50) : 30,
    });
  } catch (err) {
    if (err && err.name === 'MuseError') throw new HttpsError(err.code, err.message);
    throw err;
  }
});

// The Muse's Markdown export (M-403): a project zipped into Storage, at the
// owner's own path, with a link that lasts an hour; the page's "Export as
// Markdown" and the connector's `export` (functions/muse/exporter.js). The
// zip is deleted an hour on by museExportExpire, a Cloud Tasks queue.
const museExporter = () => require('./muse/exporter').productionExporter();

exports.museExport = onCall({ memory: '1GiB', timeoutSeconds: 540 }, async (request) => {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError('unauthenticated', 'You must be signed in.');
  }
  const apps = (request.auth.token && request.auth.token.apps) || [];
  if (!Array.isArray(apps) || !apps.includes('muse')) {
    throw new HttpsError('permission-denied', 'You do not have access to the Muse.');
  }
  const { projectId } = request.data || {};
  try {
    return await museExporter().exportProject(request.auth.uid, projectId);
  } catch (err) {
    if (err && err.name === 'MuseError') throw new HttpsError(err.code, err.message);
    throw err;
  }
});

exports.museExportExpire = onTaskDispatched(
  { retryConfig: { maxAttempts: 5, minBackoffSeconds: 60 } },
  async (req) => {
    await museExporter().expireExport(req.data && req.data.path);
  }
);

// Start generating an image from the page's form (L-707): returns the job at
// once; the page follows it in studio_jobs.
exports.studioGenerate = onCall(async (request) => {
  const uid = cartographer.requireStudio(request);
  return studioService().generate(uid, request.data || {});
});

// Runs one generation job (L-707): the studio's Cloud Tasks queue, at most
// MAX_RUNNING at once (T5). A job is run once: no retries by the queue, so it
// is never charged twice. A job the model turns away as busy queues itself
// again, after a wait (L-396; functions/studio/jobs.js).
exports.studioRunJob = onTaskDispatched(
  {
    retryConfig: { maxAttempts: 1 },
    rateLimits: { maxConcurrentDispatches: require('./studio/config').MAX_RUNNING },
    timeoutSeconds: 300,
    memory: '1GiB',
  },
  async (req) => {
    await require('./studio').studio().jobs.run(req.data.jobId);
  }
);

// Grand Hall "connected assistants" (phase 1i): the signed-in user lists and
// revokes their own MCP connections. See functions/mcp/connections.js.
const mcpConnections = require('./mcp/connections');
let _connections;
function connectionsService() {
  if (!_connections) {
    const { store, audit } = require('./mcp').services();
    _connections = mcpConnections.createConnectionsService({ store, audit });
  }
  return _connections;
}

exports.mcpListConnections = onCall(async (request) => {
  const uid = mcpConnections.requireSignedIn(request);
  return { connections: await connectionsService().list(uid) };
});

exports.mcpRevokeConnection = onCall(async (request) => {
  const uid = mcpConnections.requireSignedIn(request);
  return connectionsService().revoke(uid, (request.data || {}).grantId);
});

// ── Passkeys (S-404) ─────────────────────────────────────
// Added, renamed and removed on the Account page; signing in with one is open
// to anyone signed out. See functions/passkeys/service.js.
let _passkeyService;
function passkeyService() {
  if (!_passkeyService) {
    const { createPasskeyService, LIMITS } = require('./passkeys/service');
    const { createFirestoreRateLimiter } = require('./mcp/rate-limit');
    _passkeyService = createPasskeyService({
      db: getFirestore(),
      auth: getAuth(),
      rateLimiter: createFirestoreRateLimiter(getFirestore, { limits: LIMITS }),
    });
  }
  return _passkeyService;
}

exports.passkeyRegisterBegin = onCall(async (request) => passkeyService().registerBegin(request));
exports.passkeyRegisterFinish = onCall(async (request) => passkeyService().registerFinish(request));
exports.passkeySignInBegin = onCall(async (request) => passkeyService().signInBegin(request));
exports.passkeySignInFinish = onCall(async (request) => passkeyService().signInFinish(request));
exports.passkeyList = onCall(async (request) => passkeyService().list(request));
exports.passkeyRename = onCall(async (request) => passkeyService().rename(request));
exports.passkeyRemove = onCall(async (request) => passkeyService().remove(request));

const { sendPasswordSetupEmail } = require('./password-setup');
const { createAdminAudit } = require('./admin/audit');
const { factorsOf, clearFactors } = require('./admin/factors');
const { isStrongSession, strongSessionRequired } = require('./admin/strong');
const { registry: mcpRegistry } = require('./mcp/registry');

// Every change below is recorded in `admin_audit`, by who made it (S-407).
let _adminAudit;
function adminAudit() {
  if (!_adminAudit) _adminAudit = createAdminAudit(getFirestore());
  return _adminAudit;
}

/** Sets a user's claims, and ends their sessions if that took something away. */
async function changeClaims(uid, claims, { ends = false, appIds = null } = {}) {
  try {
    await getAuth().setCustomUserClaims(uid, claims);
  } catch (err) {
    console.error('setCustomUserClaims error:', err);
    throw new HttpsError('internal', 'Failed to update user claims.');
  }
  if (ends) await endUserSessions(uid, appIds);
}

async function endUserSessions(uid, appIds = null) {
  try {
    await endSessions(uid, { auth: getAuth(), connections: connectionsService(), appIds });
  } catch (err) {
    console.error('endSessions error:', err);
    throw new HttpsError(
      'internal',
      'The change was made, but their open sessions could not all be ended. ' +
        'Disable the user to end them.'
    );
  }
}

/** Validates that the caller has the admin custom claim, in a strong session (S-406). */
function requireAdmin(request) {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'You must be signed in to call this function.');
  }
  if (!request.auth.token.admin) {
    throw new HttpsError('permission-denied', 'Only admins can perform this action.');
  }
  if (!isStrongSession(request.auth.token)) throw strongSessionRequired();
}

/**
 * Validates that the caller has the admin custom claim and that the provided
 * email is a non-empty string. Throws HttpsError on any violation.
 */
function requireAdminCaller(request, email) {
  requireAdmin(request);
  if (typeof email !== 'string' || email.trim().length === 0) {
    throw new HttpsError('invalid-argument', 'A valid email address is required.');
  }
}

/**
 * Looks up a Firebase Auth user by email, mapping known error codes to
 * appropriate HttpsError types.
 */
async function getUserByEmail(email) {
  try {
    return await getAuth().getUserByEmail(email);
  } catch (err) {
    if (err.code === 'auth/user-not-found') {
      throw new HttpsError('not-found', `No user found with email: ${email}`);
    }
    if (err.code === 'auth/invalid-email') {
      throw new HttpsError('invalid-argument', 'The email address is not valid.');
    }
    console.error('getUserByEmail error:', err);
    throw new HttpsError('internal', 'Failed to look up user.');
  }
}

/** Looks up a user by uid, with the same errors as getUserByEmail. */
async function getUserByUid(uid) {
  if (typeof uid !== 'string' || uid.trim().length === 0) {
    throw new HttpsError('invalid-argument', 'A user ID is required.');
  }
  try {
    return await getAuth().getUser(uid.trim());
  } catch (err) {
    if (err.code === 'auth/user-not-found') {
      throw new HttpsError('not-found', `No user found with ID: ${uid}`);
    }
    console.error('getUser error:', err);
    throw new HttpsError('internal', 'Failed to look up user.');
  }
}

/**
 * setAdminRole — grants admin: true to the user identified by email.
 *
 * Caller must have admin: true in their custom claims.
 * Data: { email: string }
 * Returns: { success: true, email: string }
 *
 * Note: The target user must sign out and back in (or call
 * user.getIdToken(true)) for the new claim to appear in their ID token.
 */
exports.setAdminRole = onCall(async (request) => {
  const email = request.data && request.data.email;
  requireAdminCaller(request, email);

  const user = await getUserByEmail(email.trim());

  const existingClaims = user.customClaims || {};
  const existingApps = Array.isArray(existingClaims.apps) ? existingClaims.apps : [];
  const apps = existingApps.includes('admin') ? existingApps : [...existingApps, 'admin'];
  await adminAudit().record(
    request,
    'admin.grant',
    user,
    { before: { admin: existingClaims.admin === true }, after: { admin: true } },
    () => changeClaims(user.uid, { ...existingClaims, admin: true, apps })
  );

  return { success: true, email: email.trim() };
});

/**
 * removeAdminRole — revokes the admin claim from the user identified by email.
 *
 * Caller must have admin: true in their custom claims.
 * Data: { email: string }
 * Returns: { success: true, email: string }
 *
 * It ends the user's sessions (S-407), so it takes effect on their next call.
 */
exports.removeAdminRole = onCall(async (request) => {
  const email = request.data && request.data.email;
  requireAdminCaller(request, email);

  const user = await getUserByEmail(email.trim());

  const existingClaims = { ...(user.customClaims || {}) };
  const wasAdmin = existingClaims.admin === true;
  delete existingClaims.admin;
  const existingApps = Array.isArray(existingClaims.apps) ? existingClaims.apps : [];
  existingClaims.apps = existingApps.filter((id) => id !== 'admin');
  await adminAudit().record(
    request,
    'admin.remove',
    user,
    { before: { admin: wasAdmin }, after: { admin: false } },
    () => changeClaims(user.uid, existingClaims, { ends: true, appIds: [] })
  );

  return { success: true, email: email.trim() };
});

/**
 * listUsers — returns a paginated list of Firebase Auth users.
 *
 * Caller must have admin: true in their custom claims.
 * Data: { pageToken?: string, emailPrefix?: string }
 * Returns: { users: Array, nextPageToken: string | null }
 *
 * Each user object contains: uid, email, emailVerified, disabled,
 * customClaims, creationTime, lastSignInTime, and `factors`: how they sign in
 * (S-407; functions/admin/factors.js).
 *
 * Firebase Auth listUsers does not support server-side prefix filtering;
 * emailPrefix filtering is applied after fetching each page.
 */
exports.listUsers = onCall(async (request) => {
  requireAdmin(request);

  const { pageToken, emailPrefix } = request.data || {};
  const prefix =
    typeof emailPrefix === 'string' && emailPrefix.trim().length > 0
      ? emailPrefix.trim().toLowerCase()
      : null;

  const mapUser = (u, factors) => ({
    uid: u.uid,
    email: u.email || '',
    emailVerified: u.emailVerified,
    disabled: u.disabled,
    customClaims: u.customClaims || {},
    creationTime: u.metadata.creationTime,
    lastSignInTime: u.metadata.lastSignInTime,
    factors,
  });

  // When filtering by prefix, accumulate pages until we have at least one
  // matching user (or the user list is exhausted), so the client is never
  // shown an empty page with a dangling "Load more" button.
  const MAX_PAGES = 10;
  let users = [];
  let nextToken = pageToken || undefined;
  let pages = 0;

  do {
    let result;
    try {
      result = await getAuth().listUsers(100, nextToken);
    } catch (err) {
      console.error('listUsers error:', err);
      throw new HttpsError('internal', 'Failed to list users.');
    }

    users = users.concat(
      prefix
        ? result.users.filter((u) => (u.email || '').toLowerCase().startsWith(prefix))
        : result.users
    );
    nextToken = result.pageToken || null;
    pages++;
  } while (prefix && users.length === 0 && nextToken && pages < MAX_PAGES);

  const factors = await factorsOf(getFirestore(), users);
  return {
    users: users.map((u) => mapUser(u, factors[u.uid])),
    nextPageToken: nextToken || null,
  };
});

/**
 * manageAccess — grants, revokes, or sets app access for a user.
 *
 * Caller must have admin: true in their custom claims.
 * Data: { email: string, action: 'grant'|'revoke'|'set', apps: string[] }
 * Returns: { apps: string[] } — the updated apps list
 *
 * Taking an app away ends the user's sessions, and their assistants connected
 * to it (S-407).
 *
 * Replicates the logic in scripts/manage-access.js as a callable function.
 */
exports.manageAccess = onCall(async (request) => {
  const email = request.data && request.data.email;
  requireAdminCaller(request, email);

  const { action, apps: incomingApps } = request.data || {};

  const validActions = ['grant', 'revoke', 'set'];
  if (!validActions.includes(action)) {
    throw new HttpsError('invalid-argument', `action must be one of: ${validActions.join(', ')}.`);
  }

  if (!Array.isArray(incomingApps) || incomingApps.some((a) => typeof a !== 'string')) {
    throw new HttpsError('invalid-argument', 'apps must be an array of strings.');
  }

  const newAppIds = [...new Set(incomingApps.map((a) => a.trim()).filter((a) => a.length > 0))];

  const invalidIds = newAppIds.filter((id) => !/^[A-Za-z0-9_-]+$/.test(id));
  if (invalidIds.length > 0) {
    throw new HttpsError(
      'invalid-argument',
      `Invalid app ID(s): ${invalidIds.join(', ')}. App IDs must contain only letters, numbers, underscores, or hyphens.`
    );
  }

  const user = await getUserByEmail(email.trim());
  const currentClaims = user.customClaims || {};
  const before = Array.isArray(currentClaims.apps) ? currentClaims.apps : [];
  let apps = before;

  if (action === 'grant') {
    apps = [...new Set([...apps, ...newAppIds])];
  } else if (action === 'revoke') {
    apps = apps.filter((id) => !newAppIds.includes(id));
  } else {
    apps = newAppIds;
  }

  const removed = before.filter((id) => !apps.includes(id));
  await adminAudit().record(
    request,
    'access.set',
    user,
    { before: { apps: before }, after: { apps } },
    () =>
      changeClaims(
        user.uid,
        { ...currentClaims, apps },
        { ends: removed.length > 0, appIds: removed }
      )
  );

  return { apps };
});

/**
 * setUserAppRole — sets or removes a user's role in one app (P-101 / #956).
 *
 * Caller must have admin: true in their custom claims.
 * Data: { uid: string, appId: string, role: string | null }
 * Returns: { roles: object } — the user's updated roles map
 *
 * Roles live in the `roles` custom claim, a map of app ID to role, such as
 * { palaestra: 'admin' }. The roles each app allows are listed in
 * functions/app-roles.js; any other app or role is refused. `role: null`
 * removes the app's role. The user's other claims (admin, apps, other roles)
 * are kept, never overwritten.
 */
exports.setUserAppRole = onCall(async (request) => {
  requireAdmin(request);

  const { uid, appId, role } = request.data || {};
  if (typeof uid !== 'string' || uid.trim().length === 0) {
    throw new HttpsError('invalid-argument', 'A user ID is required.');
  }
  if (typeof appId !== 'string' || !Object.hasOwn(APP_ROLES, appId)) {
    throw new HttpsError('invalid-argument', `Unknown app: ${appId}. It has no roles.`);
  }
  if (role !== null && (typeof role !== 'string' || !APP_ROLES[appId].includes(role))) {
    throw new HttpsError(
      'invalid-argument',
      `Unknown role for ${appId}: ${role}. Allowed: ${APP_ROLES[appId].join(', ')}.`
    );
  }

  const user = await getUserByUid(uid);
  const currentClaims = user.customClaims || {};
  const roles = {
    ...(currentClaims.roles && typeof currentClaims.roles === 'object' ? currentClaims.roles : {}),
  };
  const oldRole = roles[appId] || null;
  if (role === null) {
    delete roles[appId];
  } else {
    roles[appId] = role;
  }

  const claims = { ...currentClaims };
  if (Object.keys(roles).length > 0) {
    claims.roles = roles;
  } else {
    delete claims.roles;
  }

  // A role taken away or changed ends their sessions, and an assistant connected
  // to an app that asks for a role.
  const app = mcpRegistry.getApp(appId);
  await adminAudit().record(
    request,
    'role.set',
    user,
    { before: { appId, role: oldRole }, after: { appId, role } },
    () =>
      changeClaims(user.uid, claims, {
        ends: oldRole !== null && oldRole !== role,
        appIds: app && app.requires ? [appId] : [],
      })
  );

  return { roles };
});

/**
 * setUserDisabled — enables or disables a Firebase Auth user account.
 *
 * Caller must have admin: true in their custom claims.
 * Data: { email: string, disabled: boolean }
 * Returns: { success: true, disabled: boolean }
 */
exports.setUserDisabled = onCall(async (request) => {
  const email = request.data && request.data.email;
  requireAdminCaller(request, email);

  const { disabled } = request.data || {};
  if (typeof disabled !== 'boolean') {
    throw new HttpsError('invalid-argument', 'disabled must be a boolean.');
  }

  const user = await getUserByEmail(email.trim());

  await adminAudit().record(
    request,
    disabled ? 'user.disable' : 'user.enable',
    user,
    { before: { disabled: user.disabled === true }, after: { disabled } },
    async () => {
      try {
        await getAuth().updateUser(user.uid, { disabled });
      } catch (err) {
        console.error('updateUser error:', err);
        throw new HttpsError('internal', 'Failed to update user.');
      }
      if (disabled) await endUserSessions(user.uid);
    }
  );

  return { success: true, disabled };
});

/**
 * resetUserFactors — for a user locked out of their account (S-407, LG6):
 * removes their authenticator app and every passkey, ends their sessions, and
 * emails them a link to set a password.
 *
 * Caller must have admin: true in their custom claims, and not be the user:
 * their own are on the Account page, and this would sign them out.
 * Data: { uid: string }
 * Returns: { factors: object, emailSent: boolean }
 *
 * Their password and Google sign-in are kept. If the email can't be sent the
 * reset stands, and "Forgot your password?" sends the same one.
 */
exports.resetUserFactors = onCall(async (request) => {
  requireAdmin(request);
  const user = await getUserByUid(request.data && request.data.uid);
  if (user.uid === request.auth.uid) {
    throw new HttpsError('failed-precondition', 'Change your own on the Account page.');
  }
  if (!user.email) {
    throw new HttpsError('failed-precondition', 'This account has no email address to write to.');
  }

  const db = getFirestore();
  const before = (await factorsOf(db, [user]))[user.uid];
  await adminAudit().record(
    request,
    'factors.reset',
    user,
    {
      before: {
        authenticators: before.authenticators.length,
        passkeys: before.passkeys.map((p) => p.name),
      },
      after: { authenticators: 0, passkeys: [] },
    },
    async () => {
      try {
        await clearFactors(db, getAuth(), user.uid);
      } catch (err) {
        console.error('clearFactors error:', err);
        throw new HttpsError('internal', 'Failed to reset how they sign in. Try again.');
      }
      await endUserSessions(user.uid);
    }
  );

  let emailSent = true;
  try {
    await sendPasswordSetupEmail(user.email);
  } catch (err) {
    console.error('sendOobCode error:', err);
    emailSent = false;
  }
  return { factors: { ...before, authenticators: [], passkeys: [] }, emailSent };
});

/**
 * inviteUser — creates a new Firebase Auth user and sends a password-setup
 * email as the invitation.
 *
 * Caller must have admin: true in their custom claims.
 * Data: { email: string, initialApps?: string[] }
 * Returns: { uid: string, email: string }
 *
 * Replicates the logic in scripts/invite-user.js as a callable function.
 * Uses Application Default Credentials (available in Cloud Functions runtime)
 * to obtain an access token for the Identity Toolkit REST API.
 */
exports.inviteUser = onCall(async (request) => {
  const email = request.data && request.data.email;
  requireAdminCaller(request, email);

  const initialApps = request.data.initialApps;
  if (initialApps !== undefined && initialApps !== null) {
    if (!Array.isArray(initialApps) || initialApps.some((a) => typeof a !== 'string')) {
      throw new HttpsError('invalid-argument', 'initialApps must be an array of strings.');
    }
  }
  const apps = Array.isArray(initialApps)
    ? [...new Set(initialApps.map((a) => a.trim()).filter((a) => a.length > 0))]
    : [];

  // Step 1: Create the user (no password — they set it via the email link)
  let userRecord;
  try {
    userRecord = await getAuth().createUser({
      email: email.trim(),
      emailVerified: false,
      disabled: false,
    });
  } catch (err) {
    if (err.code === 'auth/email-already-exists') {
      throw new HttpsError('already-exists', `A user with email "${email.trim()}" already exists.`);
    }
    if (err.code === 'auth/invalid-email') {
      throw new HttpsError('invalid-argument', 'The email address is not valid.');
    }
    console.error('createUser error:', err);
    throw new HttpsError('internal', 'Failed to create user.');
  }

  // Step 2: Set initial custom claims if provided, and send the password-reset
  // email via the Identity Toolkit REST API. If either fails, the user goes.
  try {
    await adminAudit().record(request, 'user.invite', userRecord, { after: { apps } }, async () => {
      if (apps.length > 0) {
        try {
          await getAuth().setCustomUserClaims(userRecord.uid, { apps });
        } catch (err) {
          console.error('setCustomUserClaims error:', err);
          throw new HttpsError('internal', 'Failed to set initial app access.');
        }
      }
      try {
        await sendPasswordSetupEmail(email.trim());
      } catch (err) {
        console.error('sendOobCode error:', err);
        throw new HttpsError('internal', 'Failed to send invitation email.');
      }
    });
  } catch (err) {
    try {
      await getAuth().deleteUser(userRecord.uid);
    } catch (deleteErr) {
      console.error('Failed to clean up orphaned user:', deleteErr);
    }
    throw err;
  }

  return { uid: userRecord.uid, email: email.trim() };
});

// ── The Palaestra (P-201 to P-205) ──────────────────────────────
// Handicapped pool leagues. Every write is a callable's, through the Admin SDK
// with an audit entry (functions/palaestra/audit.js); the page reads only.
// See planning/the-palaestra-design.md §9, §11.
const palaestraAccess = require('./palaestra/access');
let _palaestraPlayers;
function palaestraPlayers() {
  if (!_palaestraPlayers) {
    _palaestraPlayers = require('./palaestra/players').createPlayerService({
      db: getFirestore(),
      auth: getAuth(),
      sendSetupEmail: sendPasswordSetupEmail,
    });
  }
  return _palaestraPlayers;
}

// Add a player, or an array of them (`{ players: [...] }`), with a seed rating.
exports.palaestraCreatePlayer = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraPlayers().create(caller, data))
);

// Change a player's name, nickname, or (while provisional) seed.
exports.palaestraUpdatePlayer = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraPlayers().update(caller, data))
);

// Fold a duplicate player into a keeper.
exports.palaestraMergePlayers = onCall({ timeoutSeconds: 120 }, async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraPlayers().merge(caller, data))
);

// Link a player to an Olympus account, or unlink it.
exports.palaestraLinkPlayerAccount = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraPlayers().link(caller, data))
);

// Invite a person by email to claim a player's record (PL7).
exports.palaestraInvitePlayer = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraPlayers().invite(caller, data))
);

let _palaestraLeagues;
function palaestraLeagues() {
  if (!_palaestraLeagues) {
    _palaestraLeagues = require('./palaestra/leagues').createLeagueService({
      db: getFirestore(),
      auth: getAuth(),
    });
  }
  return _palaestraLeagues;
}

// Make a league (app admins only): a name, settings over the defaults, admins.
exports.palaestraCreateLeague = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraLeagues().create(caller, data))
);

// Change a league's name, status, settings or admins (P-202).
exports.palaestraUpdateLeague = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraLeagues().update(caller, data))
);

// Add players to a league, or remove them (LG11); keeps its pairings in step.
exports.palaestraSetLeaguePlayers = onCall({ timeoutSeconds: 120 }, async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraLeagues().setPlayers(caller, data))
);

// Move a league on one cycle by hand (P-401; league admins and app admins).
exports.palaestraAdvanceCycle = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraLeagues().advance(caller, data))
);

let _palaestraRaces;
function palaestraRaces() {
  if (!_palaestraRaces) {
    _palaestraRaces = require('./palaestra/preview').createRacePreviewService({
      db: getFirestore(),
    });
  }
  return _palaestraRaces;
}

// The race two players would play, and its odds, without locking it (P-204):
// any palaestra user, under a league's settings they may read, or the defaults.
exports.palaestraPreviewRace = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraRaces().preview(caller, data))
);

let _palaestraMatches;
function palaestraMatches() {
  if (!_palaestraMatches) {
    _palaestraMatches = require('./palaestra/matches').createMatchService({ db: getFirestore() });
  }
  return _palaestraMatches;
}

// Start a match from a pairing, its race locked (P-205): one of its players,
// a league admin or an app admin.
exports.palaestraStartMatch = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraMatches().start(caller, data))
);

// Record a live match's final score, held to its race.
exports.palaestraRecordResult = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraMatches().record(caller, data))
);

// Score one rack of a live match, keyed by its number (P-302): one of its
// players, a league admin or an app admin.
exports.palaestraRecordGame = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraMatches().recordGame(caller, data))
);

// Take back a live match's last rack (P-302).
exports.palaestraUndoGame = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraMatches().undoGame(caller, data))
);

// Replace a match's racks (P-303): its players while live, the admins once final.
exports.palaestraEditGames = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraMatches().editGames(caller, data))
);

// Correct a final score (admins); the ratings refit through the trigger.
exports.palaestraEditMatch = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraMatches().edit(caller, data))
);

// Forfeit a pairing or its live match (P-402, CY4): a player for themselves, an
// admin for either or both. Forfeits count for the standings, never the ratings.
let _palaestraForfeits;
function palaestraForfeits() {
  if (!_palaestraForfeits) {
    _palaestraForfeits = require('./palaestra/forfeits').createForfeitService({
      db: getFirestore(),
    });
  }
  return _palaestraForfeits;
}

exports.palaestraForfeit = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraForfeits().forfeit(caller, data))
);

// The pairings owing the league's overdue-after past cycles, each with LG10's
// suggested choice (league admins and app admins).
exports.palaestraOverdueReport = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraForfeits().report(caller, data))
);

// Apply the maintenance sweep's rows: every past cycle owed settled by a forfeit
// per cycle or a waiver (CY2); a moved row is refused and the rest applied.
exports.palaestraApplySweep = onCall({ timeoutSeconds: 240 }, async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraForfeits().sweep(caller, data))
);

// Tournaments (P-502, §8): set up by a league's admins or app admins, every
// league player entered; Start draws the bracket from a kept seed and locks the
// field. A bracket match is started with palaestraStartMatch ({ tournamentId,
// nodeId }), and its result moves the bracket on.
let _palaestraTournaments;
function palaestraTournaments() {
  if (!_palaestraTournaments) {
    _palaestraTournaments = require('./palaestra/tournaments').createTournamentService({
      db: getFirestore(),
    });
  }
  return _palaestraTournaments;
}

exports.palaestraCreateTournament = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraTournaments().create(caller, data))
);

exports.palaestraSetEntrants = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraTournaments().setEntrants(caller, data))
);

exports.palaestraStartTournament = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraTournaments().start(caller, data))
);

// Forfeit one tournament match, or withdraw: players for themselves, admins
// for anyone (TO7; P-503).
exports.palaestraTournamentForfeit = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraTournaments().forfeit(caller, data))
);

// Delete a tournament in setup, or cancel a live one (D19; P-503).
exports.palaestraCancelTournament = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraTournaments().cancel(caller, data))
);

// Void a live or final match (admins); its pairing gives the count back.
exports.palaestraVoidMatch = onCall(async (request) =>
  palaestraAccess.serve(request, (caller, data) => palaestraMatches().void(caller, data))
);

let _palaestraRatings;
function palaestraRatings() {
  if (!_palaestraRatings) {
    _palaestraRatings = require('./palaestra/recompute').createRecomputeService({
      db: getFirestore(),
    });
  }
  return _palaestraRatings;
}

// Refit every rating when a match's result changes (P-203): a match made
// final, edited, voided or deleted. Writes that change nothing rated are skipped.
exports.palaestraOnMatchWrite = onDocumentWritten(
  { document: 'palaestra_matches/{matchId}', timeoutSeconds: 240 },
  async (event) => {
    const change = event.data;
    const before = change && change.before && change.before.exists ? change.before.data() : null;
    const after = change && change.after && change.after.exists ? change.after.data() : null;
    await palaestraRatings().onMatchWritten(before, after, event.params.matchId);
  }
);

// Refit every rating now (app admins), e.g. after a seed changes.
exports.palaestraRecompute = onCall({ timeoutSeconds: 240 }, async (request) =>
  palaestraAccess.serve(request, (caller) => palaestraRatings().recompute(caller))
);

/**
 * Validates the caller is signed in and holds the `loom` app claim. Returns
 * the caller's uid, or throws HttpsError.
 */
function requireLoomAuth(request) {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'You must be signed in to play The Loom.');
  }
  const tokenApps = request.auth.token.apps;
  if (!Array.isArray(tokenApps) || !tokenApps.includes('loom')) {
    throw new HttpsError('permission-denied', "You don't have access to The Loom.");
  }
  return request.auth.uid;
}

/**
 * loomPlayTurn — runs one turn of The Loom's turn pipeline (design doc §5,
 * §7). Callable by any signed-in user with the `loom` app claim who owns the
 * target save; the client only ever receives the narration/summary contract,
 * never raw state authority.
 *
 * Data: { worldId: string, saveId: string, actionText: string }
 *    or { worldId, saveId, action: { verb: 'move', target: locationId } } — a
 *       move made on the world map (L-331 / #393), which skips INTERPRET
 *    or { worldId, saveId, action: { verb: 'move', cell: { x, y } } } — a step
 *       on a battle map (L-351), likewise
 *    or { worldId, saveId, action: { verb: 'end-turn' } } — ends the turn,
 *       refilling movement and the action, with no model call (L-611 / #441)
 *    or { worldId, saveId, action: { verb: 'continue' } } — walks the plan
 *       kept from an earlier move (L-613 / #443)
 *    or { worldId, saveId, action: { verb: 'door', door, open } } — opens
 *       (open true) or closes a door beside the player (L-625 / #450)
 *    or { worldId, saveId, action: { verb: 'move', point: { x, y } } } — a walk
 *       to a point on the street of a town with ground (L-662 / #469); there,
 *       a move to a place walks to its door and goes in
 *    or { worldId, saveId, action: { verb: 'walk-there', point | target } } —
 *       walks, ending each turn, until it arrives (L-662)
 *    or { worldId, saveId, action: { verb: 'attack', target, attack?, subdue? } }
 *       — attacks someone on the battle map (L-822): with one of the
 *       character's attacks (by id; the first without), to knock out when
 *       subdue; no model reads it
 *    or { worldId, saveId, action: { verb: 'rest', rest: 'short' | 'long' } } — a
 *       short or long rest (L-827), by the system's rests
 *    or { worldId, saveId, action: { verb: 'dash' | 'dodge' | 'withdraw' | 'stand' } },
 *       { verb: 'ready', attack?, target? } or { verb: 'use', feature } — a
 *       fight's other actions (L-823); no model reads them but Use's
 *    or { worldId, saveId, action: { verb: 'object', object, act } } — an
 *       object's own action (open, search, unlock, or one of its own; L-926),
 *       rolled and priced by the rules, narrated; { verb: 'look', object }
 *       asks what's there, as for a square or a door
 *    or { worldId, saveId, action: { verb: 'item', act, item?, from?, to?, slot?,
 *       qty?, forGood? } } — what is done with items (L-774): take, put, search
 *       (someone down), drop, equip, unequip, stow or use (one up, L-777); no
 *       model reads it, and only a crime the law answers is narrated
 *    or { worldId, saveId, action: { verb: 'search' } } — searches the area
 *       for what is hidden (L-927): the noticing check rolled for everything
 *       in sight not yet found, at the standard AP price; no model reads it
 * A walk in town is worked out without the model too, and returns step:
 * { townPoint, ap, plan, lines } (plus `entered`, and `turns` for
 * walk-there).
 * A step on a battle map (a cell, or continue) is worked out without the
 * model and also returns step: { cell, ap, plan, lines }.
 * Returns: { narration: string, stateSummary: string, suggestedActions: string[] }
 */
// A `travel` action as the turn takes it (L-363), or null when malformed:
// `{ verb, go }` or `{ verb, to, offRoad }`, `to` a place id or a point on a
// region map (map units, never negative).
function travelOf(action) {
  if (action.go !== undefined) {
    return action.go === 'on' || action.go === 'stop' ? { verb: 'travel', go: action.go } : null;
  }
  const to = action.to;
  if (typeof to === 'string') {
    return /^[A-Za-z0-9_-]{1,80}$/.test(to) ? { verb: 'travel', to, offRoad: true } : null;
  }
  const p = to && typeof to === 'object' && to.point;
  const good =
    Boolean(p) &&
    typeof p === 'object' &&
    [p.x, p.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 100000) &&
    (to.mapId === undefined ||
      (typeof to.mapId === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(to.mapId)));
  if (!good) return null;
  return {
    verb: 'travel',
    to: { ...(to.mapId ? { mapId: to.mapId } : {}), point: { x: p.x, y: p.y } },
    offRoad: true,
  };
}

// A Look chosen from a map's menu (#672, L-742), its fields checked: on a
// battle map a square, a door, an object or someone; elsewhere a place, a
// route, or a spot of ground (in the street, `street`; else open country, in
// the map's own units). Null when it isn't one.
function lookOf(action) {
  const name = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v);
  const coord = (n, max) => Number.isFinite(n) && n >= 0 && n <= max;
  if (action.place !== undefined)
    return name(action.place) ? { verb: 'look', place: action.place } : null;
  if (action.person !== undefined) {
    return name(action.person) ? { verb: 'look', person: action.person } : null;
  }
  if (action.route !== undefined) {
    const r = action.route;
    return r && typeof r === 'object' && name(r.from) && name(r.to)
      ? { verb: 'look', route: { from: r.from, to: r.to } }
      : null;
  }
  if (action.point !== undefined) {
    const p = action.point;
    const street = action.street === true;
    const max = street ? 1000 : 1e6;
    return p && typeof p === 'object' && coord(p.x, max) && coord(p.y, max)
      ? { verb: 'look', point: { x: p.x, y: p.y }, ...(street ? { street: true } : {}) }
      : null;
  }
  if (action.door !== undefined) {
    return typeof action.door === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(action.door)
      ? { verb: 'look', door: action.door }
      : null;
  }
  if (action.object !== undefined) {
    return typeof action.object === 'string' && /^[A-Za-z0-9_-]{1,60}$/.test(action.object)
      ? { verb: 'look', object: action.object }
      : null;
  }
  const c = action.cell;
  return c &&
    typeof c === 'object' &&
    [c.x, c.y].every((n) => Number.isInteger(n) && n >= 0 && n < maps.MAX_SIDE)
    ? { verb: 'look', cell: { x: c.x, y: c.y } }
    : null;
}

exports.loomPlayTurn = onCall(async (request) => {
  const uid = requireLoomAuth(request);

  const { worldId, saveId, actionText, action } = request.data || {};

  if (typeof worldId !== 'string' || worldId.trim().length === 0) {
    throw new HttpsError('invalid-argument', 'worldId is required.');
  }
  if (typeof saveId !== 'string' || saveId.trim().length === 0) {
    throw new HttpsError('invalid-argument', 'saveId is required.');
  }
  if (action !== undefined && action !== null) {
    if (actionText !== undefined) {
      throw new HttpsError('invalid-argument', 'Send actionText or action, not both.');
    }
    const isCell = (cell) =>
      Boolean(cell) &&
      typeof cell === 'object' &&
      [cell.x, cell.y].every((n) => Number.isInteger(n) && n >= 0 && n < maps.MAX_SIDE);
    const hasTarget = typeof action.target === 'string';
    // A point in a town's 0–1000 square (L-662).
    const isPoint = (point) =>
      Boolean(point) &&
      typeof point === 'object' &&
      [point.x, point.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1000);
    const hasPoint = action.point !== undefined;
    const bare =
      typeof action === 'object' &&
      (action.verb === 'end-turn' ||
        action.verb === 'continue' ||
        action.verb === 'confirm' ||
        // Search the area for what is hidden (L-927), chosen on your own square.
        action.verb === 'search');
    // One of the GM's suggestions, chosen (#673): its text, and its verb and
    // target when it named them.
    const suggestion =
      typeof action === 'object' &&
      action.verb === 'suggested' &&
      typeof action.text === 'string' &&
      action.text.trim().length > 0 &&
      action.text.length <= 200 &&
      (action.act === undefined ||
        (Boolean(action.act) &&
          typeof action.act === 'object' &&
          typeof action.act.verb === 'string' &&
          /^[a-z][a-z_-]{1,20}$/.test(action.act.verb) &&
          (action.act.target === undefined ||
            (typeof action.act.target === 'string' &&
              /^[A-Za-z0-9_:-]{1,80}$/.test(action.act.target)))));
    const door =
      typeof action === 'object' &&
      action.verb === 'door' &&
      typeof action.door === 'string' &&
      /^[a-z0-9][a-z0-9-]{0,39}$/.test(action.door) &&
      typeof action.open === 'boolean';
    const goodTarget = hasTarget && /^[A-Za-z0-9_-]{1,80}$/.test(action.target);
    const moving =
      typeof action === 'object' &&
      (action.verb === 'move' || action.verb === 'walk-there') &&
      (hasPoint
        ? isPoint(action.point)
        : hasTarget
          ? goodTarget
          : action.verb === 'move' && isCell(action.cell));
    // An attack chosen on the map (L-822).
    const attacking =
      typeof action === 'object' &&
      action.verb === 'attack' &&
      goodTarget &&
      (action.attack === undefined ||
        (typeof action.attack === 'string' &&
          /^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(action.attack))) &&
      (action.subdue === undefined || typeof action.subdue === 'boolean');
    // A short or long rest (L-827).
    const resting =
      typeof action === 'object' &&
      action.verb === 'rest' &&
      ['short', 'long'].includes(action.rest);
    // Dash, Dodge, Withdraw, Ready and Use (L-823).
    const id = (v) => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(v);
    const tactic =
      typeof action === 'object' &&
      (['dash', 'dodge', 'withdraw', 'stand'].includes(action.verb) ||
        (action.verb === 'ready' &&
          (action.attack === undefined || id(action.attack)) &&
          (action.target === undefined || goodTarget)) ||
        (action.verb === 'use' && id(action.feature)));
    // An object's action chosen from its menu (L-926): open, search, unlock
    // or one of its own.
    const objectId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,60}$/.test(v);
    const objecting =
      typeof action === 'object' &&
      action.verb === 'object' &&
      objectId(action.object) &&
      typeof action.act === 'string' &&
      /^[a-z][a-z0-9-]{0,23}$/.test(action.act);
    // A custom action chosen from a character's, a place's or a feature's menu
    // (L-743): the thing ("feature:<id>" on this map, else an id) and its action.
    const custom =
      typeof action === 'object' &&
      action.verb === 'custom' &&
      typeof action.target === 'string' &&
      /^(feature:)?[A-Za-z0-9_-]{1,80}$/.test(action.target) &&
      typeof action.actionId === 'string' &&
      /^[a-z0-9][a-z0-9-]{0,39}$/.test(action.actionId);
    // Something done with items (L-774): picked up, worn, stowed, searched for.
    const handling = typeof action === 'object' && itemActions.read(action);
    // A deal from the trade window (L-783), or haggling there (L-784).
    // A service they do for money (L-785).
    const trading = typeof action === 'object' && (readTrade(action) || readService(action));
    // "What's here?" on a battle map (#672), and Look at anything (L-742).
    const looking = typeof action === 'object' && action.verb === 'look' && lookOf(action);
    // Enter (L-742): onto a place's map from where the save stands.
    const entering =
      typeof action === 'object' &&
      action.verb === 'enter' &&
      typeof action.place === 'string' &&
      /^[A-Za-z0-9_-]{1,80}$/.test(action.place);
    // Taking a level offered at a long rest (L-843): the choices are checked
    // by the advancement module.
    const levelling =
      typeof action === 'object' &&
      action.verb === 'levelUp' &&
      action.choices !== null &&
      typeof action.choices === 'object' &&
      !Array.isArray(action.choices) &&
      JSON.stringify(action.choices).length <= 2000;
    // The player's token chosen in play (L-933): a portrait, a crop, or none.
    const isCrop = (crop) =>
      Boolean(crop) &&
      typeof crop === 'object' &&
      ['x', 'y', 'zoom'].every((k) => crop[k] === undefined || Number.isFinite(crop[k]));
    const choosingToken =
      typeof action === 'object' &&
      action.verb === 'token' &&
      (action.token === null ||
        (Boolean(action.token) &&
          typeof action.token === 'object' &&
          (action.token.image === undefined ||
            (typeof action.token.image === 'string' &&
              /^img_[0-9a-f]{16}$/.test(action.token.image))) &&
          (action.token.crop === undefined || isCrop(action.token.crop))));
    // Across country (L-363): setting out for a place or a point on the
    // region map, going on with the journey, or stopping.
    const travelling = typeof action === 'object' && action.verb === 'travel' && travelOf(action);
    if (
      !travelling &&
      !choosingToken &&
      !bare &&
      !door &&
      !objecting &&
      !handling &&
      !trading &&
      !custom &&
      !moving &&
      !attacking &&
      !resting &&
      !tactic &&
      !looking &&
      !entering &&
      !suggestion &&
      !levelling
    ) {
      throw new HttpsError(
        'invalid-argument',
        'action must be { verb: "move", target: <place id> }, { verb: "move", cell: { x, y } }, ' +
          '{ verb: "move", point: { x, y } }, { verb: "walk-there", point | target }, ' +
          '{ verb: "continue" }, { verb: "door", door: <door id>, open: true | false }, ' +
          '{ verb: "attack", target: <character id>, attack?, subdue? }, ' +
          '{ verb: "rest", rest: "short" | "long" }, { verb: "dash" | "dodge" | "withdraw" | "stand" }, ' +
          '{ verb: "ready", attack?, target? }, { verb: "use", feature: <feature id> }, ' +
          '{ verb: "object", object: <object id>, act: <action id> }, ' +
          '{ verb: "item", act: "take" | "put" | "search" | "drop" | "equip" | "unequip" | "stow" | "use", ' +
          'item?, from?, to?, slot?, qty?, forGood? }, ' +
          '{ verb: "trade", with: <character id>, buy: [{ item, qty }], sell: [{ entry, qty }], ' +
          'total, pay? }, { verb: "haggle", with: <character id> }, ' +
          '{ verb: "service", with: <character id>, id, price, pay? }, ' +
          '{ verb: "custom", target: <id> | "feature:<id>", actionId: <action id> }, ' +
          '{ verb: "look", cell: { x, y } | door: <door id> | object: <object id> | ' +
          'person: <character id> | place: <place id> | route: { from, to } | ' +
          'point: { x, y }, street? }, { verb: "enter", place: <place id> }, ' +
          '{ verb: "suggested", text, act?: { verb, target? } }, { verb: "confirm" }, ' +
          '{ verb: "levelUp", choices: { attributes?, skills?, traits?, attacks? } }, ' +
          '{ verb: "token", token: { image?, crop? } | null }, ' +
          '{ verb: "travel", to: <place id> | { mapId?, point: { x, y } }, offRoad: true }, ' +
          '{ verb: "travel", go: "on" | "stop" } or { verb: "end-turn" }.'
      );
    }
  } else {
    if (typeof actionText !== 'string' || actionText.trim().length === 0) {
      throw new HttpsError('invalid-argument', 'actionText is required.');
    }
    if (actionText.length > 2000) {
      throw new HttpsError('invalid-argument', 'actionText must be 2000 characters or fewer.');
    }
  }

  try {
    return await runTurnPipeline({
      db: getFirestore(),
      uid,
      worldId: worldId.trim(),
      saveId: saveId.trim(),
      ...(action
        ? {
            action:
              action.verb === 'travel'
                ? travelOf(action)
                : action.verb === 'token'
                  ? {
                      verb: 'token',
                      token: action.token && {
                        ...(action.token.image ? { image: action.token.image } : {}),
                        ...(action.token.crop
                          ? {
                              crop: Object.fromEntries(
                                ['x', 'y', 'zoom']
                                  .filter((k) => action.token.crop[k] !== undefined)
                                  .map((k) => [k, action.token.crop[k]])
                              ),
                            }
                          : {}),
                      },
                    }
                  : action.verb === 'levelUp'
                    ? { verb: 'levelUp', choices: action.choices }
                    : action.verb === 'suggested'
                      ? {
                          verb: 'suggested',
                          text: action.text.trim(),
                          ...(action.act
                            ? {
                                act: {
                                  verb: action.act.verb,
                                  ...(action.act.target ? { target: action.act.target } : {}),
                                },
                              }
                            : {}),
                        }
                      : action.verb === 'look'
                        ? lookOf(action)
                        : action.verb === 'enter'
                          ? { verb: 'enter', place: action.place }
                          : action.verb === 'custom'
                            ? { verb: 'custom', target: action.target, actionId: action.actionId }
                            : action.verb === 'object'
                              ? { verb: 'object', object: action.object, act: action.act }
                              : action.verb === 'door'
                                ? { verb: 'door', door: action.door, open: action.open }
                                : action.verb === 'rest'
                                  ? { verb: 'rest', rest: action.rest }
                                  : ['dash', 'dodge', 'withdraw', 'stand', 'ready', 'use'].includes(
                                        action.verb
                                      )
                                    ? {
                                        verb: action.verb,
                                        ...(action.attack ? { attack: action.attack } : {}),
                                        ...(action.target ? { target: action.target } : {}),
                                        ...(action.feature ? { feature: action.feature } : {}),
                                      }
                                    : action.verb === 'attack'
                                      ? {
                                          verb: 'attack',
                                          target: action.target,
                                          ...(action.attack ? { attack: action.attack } : {}),
                                          ...(action.subdue ? { subdue: true } : {}),
                                        }
                                      : action.verb === 'end-turn' ||
                                          action.verb === 'continue' ||
                                          action.verb === 'confirm' ||
                                          action.verb === 'search'
                                        ? { verb: action.verb }
                                        : ['item', 'trade', 'haggle', 'service'].includes(
                                              action.verb
                                            )
                                          ? itemActions.read(action) ||
                                            readTrade(action) ||
                                            readService(action)
                                          : action.point !== undefined
                                            ? {
                                                verb: action.verb,
                                                point: { x: action.point.x, y: action.point.y },
                                              }
                                            : typeof action.target === 'string'
                                              ? { verb: action.verb, target: action.target }
                                              : {
                                                  verb: 'move',
                                                  cell: { x: action.cell.x, y: action.cell.y },
                                                },
          }
        : { actionText: actionText.trim() }),
    });
  } catch (err) {
    if (err instanceof LoomTurnError) {
      throw new HttpsError(err.code, err.message);
    }
    console.error('loomPlayTurn error:', err);
    throw new HttpsError('internal', 'Failed to process turn.');
  }
});

/**
 * loomGetMap — what a save may see of its world's map (Layered Worlds §7;
 * L-331 / #393): its discovered places with positions, the links between
 * them, which are open to players, where it stands, and the map image. The
 * world's entity subcollections stay unreadable to Loom clients; this is the
 * only way the map reaches them, and it never includes undiscovered places.
 *
 * In a settlement with a town layout it also returns that town, for the town
 * view (L-345 / #399): its places, links, ways in and out, and routes out. On
 * a battle map it returns what the save has seen of that map, with the fog,
 * for the grid view (L-354 / #403; L-633 / #456): nothing unseen is sent.
 * Always, the save's turn: movement left, the action, the turn number
 * (L-611 / #441).
 *
 * Data: { worldId: string, saveId: string }
 * Returns: { worldId, name, here, places[], links[], town, battleMap, turn, time, rules,
 *            character, met, map }
 */
exports.loomGetMap = onCall(async (request) => {
  const uid = requireLoomAuth(request);
  const { worldId, saveId, peek } = request.data || {};
  if (typeof worldId !== 'string' || worldId.trim().length === 0) {
    throw new HttpsError('invalid-argument', 'worldId is required.');
  }
  if (typeof saveId !== 'string' || saveId.trim().length === 0) {
    throw new HttpsError('invalid-argument', 'saveId is required.');
  }
  if (peek !== undefined && peek !== null && (typeof peek !== 'string' || !peek)) {
    throw new HttpsError('invalid-argument', 'peek must be a map id.');
  }

  const db = getFirestore();
  const snap = await db.collection('loom_saves').doc(saveId.trim()).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Save not found.');
  const stored = snap.data();
  if (stored.ownerUid !== uid) throw new HttpsError('permission-denied', 'This is not your save.');
  if (stored.worldId !== worldId.trim()) {
    throw new HttpsError('failed-precondition', 'worldId does not match this save.');
  }
  const loaded = await loomCanon.loadWorld(worldId.trim(), { db });
  if (!loaded) {
    // A world taken back to draft (L-957) keeps its saves, which wait for it.
    if (await loomCanon.isReworked(worldId.trim(), { db })) {
      throw new HttpsError('failed-precondition', loomCanon.REWORKED_MESSAGE);
    }
    throw new HttpsError('not-found', 'Unknown world.');
  }
  // Their things as the next turn will have them (L-772): starting gear set
  // since the game began counts from the first look (L-777).
  const things = stored.ended ? null : carried.settle(loaded, stored);
  const held = things ? { ...stored, character: { ...stored.character, ...things } } : stored;
  // The world from where the save stands (L-903): the map it is on.
  const play = frames.playWorld(loaded);
  const framed = frames.frameOf(play, held);
  const at = framed.at || frames.atOf(framed.view, framed.save);
  // A peek at a region map above (L-904; map levels UI1): that map, from the
  // place on it the save's path goes through.
  if (peek && peek !== framed.view.frame.mapId) {
    const peeked = frames.peekAt(play, at, peek);
    if (!peeked) throw new HttpsError('invalid-argument', 'That map is not on your trail.');
    const there = { ...framed.save, ...peeked.fields };
    const world = combat.figures.withFigures(peeked.view, there);
    return {
      ...mapView(world, sheets.withAp(there, checks.systemOf(world), world), null, null),
      mapId: peek,
      peek: true,
      // Only the map the save is on offers travel across country (L-367).
      wilds: null,
      journey: null,
      trail: frames.trailOf(play, at),
    };
  }
  // The world as this save sees it (L-824): its map's figures, and everyone
  // where the save has them.
  const canonWorld = combat.figures.withFigures(framed.view, framed.save);
  // The character's pool of action points, worked out for the world's system (L-811; L-832).
  const save = sheets.withAp(framed.save, checks.systemOf(canonWorld), canonWorld);
  // On a battle map, only what the save has seen of it is sent (L-633).
  const record = save.mapId ? await seenRef(snap.ref, save.mapId).get() : null;
  // In a town, what the save has seen of it, for its fog (L-672).
  const townRecord = save.location ? await seenTownRef(snap.ref, save.location).get() : null;
  const view = mapView(
    canonWorld,
    save,
    record && record.exists ? record.data() : null,
    townRecord && townRecord.exists ? townRecord.data() : null
  );
  // The map it stands on, and the trail (L-903; map levels UI1): each map
  // above it, the one it is on last.
  return {
    ...view,
    mapId: canonWorld.frame.mapId,
    trail: frames.trailOf(canonWorld, at),
  };
});

/**
 * loomWorldRatings — each published world's band, for the Loom's world list
 * (planning/the-loom-grading.md §4.4, E4; L-694 / #555).
 *
 * Players see the band's name only (playable, rich, vivid or legendary):
 * never the score, a checklist or criteria. Worlds that aren't published, or
 * don't exist, are left out. Grades are computed here, never stored, as
 * everywhere else.
 *
 * Data: { worldIds: string[] } (up to 20)
 * Returns: { ratings: { [worldId]: band } }
 */
const MAX_RATED_WORLDS = 20;
const RATED_WORLD_ID = /^[a-z0-9-]{1,64}$/;
exports.loomWorldRatings = onCall(async (request) => {
  requireLoomAuth(request);
  const { worldIds } = request.data || {};
  if (
    !Array.isArray(worldIds) ||
    worldIds.length > MAX_RATED_WORLDS ||
    !worldIds.every((id) => typeof id === 'string' && RATED_WORLD_ID.test(id))
  ) {
    throw new HttpsError(
      'invalid-argument',
      `worldIds must be up to ${MAX_RATED_WORLDS} world ids.`
    );
  }
  const db = getFirestore();
  const ratings = {};
  for (const id of new Set(worldIds)) {
    // Published worlds only (loadWorld's default for play).
    const world = await loomCanon.loadWorld(id, { db });
    const summary = world && gradeWorld(world);
    if (summary && summary.graded) ratings[id] = summary.band;
  }
  return { ratings };
});

// Rolled scores waiting to be used to make a character (L-812): server only.
const CREATION_ROLLS = 'loom_creation_rolls';

/**
 * loomCreateSave — creates a new save for the caller in a given world,
 * initializing the character from that world's canon defaults (starting
 * location, starting abilities). Callable by any signed-in user with the
 * `loom` app claim.
 *
 * The character is made by the world's system's method (L-812): `creation`
 * is the player's choices, `{ attributes, skills, traits, rollId? }`, checked
 * by ./loom-canon/creation.js and refused with each reason (rolled scores
 * must be those loomRollCharacter rolled, `rollId`). A world with a premade
 * character (`rules.startingSheet`, set over MCP) uses it; with neither, the
 * system's defaults (L-811).
 *
 * Their token (L-933; planning/tokens.md §4.3) is `token: { image, crop? }`,
 * one of the world's player portraits (`world.tokens.player`) by its image
 * id; an upload of their own is sent once the save exists (loomUploadToken).
 *
 * Data: { worldId: string, name: string, characterName: string, creation?: object,
 *         token?: { image, crop? } }
 * Returns: { saveId: string }
 */
exports.loomCreateSave = onCall(async (request) => {
  const uid = requireLoomAuth(request);

  const {
    worldId,
    name,
    characterName,
    creation: choices,
    token: chosenToken,
  } = request.data || {};

  if (typeof worldId !== 'string' || worldId.trim().length === 0) {
    throw new HttpsError('invalid-argument', 'worldId is required.');
  }
  if (typeof name !== 'string' || name.trim().length === 0) {
    throw new HttpsError('invalid-argument', 'name is required.');
  }
  if (name.length > 200) {
    throw new HttpsError('invalid-argument', 'name must be 200 characters or fewer.');
  }
  if (typeof characterName !== 'string' || characterName.trim().length === 0) {
    throw new HttpsError('invalid-argument', 'characterName is required.');
  }
  if (characterName.length > 200) {
    throw new HttpsError('invalid-argument', 'characterName must be 200 characters or fewer.');
  }

  const db = getFirestore();
  // Static or Firestore-backed; drafts aren't playable until published.
  const loaded = await loomCanon.loadWorld(worldId.trim(), { db });
  if (!loaded) {
    throw new HttpsError('not-found', 'Unknown world.');
  }
  // The start is a place on any region map (L-903): the world is seen from
  // that map (../loom-canon/frames.js).
  const canonWorld = startFrame(loaded);
  // New games begin at the starting location, so it must be open to players
  // (Layered Worlds gate, L-322 / #391).
  const start = canonWorld.rules && canonWorld.locations[canonWorld.rules.startingLocationId];
  if (!start || start.retired || !isPlayable(canonWorld, start)) {
    throw new HttpsError('failed-precondition', "This world isn't ready to play yet.");
  }

  const saveRef = db.collection('loom_saves').doc();

  // The character's sheet (L-811, L-812): premade, made, or the defaults.
  const system = checks.systemOf(canonWorld);
  const startingTraits = (canonWorld.rules && canonWorld.rules.startingAbilities) || [];
  const premade = canonWorld.rules && canonWorld.rules.startingSheet;
  let sheet = sheets.defaultSheet(system, { traits: startingTraits });
  let rollRef = null;
  if (premade) {
    sheet = sheets.withPool(system, premade);
  } else if (choices !== undefined && choices !== null) {
    if (typeof choices !== 'object' || Array.isArray(choices)) {
      throw new HttpsError('invalid-argument', 'creation must be an object.');
    }
    let rolled = null;
    if ((system.creation || {}).method === 'rolling') {
      if (typeof choices.rollId !== 'string' || !choices.rollId) {
        throw new HttpsError('invalid-argument', 'Roll the scores first.');
      }
      rollRef = db.collection(CREATION_ROLLS).doc(choices.rollId);
      const roll = await rollRef.get();
      if (!roll.exists || roll.data().uid !== uid || roll.data().worldId !== worldId.trim()) {
        throw new HttpsError('failed-precondition', 'Those rolls are not yours; roll again.');
      }
      rolled = roll.data().values;
    }
    const built = creation.buildSheet(system, choices, { rolled, startingTraits });
    if (built.errors.length) throw new HttpsError('invalid-argument', built.errors.join(' '));
    sheet = built.sheet;
  }

  // Their token (L-933): one of the world's player portraits, with its crop.
  // An upload is sent once the save exists (loomUploadToken).
  let token = null;
  if (chosenToken !== undefined && chosenToken !== null) {
    const picked = tokens.pickToken(canonWorld, chosenToken, null);
    if (picked.error) throw new HttpsError('invalid-argument', picked.error);
    token = picked.token;
  }

  const startPlace = arrivalPlace(canonWorld, start.id, null);
  const save = makeSave({
    ownerUid: uid,
    worldId: worldId.trim(),
    name: name.trim(),
    character: {
      name: characterName.trim(),
      sheet,
      ...(token ? { token } : {}),
      // Their world's starting gear (L-772), worn where it says, and money (L-761).
      ...carried.settle(canonWorld, { character: { sheet } }),
    },
    location: canonWorld.rules && canonWorld.rules.startingLocationId,
    // A start with a town layout (L-342) begins at its first open entrance,
    // and on its battle map if it has one (L-351).
    placeId: startPlace ? startPlace.id : null,
    ...Object.fromEntries(
      maps.arrivalMutations(canonWorld, startPlace || start, {}).map((m) => [m.path, m.value])
    ),
    // The world map shows what a save has discovered (L-331): at first, the
    // start and the places it connects to.
    discovered: withNeighbours(canonWorld, start.id),
    // Where it has been, and the ways in and out it knows there (L-381):
    // the start, and the way in it begins at.
    visited: [start.id],
    waysKnown: { [start.id]: startPlace ? [startPlace.id] : [] },
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  // Where it stands in the levels model (L-903).
  const at = frames.atOf(canonWorld, save);
  if (at) save.at = at;

  // A start on a battle map sees what's in sight from its entry (L-632).
  const seen = firstLook(saveRef, canonWorld, save);

  try {
    const batch = db.batch();
    batch.set(saveRef, save);
    if (seen) batch.set(seen.ref, seen.value);
    if (rollRef) batch.delete(rollRef); // rolls are used once
    await batch.commit();
  } catch (err) {
    console.error('loomCreateSave error:', err);
    throw new HttpsError('internal', 'Failed to create save.');
  }

  return { saveId: saveRef.id };
});

// The world seen from the region map its start is on (L-903): the top map's
// frame when the start isn't a place of the model.
function startFrame(loaded) {
  const play = frames.playWorld(loaded);
  const startId = play.rules && play.rules.startingLocationId;
  const path = startId ? levels.pathTo(play, startId) : null;
  const last = path && path[path.length - 1];
  if (last && (levels.mapOf(play, last.mapId) || {}).kind === 'region') {
    return frames.viewFor(play, last.mapId, path.slice(0, -1));
  }
  return frames.viewFor(play, play.topMapId, []);
}

// A published world a player may start a game in, or a refusal.
async function playableWorld(worldId) {
  if (typeof worldId !== 'string' || worldId.trim().length === 0) {
    throw new HttpsError('invalid-argument', 'worldId is required.');
  }
  const canonWorld = await loomCanon.loadWorld(worldId.trim(), { db: getFirestore() });
  if (!canonWorld) throw new HttpsError('not-found', 'Unknown world.');
  return canonWorld;
}

/**
 * loomCreationRules — how a new character is made in a world (L-812;
 * game systems CS5), for the new-game form: the system's name and words,
 * its method and settings, each attribute with the modifier every score
 * gives, the skills and traits to choose from and how many; `premade` when
 * the world gives every new game its own character, so there's nothing to
 * choose.
 *
 * `portraits` are the pictures it offers players for their own token
 * (L-933): each `{ id, link, crop }`, its image's id to pick it by.
 *
 * Data: { worldId: string }
 * Returns: { system: { id, name, words }, creation, premade, portraits }
 */
exports.loomCreationRules = onCall(async (request) => {
  requireLoomAuth(request);
  const canonWorld = await playableWorld((request.data || {}).worldId);
  const system = checks.systemOf(canonWorld);
  return {
    system: { id: system.id, name: system.name, words: system.words || {} },
    creation: creation.creationView(system),
    premade: Boolean(canonWorld.rules && canonWorld.rules.startingSheet),
    portraits: tokens.playerPortraits(canonWorld).map((t) => ({
      id: t.imageId,
      link: t.link,
      crop: tokens.cropOf(t),
    })),
  };
});

/**
 * loomRollCharacter — rolls a new character's scores with the server's dice
 * (L-812), for a world whose system makes characters by rolling: one score
 * per attribute, each with its dice for a roll card. They are kept for
 * loomCreateSave, which takes them by `rollId` once; rolling again starts a
 * new set.
 *
 * Data: { worldId: string }
 * Returns: { rollId, rolls: [{ total, line, dice }] }
 */
exports.loomRollCharacter = onCall(async (request) => {
  const uid = requireLoomAuth(request);
  const { worldId } = request.data || {};
  const canonWorld = await playableWorld(worldId);
  const system = checks.systemOf(canonWorld);
  if ((system.creation || {}).method !== 'rolling') {
    throw new HttpsError('failed-precondition', "This world's characters aren't rolled.");
  }
  const rolls = creation.rollAttributes(system, rollDie);
  const ref = getFirestore().collection(CREATION_ROLLS).doc();
  await ref.set({
    uid,
    worldId: worldId.trim(),
    values: rolls.map((r) => r.total),
    rolls,
    createdAt: FieldValue.serverTimestamp(),
  });
  return { rollId: ref.id, rolls };
});

/**
 * loomUploadToken — a player's own picture for their character's token
 * (L-933; planning/tokens.md §4.3, TK2), for one of their saves: a PNG, JPEG
 * or WebP of at most 5 MB, base64-encoded, and where to crop it. It is
 * squared at the crop, resized to 512 px, stripped of metadata and stored as
 * WebP at loom_tokens/{uid}/{saveId}.webp, which only its owner can read; the
 * save's `character.token` names it. See ./loom-token-upload.js.
 *
 * Data: { saveId: string, image: string (base64), crop?: { x, y, zoom } }
 * Returns: { token: { file, version, crop } }
 */
exports.loomUploadToken = onCall({ memory: '1GiB' }, async (request) => {
  const uid = requireLoomAuth(request);
  const { saveId, image, crop } = request.data || {};
  const upload = require('./loom-token-upload');
  const { getStorage } = require('firebase-admin/storage');
  try {
    return await upload.uploadToken({
      db: getFirestore(),
      bucket: getStorage().bucket(),
      uid,
      saveId: typeof saveId === 'string' ? saveId.trim() : saveId,
      image,
      crop,
    });
  } catch (err) {
    if (err instanceof upload.UploadError) throw new HttpsError(err.code, err.message);
    console.error('loomUploadToken error:', err);
    throw new HttpsError('internal', 'Failed to store the picture.');
  }
});

/**
 * loomDeleteSave — deletes one of the caller's own saves, including its
 * loom_turns event log and what it has seen on each map (`seen`; L-632)
 * (Firestore does not cascade-delete subcollections), and its uploaded token
 * picture (L-933).
 * Callable by any signed-in user with the `loom` app claim who owns the save.
 *
 * Data: { saveId: string }
 * Returns: { success: true }
 */
exports.loomDeleteSave = onCall(async (request) => {
  const uid = requireLoomAuth(request);

  const { saveId } = request.data || {};
  if (typeof saveId !== 'string' || saveId.trim().length === 0) {
    throw new HttpsError('invalid-argument', 'saveId is required.');
  }

  const db = getFirestore();
  const saveRef = db.collection('loom_saves').doc(saveId.trim());
  const saveSnap = await saveRef.get();

  if (!saveSnap.exists) {
    throw new HttpsError('not-found', 'Save not found.');
  }
  if (saveSnap.data().ownerUid !== uid) {
    throw new HttpsError('permission-denied', 'This is not your save.');
  }

  try {
    const [turnsSnap, seenSnap] = await Promise.all([
      saveRef.collection('loom_turns').get(),
      saveRef.collection('seen').get(),
    ]);
    const batch = db.batch();
    turnsSnap.docs.forEach((doc) => batch.delete(doc.ref));
    seenSnap.docs.forEach((doc) => batch.delete(doc.ref));
    batch.delete(saveRef);
    await batch.commit();
  } catch (err) {
    console.error('loomDeleteSave error:', err);
    throw new HttpsError('internal', 'Failed to delete save.');
  }
  // Its own token picture, if it had one (L-933).
  const character = saveSnap.data().character || {};
  if (tokens.isUpload(character.token)) {
    try {
      const { getStorage } = require('firebase-admin/storage');
      await require('./loom-token-upload').deleteUpload(getStorage().bucket(), uid, saveRef.id);
    } catch (err) {
      console.error('loomDeleteSave: could not delete its token:', err);
    }
  }

  return { success: true };
});
