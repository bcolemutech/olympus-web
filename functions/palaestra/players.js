'use strict';

const { FieldValue } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');
const config = require('./config');
const { addAudit, plain } = require('./audit');
const { canManage } = require('./access');

/**
 * The Palaestra's players (planning/the-palaestra-design.md §3, §4.2, §9, §10,
 * §11; PL1, PL7, RA6, RA10; P-201 / #958): create, edit, merge, link to an
 * Olympus account and invite by email. Every write is a callable's, made
 * through the Admin SDK with an audit entry (./audit.js) written with it.
 *
 *   const players = createPlayerService({ db, auth, sendSetupEmail });
 *     auth: firebase-admin's Auth; sendSetupEmail(email): Firebase's
 *     password-setup email, as `inviteUser` sends it (throws if it can't)
 *
 * Each method takes the caller (`{ uid, appAdmin }`, ./access.js) and the
 * callable's data, and returns `{ success, message, data }`. An app admin may
 * do everything; a league admin may edit, link and invite the players in
 * their leagues and merge two whose leagues they all run, but not add a
 * player who is in no league yet.
 */

const PLAYERS = 'palaestra_players';
const LEAGUES = 'palaestra_leagues';
const MATCHES = 'palaestra_matches';
const TOURNAMENTS = 'palaestra_tournaments';

const MAX_CREATED = 100; // players a call may add (two writes each, under a batch)
const NAME_MAX = 60;
const NICKNAME_MAX = 40;
const CHUNK = 400; // writes to a batch, well under Firestore's 500
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// A league's pairing, unordered, is kept under the two ids in this order (§10).
const pairingId = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);

const bad = (message) => new HttpsError('invalid-argument', message);

// ── Checking what a caller sends ────────────────────────
function cleanName(value) {
  if (typeof value !== 'string') throw bad('A player needs a name.');
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name) throw bad('A player needs a name.');
  if (name.length > NAME_MAX) throw bad(`A name is at most ${NAME_MAX} characters.`);
  return name;
}

// undefined: not given; null or empty: none.
function cleanNickname(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') throw bad('A nickname is text.');
  const nickname = value.trim().replace(/\s+/g, ' ');
  if (nickname.length > NICKNAME_MAX) {
    throw bad(`A nickname is at most ${NICKNAME_MAX} characters.`);
  }
  return nickname || null;
}

function cleanSeed(value) {
  if (!Number.isInteger(value) || value < config.SEED_MIN || value > config.SEED_MAX) {
    throw bad(`A seed rating is a whole number from ${config.SEED_MIN} to ${config.SEED_MAX}.`);
  }
  return value;
}

function cleanId(value, what) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw bad(`${what} is required.`);
  }
  return value;
}

// ── A player's rating, as shown (§4.2) ──────────────────
// The seed fades out over a player's first games: the shown rating blends it
// with the fit (the seed itself, while there is no history), and a player is
// provisional until PROVISIONAL_GAMES.
function ratingFields(seed, fit, games) {
  const w = Math.max(0, 1 - games / config.PROVISIONAL_GAMES);
  const displayRating = w * seed + (1 - w) * (typeof fit === 'number' ? fit : seed);
  return {
    displayRating,
    tier: config.tierFor(displayRating).tier,
    provisional: games < config.PROVISIONAL_GAMES,
  };
}

const EMPTY_STATS = { matches: 0, matchesWon: 0, breakAndRuns: 0, breakIns: 0, moneyScratches: 0 };

// What the log and the callables say of a player.
const summary = (p) => ({
  name: p.name,
  nickname: p.nickname === undefined ? null : p.nickname,
  uid: p.uid === undefined ? null : p.uid,
  seedRating: p.seedRating,
  games: p.games || 0,
  leagueIds: p.leagueIds || [],
});

const view = (id, data) => ({ id, ...plain(data) });

// ── Swapping one id for another in a document ───────────
// Only plain objects and arrays are walked; a timestamp or a reference is a leaf.
function swapId(value, from, to) {
  if (value === from) return to;
  if (Array.isArray(value)) return value.map((v) => swapId(v, from, to));
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out = {};
    for (const key of Object.keys(value))
      out[key === from ? to : key] = swapId(value[key], from, to);
    return out;
  }
  return value;
}

// The top-level fields of a document that change when `from` becomes `to`.
function swapFields(data, from, to) {
  const changed = {};
  for (const key of Object.keys(data)) {
    const next = swapId(data[key], from, to);
    if (JSON.stringify(next) !== JSON.stringify(data[key])) changed[key] = next;
  }
  return changed;
}

const millisOf = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : t || 0);
const ADDITIVE_STANDINGS = [
  'points',
  'mw',
  'ml',
  'gw',
  'gl',
  'hillLosses',
  'forfeitsFor',
  'forfeitsAgainst',
];

// Writes, committed in batches of CHUNK. `group` keeps a few writes that must
// land together in one batch where it can.
function writeQueue(db) {
  const chunks = [[]];
  return {
    group(ops) {
      let last = chunks[chunks.length - 1];
      if (last.length && last.length + ops.length > CHUNK) chunks.push((last = []));
      for (const op of ops) {
        if (last.length >= CHUNK) chunks.push((last = []));
        last.push(op);
      }
    },
    async commit() {
      for (const ops of chunks) {
        if (!ops.length) continue;
        const batch = db.batch();
        for (const op of ops) {
          if (op.type === 'set') batch.set(op.ref, op.data);
          else if (op.type === 'update') batch.update(op.ref, op.data);
          else batch.delete(op.ref);
        }
        await batch.commit();
      }
    },
  };
}
const set = (ref, data) => ({ type: 'set', ref, data });
const update = (ref, data) => ({ type: 'update', ref, data });
const del = (ref) => ({ type: 'delete', ref });

function createPlayerService({ db, auth, sendSetupEmail }) {
  const players = db.collection(PLAYERS);
  const leaguesRef = db.collection(LEAGUES);

  async function getPlayer(id) {
    const snap = await players.doc(id).get();
    if (!snap.exists) throw new HttpsError('not-found', 'No such player.');
    return snap.data();
  }

  async function getLeagues(ids) {
    if (!ids.length) return [];
    const snaps = await db.getAll(...ids.map((id) => leaguesRef.doc(id)));
    return snaps.map((s) => (s.exists ? { id: s.id, ...s.data() } : null));
  }

  // What the caller may manage of a player, refused where they may not.
  async function authorize(caller, player, what) {
    if (caller.appAdmin) return;
    const leagues = await getLeagues(player.leagueIds || []);
    if (!canManage(caller, leagues)) {
      throw new HttpsError(
        'permission-denied',
        `Only an admin of one of ${player.name}'s leagues, or an app admin, may ${what}.`
      );
    }
  }

  // The account a caller names, by uid or email.
  async function findUser({ uid, email }) {
    try {
      if (typeof uid === 'string' && uid.trim()) return await auth.getUser(uid.trim());
      if (typeof email === 'string' && email.trim()) {
        return await auth.getUserByEmail(email.trim());
      }
    } catch (err) {
      if (err.code === 'auth/user-not-found') {
        throw new HttpsError('not-found', 'No Olympus account matches that.');
      }
      if (err.code === 'auth/invalid-email' || err.code === 'auth/invalid-uid') {
        throw bad('That is not a valid account.');
      }
      console.error('palaestra findUser error:', err);
      throw new HttpsError('internal', 'Failed to look up the account.');
    }
    throw bad('Name the account by its uid or its email.');
  }

  // The player already linked to an account, if any, but one.
  async function linkedTo(tx, uid, exceptId) {
    const snap = await tx.get(players.where('uid', '==', uid).limit(2));
    return snap.docs.find((d) => d.id !== exceptId) || null;
  }

  // ── Create ────────────────────────────────────────────
  async function create(caller, data) {
    if (!caller.appAdmin) {
      throw new HttpsError('permission-denied', 'Only a Palaestra admin may add players.');
    }
    const input = Array.isArray(data.players) ? data.players : [data];
    if (input.length === 0 || input.length > MAX_CREATED) {
      throw bad(`Add from 1 to ${MAX_CREATED} players at a time.`);
    }
    const made = input.map((item) => {
      if (!item || typeof item !== 'object') throw bad('A player needs a name.');
      const name = cleanName(item.name);
      const nickname = cleanNickname(item.nickname);
      const seed = item.seedRating === undefined ? config.DEFAULT_SEED : cleanSeed(item.seedRating);
      return { name, nickname: nickname === undefined ? null : nickname, seed };
    });

    const batch = db.batch();
    const created = made.map(({ name, nickname, seed }) => {
      const ref = players.doc();
      const doc = {
        name,
        nickname,
        uid: null,
        seedRating: seed,
        fitRating: seed,
        ...ratingFields(seed, seed, 0),
        games: 0,
        gamesWon: 0,
        stats: { ...EMPTY_STATS },
        leagueIds: [],
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };
      batch.set(ref, doc);
      addAudit(batch, db, {
        actor: caller.uid,
        action: 'player.create',
        target: { type: 'player', id: ref.id },
        after: summary(doc),
      });
      return { id: ref.id, doc };
    });
    await batch.commit();
    const out = created.map(({ id, doc }) => view(id, doc));
    return {
      success: true,
      message: out.length === 1 ? `Added ${out[0].name}.` : `Added ${out.length} players.`,
      data: { players: out },
    };
  }

  // ── Update ────────────────────────────────────────────
  async function updatePlayer(caller, data) {
    const playerId = cleanId(data.playerId, 'A player');
    const name = data.name === undefined ? undefined : cleanName(data.name);
    const nickname = cleanNickname(data.nickname);
    const seed = data.seedRating === undefined ? undefined : cleanSeed(data.seedRating);
    if (name === undefined && nickname === undefined && seed === undefined) {
      throw bad('Say what to change: a name, a nickname or a seed rating.');
    }

    return db.runTransaction(async (tx) => {
      const ref = players.doc(playerId);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpsError('not-found', 'No such player.');
      const player = snap.data();
      const leagueIds = player.leagueIds || [];
      const leagueSnaps = leagueIds.length
        ? await tx.getAll(...leagueIds.map((id) => leaguesRef.doc(id)))
        : [];
      const standingSnaps = leagueIds.length
        ? await tx.getAll(
            ...leagueIds.map((id) => leaguesRef.doc(id).collection('standings').doc(playerId))
          )
        : [];

      if (
        !canManage(
          caller,
          leagueSnaps.map((s) => (s.exists ? s.data() : null))
        )
      ) {
        throw new HttpsError(
          'permission-denied',
          `Only an admin of one of ${player.name}'s leagues, or an app admin, may change them.`
        );
      }

      const changes = {};
      if (name !== undefined && name !== player.name) changes.name = name;
      if (nickname !== undefined && nickname !== (player.nickname || null)) {
        changes.nickname = nickname;
      }
      if (seed !== undefined && seed !== player.seedRating) {
        if ((player.games || 0) >= config.PROVISIONAL_GAMES) {
          throw new HttpsError(
            'failed-precondition',
            `${player.name} is established (${config.PROVISIONAL_GAMES} games or more): ` +
              'their rating is the fit of their results now, not a seed.'
          );
        }
        changes.seedRating = seed;
        Object.assign(changes, ratingFields(seed, player.fitRating, player.games || 0));
      }
      if (Object.keys(changes).length === 0) {
        return {
          success: true,
          message: 'Nothing changed.',
          data: { player: view(playerId, player) },
        };
      }

      tx.update(ref, { ...changes, updatedAt: FieldValue.serverTimestamp() });
      // A league's standings carry the player's name, tier and rating (§10).
      const shown = {};
      if (changes.name) shown.name = changes.name;
      if (changes.displayRating !== undefined) {
        shown.displayRating = changes.displayRating;
        shown.tier = changes.tier;
      }
      if (Object.keys(shown).length) {
        standingSnaps.forEach((s) => s.exists && tx.update(s.ref, shown));
      }
      const next = { ...player, ...changes };
      addAudit(tx, db, {
        actor: caller.uid,
        action: 'player.update',
        target: { type: 'player', id: playerId },
        before: summary(player),
        after: summary(next),
      });
      return {
        success: true,
        message: `Updated ${next.name}.`,
        data: { player: view(playerId, next) },
      };
    });
  }

  // ── Link ──────────────────────────────────────────────
  // Links a player to an account, or unlinks it (`uid` null). Leagues keep the
  // uids of their linked players in `memberUids`, which the rules read, so
  // they change with it. `action` and `extra` let an invite log itself.
  async function linkPlayer(caller, playerId, uid, { action, extra = {} } = {}) {
    return db.runTransaction(async (tx) => {
      const ref = players.doc(playerId);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpsError('not-found', 'No such player.');
      const player = snap.data();
      const leagueIds = player.leagueIds || [];
      const leagueSnaps = leagueIds.length
        ? await tx.getAll(...leagueIds.map((id) => leaguesRef.doc(id)))
        : [];
      if (
        !canManage(
          caller,
          leagueSnaps.map((s) => (s.exists ? s.data() : null))
        )
      ) {
        throw new HttpsError(
          'permission-denied',
          `Only an admin of one of ${player.name}'s leagues, or an app admin, may link them.`
        );
      }

      const current = player.uid || null;
      if (uid !== null) {
        if (current === uid) {
          return {
            success: true,
            message: `${player.name} is already linked to that account.`,
            data: { player: view(playerId, player) },
          };
        }
        if (current) {
          throw new HttpsError(
            'failed-precondition',
            `${player.name} is linked to another account. Unlink it first.`
          );
        }
        const other = await linkedTo(tx, uid, playerId);
        if (other) {
          throw new HttpsError(
            'failed-precondition',
            `That account is already linked to ${other.data().name}. An account links to one player.`
          );
        }
      } else if (!current) {
        return {
          success: true,
          message: `${player.name} isn't linked to an account.`,
          data: { player: view(playerId, player) },
        };
      }

      tx.update(ref, { uid, updatedAt: FieldValue.serverTimestamp() });
      leagueSnaps.forEach((s) => {
        if (!s.exists) return;
        tx.update(s.ref, {
          memberUids: uid === null ? FieldValue.arrayRemove(current) : FieldValue.arrayUnion(uid),
        });
      });
      addAudit(tx, db, {
        actor: caller.uid,
        action: action || (uid === null ? 'player.unlink' : 'player.link'),
        target: { type: 'player', id: playerId },
        before: { uid: current },
        after: { uid, ...extra },
      });
      const next = { ...player, uid };
      return {
        success: true,
        message: uid === null ? `Unlinked ${player.name}.` : `Linked ${player.name}.`,
        data: { player: view(playerId, next) },
      };
    });
  }

  async function link(caller, data) {
    const playerId = cleanId(data.playerId, 'A player');
    if (data.uid === null && data.email === undefined) {
      return linkPlayer(caller, playerId, null);
    }
    const user = await findUser(data);
    const result = await linkPlayer(caller, playerId, user.uid);
    const apps = (user.customClaims && user.customClaims.apps) || [];
    result.data.hasApp = Array.isArray(apps) && apps.includes('palaestra');
    if (!result.data.hasApp) {
      result.message += " They don't have The Palaestra yet, so they can't open it.";
    }
    return result;
  }

  // ── Invite (PL7) ──────────────────────────────────────
  async function invite(caller, data) {
    const playerId = cleanId(data.playerId, 'A player');
    const email = typeof data.email === 'string' ? data.email.trim() : '';
    if (!EMAIL.test(email)) throw bad('A valid email address is required.');

    const player = await getPlayer(playerId);
    await authorize(caller, player, 'invite them');
    if (player.uid) {
      throw new HttpsError(
        'failed-precondition',
        `${player.name} is already linked to an account. Unlink it first.`
      );
    }

    let existing = null;
    try {
      existing = await auth.getUserByEmail(email);
    } catch (err) {
      if (err.code === 'auth/invalid-email') throw bad('The email address is not valid.');
      if (err.code !== 'auth/user-not-found') {
        console.error('palaestra invite lookup error:', err);
        throw new HttpsError('internal', 'Failed to look up the account.');
      }
    }

    // Only the palaestra app is ever granted this way; whatever else the
    // account has is kept.
    if (existing) {
      const claims = existing.customClaims || {};
      const apps = Array.isArray(claims.apps) ? claims.apps : [];
      if (!apps.includes('palaestra')) {
        try {
          await auth.setCustomUserClaims(existing.uid, {
            ...claims,
            apps: [...apps, 'palaestra'],
          });
        } catch (err) {
          console.error('palaestra invite claims error:', err);
          throw new HttpsError('internal', 'Failed to give them The Palaestra.');
        }
      }
      const result = await linkPlayer(caller, playerId, existing.uid, {
        action: 'player.invite',
        extra: { existingAccount: true },
      });
      result.message = `${player.name} is linked to ${email}, an existing Olympus account, which now has The Palaestra.`;
      result.data.created = false;
      result.data.uid = existing.uid;
      return result;
    }

    let created;
    try {
      created = await auth.createUser({ email, emailVerified: false, disabled: false });
    } catch (err) {
      if (err.code === 'auth/invalid-email') throw bad('The email address is not valid.');
      console.error('palaestra invite createUser error:', err);
      throw new HttpsError('internal', 'Failed to create the account.');
    }
    const undo = () =>
      auth.deleteUser(created.uid).catch((e) => console.error('palaestra invite cleanup:', e));
    try {
      await auth.setCustomUserClaims(created.uid, { apps: ['palaestra'] });
    } catch (err) {
      console.error('palaestra invite claims error:', err);
      await undo();
      throw new HttpsError('internal', 'Failed to give them The Palaestra.');
    }
    try {
      await sendSetupEmail(email);
    } catch (err) {
      console.error('palaestra invite email error:', err);
      await undo();
      throw new HttpsError('internal', 'Failed to send the invitation email.');
    }
    let result;
    try {
      result = await linkPlayer(caller, playerId, created.uid, {
        action: 'player.invite',
        extra: { existingAccount: false },
      });
    } catch (err) {
      await undo();
      throw err;
    }
    result.message = `Invited ${email}: ${player.name} is linked to their new account, and they have an email to set a password.`;
    result.data.created = true;
    result.data.uid = created.uid;
    return result;
  }

  // ── Merge ─────────────────────────────────────────────
  // Folds a duplicate into a keeper: the duplicate's matches, pairings, league
  // memberships, standings, tournament places and rating history move to the
  // keeper, and the duplicate is deleted last. The moves come first and each is
  // safe to repeat, so a merge that stops partway is finished by asking again.
  // The ratings are left as they are; the next recompute (P-203) fits them anew.
  async function merge(caller, data) {
    const keeperId = cleanId(data.keeperId, 'The player to keep');
    const dupId = cleanId(data.duplicateId, 'The duplicate');
    if (keeperId === dupId) throw bad('A player can’t be merged into themselves.');

    const [keeper, dup] = await Promise.all([getPlayer(keeperId), getPlayer(dupId)]);
    const leagueIds = [...new Set([...(keeper.leagueIds || []), ...(dup.leagueIds || [])])];
    const leagues = await getLeagues(leagueIds);
    if (!caller.appAdmin) {
      // A league admin may merge only where every league in play is theirs.
      const theirs = (l) => l && Array.isArray(l.admins) && l.admins.includes(caller.uid);
      if (leagueIds.length === 0 || !leagues.every(theirs)) {
        throw new HttpsError(
          'permission-denied',
          'Only an app admin, or an admin of every league either player is in, may merge players.'
        );
      }
    }
    if (keeper.uid && dup.uid && keeper.uid !== dup.uid) {
      throw new HttpsError(
        'failed-precondition',
        'Both players are linked to an account. Unlink one first.'
      );
    }

    // They can't have played each other, or be drawn against each other: the
    // merged player would meet themselves.
    const [dupMatches, dupTournaments, dupExcluded] = await Promise.all([
      db.collection(MATCHES).where('playerIds', 'array-contains', dupId).get(),
      db.collection(TOURNAMENTS).where('entrantIds', 'array-contains', dupId).get(),
      db.collection(TOURNAMENTS).where('excludedIds', 'array-contains', dupId).get(),
    ]);
    if (dupMatches.docs.some((d) => (d.data().playerIds || []).includes(keeperId))) {
      throw new HttpsError(
        'failed-precondition',
        'They have played each other. Void those matches first, then merge.'
      );
    }
    if (dupTournaments.docs.some((d) => (d.data().entrantIds || []).includes(keeperId))) {
      throw new HttpsError(
        'failed-precondition',
        'They are both in the same tournament. Take one out of it first, then merge.'
      );
    }

    const queue = writeQueue(db);
    const finalUid = keeper.uid || dup.uid || null;

    // The keeper after the merge, which standings and the log say.
    const games = (keeper.games || 0) + (dup.games || 0);
    const merged = {
      uid: finalUid,
      games,
      gamesWon: (keeper.gamesWon || 0) + (dup.gamesWon || 0),
      stats: Object.fromEntries(
        Object.keys(EMPTY_STATS).map((k) => [
          k,
          ((keeper.stats || {})[k] || 0) + ((dup.stats || {})[k] || 0),
        ])
      ),
      leagueIds,
      ...ratingFields(keeper.seedRating, keeper.fitRating, games),
    };

    // Each league: the duplicate's place becomes the keeper's.
    for (const league of leagues) {
      if (!league) continue;
      const lref = leaguesRef.doc(league.id);
      const ops = [];
      const memberUids = new Set(league.memberUids || []);
      for (const uid of [dup.uid, keeper.uid]) if (uid) memberUids.delete(uid);
      if (finalUid) memberUids.add(finalUid);
      const playerIds = [
        ...new Set((league.playerIds || []).map((id) => (id === dupId ? keeperId : id))),
      ];
      if ((league.playerIds || []).includes(dupId)) {
        const keeperIn = (league.playerIds || []).includes(keeperId);
        const [asA, asB] = await Promise.all([
          lref.collection('pairings').where('a', '==', dupId).get(),
          lref.collection('pairings').where('b', '==', dupId).get(),
        ]);
        const found = new Map();
        [...asA.docs, ...asB.docs].forEach((d) => found.set(d.id, d));
        for (const pairing of found.values()) {
          const p = pairing.data();
          const other = p.a === dupId ? p.b : p.a;
          ops.push(del(pairing.ref));
          if (other === keeperId) continue; // they never met: nothing to keep
          const targetRef = lref.collection('pairings').doc(pairingId(keeperId, other));
          const target = keeperIn ? await targetRef.get() : null;
          const t = target && target.exists ? target.data() : null;
          const later = t && millisOf(t.lastPlayedAt) > millisOf(p.lastPlayedAt) ? t : p;
          ops.push(
            set(targetRef, {
              ...(t || {}),
              a: keeperId < other ? keeperId : other,
              b: keeperId < other ? other : keeperId,
              played: (p.played || 0) + (t ? t.played || 0 : 0),
              lastMatchId: later.lastMatchId === undefined ? null : later.lastMatchId,
              lastPlayedAt: later.lastPlayedAt === undefined ? null : later.lastPlayedAt,
              overdue: Boolean(p.overdue || (t && t.overdue)),
            })
          );
        }
        const dupStand = await lref.collection('standings').doc(dupId).get();
        if (dupStand.exists) {
          const keeperStandRef = lref.collection('standings').doc(keeperId);
          const keeperStand = keeperIn ? await keeperStandRef.get() : null;
          const s = dupStand.data();
          const k = keeperStand && keeperStand.exists ? keeperStand.data() : null;
          const row = { ...s, ...(k || {}) };
          for (const field of ADDITIVE_STANDINGS) {
            row[field] = (s[field] || 0) + (k ? k[field] || 0 : 0);
          }
          ops.push(
            set(keeperStandRef, {
              ...row,
              name: keeper.name,
              tier: merged.tier,
              displayRating: merged.displayRating,
            })
          );
          ops.push(del(dupStand.ref));
        }
      }
      ops.push(update(lref, { playerIds, memberUids: [...memberUids] }));
      queue.group(ops);
    }

    // Matches and tournaments name players in lists, maps and fields.
    const moved = { matches: 0, tournaments: 0, history: 0 };
    for (const doc of dupMatches.docs) {
      const changed = swapFields(doc.data(), dupId, keeperId);
      if (Object.keys(changed).length) {
        queue.group([update(doc.ref, changed)]);
        moved.matches++;
      }
    }
    const tournaments = new Map();
    [...dupTournaments.docs, ...dupExcluded.docs].forEach((d) => tournaments.set(d.id, d));
    for (const doc of tournaments.values()) {
      const changed = swapFields(doc.data(), dupId, keeperId);
      if (Object.keys(changed).length) {
        queue.group([update(doc.ref, changed)]);
        moved.tournaments++;
      }
    }

    // The rating history follows the keeper.
    const history = await players.doc(dupId).collection('history').get();
    for (const doc of history.docs) {
      queue.group([
        set(players.doc(keeperId).collection('history').doc(doc.id), doc.data()),
        del(doc.ref),
      ]);
      moved.history++;
    }

    // The keeper takes on the duplicate's totals, the duplicate goes, and the
    // log says so: all in the last batch, so a merge is logged exactly when it
    // is done.
    const tail = [
      update(players.doc(keeperId), { ...merged, updatedAt: FieldValue.serverTimestamp() }),
      del(players.doc(dupId)),
    ];
    addAudit({ set: (ref, entry) => tail.push(set(ref, entry)) }, db, {
      actor: caller.uid,
      action: 'player.merge',
      target: { type: 'player', id: keeperId },
      before: { keeper: summary(keeper), duplicate: { id: dupId, ...summary(dup) } },
      after: { keeper: summary({ ...keeper, ...merged }), moved },
    });
    queue.group(tail);
    await queue.commit();

    return {
      success: true,
      message: `Merged ${dup.name} into ${keeper.name}.`,
      data: { player: view(keeperId, { ...keeper, ...merged }), moved },
    };
  }

  return { create, update: updatePlayer, merge, link, invite };
}

module.exports = {
  createPlayerService,
  ratingFields,
  pairingId,
  PLAYERS,
  LEAGUES,
  MATCHES,
  TOURNAMENTS,
};
