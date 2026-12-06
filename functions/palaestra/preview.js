'use strict';

const { HttpsError } = require('firebase-functions/v2/https');
const races = require('./race');

/**
 * A race previewed, never locked (planning/the-palaestra-design.md §5, §11;
 * P-204 / #961): two players, and a tournament round's bonus, give the race
 * they would play and its odds, from their current shown ratings
 * (`displayRating`, §4.2), under a league's settings or the defaults.
 *
 *   const preview = createRacePreviewService({ db });
 *   preview.preview(caller, { playerA, playerB, leagueId?, roundBonus? });
 *
 * Any `palaestra` user may preview: every player's rating is theirs to read
 * (D1). A league's settings are read only for one the caller may read: its
 * members, its admins and app admins, as the rules have it. Nothing is
 * written, so there is no audit entry. The race is worked out by `race.js`,
 * the same bytes as the page's copy, and comes back in the shape a match
 * keeps it (`race`, §10).
 */

const PLAYERS = 'palaestra_players';
const LEAGUES = 'palaestra_leagues';
const ID = /^[A-Za-z0-9_-]{1,128}$/;

const bad = (message) => new HttpsError('invalid-argument', message);

function cleanId(value, what) {
  if (typeof value !== 'string' || !ID.test(value)) throw bad(`${what} is required.`);
  return value;
}

function mayRead(caller, league) {
  if (caller.appAdmin) return true;
  const has = (list) => Array.isArray(list) && list.includes(caller.uid);
  return has(league.admins) || has(league.memberUids);
}

function createRacePreviewService({ db }) {
  async function readPlayer(id) {
    const snap = await db.collection(PLAYERS).doc(id).get();
    if (!snap.exists) throw new HttpsError('not-found', `No such player (${id}).`);
    const data = snap.data();
    if (typeof data.displayRating !== 'number' || !Number.isFinite(data.displayRating)) {
      throw new HttpsError('failed-precondition', `${data.name || id} has no rating yet.`);
    }
    return { id, name: String(data.name || id), displayRating: data.displayRating };
  }

  async function readSettings(caller, leagueId) {
    if (leagueId === undefined || leagueId === null) return null;
    const id = cleanId(leagueId, 'A league ID');
    const snap = await db.collection(LEAGUES).doc(id).get();
    // A league the caller can't read is as good as missing to them.
    if (!snap.exists || !mayRead(caller, snap.data())) {
      throw new HttpsError('not-found', 'No such league.');
    }
    return snap.data().settings || {};
  }

  async function preview(caller, data) {
    const a = cleanId(data.playerA, 'The first player');
    const b = cleanId(data.playerB, 'The second player');
    if (a === b) throw bad('A race is between two different players.');
    const bonus = data.roundBonus === undefined || data.roundBonus === null ? 0 : data.roundBonus;
    if (!Number.isInteger(bonus) || bonus < 0 || bonus > races.ROUND_BONUS_MAX) {
      throw bad(`A round bonus is a whole number from 0 to ${races.ROUND_BONUS_MAX}.`);
    }

    const [settings, playerA, playerB] = await Promise.all([
      readSettings(caller, data.leagueId),
      readPlayer(a),
      readPlayer(b),
    ]);
    const result = races.race(playerA.displayRating, playerB.displayRating, {
      settings,
      roundBonus: bonus,
    });
    const [strong, weak] = result.weaker === 0 ? [playerB, playerA] : [playerA, playerB];
    const target = (p) => result.targets[p === playerA ? 0 : 1];
    const odds = races.percent(result.oddsWeaker);
    const message =
      result.weaker === null
        ? `${playerA.name} and ${playerB.name} play ${races.label(result)}, even odds.`
        : `${strong.name} ${target(strong)} : ${target(weak)} ${weak.name}; ${weak.name}'s chance ${odds}.` +
          (result.warning
            ? ` That is under ${Math.round(races.WARN_BELOW * 100)}%: the gap is wider than a race this long can even out.`
            : '');

    return {
      success: true,
      message,
      data: {
        race: races.forMatch(a, b, result),
        label: races.label(result),
        strongId: result.weaker === null ? null : strong.id,
        weakerId: result.weaker === null ? null : weak.id,
        warning: result.warning,
        players: [playerA, playerB].map((p) => ({ ...p, target: target(p) })),
      },
    };
  }

  return { preview };
}

module.exports = { createRacePreviewService };
