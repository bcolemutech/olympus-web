'use strict';

const { FieldValue } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');
const config = require('./config');
const { addAudit, plain } = require('./audit');
const { canManage, actorOf } = require('./access');
const { pairingId } = require('./players');
const { createStandingsService } = require('./standings');
const cycles = require('./cycles');
const { readPairings, advanceIn, advanceNow } = require('./advance');

/**
 * The Palaestra's leagues and their pairings (planning/the-palaestra-design.md
 * §7.1, §9, §10, §11; PL2, LG11, D4; P-202 / #959): create a league, change its
 * name, status, settings and admins, and add or remove its players. Every write
 * is a callable's, made through the Admin SDK with an audit entry
 * (./audit.js) written with it.
 *
 *   const leagues = createLeagueService({ db, auth });
 *
 * Each method takes the caller (`{ uid, appAdmin }`, ./access.js) and the
 * callable's data, and returns `{ success, message, data }`. An app admin may
 * do everything; a league's admins may change their league but not make one.
 *
 * A league lists its players in `playerIds` and their accounts in
 * `memberUids` (which the rules read); each player lists its leagues in
 * `leagueIds`. Every pair of a league's players is a pairing under
 * `pairings/{aId_bId}` (`pairingId`), made when the second of them joins and
 * kept when one leaves, so a player added back carries on where they were.
 * Its `played` counts the cycles it is settled for, by a match or by a waiver;
 * `waived` counts the waivers among them.
 *
 * **Cycles** (§7.1; CY1, CY6, D8; P-401 / #1028): a league is in its
 * `currentCycle`, from 1, and moves on by itself (./advance.js) when a change
 * of players or settings settles enough pairings, or by hand (`advance`), one
 * cycle at a time and never past its `cycleLimit`. A player added after
 * cycle 1, new or coming back, owes only the cycle the league is in: their
 * pairings are brought up to the cycle before by waivers (CY1).
 */

const PLAYERS = 'palaestra_players';
const LEAGUES = 'palaestra_leagues';

const NAME_MAX = 60;
const CHUNK = 400; // writes to a batch, well under Firestore's 500
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const SETTING_KEYS = Object.keys(config.DEFAULT_LEAGUE_SETTINGS);
const STATUSES = ['active', 'archived'];

const bad = (message) => new HttpsError('invalid-argument', message);

// ── Checking what a caller sends ────────────────────────
function cleanName(value) {
  if (typeof value !== 'string') throw bad('A league needs a name.');
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name) throw bad('A league needs a name.');
  if (name.length > NAME_MAX) throw bad(`A league's name is at most ${NAME_MAX} characters.`);
  return name;
}

function cleanId(value, what) {
  if (typeof value !== 'string' || !ID.test(value)) throw bad(`${what} is required.`);
  return value;
}

function cleanStatus(value) {
  if (!STATUSES.includes(value)) throw bad('A league is active or archived.');
  return value;
}

const inRange = (value, { min, max }) =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const wholeIn = (value, limits) => Number.isInteger(value) && inRange(value, limits);

// The settings a league ends up with, from the ones it has and the changes
// asked for (a partial object; `cycleLimit` null clears it). Anything unknown
// or out of range is refused, with what the range is.
function cleanSettings(current, changes) {
  if (changes === undefined) return { ...current };
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    throw bad('Settings are an object.');
  }
  const L = config.LEAGUE_LIMITS;
  const next = { ...current };
  for (const key of Object.keys(changes)) {
    if (!SETTING_KEYS.includes(key)) {
      throw bad(`"${key}" isn't a league setting. They are: ${SETTING_KEYS.join(', ')}.`);
    }
    const value = changes[key];
    const range = (limits) => `from ${limits.min} to ${limits.max}`;
    switch (key) {
      case 'raceBase':
        if (!wholeIn(value, L.raceBase)) {
          throw bad(`The race is a whole number ${range(L.raceBase)}.`);
        }
        break;
      case 'raceShort':
        if (!wholeIn(value, L.raceShort)) {
          throw bad(`The shorter race is a whole number ${range(L.raceShort)}.`);
        }
        break;
      case 'raceShortAtOrBelow':
        if (!wholeIn(value, L.raceShortAtOrBelow)) {
          throw bad(`The shorter race's rating is a whole number ${range(L.raceShortAtOrBelow)}.`);
        }
        break;
      case 'raceMin':
        if (!wholeIn(value, L.raceMin)) {
          throw bad(`The shortest race is a whole number ${range(L.raceMin)}.`);
        }
        break;
      case 'raceMax':
        if (!wholeIn(value, L.raceMax)) {
          throw bad(`The longest race is a whole number ${range(L.raceMax)}.`);
        }
        break;
      case 'breakFormat':
        if (!L.breakFormats.includes(value)) {
          throw bad(`The break format is one of: ${L.breakFormats.join(', ')}.`);
        }
        break;
      case 'advanceThreshold':
        if (!inRange(value, L.advanceThreshold)) {
          throw bad(
            `The share of pairings that moves the cycle on is a number ${range(L.advanceThreshold)}.`
          );
        }
        break;
      case 'overdueThreshold':
        if (!wholeIn(value, L.overdueThreshold)) {
          throw bad(`Overdue after is a whole number of cycles ${range(L.overdueThreshold)}.`);
        }
        break;
      case 'cycleLimit':
        if (value !== null && !wholeIn(value, L.cycleLimit)) {
          throw bad(`The cycle limit is a whole number ${range(L.cycleLimit)}, or none.`);
        }
        break;
      /* c8 ignore next */
      default:
        break;
    }
    next[key] = value;
  }
  if (next.raceMin > next.raceMax) {
    throw bad('The shortest race can’t be longer than the longest.');
  }
  if (next.raceShort > next.raceBase) {
    throw bad('The shorter race can’t be longer than the race.');
  }
  if (next.raceShort < next.raceMin || next.raceBase > next.raceMax) {
    throw bad('The race and the shorter race must be between the shortest and the longest race.');
  }
  return next;
}

// Distinct, valid ids from a list (`what` says what they are in a refusal).
function idList(value, what, max) {
  if (!Array.isArray(value)) throw bad(`${what} is a list.`);
  const out = [...new Set(value.map((id) => cleanId(id, what.replace(/s$/, ''))))];
  if (max !== undefined && out.length > max) throw bad(`At most ${max} ${what} at a time.`);
  return out;
}

const view = (id, data) => ({ id, ...plain(data) });

// What the log and the callables say of a league's own fields.
const summary = (league) => ({
  name: league.name,
  status: league.status,
  admins: league.admins || [],
  settings: league.settings,
});

// Writes, committed in batches of CHUNK, in order.
function writeQueue(db) {
  const ops = [];
  return {
    set: (ref, data) => ops.push({ type: 'set', ref, data }),
    update: (ref, data) => ops.push({ type: 'update', ref, data }),
    delete: (ref) => ops.push({ type: 'delete', ref }),
    async commit() {
      for (let i = 0; i < ops.length; i += CHUNK) {
        const batch = db.batch();
        for (const op of ops.slice(i, i + CHUNK)) {
          if (op.type === 'set') batch.set(op.ref, op.data);
          else if (op.type === 'update') batch.update(op.ref, op.data);
          else batch.delete(op.ref);
        }
        await batch.commit();
      }
    },
  };
}

function createLeagueService({ db, auth }) {
  const leaguesRef = db.collection(LEAGUES);
  const playersRef = db.collection(PLAYERS);
  const standings = createStandingsService({ db });

  async function getLeague(id) {
    const snap = await leaguesRef.doc(id).get();
    if (!snap.exists) throw new HttpsError('not-found', 'No such league.');
    return snap.data();
  }

  // The accounts a caller names as admins, by uid or email, as uids: each
  // must exist and hold The Palaestra, or it could never open the league.
  async function resolveAdmins(value) {
    if (!Array.isArray(value)) throw bad('Admins are a list of accounts, by user ID or email.');
    if (value.length > config.LEAGUE_LIMITS.maxAdmins) {
      throw bad(`A league has at most ${config.LEAGUE_LIMITS.maxAdmins} admins.`);
    }
    const uids = [];
    for (const entry of value) {
      if (typeof entry !== 'string' || !entry.trim())
        throw bad('Name each admin by user ID or email.');
      const named = entry.trim();
      let user;
      try {
        user = named.includes('@') ? await auth.getUserByEmail(named) : await auth.getUser(named);
      } catch (err) {
        if (err.code === 'auth/user-not-found') {
          throw new HttpsError('not-found', `No Olympus account matches ${named}.`);
        }
        if (err.code === 'auth/invalid-email' || err.code === 'auth/invalid-uid') {
          throw bad(`${named} isn't a valid account.`);
        }
        console.error('palaestra resolveAdmins error:', err);
        throw new HttpsError('internal', 'Failed to look up the account.');
      }
      const apps = (user.customClaims && user.customClaims.apps) || [];
      if (!Array.isArray(apps) || !apps.includes('palaestra')) {
        throw new HttpsError(
          'failed-precondition',
          `${named} doesn't have The Palaestra yet, so they couldn't open the league. Invite them first.`
        );
      }
      if (!uids.includes(user.uid)) uids.push(user.uid);
    }
    return uids;
  }

  // ── Create ────────────────────────────────────────────
  async function create(caller, data) {
    if (!caller.appAdmin) {
      throw new HttpsError('permission-denied', 'Only a Palaestra admin may make a league.');
    }
    const name = cleanName(data.name);
    const settings = cleanSettings({ ...config.DEFAULT_LEAGUE_SETTINGS }, data.settings);
    const admins = data.admins === undefined ? [] : await resolveAdmins(data.admins);

    const ref = leaguesRef.doc();
    const doc = {
      name,
      status: 'active',
      admins,
      playerIds: [],
      memberUids: [],
      settings,
      currentCycle: 1,
      createdAt: FieldValue.serverTimestamp(),
    };
    const batch = db.batch();
    batch.set(ref, doc);
    addAudit(batch, db, {
      actor: actorOf(caller),
      action: 'league.create',
      leagueId: ref.id,
      target: { type: 'league', id: ref.id },
      after: summary(doc),
    });
    await batch.commit();
    return {
      success: true,
      message: `Made the league ${name}.`,
      data: { league: view(ref.id, doc) },
    };
  }

  // ── Update ────────────────────────────────────────────
  async function update(caller, data) {
    const leagueId = cleanId(data.leagueId, 'A league');
    const name = data.name === undefined ? undefined : cleanName(data.name);
    const status = data.status === undefined ? undefined : cleanStatus(data.status);
    if (
      name === undefined &&
      status === undefined &&
      data.settings === undefined &&
      data.admins === undefined
    ) {
      throw bad('Say what to change: the name, status, settings or admins.');
    }

    // Who may change it is checked before the accounts are looked up, so a
    // caller who may not learns nothing about who exists.
    const first = await getLeague(leagueId);
    if (!canManage(caller, [first])) {
      throw new HttpsError(
        'permission-denied',
        `Only an admin of ${first.name}, or an app admin, may change it.`
      );
    }
    const admins = data.admins === undefined ? undefined : await resolveAdmins(data.admins);
    const settingsChanges = data.settings;

    return db
      .runTransaction(async (tx) => {
        const ref = leaguesRef.doc(leagueId);
        const snap = await tx.get(ref);
        if (!snap.exists) throw new HttpsError('not-found', 'No such league.');
        const league = snap.data();
        if (!canManage(caller, [league])) {
          throw new HttpsError(
            'permission-denied',
            `Only an admin of ${league.name}, or an app admin, may change it.`
          );
        }
        // The settings there are now, over the defaults; one no longer used is
        // dropped (P-204 replaced `raceScale`).
        const current = { ...config.DEFAULT_LEAGUE_SETTINGS };
        for (const key of SETTING_KEYS) {
          if (league.settings && league.settings[key] !== undefined) {
            current[key] = league.settings[key];
          }
        }
        const settings = cleanSettings(current, settingsChanges);
        const cycle = cycles.cycleOf(league);
        if (settings.cycleLimit !== null && settings.cycleLimit < cycle) {
          throw bad(`${league.name} is in cycle ${cycle}, so its cycle limit can’t be lower.`);
        }
        // The pairings, read before anything is written, in case the change
        // moves the cycle on (a lower threshold, a later limit, made active).
        const pairings =
          settingsChanges !== undefined || status !== undefined ? await readPairings(tx, ref) : [];

        const changes = {};
        if (name !== undefined && name !== league.name) changes.name = name;
        if (status !== undefined && status !== league.status) changes.status = status;
        if (JSON.stringify(settings) !== JSON.stringify(league.settings))
          changes.settings = settings;
        if (
          admins !== undefined &&
          JSON.stringify([...admins].sort()) !== JSON.stringify([...(league.admins || [])].sort())
        ) {
          changes.admins = admins;
        }
        if (Object.keys(changes).length === 0) {
          return {
            success: true,
            message: 'Nothing changed.',
            data: { league: view(leagueId, league) },
          };
        }

        tx.update(ref, changes);
        const next = { ...league, ...changes };
        // A league's name is shown with its standings and in its players' lists
        // only by reading the league, so no other document carries it.
        addAudit(tx, db, {
          actor: actorOf(caller),
          action: 'league.update',
          leagueId,
          target: { type: 'league', id: leagueId },
          before: summary(league),
          after: summary(next),
        });
        const moved =
          changes.settings || changes.status
            ? advanceIn(tx, db, { leagueRef: ref, league: next, pairings, actor: actorOf(caller) })
            : null;
        if (moved) next.currentCycle = moved.to;
        return {
          success: true,
          message: `Updated ${next.name}.` + (moved ? ` It moves on to cycle ${moved.to}.` : ''),
          data: { league: view(leagueId, next), moved },
        };
      })
      .then(async (result) => {
        // A new cycle changes everyone's behind count.
        if (result.data && result.data.moved) await standings.rebuild([leagueId]);
        return result;
      });
  }

  // ── Advance by hand ───────────────────────────────────
  // Moves the league on one cycle (D8), whatever share is settled: for a
  // league that would rather not wait. Never past the cycle limit, never back.
  async function advance(caller, data) {
    const leagueId = cleanId(data.leagueId, 'A league');
    const ref = leaguesRef.doc(leagueId);
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpsError('not-found', 'No such league.');
      const league = snap.data();
      if (!canManage(caller, [league])) {
        throw new HttpsError(
          'permission-denied',
          `Only an admin of ${league.name}, or an app admin, may move its cycle on.`
        );
      }
      if (league.status === 'archived') {
        throw new HttpsError(
          'failed-precondition',
          `${league.name} is archived. Make it active again to move its cycle on.`
        );
      }
      const from = cycles.cycleOf(league);
      const limit = cycles.limitOf(league);
      if (limit !== null && from >= limit) {
        throw new HttpsError(
          'failed-precondition',
          `${league.name} is in its last cycle (${limit}). Raise the cycle limit to play on.`
        );
      }
      const pairings = await readPairings(tx, ref);
      const done = cycles.progress(league, pairings);
      tx.update(ref, { currentCycle: from + 1 });
      addAudit(tx, db, {
        actor: actorOf(caller),
        action: 'league.cycle',
        leagueId,
        target: { type: 'league', id: leagueId },
        before: { currentCycle: from },
        after: { currentCycle: from + 1, by: 'hand', settled: done.settled, total: done.total },
      });
      return { league, from, to: from + 1, done };
    });
    await standings.rebuild([leagueId]);
    const { league, to, done } = result;
    return {
      success: true,
      message:
        `${league.name} is in cycle ${to} now` +
        (done.total ? `, with ${done.settled} of ${done.total} pairings played last cycle.` : '.'),
      data: { leagueId, currentCycle: to },
    };
  }

  // ── Players ───────────────────────────────────────────
  // Adds and removes a league's players (`add` and `remove`, lists of player
  // IDs). New players get a pairing with everyone already in, and with each
  // other, wherever there isn't one (a returning player's are kept). A player
  // who leaves (LG11) takes their unplayed pairings with them as waived,
  // played results stay, and they come off the standings table.
  async function setPlayers(caller, data) {
    const leagueId = cleanId(data.leagueId, 'A league');
    const add = data.add === undefined ? [] : idList(data.add, 'players to add');
    const remove = data.remove === undefined ? [] : idList(data.remove, 'players to remove');
    if (add.length === 0 && remove.length === 0) {
      throw bad('Say which players to add or remove.');
    }
    const both = add.filter((id) => remove.includes(id));
    if (both.length) throw bad('A player can’t be added and removed in one call.');

    const league = await getLeague(leagueId);
    if (!canManage(caller, [league])) {
      throw new HttpsError(
        'permission-denied',
        `Only an admin of ${league.name}, or an app admin, may change its players.`
      );
    }
    if (league.status === 'archived') {
      throw new HttpsError(
        'failed-precondition',
        `${league.name} is archived. Make it active again to change its players.`
      );
    }

    const members = new Set(league.playerIds || []);
    const toAdd = add.filter((id) => !members.has(id));
    const toRemove = remove.filter((id) => members.has(id));
    const skipped = {
      alreadyIn: add.filter((id) => members.has(id)),
      notIn: remove.filter((id) => !members.has(id)),
    };
    if (members.size + toAdd.length - toRemove.length > config.LEAGUE_LIMITS.maxPlayers) {
      throw bad(`A league has at most ${config.LEAGUE_LIMITS.maxPlayers} players.`);
    }

    if (toAdd.length === 0 && toRemove.length === 0) {
      return {
        success: true,
        message: `${league.name}: nothing to change.`,
        data: {
          leagueId,
          playerIds: [...members],
          added: [],
          removed: [],
          skipped,
          pairingsMade: 0,
          waived: 0,
        },
      };
    }

    const touched = [...new Set([...toAdd, ...toRemove])];
    const found = new Map();
    if (touched.length) {
      const snaps = await db.getAll(...touched.map((id) => playersRef.doc(id)));
      snaps.forEach((s) => s.exists && found.set(s.id, s.data()));
      const missing = toAdd.filter((id) => !found.has(id));
      if (missing.length) {
        throw new HttpsError('not-found', `No such player: ${missing.join(', ')}.`);
      }
    }

    const after = new Set(members);
    toAdd.forEach((id) => after.add(id));
    toRemove.forEach((id) => after.delete(id));
    const playerIds = [...after];
    const q = writeQueue(db);
    const ref = leaguesRef.doc(leagueId);
    const cycle = cycles.cycleOf(league);
    const pairings = await readPairings(null, ref);
    let created = 0;
    let waived = 0;
    let caughtUp = 0;

    if (toAdd.length) {
      // The pairings there are already, from an earlier stay: not overwritten,
      // but brought up to the cycle before the league's, as a new one is
      // made (CY1): an added player owes only the cycle the league is in.
      const existing = new Map(pairings.map((p) => [p.id, p]));
      const hasRow = new Set(
        (await ref.collection('standings').select().get()).docs.map((d) => d.id)
      );
      const owedFrom = cycle - 1;
      const made = new Set();
      toAdd.forEach((id) => {
        for (const other of playerIds) {
          if (other === id) continue;
          const pid = pairingId(id, other);
          if (made.has(pid)) continue;
          made.add(pid);
          const was = existing.get(pid);
          if (was) {
            const played = was.played || 0;
            if (played < owedFrom) {
              q.update(ref.collection('pairings').doc(pid), {
                played: owedFrom,
                waived: (was.waived || 0) + (owedFrom - played),
              });
              caughtUp += owedFrom - played;
            }
            continue;
          }
          const [a, b] = id < other ? [id, other] : [other, id];
          q.set(ref.collection('pairings').doc(pid), {
            a,
            b,
            played: owedFrom,
            waived: owedFrom,
            lastMatchId: null,
            liveMatchId: null,
            lastPlayedAt: null,
          });
          created++;
          caughtUp += owedFrom;
        }
        // A row for the standings table, which the rebuild below fills in
        // from the matches, so a returning player's results come back.
        if (!hasRow.has(id)) {
          const p = found.get(id);
          q.set(ref.collection('standings').doc(id), {
            points: 0,
            mw: 0,
            ml: 0,
            gw: 0,
            gl: 0,
            hillLosses: 0,
            forfeitsFor: 0,
            forfeitsAgainst: 0,
            behind: 0,
            name: p.name,
            tier: p.tier,
            displayRating: p.displayRating,
          });
        }
      });
    }

    if (toRemove.length) {
      // Their pairings that no cycle has settled yet are waived: settled with
      // no result and no points (§7.2). While they are out, their pairings
      // count for nothing (CY1); adding them back carries on from there.
      pairings.forEach((p) => {
        if (!toRemove.includes(p.a) && !toRemove.includes(p.b)) return;
        if ((p.played || 0) >= cycle) return;
        q.update(ref.collection('pairings').doc(p.id), {
          played: (p.played || 0) + 1,
          waived: (p.waived || 0) + 1,
        });
        waived++;
      });
      toRemove.forEach((id) => q.delete(ref.collection('standings').doc(id)));
    }

    // Each player's own list of leagues, and the accounts the rules read.
    const uidsOf = (ids) => ids.map((id) => found.has(id) && found.get(id).uid).filter(Boolean);
    toAdd.forEach((id) => {
      q.update(playersRef.doc(id), {
        leagueIds: FieldValue.arrayUnion(leagueId),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
    toRemove.forEach((id) => {
      if (!found.has(id)) return; // a record that is gone has nothing to update
      q.update(playersRef.doc(id), {
        leagueIds: FieldValue.arrayRemove(leagueId),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    // The league itself last, with its log entry, so a call that fails part
    // way can be sent again: what is done is skipped, and nothing says it
    // happened before it has.
    if (toAdd.length) {
      const uids = uidsOf(toAdd);
      q.update(ref, {
        playerIds: FieldValue.arrayUnion(...toAdd),
        ...(uids.length ? { memberUids: FieldValue.arrayUnion(...uids) } : {}),
      });
    }
    if (toRemove.length) {
      const uids = uidsOf(toRemove);
      q.update(ref, {
        playerIds: FieldValue.arrayRemove(...toRemove),
        ...(uids.length ? { memberUids: FieldValue.arrayRemove(...uids) } : {}),
      });
    }
    addAudit({ set: (r, d) => q.set(r, d) }, db, {
      actor: actorOf(caller),
      action: 'league.players',
      leagueId,
      target: { type: 'league', id: leagueId },
      before: { playerIds: league.playerIds || [] },
      after: {
        playerIds,
        added: toAdd,
        removed: toRemove,
        pairingsMade: created,
        waived,
        ...(caughtUp ? { caughtUp } : {}),
      },
    });
    await q.commit();
    // With an overdue player gone, the rest may be enough to move on (D8).
    const moved = await advanceNow(db, leagueId, actorOf(caller));
    // The table again: a player gone, the others' ranks close up.
    await standings.rebuild([leagueId]);

    const parts = [];
    if (toAdd.length) {
      parts.push(`added ${toAdd.length} ${toAdd.length === 1 ? 'player' : 'players'}`);
    }
    if (toRemove.length) {
      parts.push(
        `removed ${toRemove.length} ${toRemove.length === 1 ? 'player' : 'players'}` +
          (waived ? `, waiving ${waived} unplayed ${waived === 1 ? 'pairing' : 'pairings'}` : '')
      );
    }
    if (moved) parts.push(`it moves on to cycle ${moved.to}`);
    const message = `${league.name}: ${parts.join('; ')}.`;
    return {
      success: true,
      message,
      data: {
        leagueId,
        playerIds,
        added: toAdd,
        removed: toRemove,
        skipped,
        pairingsMade: created,
        waived,
        caughtUp,
        currentCycle: moved ? moved.to : cycle,
      },
    };
  }

  return { create, update, setPlayers, advance };
}

module.exports = { createLeagueService, cleanSettings };
