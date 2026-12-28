'use strict';

/**
 * A league's matches on the page (planning/the-palaestra-design.md §6.2,
 * §6.3, §13.1, §13.2; P-205 / #962) in headless Chrome, on the real page and
 * scripts with Firebase stubbed by a small in-memory Firestore and the four
 * match callables: the Matches tab lists a league's matches, newest first; a
 * player sets up a match against an opponent and sees the race and its odds
 * before starting it; the result goes in with two steppers held to the race,
 * and a score that doesn't fit the race is refused on the page with why; a
 * player voids their live match; an admin edits a final score and voids a
 * match; a member who isn't playing
 * sees a live match without the steppers. On a phone the screens don't
 * scroll sideways and their controls are 48 px.
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest palaestra-matches-page --verbose
 */

const fs = require('fs');
const path = require('path');
const { serveFixtures } = require('./helpers/fixture-server');

let chromium = null;
let devices = {};
try {
  ({ chromium, devices } = require('playwright'));
} catch {
  chromium = null;
}

jest.setTimeout(120000);

let browser = null;
let server = null;
let origin = '';

beforeAll(async () => {
  if (!chromium) return;
  try {
    browser = await chromium.launch();
  } catch {
    browser = null;
    return;
  }
  ({ server, origin } = await serveFixtures());
});

afterAll(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

const PHONE = devices['iPhone 13'] || { viewport: { width: 390, height: 844 }, hasTouch: true };
const DESKTOP = { viewport: { width: 1280, height: 900 } };
const PLAYER = { apps: ['palaestra'] };
const APP_ADMIN = { apps: ['palaestra'], roles: { palaestra: 'admin' }, passkey: true };

const player = (name, over = {}) => ({
  name,
  nickname: null,
  uid: null,
  seedRating: 400,
  displayRating: 400,
  provisional: false,
  games: 30,
  leagueIds: ['tue'],
  ...over,
});
const PLAYERS = {
  p1: player('Ann Lee', { uid: 'u-ann', displayRating: 455.2, leagueIds: ['tue', 'win'] }),
  p2: player('Bob Marsh', { uid: 'u-bob', displayRating: 650, leagueIds: ['tue', 'win'] }),
  p3: player('Cy Young', { uid: 'u-cy', displayRating: 310 }),
  p9: player('Old Timer', { displayRating: 500, leagueIds: [] }),
};
const DEFAULTS = {
  raceBase: 4,
  raceShort: 3,
  raceShortAtOrBelow: 449,
  raceMin: 2,
  raceMax: 6,
  breakFormat: 'alternate',
  advanceThreshold: 0.75,
  overdueThreshold: 2,
  cycleLimit: null,
};
const LEAGUES = {
  tue: {
    name: 'Tuesday 8-ball',
    status: 'active',
    admins: ['lea'],
    playerIds: ['p1', 'p2', 'p3'],
    memberUids: ['u-ann', 'u-bob', 'u-cy'],
    settings: DEFAULTS,
    currentCycle: 1,
  },
  win: {
    name: 'Winner breaks',
    status: 'active',
    admins: ['lea'],
    playerIds: ['p1', 'p2'],
    memberUids: ['u-ann', 'u-bob'],
    settings: { ...DEFAULTS, breakFormat: 'winner' },
    currentCycle: 1,
  },
  old: {
    name: 'Old league',
    status: 'archived',
    admins: ['lea'],
    playerIds: ['p1', 'p2'],
    memberUids: ['u-ann', 'u-bob'],
    settings: DEFAULTS,
    currentCycle: 1,
  },
};
const DAY = 86400000;
const T0 = Date.UTC(2026, 10, 3, 20);
const match = (over) => ({
  leagueId: 'tue',
  tournamentId: null,
  round: null,
  status: 'final',
  gameType: 8,
  winnerId: null,
  startedBy: 'u-ann',
  recordedBy: null,
  finalAt: null,
  ...over,
});
const MATCHES = {
  // A live match in the winner-breaks league, rack by rack: Bob 3 : 2 Ann, Bob breaks first.
  m5: match({
    leagueId: 'win',
    status: 'live',
    gameType: 9,
    playerIds: ['p1', 'p2'],
    firstBreak: 'p2',
    breakFormat: 'winner',
    race: {
      p1: 2,
      p2: 3,
      base: 3,
      roundBonus: 0,
      ratings: { p1: 455.2, p2: 650 },
      oddsWeaker: 0.3,
    },
    score: { p1: 0, p2: 0 },
    startedBy: 'u-ann',
    startedAt: T0 + 5 * 86400000,
  }),
  // A recorded match in the same league, scored rack by rack: Bob 3 : 1 Ann (P-303).
  m6: match({
    leagueId: 'win',
    gameType: 9,
    playerIds: ['p1', 'p2'],
    firstBreak: 'p2',
    breakFormat: 'winner',
    race: {
      p1: 2,
      p2: 3,
      base: 3,
      roundBonus: 0,
      ratings: { p1: 455.2, p2: 650 },
      oddsWeaker: 0.3,
    },
    games: [
      { rack: 1, winnerId: 'p2', flags: ['breakAndRun'] },
      { rack: 2, winnerId: 'p1', flags: [] },
      { rack: 3, winnerId: 'p2', flags: [] },
      { rack: 4, winnerId: 'p2', flags: [] },
    ],
    gamesVersion: 4,
    score: { p1: 1, p2: 3 },
    winnerId: 'p2',
    startedAt: T0 + 3 * DAY,
    finalAt: T0 + 3 * DAY + 3600000,
  }),
  // A live match Ann conceded, with two racks played, in the winner-breaks
  // league (P-402): the racks are kept and count for nothing.
  mf: match({
    leagueId: 'win',
    status: 'forfeit',
    gameType: 9,
    playerIds: ['p1', 'p2'],
    firstBreak: 'p2',
    breakFormat: 'winner',
    race: {
      p1: 2,
      p2: 3,
      base: 3,
      roundBonus: 0,
      ratings: { p1: 455.2, p2: 650 },
      oddsWeaker: 0.3,
    },
    games: [
      { rack: 1, winnerId: 'p2', flags: [] },
      { rack: 2, winnerId: 'p1', flags: [] },
    ],
    score: null,
    winnerId: 'p2',
    forfeit: { byIds: ['p1'], kind: 'explicit', cycle: 1 },
    startedAt: T0 + 9 * DAY,
    finalAt: T0 + 9 * DAY + 3600000,
  }),
  // Cy forfeited to Bob in the sweep: no race, no racks.
  mg: match({
    leagueId: 'win',
    status: 'forfeit',
    gameType: null,
    playerIds: ['p2', 'p3'],
    race: null,
    score: null,
    winnerId: 'p2',
    forfeit: { byIds: ['p3'], kind: 'sweep', cycle: 1 },
    startedAt: T0 + 10 * DAY,
    finalAt: T0 + 10 * DAY,
  }),
  // Ann beat Cy 4–1 a week ago; Old Timer, gone from the league, lost to Ann.
  m1: match({
    playerIds: ['p1', 'p3'],
    race: {
      p1: 4,
      p3: 2,
      base: 4,
      roundBonus: 0,
      ratings: { p1: 455.2, p3: 310 },
      oddsWeaker: 0.404,
    },
    score: { p1: 4, p3: 1 },
    winnerId: 'p1',
    startedAt: T0,
    finalAt: T0 + 3600000,
  }),
  m0: match({
    playerIds: ['p9', 'p1'],
    race: {
      p9: 4,
      p1: 4,
      base: 4,
      roundBonus: 0,
      ratings: { p9: 500, p1: 455.2 },
      oddsWeaker: 0.45,
    },
    score: { p9: 2, p1: 4 },
    winnerId: 'p1',
    startedAt: T0 - DAY,
    finalAt: T0 - DAY + 3600000,
  }),
  // Bob and Cy are playing now.
  m2: match({
    status: 'live',
    gameType: 9,
    playerIds: ['p2', 'p3'],
    race: {
      p2: 6,
      p3: 2,
      base: 4,
      roundBonus: 0,
      ratings: { p2: 650, p3: 310 },
      oddsWeaker: 0.117,
    },
    score: { p2: 0, p3: 0 },
    startedBy: 'u-bob',
    startedAt: T0 + 7 * DAY,
  }),
  // Another league's.
  m3: match({
    leagueId: 'old',
    playerIds: ['p1', 'p2'],
    race: {
      p1: 2,
      p2: 6,
      base: 4,
      roundBonus: 0,
      ratings: { p1: 455.2, p2: 650 },
      oddsWeaker: 0.44,
    },
    score: { p1: 2, p2: 3 },
    winnerId: 'p1',
    startedAt: T0 - 30 * DAY,
  }),
};

// Firebase, stubbed: a signed-in user with a token's claims; collections that
// answer doc().get(), where (== and array-contains), orderBy (either way) and
// limit; and the four match callables, which change the in-memory data as the
// server would (the race from the page's own race.js, as the server's is the
// same file) and answer with a message, or fail with `callError`. Calls are
// in window.__calls and reads in window.__queries.
function stub({ uid, claims, players, leagues, matches, pairings, callError }) {
  // The "server" keeps its data and the calls it took across a reload (P-304).
  let kept = null;
  try {
    kept = JSON.parse(window.sessionStorage.getItem('__stub') || 'null');
  } catch {
    kept = null;
  }
  const queries = [];
  const calls = kept ? kept.calls : [];
  window.__queries = queries;
  window.__calls = calls;
  const data = kept
    ? kept.data
    : {
        palaestra_players: players,
        palaestra_leagues: leagues,
        palaestra_matches: matches,
      };
  // Each league's pairings (P-401): every pair of its players, unplayed,
  // unless the test says otherwise (`pairings`, by league, by pairing id).
  if (!kept) {
    Object.keys(leagues).forEach((leagueId) => {
      const ids = leagues[leagueId].playerIds || [];
      const rows = {};
      ids.forEach((a, i) =>
        ids.slice(i + 1).forEach((b) => {
          const [x, y] = a < b ? [a, b] : [b, a];
          rows[`${x}_${y}`] = { a: x, b: y, played: 0, waived: 0 };
        })
      );
      Object.assign(rows, (pairings || {})[leagueId] || {});
      data[`palaestra_leagues/${leagueId}/pairings`] = rows;
    });
  }
  const keep = () => window.sessionStorage.setItem('__stub', JSON.stringify({ data, calls }));
  window.__data = data;
  const snapshot = (docs) => ({
    size: docs.length,
    empty: docs.length === 0,
    docs,
    forEach: (fn) => docs.forEach(fn),
  });
  const passes = (row, f) =>
    f.op === '==' ? row[f.field] === f.value : (row[f.field] || []).includes(f.value);
  const makeQuery = (name, filters, order, max) => ({
    orderBy: (field, dir) => makeQuery(name, filters, { field, dir }, max),
    where: (field, op, value) => makeQuery(name, [...filters, { field, op, value }], order, max),
    limit: (n) => makeQuery(name, filters, order, n),
    get() {
      queries.push({ name, filters, order, limit: max });
      const rows = data[name] || {};
      const ids = Object.keys(rows)
        .filter((id) => filters.every((f) => passes(rows[id], f)))
        .sort((a, b) => {
          if (!order) return a < b ? -1 : 1;
          const x = rows[a][order.field];
          const y = rows[b][order.field];
          const by = typeof x === 'number' ? x - y : String(x).localeCompare(String(y));
          return order.dir === 'desc' ? -by : by;
        });
      return Promise.resolve(
        snapshot(
          ids.slice(0, max).map((id) => ({ id, data: () => JSON.parse(JSON.stringify(rows[id])) }))
        )
      );
    },
  });
  const listeners = [];
  window.__listening = 0;
  const docSnap = (name, id) => {
    const row = (data[name] || {})[id];
    return { id, exists: !!row, data: () => JSON.parse(JSON.stringify(row)) };
  };
  const notify = (name, id) =>
    setTimeout(() => {
      listeners.filter((l) => l.name === name && l.id === id).forEach((l) => l.fire());
    }, 0);
  // Another phone's write: merged into the match, and heard unless `silent`.
  window.__push = (id, changes, silent) => {
    Object.assign(data.palaestra_matches[id], JSON.parse(JSON.stringify(changes)));
    keep();
    if (!silent) notify('palaestra_matches', id);
  };
  const collection = (name) => ({
    ...makeQuery(name, [], null, undefined),
    doc: (id) => ({
      collection: (sub) => collection(`${name}/${id}/${sub}`),
      get() {
        queries.push({ name, doc: id });
        return Promise.resolve(docSnap(name, id));
      },
      onSnapshot(next) {
        const entry = { name, id, fire: () => next(docSnap(name, id)) };
        listeners.push(entry);
        window.__listening++;
        setTimeout(entry.fire, 0);
        return () => {
          const i = listeners.indexOf(entry);
          if (i >= 0) {
            listeners.splice(i, 1);
            window.__listening--;
          }
        };
      },
    }),
  });

  const name = (id) => data.palaestra_players[id].name;
  const tally = (m) => {
    const score = {};
    m.playerIds.forEach((id) => (score[id] = 0));
    (m.games || []).forEach((g) => score[g.winnerId]++);
    return score;
  };
  const handlers = {
    palaestraStartMatch({ leagueId, playerIds, gameType, firstBreak }) {
      const [a, b] = playerIds;
      const races = window.Palaestra.race;
      const result = races.race(
        data.palaestra_players[a].displayRating,
        data.palaestra_players[b].displayRating,
        { settings: data.palaestra_leagues[leagueId].settings }
      );
      const id = 'new1';
      data.palaestra_matches[id] = {
        leagueId,
        tournamentId: null,
        round: null,
        playerIds,
        status: 'live',
        gameType,
        firstBreak: firstBreak || null,
        breakFormat: data.palaestra_leagues[leagueId].settings.breakFormat,
        race: races.forMatch(a, b, result),
        score: { [a]: 0, [b]: 0 },
        winnerId: null,
        startedBy: uid,
        startedAt: Date.now(),
        recordedBy: null,
        finalAt: null,
      };
      return {
        message: `Started ${name(a)} v ${name(b)}, ${gameType}-ball.`,
        data: { match: { id }, warning: result.warning },
      };
    },
    palaestraRecordGame({ matchId, rack, winnerId, flags, brokeId, requestId }) {
      const m = data.palaestra_matches[matchId];
      const games = m.games || [];
      if (rack <= games.length) {
        if (games[rack - 1].requestId === requestId) {
          return { message: `Rack ${rack} is scored already.`, data: { match: m, done: true } };
        }
        throw Object.assign(
          new Error(`Rack ${rack} is scored already: ${name(games[rack - 1].winnerId)} won it.`),
          { code: 'functions/already-exists' }
        );
      }
      const game = { rack, winnerId, flags: flags || [], requestId };
      if (brokeId) game.brokeId = brokeId;
      m.games = games.concat([game]);
      m.score = tally(m);
      m.gamesVersion = (m.gamesVersion || 0) + 1;
      notify('palaestra_matches', matchId);
      return {
        message: `Rack ${rack} to ${name(winnerId)}.`,
        data: { match: JSON.parse(JSON.stringify(m)) },
      };
    },
    palaestraUndoGame({ matchId, rack, requestId }) {
      const m = data.palaestra_matches[matchId];
      const last = (m.games || [])[rack - 1];
      if (!last) {
        return {
          message: `Rack ${rack} isn’t scored: nothing to undo.`,
          data: { match: JSON.parse(JSON.stringify(m)), done: true },
        };
      }
      if (requestId !== undefined && (last.requestId || null) !== requestId) {
        throw Object.assign(
          new Error(`Rack ${rack} was scored again since: it is someone else’s now.`),
          { code: 'functions/failed-precondition' }
        );
      }
      m.games = (m.games || []).filter((g) => g.rack !== rack);
      m.score = tally(m);
      m.gamesVersion = (m.gamesVersion || 0) + 1;
      notify('palaestra_matches', matchId);
      return {
        message: `Took back rack ${rack}.`,
        data: { match: JSON.parse(JSON.stringify(m)) },
      };
    },
    palaestraEditGames({ matchId, games, version }) {
      const m = data.palaestra_matches[matchId];
      if (version !== (m.gamesVersion || 0)) {
        throw Object.assign(
          new Error(
            'The racks changed since you opened them (on another phone, or by an admin). Open them again.'
          ),
          { code: 'functions/aborted' }
        );
      }
      m.games = games.map((g, i) => ({ rack: i + 1, ...g }));
      m.score = tally(m);
      m.gamesVersion = version + 1;
      if (m.status === 'final') {
        m.winnerId = m.playerIds.find((id) => m.score[id] === m.race[id]);
      }
      notify('palaestra_matches', matchId);
      return { message: `Saved ${games.length} racks.`, data: {} };
    },
    palaestraRecordResult({ matchId, score, requestId }) {
      const m = data.palaestra_matches[matchId];
      if (m.status === 'final' && requestId && m.recordRequestId === requestId) {
        return { message: 'This match is recorded already.', data: { done: true } };
      }
      if (m.status !== 'live') {
        throw Object.assign(new Error('This match is recorded already.'), {
          code: 'functions/failed-precondition',
        });
      }
      if (requestId) m.recordRequestId = requestId;
      const winner = m.playerIds.find((id) => score[id] === m.race[id]);
      const loser = m.playerIds.find((id) => id !== winner);
      Object.assign(m, { status: 'final', score, winnerId: winner, finalAt: Date.now() });
      notify('palaestra_matches', matchId);
      return {
        message: `${name(winner)} won against ${name(loser)}, ${score[winner]}–${score[loser]} in a ${m.race[winner]}:${m.race[loser]} race.`,
        data: {},
      };
    },
    palaestraEditMatch({ matchId, score }) {
      const m = data.palaestra_matches[matchId];
      m.score = score;
      m.winnerId = m.playerIds.find((id) => score[id] === m.race[id]);
      return { message: 'The score is now changed.', data: {} };
    },
    // A forfeit (P-402): a live match between the two becomes it, else a new one.
    palaestraForfeit({ leagueId, playerIds, byIds }) {
      const liveId = Object.keys(data.palaestra_matches).find((id) => {
        const m = data.palaestra_matches[id];
        return (
          m.leagueId === leagueId &&
          m.status === 'live' &&
          playerIds.every((p) => m.playerIds.includes(p))
        );
      });
      const winnerId = byIds.length === 1 ? playerIds.find((id) => id !== byIds[0]) : null;
      const forfeit = { byIds, kind: 'explicit', cycle: 1 };
      let id = liveId;
      if (liveId) {
        Object.assign(data.palaestra_matches[liveId], {
          status: 'forfeit',
          score: null,
          winnerId,
          forfeit,
          finalAt: Date.now(),
        });
      } else {
        id = 'forf1';
        data.palaestra_matches[id] = {
          leagueId,
          tournamentId: null,
          round: null,
          playerIds,
          status: 'forfeit',
          gameType: null,
          race: null,
          score: null,
          winnerId,
          forfeit,
          startedBy: 'u-ann',
          recordedBy: 'u-ann',
          startedAt: Date.now(),
          finalAt: Date.now(),
        };
      }
      notify('palaestra_matches', id);
      return {
        message:
          byIds.length === 1
            ? `${name(byIds[0])} forfeited: ${name(winnerId)} is given the match, with no games counted.`
            : `${name(byIds[0])} and ${name(byIds[1])} both forfeited: a loss for each, with no games counted.`,
        data: { match: { id } },
      };
    },
    palaestraVoidMatch({ matchId, reason }) {
      const m = data.palaestra_matches[matchId];
      Object.assign(m, { status: 'void', voidReason: reason || null });
      return { message: `Voided ${name(m.playerIds[0])} v ${name(m.playerIds[1])}.`, data: {} };
    },
  };
  // `window.__lose` answers lost: the call is done, its answer never arrives.
  window.__lose = 0;
  const httpsCallable = (callable) => (payload) => {
    calls.push({ name: callable, payload: JSON.parse(JSON.stringify(payload)) });
    if (callError) return Promise.reject(new Error(callError));
    try {
      const answer = { data: { success: true, ...handlers[callable](payload) } };
      keep();
      if (window.__lose > 0) {
        window.__lose--;
        return Promise.reject(
          Object.assign(new Error('unavailable'), { code: 'functions/unavailable' })
        );
      }
      return Promise.resolve(answer);
    } catch (err) {
      keep();
      return Promise.reject(err);
    }
  };
  const user = {
    uid,
    displayName: 'Tester',
    email: 'tester@example.com',
    // A token too old to refresh with no connection (P-304): `__tokenFails` in sessionStorage.
    getIdTokenResult: () =>
      window.sessionStorage.getItem('__tokenFails')
        ? Promise.reject(
            Object.assign(new Error('network'), { code: 'auth/network-request-failed' })
          )
        : Promise.resolve({ claims }),
  };
  window.firebase = {
    auth: () => ({ onAuthStateChanged: (cb) => cb(user), signOut: () => Promise.resolve() }),
    firestore: () => ({
      collection,
      // Offline reads (P-304): asked for once, before any read.
      enablePersistence(settings) {
        window.__persistence = { settings, readsBefore: queries.length };
        return Promise.resolve();
      },
    }),
    functions: () => ({ httpsCallable }),
    analytics: () => ({ logEvent() {} }),
  };
}

async function openPage({
  screen = DESKTOP,
  uid = 'u-ann',
  claims = PLAYER,
  hash,
  callError,
  pairings,
  shell = false,
}) {
  const context = await browser.newContext(screen);
  const page = await context.newPage();
  if (shell) {
    // The page's own files from disk, as a kept copy would give them with no
    // connection, so a reload works offline (P-304). Registered first, so the
    // routes below win where they also match.
    await page.route(`${origin}/**`, (route) => {
      const url = new URL(route.request().url());
      const file = path.join(__dirname, '../public', decodeURIComponent(url.pathname));
      if (!fs.existsSync(file) || !fs.statSync(file).isFile())
        return route.fulfill({ status: 404 });
      return route.fulfill({ path: file });
    });
  }
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/__/firebase/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' })
  );
  await page.route(`${origin}/`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>The Grand Hall</title>' })
  );
  await page.addInitScript(stub, {
    uid,
    claims,
    players: PLAYERS,
    leagues: LEAGUES,
    matches: MATCHES,
    pairings,
    callError,
  });
  await page.goto(`${origin}/apps/palaestra/index.html${hash || ''}`);
  return { context, page, errors };
}

const run = (name, options, fn) =>
  test(name, async () => {
    if (!browser) {
      console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
      return;
    }
    const { context, page, errors } = await openPage(options);
    try {
      await fn(page);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

const calls = (page) => page.evaluate(() => window.__calls);
const visible = (page, selector) => page.locator(selector).isVisible();
const text = (page, selector) => page.locator(selector).innerText();
async function step(page, id, dir, times = 1) {
  for (let i = 0; i < times; i++) {
    await page.locator(`.pal-side[data-player="${id}"] [data-step="${dir}"]`).click();
  }
}
const games = (page, id) => text(page, `.pal-side[data-player="${id}"] .pal-step-value`);
const TUE = '#league/tue/matches';
// A live match opens on the live scorer; the steppers are behind one button (P-302).
async function quickResult(page) {
  await page.locator('#pal-live [data-action="quick"]').click();
  await page.locator('#pal-match-card .pal-scorer').waitFor();
}

describe('the Matches tab', () => {
  run(
    'lists the league’s matches, newest first, with how each ended',
    { hash: TUE },
    async (page) => {
      await page.locator('#pal-matches-list .pal-match').first().waitFor();
      await expect(
        page.locator('#pal-matches-list .pal-match-title').allInnerTexts()
      ).resolves.toEqual([
        'Bob Marsh 6 : 2 Cy Young',
        'Ann Lee 4 : 2 Cy Young',
        'Old Timer 4 : 4 Ann Lee',
      ]);
      await expect(
        page.locator('#pal-matches-list .pal-match[data-id="m2"] .pal-tag').allInnerTexts()
      ).resolves.toEqual(['Live', '9-ball', 'Nov 10, 2026']);
      await expect(
        page.locator('#pal-matches-list .pal-match[data-id="m1"] .pal-tag').allInnerTexts()
      ).resolves.toEqual(['Final', '8-ball', 'Ann Lee won 4–1', 'Nov 3, 2026']);
      // The list is read by its league, newest first, at most 100.
      const read = (await page.evaluate(() => window.__queries)).find(
        (q) => q.name === 'palaestra_matches' && !q.doc
      );
      expect(read).toEqual({
        name: 'palaestra_matches',
        filters: [{ field: 'leagueId', op: '==', value: 'tue' }],
        order: { field: 'startedAt', dir: 'desc' },
        limit: 100,
      });
      await expect(visible(page, '#pal-match-new')).resolves.toBe(true);
      await expect(visible(page, '#pal-matches-empty')).resolves.toBe(false);
      // A match opens on its own address, and its back button returns.
      await page.locator('.pal-match[data-id="m1"] .pal-match-link').click();
      await page.locator('#pal-match-card').waitFor();
      expect(page.url()).toMatch(/#league\/tue\/matches\/m1$/);
      await page.locator('#pal-match-view .pal-back').click();
      await page.locator('#pal-matches-list-view:not(.hidden)').waitFor();
      expect(page.url()).toMatch(/#league\/tue\/matches$/);
    }
  );

  run('an archived league offers no New match', { hash: '#league/old/matches' }, async (page) => {
    await page.locator('#pal-matches-list .pal-match').first().waitFor();
    await expect(visible(page, '#pal-match-new')).resolves.toBe(false);
  });
});

describe('starting a match', () => {
  run(
    'a player picks an opponent, sees the race and its odds, and starts it',
    { hash: TUE },
    async (page) => {
      await page.locator('#pal-match-new').click();
      await page.locator('#pal-match-setup:not(.hidden)').waitFor();
      expect(page.url()).toMatch(/#league\/tue\/matches\/new$/);
      await expect(text(page, '.pal-setup-you')).resolves.toBe('You play as Ann Lee.');
      // No player to pick for oneself, and not oneself as an opponent.
      await expect(page.locator('#pal-setup-player').count()).resolves.toBe(0);
      await expect(page.locator('#pal-setup-opponent option').allInnerTexts()).resolves.toEqual([
        'Choose an opponent',
        'Bob Marsh · due',
        'Cy Young · due',
      ]);
      await expect(page.locator('#pal-match-setup [type=submit]').isDisabled()).resolves.toBe(true);

      await page.locator('#pal-setup-opponent').selectOption('p2');
      await expect(text(page, '#pal-setup-race .pal-race-line')).resolves.toBe(
        'Bob Marsh 6 : 2 Ann Lee'
      );
      await expect(text(page, '#pal-setup-race .pal-hint')).resolves.toBe(
        'Ann Lee (Barracuda, 455) races to 2; Bob Marsh (Megalodon, 650) to 6.'
      );
      await expect(text(page, '#pal-setup-race .pal-race-odds')).resolves.toBe(
        'Ann Lee’s chance: 43.9%.'
      );
      await expect(visible(page, '#pal-setup-race .pal-warn')).resolves.toBe(false);

      await page.locator('#pal-match-setup input[name="pal-setup-game"][value="9"]').check();
      await page.locator('#pal-match-setup input[name="pal-setup-break"][value="p2"]').check();
      await page.locator('#pal-match-setup [type=submit]').click();
      await page.locator('#pal-match-card').waitFor();
      expect(page.url()).toMatch(/#league\/tue\/matches\/new1$/);
      expect(await calls(page)).toEqual([
        {
          name: 'palaestraStartMatch',
          payload: { leagueId: 'tue', playerIds: ['p1', 'p2'], gameType: 9, firstBreak: 'p2' },
        },
      ]);
      await expect(text(page, '#pal-match-status')).resolves.toBe(
        'Started Ann Lee v Bob Marsh, 9-ball.'
      );
      await expect(text(page, '#pal-match-card .pal-race-line')).resolves.toBe(
        'Bob Marsh 6 : 2 Ann Lee'
      );
      await expect(text(page, '#pal-match-card > .pal-hint:not(.pal-match-breaks)')).resolves.toBe(
        'Ann Lee’s chance 43.9%, locked when the match started.'
      );
      await expect(text(page, '.pal-match-breaks')).resolves.toBe(
        'Bob Marsh broke first; after that, they take turns.'
      );
      // Pips toward each target, none won yet, on the live scorer's halves (P-302).
      await expect(page.locator('.pal-half[data-player="p2"] .pal-pip').count()).resolves.toBe(6);
      await expect(page.locator('.pal-half[data-player="p1"] .pal-pip').count()).resolves.toBe(2);
      await expect(page.locator('.pal-pip-won').count()).resolves.toBe(0);
      await expect(text(page, '.pal-half[data-player="p1"] .pal-half-score')).resolves.toBe('0');
      await expect(text(page, '#pal-live-break')).resolves.toBe('Bob Marsh breaks rack 1.');
    }
  );

  run(
    'a long gap warns before the match starts, and an admin picks both players',
    { uid: 'lea', claims: APP_ADMIN, hash: `${TUE}/new` },
    async (page) => {
      await page.locator('#pal-setup-player').waitFor();
      await page.locator('#pal-setup-player').selectOption('p2');
      await page.locator('#pal-setup-opponent').selectOption('p3');
      await expect(text(page, '#pal-setup-race .pal-race-line')).resolves.toBe(
        'Bob Marsh 6 : 2 Cy Young'
      );
      await expect(text(page, '#pal-setup-race .pal-race-odds')).resolves.toBe(
        'Cy Young’s chance: 11.7%.'
      );
      await expect(text(page, '#pal-setup-race .pal-warn')).resolves.toMatch(/^⚠ Under 35%/);
      // Changing the player keeps the opponent, unless it's the player now.
      await page.locator('#pal-setup-player').selectOption('p3');
      await expect(page.locator('#pal-setup-opponent').inputValue()).resolves.toBe('');
    }
  );

  run(
    'a refusal from the server is said on the setup, which stays',
    { hash: `${TUE}/new`, callError: 'Ann Lee and Bob Marsh have a match going already.' },
    async (page) => {
      await page.locator('#pal-setup-opponent').selectOption('p2');
      await page.locator('#pal-match-setup input[name="pal-setup-break"][value="p1"]').check();
      await page.locator('#pal-match-setup [type=submit]').click();
      await page.locator('#pal-setup-error:not(.hidden)').waitFor();
      await expect(text(page, '#pal-setup-error')).resolves.toBe(
        'Ann Lee and Bob Marsh have a match going already.'
      );
      await expect(visible(page, '#pal-match-setup')).resolves.toBe(true);
      await expect(page.locator('#pal-match-setup [type=submit]').isDisabled()).resolves.toBe(
        false
      );
    }
  );
});

describe('due opponents (P-401)', () => {
  run(
    'the setup offers overdue opponents first, and not one played a cycle ahead already',
    {
      hash: TUE + '/new',
      pairings: {
        tue: {
          p1_p2: { a: 'p1', b: 'p2', played: 2, waived: 0 }, // in cycle 1: a cycle ahead
          p1_p3: { a: 'p1', b: 'p3', played: 0, waived: 0 },
        },
      },
    },
    async (page) => {
      await page.locator('#pal-match-setup:not(.hidden)').waitFor();
      await expect(page.locator('#pal-setup-opponent option').allInnerTexts()).resolves.toEqual([
        'Choose an opponent',
        'Cy Young · due',
      ]);
      await expect(text(page, '#pal-setup-held')).resolves.toBe(
        '1 opponent isn’t offered: played a cycle ahead already, until the league moves on.'
      );
    }
  );

  run(
    'overdue, due and one ahead, in that order, each said in words',
    {
      hash: TUE,
      claims: APP_ADMIN,
      uid: 'lea',
      pairings: {
        tue: {
          p1_p2: { a: 'p1', b: 'p2', played: 3, waived: 0 }, // one ahead in cycle 3
          p1_p3: { a: 'p1', b: 'p3', played: 0, waived: 0 }, // overdue
        },
      },
    },
    async (page) => {
      // The league moves on to cycle 3 after the page has read it: the setup
      // reads it again.
      await page.locator('#pal-matches-list .pal-match').first().waitFor();
      await page.evaluate(() => {
        window.__data.palaestra_leagues.tue.currentCycle = 3;
      });
      await page.locator('#pal-match-new').click();
      await page.locator('#pal-setup-player').selectOption('p1');
      await expect(page.locator('#pal-setup-opponent option').allInnerTexts()).resolves.toEqual([
        'Choose an opponent',
        'Cy Young · ⚠ overdue',
        'Bob Marsh · one ahead',
      ]);
    }
  );
});

describe('forfeits (P-402)', () => {
  const ASK = '.pal-forfeit-ask';

  run(
    'a player concedes from the setup: it asks, naming who forfeits, and then forfeits for them',
    { hash: TUE + '/new' },
    async (page) => {
      await page.locator('#pal-match-setup:not(.hidden)').waitFor();
      // Nothing to forfeit until an opponent is chosen.
      expect(await page.locator('[data-action="forfeit"]').count()).toBe(0);
      await page.locator('#pal-setup-opponent').selectOption('p2');
      await page.locator('[data-action="forfeit"]').click();
      await expect(text(page, ASK + ' .pal-hint')).resolves.toBe(
        'Ann Lee forfeits to Bob Marsh. Bob Marsh is given the match (a win, 2 points) and Ann Lee a loss, with no games counted. Only an admin can void it.'
      );
      // Not now: nothing is sent.
      await page.locator(`${ASK} button`, { hasText: 'Not now' }).click();
      expect(await calls(page)).toEqual([]);
      await page.locator('[data-action="forfeit"]').click();
      await page.locator(`${ASK} [data-action="confirm"]`).click();
      await page.locator('.pal-forfeit-says').waitFor();
      const [call] = await calls(page);
      expect(call.name).toBe('palaestraForfeit');
      expect(call.payload).toMatchObject({
        leagueId: 'tue',
        playerIds: ['p1', 'p2'],
        byIds: ['p1'],
      });
      expect(call.payload.requestId).toMatch(/^[0-9a-f]{24}$/);
      await expect(text(page, '#pal-match-status')).resolves.toBe(
        'Ann Lee forfeited: Bob Marsh is given the match, with no games counted.'
      );
      await expect(text(page, '#pal-match-card .pal-race-line')).resolves.toBe(
        'Ann Lee v Bob Marsh'
      );
      await expect(text(page, '.pal-forfeit-says')).resolves.toBe(
        'Ann Lee forfeited to Bob Marsh.'
      );
      // A player can't void a recorded forfeit.
      expect(await page.locator('[data-action="void"]').count()).toBe(0);
    }
  );

  run(
    'an admin picks who forfeits, or both, and the wording follows',
    { hash: TUE + '/new', claims: APP_ADMIN, uid: 'lea' },
    async (page) => {
      await page.locator('#pal-match-setup:not(.hidden)').waitFor();
      await page.locator('#pal-setup-player').selectOption('p1');
      await page.locator('#pal-setup-opponent').selectOption('p2');
      await page.locator('[data-action="forfeit"]').click();
      await expect(text(page, ASK + ' .pal-hint')).resolves.toBe('Choose who forfeits.');
      expect(await page.locator(`${ASK} [data-action="confirm"]`).isDisabled()).toBe(true);
      await page.locator('#pal-forfeit-by-p2').check();
      await expect(text(page, ASK + ' .pal-hint')).resolves.toContain(
        'Bob Marsh forfeits to Ann Lee. Ann Lee is given the match'
      );
      await page.locator('#pal-forfeit-by-p1').check();
      await expect(text(page, ASK + ' .pal-hint')).resolves.toContain(
        'Ann Lee and Bob Marsh both forfeit: a loss for each, with no games counted.'
      );
      await page.locator(`${ASK} [data-action="confirm"]`).click();
      await page.locator('.pal-forfeit-says').waitFor();
      expect((await calls(page))[0].payload).toMatchObject({
        playerIds: ['p1', 'p2'],
        byIds: ['p1', 'p2'],
      });
      await expect(text(page, '.pal-forfeit-says')).resolves.toBe(
        'Ann Lee and Bob Marsh both forfeited.'
      );
      // An admin may void it.
      await expect(text(page, '[data-action="void"]')).resolves.toBe('Void forfeit');
    }
  );

  run(
    'a player concedes their live match: it becomes the forfeit',
    { hash: '#league/win/matches/m5' },
    async (page) => {
      await page.locator('[data-action="forfeit"]').click();
      await expect(text(page, ASK + ' .pal-hint')).resolves.toContain(
        'The match being played becomes the forfeit.'
      );
      await page.locator(`${ASK} [data-action="confirm"]`).click();
      await page.locator('.pal-forfeit-says').waitFor();
      expect((await calls(page))[0]).toMatchObject({
        name: 'palaestraForfeit',
        payload: { leagueId: 'win', playerIds: ['p1', 'p2'], byIds: ['p1'] },
      });
      expect(await page.locator('#pal-live').count()).toBe(0);
    }
  );

  run(
    'a forfeit shows in the list, and on its page with its racks marked as not counted',
    { hash: '#league/win/matches', claims: APP_ADMIN, uid: 'lea' },
    async (page) => {
      await page.locator('#pal-matches-list .pal-match').first().waitFor();
      const cards = await page.locator('#pal-matches-list .pal-match').allInnerTexts();
      const swept = cards.find((c) => c.includes('Bob Marsh v Cy Young'));
      expect(swept).toContain('Cy Young forfeited to Bob Marsh');
      expect(swept).not.toContain('-ball');
      const conceded = cards.find((c) => c.includes('Ann Lee v Bob Marsh'));
      expect(conceded).toContain('Ann Lee forfeited to Bob Marsh');

      await page.locator('.pal-match[data-id="mf"] a').click();
      await page.locator('.pal-forfeit-says').waitFor();
      await expect(text(page, '.pal-forfeit-says')).resolves.toBe(
        'Ann Lee forfeited to Bob Marsh.'
      );
      await expect(text(page, '.pal-match-body > .pal-hint')).resolves.toBe(
        'Bob Marsh is given a match win and 2 points, Ann Lee a loss, with no games counted and no change to the ratings. It settled cycle 1 of the pairing.'
      );
      await expect(text(page, '.pal-racks-card > .pal-hint')).resolves.toBe(
        'Racks played before it was conceded: not counted.'
      );
      expect(await page.locator('.pal-racks-kept li').allInnerTexts()).toEqual([
        'Rack 1: Bob Marsh',
        'Rack 2: Ann Lee',
      ]);
      // No score, and nothing to score or edit.
      expect(await page.locator('.pal-side').count()).toBe(0);
      expect(await page.locator('[data-action="edit"], [data-action="edit-games"]').count()).toBe(
        0
      );

      // The admin voids it, asked first.
      await page.locator('[data-action="void"]').click();
      await expect(text(page, '.pal-confirm > .pal-hint')).resolves.toBe(
        'Void this forfeit? It stops counting in the standings, and the pairing gets its count back.'
      );
      await page.locator('.pal-confirm [data-action="confirm"]').click();
      await page.locator('#pal-match-status:not(.hidden)').waitFor();
      expect(await calls(page)).toEqual([
        { name: 'palaestraVoidMatch', payload: { matchId: 'mf' } },
      ]);
    }
  );

  run(
    'a sweep’s forfeit has no race or racks',
    { hash: '#league/win/matches/mg' },
    async (page) => {
      await page.locator('.pal-forfeit-says').waitFor();
      await expect(text(page, '.pal-forfeit-says')).resolves.toBe(
        'Cy Young forfeited to Bob Marsh.'
      );
      await expect(text(page, '.pal-match-body > .pal-hint')).resolves.toContain(
        'in the admin’s sweep.'
      );
      expect(await page.locator('.pal-racks-card').count()).toBe(0);
    }
  );
});

describe('who breaks first (P-301)', () => {
  const submit = '#pal-match-setup [type=submit]';
  const breakers = (page) => page.locator('input[name="pal-setup-break"]');

  run(
    'Start waits until both players and who breaks are picked',
    { hash: `${TUE}/new` },
    async (page) => {
      // No opponent yet: no choice of who breaks, a hint instead.
      await expect(breakers(page).count()).resolves.toBe(0);
      await expect(text(page, '#pal-setup-breaks')).resolves.toMatch(/Choose both players/);
      await page.locator('#pal-setup-opponent').selectOption('p2');
      await expect(page.locator('#pal-setup-breaks label').allInnerTexts()).resolves.toEqual([
        'Ann Lee',
        'Bob Marsh',
      ]);
      // Nobody is picked for them, and Start waits.
      await expect(page.locator('input[name="pal-setup-break"]:checked').count()).resolves.toBe(0);
      await expect(page.locator(submit).isDisabled()).resolves.toBe(true);
      await breakers(page).nth(1).check();
      await expect(page.locator(submit).isDisabled()).resolves.toBe(false);

      // Another opponent keeps the choice only if it is still one of the two.
      await page.locator('#pal-setup-opponent').selectOption('p3');
      await expect(page.locator('#pal-setup-breaks label').allInnerTexts()).resolves.toEqual([
        'Ann Lee',
        'Cy Young',
      ]);
      await expect(page.locator('input[name="pal-setup-break"]:checked').count()).resolves.toBe(0);
      await expect(page.locator(submit).isDisabled()).resolves.toBe(true);
      await breakers(page).nth(0).check();
      await page.locator('#pal-setup-opponent').selectOption('p2');
      await expect(
        page.locator('input[name="pal-setup-break"]:checked').inputValue()
      ).resolves.toBe('p1');
      await expect(page.locator(submit).isDisabled()).resolves.toBe(false);
      expect(await calls(page)).toEqual([]);
    }
  );

  run(
    'the coin says heads or tails in words and records nothing',
    { hash: `${TUE}/new` },
    async (page) => {
      await expect(text(page, '#pal-setup-coin')).resolves.toMatch(/Nothing is kept/);
      for (const [bit, word, face] of [
        [1, 'Heads', 'H'],
        [0, 'Tails', 'T'],
      ]) {
        await page.evaluate((b) => {
          window.crypto.getRandomValues = (array) => {
            array[0] = b;
            return array;
          };
        }, bit);
        await page.locator('#pal-setup-flip').click();
        await expect(text(page, '#pal-setup-coin')).resolves.toBe(word);
        await expect(text(page, '.pal-coin')).resolves.toBe(face);
      }
      // A flip is a click on a button that is not the form's: nothing starts or is sent.
      expect(await calls(page)).toEqual([]);
      expect(page.url()).toMatch(/#league\/tue\/matches\/new$/);
      await expect(page.locator('#pal-setup-error.hidden').count()).resolves.toBe(1);
    }
  );

  run(
    'a league that gives the break to the winner says so on the match',
    { hash: '#league/win/matches/new' },
    async (page) => {
      await page.locator('#pal-setup-opponent').selectOption('p2');
      await breakers(page).nth(1).check();
      await page.locator(submit).click();
      await page.locator('#pal-match-card').waitFor();
      expect(await calls(page)).toEqual([
        {
          name: 'palaestraStartMatch',
          payload: { leagueId: 'win', playerIds: ['p1', 'p2'], gameType: 8, firstBreak: 'p2' },
        },
      ]);
      await expect(text(page, '.pal-match-breaks')).resolves.toBe(
        'Bob Marsh broke first; after that, the winner of each rack breaks.'
      );
    }
  );

  run(
    'a match started without it (before P-301) says nothing about it',
    { uid: 'u-bob', hash: `${TUE}/m2` },
    async (page) => {
      await page.locator('#pal-live').waitFor();
      await expect(page.locator('.pal-match-breaks').count()).resolves.toBe(0);
    }
  );
});

describe('the live scorer (P-302)', () => {
  const M5 = '#league/win/matches/m5';
  const half = (page, id) => page.locator(`.pal-half[data-player="${id}"]`);
  const digits = (page, id) => text(page, `.pal-half[data-player="${id}"] .pal-half-score`);
  // The status line once it says `words` (said after a call comes back).
  const says = async (page, words) => {
    await page
      .waitForFunction(
        (w) => document.getElementById('pal-match-status').textContent === w,
        words,
        { timeout: 5000 }
      )
      .catch(() => {});
    await expect(text(page, '#pal-match-status')).resolves.toBe(words);
  };
  const sent = async (page) =>
    (await calls(page)).map(({ name, payload }) => {
      const { requestId, ...rest } = payload;
      if (name === 'palaestraRecordGame') expect(requestId).toMatch(/^[0-9a-f]{24}$/);
      return { name, ...rest };
    });

  run(
    'a match scored rack by rack: a flag, a breaker changed, an undo, then Finish at the race',
    { hash: M5 },
    async (page) => {
      await page.locator('#pal-live').waitFor();
      // Longer race first; who breaks; no steppers until asked for.
      await expect(page.locator('.pal-half-name').allInnerTexts()).resolves.toEqual([
        'Bob Marsh',
        'Ann Lee',
      ]);
      await expect(text(page, '#pal-live-break')).resolves.toBe('Bob Marsh breaks rack 1.');
      await expect(page.locator('.pal-step').count()).resolves.toBe(0);
      await expect(visible(page, '[data-action="quick"]')).resolves.toBe(true);
      await expect(visible(page, '[data-action="undo-last"]')).resolves.toBe(false);
      await expect(
        page.locator('[data-action="finish"]').getAttribute('aria-disabled')
      ).resolves.toBe('true');

      // Rack 1 to Bob, a break-and-run: held with its toast and sheet, sent on Done.
      await half(page, 'p2').click();
      await expect(text(page, '#pal-live-toast .pal-toast-text')).resolves.toBe(
        'Rack 1 to Bob Marsh.'
      );
      await expect(text(page, '.pal-sheet-title')).resolves.toBe('Rack 1 to Bob Marsh');
      await expect(page.locator('input[name="pal-broke"]:checked').inputValue()).resolves.toBe(
        'p2'
      );
      await expect(digits(page, 'p2')).resolves.toBe('1');
      expect(await calls(page)).toEqual([]);
      await page.locator('input[name="pal-flag"][value="breakAndRun"]').check();
      await page.locator('[data-action="sheet-done"]').click();
      await expect(visible(page, '#pal-live-sheet')).resolves.toBe(false);
      await expect(visible(page, '#pal-live-toast')).resolves.toBe(false);
      await page.waitForFunction(() => window.__calls.length === 1);
      // The winner breaks next, in this league.
      await expect(text(page, '#pal-live-break')).resolves.toBe('Bob Marsh breaks rack 2.');
      await expect(visible(page, '[data-action="quick"]')).resolves.toBe(false);

      // Rack 2 to Ann, then undone from the toast: nothing is sent.
      await half(page, 'p1').click();
      await expect(digits(page, 'p1')).resolves.toBe('1');
      await page.locator('[data-action="undo-tap"]').click();
      await expect(digits(page, 'p1')).resolves.toBe('0');
      await expect(text(page, '#pal-match-status')).resolves.toBe('Took back rack 2.');
      expect(await calls(page)).toHaveLength(1);

      // Rack 2 to Ann after all, who broke it herself: the sheet says so.
      await half(page, 'p1').click();
      await page.locator('input[name="pal-broke"][value="p1"]').check();
      await page.locator('[data-action="sheet-done"]').click();
      await page.waitForFunction(() => window.__calls.length === 2);
      await expect(text(page, '#pal-live-break')).resolves.toBe('Ann Lee breaks rack 3.');

      // Rack 3 to Ann reaches her race: the halves stop, Finish opens.
      await half(page, 'p1').click();
      await expect(text(page, '#pal-live-break')).resolves.toBe(
        'Ann Lee has reached their race. Finish the match.'
      );
      await expect(half(page, 'p2').isDisabled()).resolves.toBe(true);
      await expect(
        page.locator('[data-action="finish"]').getAttribute('aria-disabled')
      ).resolves.toBe('false');
      // Finish sends the held rack first, then asks.
      await page.locator('[data-action="finish"]').click();
      await expect(text(page, '.pal-confirm .pal-hint')).resolves.toBe(
        'Record Bob Marsh 1–2 Ann Lee as the final score? After this only an admin can change it.'
      );
      await page.locator('.pal-confirm [data-action="confirm"]').click();
      await page.locator('#pal-match-card .pal-result').waitFor();
      expect(await sent(page)).toEqual([
        {
          name: 'palaestraRecordGame',
          matchId: 'm5',
          rack: 1,
          winnerId: 'p2',
          flags: ['breakAndRun'],
        },
        {
          name: 'palaestraRecordGame',
          matchId: 'm5',
          rack: 2,
          winnerId: 'p1',
          flags: [],
          brokeId: 'p1',
        },
        { name: 'palaestraRecordGame', matchId: 'm5', rack: 3, winnerId: 'p1', flags: [] },
        { name: 'palaestraRecordResult', matchId: 'm5', score: { p1: 2, p2: 1 } },
      ]);
      await expect(text(page, '.pal-result')).resolves.toBe('Ann Lee won.');
      // Done with the match: the scorer stopped listening.
      await page.waitForFunction(() => window.__listening === 0);
    }
  );

  run('a tap left alone is sent when its toast runs out', { hash: M5 }, async (page) => {
    await page.locator('#pal-live').waitFor();
    await page.clock.install();
    await half(page, 'p2').click();
    await page.clock.runFor(4000);
    expect(await calls(page)).toEqual([]);
    await expect(visible(page, '#pal-live-toast')).resolves.toBe(true);
    await page.clock.runFor(1500);
    await page.waitForFunction(() => window.__calls.length === 1);
    await expect(visible(page, '#pal-live-toast')).resolves.toBe(false);
    // The next tap sends at once what was held before it.
    await half(page, 'p1').click();
    await page.locator('input[name="pal-flag"][value="moneyScratch"]').check();
    await page.clock.runFor(6000);
    expect(await calls(page)).toHaveLength(1); // touched: it waits for Done or the next tap
    await half(page, 'p2').click();
    await page.waitForFunction(() => window.__calls.length === 2);
    expect((await sent(page))[1]).toMatchObject({
      rack: 2,
      winnerId: 'p1',
      flags: ['moneyScratch'],
    });
  });

  run(
    'the other phone scores first: heard, the held tap is dropped with a notice',
    { uid: 'u-bob', hash: M5 },
    async (page) => {
      await page.locator('#pal-live').waitFor();
      await half(page, 'p1').click();
      await page.evaluate(() =>
        window.__push('m5', {
          games: [{ rack: 1, winnerId: 'p2', flags: [], requestId: 'ann-phone' }],
          score: { p1: 0, p2: 1 },
        })
      );
      // Heard on the next tick, as Firestore's listener would be.
      await page.locator('#pal-match-status:not(.hidden)').waitFor();
      await expect(text(page, '#pal-match-status')).resolves.toBe(
        'Rack 1 was scored on another phone: Bob Marsh won it. Yours was dropped.'
      );
      await expect(digits(page, 'p2')).resolves.toBe('1');
      await expect(digits(page, 'p1')).resolves.toBe('0');
      await expect(visible(page, '#pal-live-toast')).resolves.toBe(false);
      await expect(text(page, '#pal-live-break')).resolves.toBe('Bob Marsh breaks rack 2.');
      expect(await calls(page)).toEqual([]);
    }
  );

  run(
    'refused because the rack was taken unheard: dropped with the server’s words, the match read again',
    { uid: 'u-bob', hash: M5 },
    async (page) => {
      await page.locator('#pal-live').waitFor();
      await half(page, 'p1').click();
      await page.evaluate(() =>
        window.__push(
          'm5',
          {
            games: [{ rack: 1, winnerId: 'p2', flags: [], requestId: 'ann-phone' }],
            score: { p1: 0, p2: 1 },
          },
          true
        )
      );
      await page.locator('[data-action="sheet-done"]').click();
      await says(page, 'Rack 1 is scored already: Bob Marsh won it. Yours was dropped.');
      await expect(digits(page, 'p2')).resolves.toBe('1');
      await expect(digits(page, 'p1')).resolves.toBe('0');
    }
  );

  run('Undo last rack takes back a sent rack', { hash: M5 }, async (page) => {
    await page.locator('#pal-live').waitFor();
    await half(page, 'p2').click();
    await page.locator('[data-action="sheet-done"]').click();
    await page.locator('[data-action="undo-last"]:not(.hidden)').waitFor();
    await page.locator('[data-action="undo-last"]').click();
    await page.waitForFunction(() => window.__calls.length === 2);
    expect((await sent(page))[1]).toEqual({ name: 'palaestraUndoGame', matchId: 'm5', rack: 1 });
    // The rack it means is the one scored, by its request (#1079).
    const [scored, undone] = await calls(page);
    expect(undone.payload.requestId).toBe(scored.payload.requestId);
    await says(page, 'Took back rack 1.');
    await expect(digits(page, 'p2')).resolves.toBe('0');
    // Nothing scored again: the steppers are back on offer.
    await expect(visible(page, '[data-action="quick"]')).resolves.toBe(true);
  });

  run(
    'the steppers instead, until a rack is scored, and back to the scorer',
    { hash: M5 },
    async (page) => {
      await quickResult(page);
      await page.locator('[data-action="cancel-score"]').click();
      await page.locator('#pal-live').waitFor();
      await expect(page.locator('.pal-step').count()).resolves.toBe(0);
    }
  );

  run(
    'a match with racks scored opens on the scorer, with no steppers on offer',
    { hash: M5 },
    async (page) => {
      await page.evaluate(() =>
        window.__push(
          'm5',
          { games: [{ rack: 1, winnerId: 'p1', flags: [] }], score: { p1: 1, p2: 0 } },
          true
        )
      );
      await page.evaluate(() => {
        window.location.hash = '#league/win/matches';
      });
      await page.locator('#pal-matches-list .pal-match').first().waitFor();
      await page.evaluate(() => {
        window.location.hash = '#league/win/matches/m5';
      });
      await page.locator('#pal-live').waitFor();
      await expect(digits(page, 'p1')).resolves.toBe('1');
      await expect(page.locator('[data-action="quick"]').isVisible()).resolves.toBe(false);
      // Bob lost rack 1; in a winner-breaks league Ann breaks rack 2.
      await expect(text(page, '#pal-live-break')).resolves.toBe('Ann Lee breaks rack 2.');
    }
  );
});

describe('recording the result', () => {
  run(
    'a player of the match records it with the steppers, after a confirm',
    { uid: 'u-cy', hash: `${TUE}/m2` },
    async (page) => {
      await quickResult(page);
      // Stronger first.
      await expect(page.locator('.pal-side .pal-side-name').allInnerTexts()).resolves.toEqual([
        'Bob Marsh',
        'Cy Young',
      ]);
      await step(page, 'p2', 'up', 4);
      await step(page, 'p3', 'up', 2);
      await expect(games(page, 'p2')).resolves.toBe('4');
      await expect(games(page, 'p3')).resolves.toBe('2');
      await expect(page.locator('.pal-pip-won').count()).resolves.toBe(6);
      // At the target, + is off.
      await expect(
        page.locator('.pal-side[data-player="p3"] [data-step="up"]').isDisabled()
      ).resolves.toBe(true);
      await expect(visible(page, '#pal-score-problem')).resolves.toBe(false);
      await page.locator('[data-action="submit-score"]').click();
      await expect(text(page, '.pal-confirm .pal-hint')).resolves.toBe(
        'Record Bob Marsh 4–2 Cy Young as the final score? After this only an admin can change it.'
      );
      expect(await calls(page)).toEqual([]);
      await page.locator('.pal-confirm [data-action="confirm"]').click();
      await page.locator('#pal-match-card .pal-result').waitFor();
      expect(await calls(page)).toEqual([
        { name: 'palaestraRecordResult', payload: { matchId: 'm2', score: { p2: 4, p3: 2 } } },
      ]);
      await expect(text(page, '#pal-match-status')).resolves.toBe(
        'Cy Young won against Bob Marsh, 2–4 in a 2:6 race.'
      );
      await expect(text(page, '.pal-result')).resolves.toBe('Cy Young won.');
      await expect(page.locator('#pal-match-card .pal-tag').first().innerText()).resolves.toBe(
        'Final'
      );
      // A player can't change it now, and isn't offered to.
      await expect(page.locator('.pal-scorer').count()).resolves.toBe(0);
      await expect(page.locator('[data-action="edit"]').count()).resolves.toBe(0);
      await expect(page.locator('[data-action="void"]').count()).resolves.toBe(0);
    }
  );

  run(
    'a score that doesn’t fit the race is refused on the page, with why',
    { uid: 'u-bob', hash: `${TUE}/m2` },
    async (page) => {
      await quickResult(page);
      await expect(
        page.locator('[data-action="submit-score"]').getAttribute('aria-disabled')
      ).resolves.toBe('true');
      await expect(text(page, '#pal-score-problem')).resolves.toBe(
        'Nobody has won yet: Bob Marsh needs 6 and Cy Young 2.'
      );
      await step(page, 'p2', 'up', 6);
      await step(page, 'p3', 'up', 2);
      await expect(text(page, '#pal-score-problem')).resolves.toBe(
        'Only one player can reach their target: the match ends when the first does.'
      );
      // aria-disabled, not disabled: a tap still reaches it, and is answered.
      await page.locator('[data-action="submit-score"]').click({ force: true });
      await expect(visible(page, '#pal-score-problem')).resolves.toBe(true);
      await expect(page.locator('.pal-confirm').count()).resolves.toBe(0);
      expect(await calls(page)).toEqual([]);
      // − takes it back, and the score is good.
      await step(page, 'p3', 'down');
      await expect(visible(page, '#pal-score-problem')).resolves.toBe(false);
      await expect(
        page.locator('[data-action="submit-score"]').getAttribute('aria-disabled')
      ).resolves.toBe('false');
      // The confirm can be stepped back from.
      await page.locator('[data-action="submit-score"]').click();
      await page.locator('.pal-confirm button:not([data-action])').click();
      await expect(page.locator('.pal-confirm').count()).resolves.toBe(0);
      expect(await calls(page)).toEqual([]);
    }
  );

  run(
    'a member not in the match sees it being played, without the steppers',
    { uid: 'u-ann', hash: `${TUE}/m2` },
    async (page) => {
      await page.locator('#pal-match-card .pal-sides').waitFor();
      await expect(page.locator('.pal-scorer').count()).resolves.toBe(0);
      await expect(page.locator('#pal-live').count()).resolves.toBe(0);
      await expect(text(page, '.pal-match-body > .pal-hint')).resolves.toBe(
        'Being played. Its players record the result.'
      );
      await expect(page.locator('[data-action="void"]').count()).resolves.toBe(0);
      await expect(text(page, '#pal-match-card > .pal-hint')).resolves.toBe(
        'Cy Young’s chance 11.7%, locked when the match started.'
      );
    }
  );
});

describe('voiding a live match', () => {
  run(
    'one of its players voids it, with no admin there',
    { uid: 'u-cy', hash: `${TUE}/m2` },
    async (page) => {
      await page.locator('[data-action="void"]').click();
      await expect(text(page, '.pal-confirm > .pal-hint')).resolves.toBe(
        'Void this match? Nothing has counted yet, and the pairing can be played again.'
      );
      await page.locator('#pal-void-reason').fill('Wrong opponent');
      await page.locator('.pal-confirm [data-action="confirm"]').click();
      await page.locator('#pal-match-status:not(.hidden)').waitFor();
      expect(await calls(page)).toEqual([
        { name: 'palaestraVoidMatch', payload: { matchId: 'm2', reason: 'Wrong opponent' } },
      ]);
      await expect(page.locator('#pal-match-card .pal-tag').first().innerText()).resolves.toBe(
        'Void'
      );
    }
  );
});

describe('an admin’s edit and void', () => {
  run('edits a final score', { uid: 'lea', claims: APP_ADMIN, hash: `${TUE}/m1` }, async (page) => {
    await page.locator('#pal-match-card .pal-sides').waitFor();
    await expect(page.locator('.pal-side-score').allInnerTexts()).resolves.toEqual(['4', '1']);
    await page.locator('[data-action="edit"]').click();
    await expect(games(page, 'p1')).resolves.toBe('4');
    await expect(games(page, 'p3')).resolves.toBe('1');
    await step(page, 'p3', 'down');
    await page.locator('[data-action="submit-score"]').click();
    await page.locator('#pal-match-status:not(.hidden)').waitFor();
    expect(await calls(page)).toEqual([
      { name: 'palaestraEditMatch', payload: { matchId: 'm1', score: { p1: 4, p3: 0 } } },
    ]);
    await expect(page.locator('.pal-side-score').allInnerTexts()).resolves.toEqual(['4', '0']);
  });

  run(
    'voids a live match, with a reason',
    { uid: 'lea', claims: APP_ADMIN, hash: `${TUE}/m2` },
    async (page) => {
      await page.locator('[data-action="void"]').click();
      await expect(text(page, '.pal-confirm > .pal-hint')).resolves.toBe(
        'Void this match? Nothing has counted yet, and the pairing can be played again.'
      );
      await page.locator('#pal-void-reason').fill('  Started by mistake ');
      await page.locator('.pal-confirm [data-action="confirm"]').click();
      await page.locator('#pal-match-status:not(.hidden)').waitFor();
      expect(await calls(page)).toEqual([
        { name: 'palaestraVoidMatch', payload: { matchId: 'm2', reason: 'Started by mistake' } },
      ]);
      await expect(page.locator('#pal-match-card .pal-tag').first().innerText()).resolves.toBe(
        'Void'
      );
      await expect(text(page, '.pal-match-body > .pal-hint')).resolves.toBe(
        'Voided: Started by mistake'
      );
      await expect(page.locator('[data-action="void"]').count()).resolves.toBe(0);
    }
  );
});

describe('on a phone (§13.1)', () => {
  const measure = (page) =>
    page.evaluate(() => ({
      wide: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      heights: [...document.querySelectorAll('.pal-btn, .pal-input, .pal-check, .pal-match-link')]
        .filter((n) => n.offsetParent !== null)
        .map((n) => n.getBoundingClientRect().height),
    }));

  run(
    'the setup and the scorer don’t scroll sideways, and their controls are 48 px',
    { screen: PHONE, uid: 'u-bob', hash: TUE },
    async (page) => {
      await page.locator('#pal-matches-list .pal-match').first().waitFor();
      let sizes = await measure(page);
      expect(sizes.wide).toBe(false);
      sizes.heights.forEach((h) => expect(h).toBeGreaterThanOrEqual(47.5));

      await page.locator('#pal-match-new').click();
      await page.locator('#pal-setup-opponent').selectOption('p3');
      sizes = await measure(page);
      expect(sizes.wide).toBe(false);
      expect(sizes.heights.length).toBeGreaterThan(4);
      sizes.heights.forEach((h) => expect(h).toBeGreaterThanOrEqual(47.5));

      await page.evaluate(() => {
        window.location.hash = '#league/tue/matches/m2';
      });
      // The live scorer: its halves are far bigger than 48 px, and side by side.
      await page.locator('#pal-live').waitFor();
      sizes = await measure(page);
      expect(sizes.wide).toBe(false);
      sizes.heights.forEach((h) => expect(h).toBeGreaterThanOrEqual(47.5));
      const halves = await page
        .locator('.pal-half')
        .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect()));
      expect(halves).toHaveLength(2);
      halves.forEach((box) => {
        expect(box.height).toBeGreaterThanOrEqual(150);
        expect(box.width).toBeGreaterThanOrEqual(120);
      });
      expect(halves[0].top).toBe(halves[1].top);

      await quickResult(page);
      sizes = await measure(page);
      expect(sizes.wide).toBe(false);
      const steppers = await page
        .locator('.pal-step')
        .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect()));
      expect(steppers).toHaveLength(4);
      steppers.forEach((box) => {
        expect(box.height).toBeGreaterThanOrEqual(47.5);
        expect(box.width).toBeGreaterThanOrEqual(47.5);
      });
      sizes.heights.forEach((h) => expect(h).toBeGreaterThanOrEqual(47.5));
    }
  );
});

describe('the games editor (P-303)', () => {
  const M5 = '#league/win/matches/m5';
  const M6 = '#league/win/matches/m6';
  const half = (page, id) => page.locator(`.pal-half[data-player="${id}"]`);
  const digits = (page, id) => text(page, `.pal-half[data-player="${id}"] .pal-half-score`);
  const winner = (page, rack, id) =>
    page.locator(`.pal-rack[data-rack="${rack}"] .pal-rack-winner[data-player="${id}"]`);
  const pressed = (page, rack, id) => winner(page, rack, id).getAttribute('aria-pressed');
  const problem = (page) => text(page, '#pal-games-problem');
  const saveDisabled = (page) =>
    page.locator('[data-action="save-games"]').getAttribute('aria-disabled');
  const edits = async (page) =>
    (await calls(page)).filter(({ name }) => name === 'palaestraEditGames');

  run(
    'a rack’s winner changed during a live match, and the pips follow',
    { hash: M5 },
    async (page) => {
      await page.locator('#pal-live').waitFor();
      // Nothing to edit before a rack is scored.
      await expect(visible(page, '[data-action="edit-games"]')).resolves.toBe(false);
      // Bob, Ann, Bob: the last tap is still held when Edit games is pressed.
      await half(page, 'p2').click();
      await half(page, 'p1').click();
      await half(page, 'p2').click();
      await expect(digits(page, 'p2')).resolves.toBe('2');
      await page.locator('[data-action="sheet-done"]').click();
      await page.waitForFunction(() => window.__calls.length === 3);
      await page.locator('#pal-live [data-action="edit-games"]').click();

      // The editor, from the server's three racks, longer race first.
      await page.locator('#pal-games').waitFor();
      await expect(visible(page, '#pal-live')).resolves.toBe(false);
      await expect(page.locator('.pal-rack').count()).resolves.toBe(3);
      await expect(
        page.locator('.pal-rack-winner[data-player="p2"]').first().innerText()
      ).resolves.toBe('Bob Marsh');
      await expect(pressed(page, 1, 'p2')).resolves.toBe('true');
      await expect(pressed(page, 2, 'p1')).resolves.toBe('true');
      await expect(pressed(page, 3, 'p2')).resolves.toBe('true');
      await expect(text(page, '#pal-games-score')).resolves.toBe('Bob Marsh 2 : Ann Lee 1');
      await expect(saveDisabled(page)).resolves.toBe('false');

      // Rack 3 goes to Ann instead: she reaches her race of 2.
      await winner(page, 3, 'p1').click();
      await expect(pressed(page, 3, 'p1')).resolves.toBe('true');
      await expect(pressed(page, 3, 'p2')).resolves.toBe('false');
      await expect(text(page, '#pal-games-score')).resolves.toBe('Bob Marsh 1 : Ann Lee 2');
      // The break-and-run Bob had in rack 1 is dropped from the stats.
      await page.locator('.pal-rack[data-rack="1"] summary').click();
      await page.locator('input[name="pal-rack-1-flag"][value="breakAndRun"]').uncheck();
      await page.locator('[data-action="save-games"]').click();
      await page.waitForFunction(() => window.__calls.length === 4);
      expect(await edits(page)).toEqual([
        {
          name: 'palaestraEditGames',
          payload: {
            matchId: 'm5',
            version: 3,
            games: [
              { winnerId: 'p2', flags: [] },
              { winnerId: 'p1', flags: [] },
              { winnerId: 'p1', flags: [] },
            ],
          },
        },
      ]);
      // Back on the live scorer, the pips and the digits following the new racks.
      await page.locator('#pal-live').waitFor();
      await expect(digits(page, 'p1')).resolves.toBe('2');
      await expect(digits(page, 'p2')).resolves.toBe('1');
      await expect(text(page, '#pal-match-status')).resolves.toBe('Saved 3 racks.');
      await expect(half(page, 'p2').isDisabled()).resolves.toBe(true);
    }
  );

  run('racks added and taken out, held to the race, in words', { hash: M5 }, async (page) => {
    await half(page, 'p2').click();
    await page.locator('[data-action="sheet-done"]').click();
    await page.waitForFunction(() => window.__calls.length === 1);
    await page.locator('#pal-live [data-action="edit-games"]').click();
    await page.locator('#pal-games').waitFor();
    // A rack added has no winner until one is chosen.
    await page.locator('[data-action="add-rack"]').click();
    await expect(page.locator('.pal-rack').count()).resolves.toBe(2);
    await expect(problem(page)).resolves.toBe('Rack 2 needs a winner.');
    await expect(saveDisabled(page)).resolves.toBe('true');
    await page.locator('[data-action="save-games"]').click({ force: true });
    expect(await edits(page)).toEqual([]);
    await winner(page, 2, 'p2').click();
    await page.locator('[data-action="add-rack"]').click();
    await winner(page, 3, 'p2').click();
    await page.locator('[data-action="add-rack"]').click();
    await winner(page, 4, 'p1').click();
    // Bob is at his race of 3 after rack 3: rack 4 can't follow.
    await expect(problem(page)).resolves.toBe(
      'Bob Marsh reached their race (3) at rack 3: rack 4 can’t follow it.'
    );
    await expect(saveDisabled(page)).resolves.toBe('true');
    // Taken out, it can; the racks renumber.
    await page.locator('.pal-rack[data-rack="1"] [data-action="remove-rack"]').click();
    await expect(page.locator('.pal-rack').count()).resolves.toBe(3);
    await expect(visible(page, '#pal-games-problem')).resolves.toBe(false);
    await expect(saveDisabled(page)).resolves.toBe('false');
    await expect(text(page, '#pal-games-score')).resolves.toBe('Bob Marsh 2 : Ann Lee 1');
    // A break-and-run is the breaker's: Ann didn't break rack 2 (Bob won rack 1).
    await page.locator('.pal-rack[data-rack="3"] summary').click();
    await page.locator('input[name="pal-rack-3-flag"][value="breakAndRun"]').check();
    await expect(problem(page)).resolves.toBe(
      'Rack 3: a break-and-run is won by whoever broke: Bob Marsh broke this rack.'
    );
    await page.locator('input[name="pal-rack-3-flag"][value="breakAndRun"]').uncheck();
    // Who broke can be changed where the table did otherwise; it is sent only then.
    await page
      .locator('.pal-rack[data-rack="3"] input[name="pal-rack-3-broke"][value="p1"]')
      .check();
    await page.locator('input[name="pal-rack-3-flag"][value="breakAndRun"]').check();
    await expect(visible(page, '#pal-games-problem')).resolves.toBe(false);
    await page.locator('[data-action="save-games"]').click();
    await page.waitForFunction(() => window.__calls.length === 2);
    expect((await edits(page))[0].payload.games).toEqual([
      { winnerId: 'p2', flags: [] },
      { winnerId: 'p2', flags: [] },
      { winnerId: 'p1', flags: ['breakAndRun'], brokeId: 'p1' },
    ]);
  });

  run(
    'racks that moved on while it was open: refused, said, and opened again',
    { hash: M5 },
    async (page) => {
      await half(page, 'p2').click();
      await page.locator('[data-action="sheet-done"]').click();
      await page.waitForFunction(() => window.__calls.length === 1);
      await page.locator('#pal-live [data-action="edit-games"]').click();
      await page.locator('#pal-games').waitFor();
      await expect(page.locator('.pal-rack').count()).resolves.toBe(1);
      // The other phone scores a rack meanwhile (the editor isn't listening).
      await page.evaluate(() =>
        window.__push(
          'm5',
          {
            games: [
              { rack: 1, winnerId: 'p2', flags: [], requestId: 'x' },
              { rack: 2, winnerId: 'p1', flags: [], requestId: 'y' },
            ],
            gamesVersion: 2,
            score: { p1: 1, p2: 1 },
          },
          true
        )
      );
      await winner(page, 1, 'p1').click();
      await page.locator('[data-action="save-games"]').click();
      await expect(text(page, '#pal-match-error')).resolves.toBe(
        'The racks changed since you opened them (on another phone, or by an admin). Open them again.'
      );
      // The editor is drawn again from what the server holds now.
      await page.waitForFunction(() => document.querySelectorAll('.pal-rack').length === 2);
      await expect(pressed(page, 1, 'p2')).resolves.toBe('true');
      await expect(pressed(page, 2, 'p1')).resolves.toBe('true');
      await page.locator('[data-action="cancel-games"]').click();
      await page.locator('#pal-live').waitFor();
      await expect(digits(page, 'p1')).resolves.toBe('1');
    }
  );

  run('needs a connection: offline, nothing is sent and it says so', { hash: M5 }, async (page) => {
    await half(page, 'p2').click();
    await page.locator('[data-action="sheet-done"]').click();
    await page.waitForFunction(() => window.__calls.length === 1);
    await page.locator('#pal-live [data-action="edit-games"]').click();
    await page.locator('#pal-games').waitFor();
    await winner(page, 1, 'p1').click();
    await page.context().setOffline(true);
    await page.locator('[data-action="save-games"]').click();
    await expect(text(page, '#pal-match-error')).resolves.toBe(
      'Saving racks needs a connection. Try again when you are back online.'
    );
    expect(await edits(page)).toEqual([]);
    // Back online, the same edit goes.
    await page.context().setOffline(false);
    await page.locator('[data-action="save-games"]').click();
    await page.waitForFunction(() => window.__calls.length === 2);
    expect((await edits(page))[0].payload.games).toEqual([{ winnerId: 'p1', flags: [] }]);
  });

  run(
    'an admin edits a final match: held to a winner, its score and result following',
    { uid: 'lea', claims: APP_ADMIN, hash: M6 },
    async (page) => {
      await page.locator('#pal-match-card .pal-sides').waitFor();
      await expect(page.locator('.pal-side-score').allInnerTexts()).resolves.toEqual(['3', '1']);
      await expect(text(page, '.pal-result')).resolves.toBe('Bob Marsh won.');
      // The steppers don't edit a match with racks: it is the games' editor.
      await expect(visible(page, '[data-action="edit"]')).resolves.toBe(false);
      await page.locator('[data-action="edit-games"]').click();
      await page.locator('#pal-games').waitFor();
      await expect(page.locator('.pal-rack').count()).resolves.toBe(4);
      await expect(text(page, '#pal-games-score')).resolves.toBe('Bob Marsh 3 : Ann Lee 1');
      await expect(pressed(page, 4, 'p2')).resolves.toBe('true');
      await expect(page.locator('.pal-rack[data-rack="1"] summary').innerText()).resolves.toBe(
        'Stats and break (1)'
      );

      // Rack 3 to Ann: she is at her race, so a rack 4 can't follow.
      await winner(page, 3, 'p1').click();
      await expect(problem(page)).resolves.toBe(
        'Ann Lee reached their race (2) at rack 3: rack 4 can’t follow it.'
      );
      await page.locator('[data-action="save-games"]').click({ force: true });
      expect(await edits(page)).toEqual([]);
      // Left short of a race, a recorded match has no winner.
      await page.locator('.pal-rack[data-rack="4"] [data-action="remove-rack"]').click();
      await page.locator('.pal-rack[data-rack="3"] [data-action="remove-rack"]').click();
      await expect(problem(page)).resolves.toBe(
        'Nobody has won yet: Bob Marsh needs 3 and Ann Lee needs 2. A recorded match must end with a winner.'
      );
      await expect(saveDisabled(page)).resolves.toBe('true');
      await page.locator('[data-action="add-rack"]').click();
      await winner(page, 3, 'p1').click();
      await expect(visible(page, '#pal-games-problem')).resolves.toBe(false);
      await page.locator('[data-action="save-games"]').click();
      await page.locator('#pal-match-status:not(.hidden)').waitFor();
      expect(await edits(page)).toEqual([
        {
          name: 'palaestraEditGames',
          payload: {
            matchId: 'm6',
            version: 4,
            games: [
              { winnerId: 'p2', flags: ['breakAndRun'] },
              { winnerId: 'p1', flags: [] },
              { winnerId: 'p1', flags: [] },
            ],
          },
        },
      ]);
      // The match is drawn again from the server's answer: Ann won 2–1.
      await expect(text(page, '#pal-match-status')).resolves.toBe('Saved 3 racks.');
      await expect(page.locator('.pal-side-score').allInnerTexts()).resolves.toEqual(['1', '2']);
      await expect(text(page, '.pal-result')).resolves.toBe('Ann Lee won.');
    }
  );

  run('only the admins edit a recorded match’s racks, not a player', { hash: M6 }, async (page) => {
    await page.locator('#pal-match-card .pal-sides').waitFor();
    await expect(visible(page, '[data-action="edit-games"]')).resolves.toBe(false);
    await expect(visible(page, '[data-action="edit"]')).resolves.toBe(false);
  });

  run(
    'a final match entered by its score still has its steppers, not the editor',
    { uid: 'lea', claims: APP_ADMIN, hash: `${TUE}/m1` },
    async (page) => {
      await page.locator('#pal-match-card .pal-sides').waitFor();
      await expect(visible(page, '[data-action="edit"]')).resolves.toBe(true);
      await expect(visible(page, '[data-action="edit-games"]')).resolves.toBe(false);
    }
  );
});

describe('bad Wi-Fi (P-304)', () => {
  const M5 = '#league/win/matches/m5';
  const half = (page, id) => page.locator(`.pal-half[data-player="${id}"]`);
  const digits = (page, id) => text(page, `.pal-half[data-player="${id}"] .pal-half-score`);
  const sign = (page) => text(page, '#pal-sync');
  const offline = (page, off) => page.context().setOffline(off);
  // A rack tapped and its sheet closed, with flags.
  async function rack(page, id, flags = []) {
    await half(page, id).click();
    for (const flag of flags) {
      await page.locator(`input[name="pal-flag"][value="${flag}"]`).check();
    }
    await page.locator('[data-action="sheet-done"]').click();
  }
  const sent = async (page) =>
    (await calls(page)).map(({ name, payload }) => {
      const { requestId, ...rest } = payload;
      expect(requestId === undefined || /^[0-9a-f]{24}$/.test(requestId)).toBe(true);
      return { name, ...rest };
    });
  const until = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 8000 });

  run(
    'three racks and Finish scored offline, the page reloaded offline, then online: final, each call sent once',
    { hash: M5, shell: true },
    async (page) => {
      await page.locator('#pal-live').waitFor();
      await expect(visible(page, '#pal-sync')).resolves.toBe(false);
      await offline(page, true);
      await expect(sign(page)).resolves.toBe('Offline');

      // Bob's break-and-run, then Ann twice: she reaches her race of 2.
      await rack(page, 'p2', ['breakAndRun']);
      await rack(page, 'p1');
      await rack(page, 'p1', ['breakIn']);
      await expect(sign(page)).resolves.toBe('Offline · 3 waiting');
      await expect(text(page, '#pal-live-waiting')).resolves.toBe(
        'Waiting to be sent: 3 racks. They go when you are back online.'
      );
      await expect(digits(page, 'p1')).resolves.toBe('2');
      await expect(digits(page, 'p2')).resolves.toBe('1');
      // Scored, marked as waiting: every won pip is outlined.
      await expect(page.locator('.pal-pip-waiting').count()).resolves.toBe(3);
      await expect(text(page, '#pal-live-break')).resolves.toBe(
        'Ann Lee has reached their race. Finish the match.'
      );

      // Finish waits on the phone too.
      await page.locator('[data-action="finish"]').click();
      await page.locator('.pal-confirm [data-action="confirm"]').click();
      await expect(text(page, '#pal-match-status')).resolves.toBe(
        'The result is saved on this phone. It goes when you are back online.'
      );
      await expect(page.locator('.pal-confirm').count()).resolves.toBe(0);
      await expect(text(page, '#pal-live-break')).resolves.toBe(
        'Finished. The result is waiting to be sent.'
      );
      await expect(visible(page, '[data-action="finish"]')).resolves.toBe(false);
      await expect(half(page, 'p2').isDisabled()).resolves.toBe(true);
      await expect(sign(page)).resolves.toBe('Offline · 4 waiting');
      expect(await calls(page)).toEqual([]);

      // Reloaded with no connection, its token too old to refresh: the page
      // opens on the claims kept from before, and the queue is still there.
      await page.evaluate(() => window.sessionStorage.setItem('__tokenFails', '1'));
      await page.reload();
      await page.locator('#pal-live').waitFor();
      await expect(sign(page)).resolves.toBe('Offline · 4 waiting');
      await expect(digits(page, 'p1')).resolves.toBe('2');
      await expect(text(page, '#pal-live-break')).resolves.toBe(
        'Finished. The result is waiting to be sent.'
      );
      expect(await calls(page)).toEqual([]);

      // Back online: sent in order, once each, and the match is final.
      await offline(page, false);
      await page.locator('#pal-match-card .pal-result').waitFor({ timeout: 8000 });
      await expect(text(page, '.pal-result')).resolves.toBe('Ann Lee won.');
      expect(await sent(page)).toEqual([
        {
          name: 'palaestraRecordGame',
          matchId: 'm5',
          rack: 1,
          winnerId: 'p2',
          flags: ['breakAndRun'],
        },
        { name: 'palaestraRecordGame', matchId: 'm5', rack: 2, winnerId: 'p1', flags: [] },
        {
          name: 'palaestraRecordGame',
          matchId: 'm5',
          rack: 3,
          winnerId: 'p1',
          flags: ['breakIn'],
        },
        { name: 'palaestraRecordResult', matchId: 'm5', score: { p1: 2, p2: 1 } },
      ]);
      const m5 = await page.evaluate(() => window.__data.palaestra_matches.m5);
      expect(m5).toMatchObject({ status: 'final', winnerId: 'p1', score: { p1: 2, p2: 1 } });
      expect(m5.games.map((g) => g.flags)).toEqual([['breakAndRun'], [], ['breakIn']]);
      await expect(visible(page, '#pal-sync')).resolves.toBe(false);
      await expect(
        page.evaluate(() => Object.keys(window.localStorage).filter((k) => /outbox/.test(k)))
      ).resolves.toEqual([]);
    }
  );

  // #1062: a reload can say "online" to the page going away, between its
  // beforeunload and pagehide. That page sends nothing: its answers would be lost.
  run(
    'a page going away sends nothing when it hears it is online; scoring again on it sends all',
    { hash: M5 },
    async (page) => {
      await page.locator('#pal-live').waitFor();
      await offline(page, true);
      await rack(page, 'p2');
      await rack(page, 'p1');
      await expect(sign(page)).resolves.toBe('Offline · 2 waiting');

      await page.evaluate(() => window.dispatchEvent(new Event('beforeunload')));
      await offline(page, false);
      await page.waitForTimeout(300);
      expect(await calls(page)).toEqual([]);
      await expect(sign(page)).resolves.toBe('Syncing (2)');

      // It stayed after all: the next rack scored sends the three, in order.
      await rack(page, 'p1');
      await until(page, () => window.__calls.length === 3);
      expect((await sent(page)).map((c) => [c.rack, c.winnerId])).toEqual([
        [1, 'p2'],
        [2, 'p1'],
        [3, 'p1'],
      ]);
      await until(page, () => document.getElementById('pal-sync').classList.contains('hidden'));
    }
  );

  run(
    'a queued rack the other phone took meanwhile is dropped with a notice, and the one queued after it',
    { hash: M5 },
    async (page) => {
      await page.locator('#pal-live').waitFor();
      await offline(page, true);
      await rack(page, 'p2');
      await rack(page, 'p1');
      await expect(sign(page)).resolves.toBe('Offline · 2 waiting');
      // Meanwhile Ann's phone, online, scored rack 1 for Ann.
      await page.evaluate(() =>
        window.__push(
          'm5',
          {
            games: [{ rack: 1, winnerId: 'p1', flags: [], requestId: 'ann-phone' }],
            score: { p1: 1, p2: 0 },
            gamesVersion: 1,
          },
          true
        )
      );
      await offline(page, false);
      await until(
        page,
        (w) => document.getElementById('pal-match-status').textContent === w,
        'Rack 1 is scored already: Ann Lee won it. Yours was dropped, and the call queued after it.'
      );
      // Only rack 1 went: rack 2 was made on top of it.
      expect((await sent(page)).map((c) => c.rack)).toEqual([1]);
      await expect(digits(page, 'p1')).resolves.toBe('1');
      await expect(digits(page, 'p2')).resolves.toBe('0');
      await expect(visible(page, '#pal-sync')).resolves.toBe(false);
      await expect(visible(page, '#pal-live-waiting')).resolves.toBe(false);
    }
  );

  run(
    'a refusal nobody was there to hear is said when the match is next opened',
    { hash: M5 },
    async (page) => {
      await page.locator('#pal-live').waitFor();
      await offline(page, true);
      await rack(page, 'p2');
      await page.evaluate(() =>
        window.__push(
          'm5',
          { games: [{ rack: 1, winnerId: 'p1', flags: [] }], score: { p1: 1, p2: 0 } },
          true
        )
      );
      // Off to the list, then back online: the refusal comes with nobody scoring.
      await page.evaluate(() => (window.location.hash = '#league/win/matches'));
      await page.locator('#pal-matches-list-view:not(.hidden)').waitFor();
      await offline(page, false);
      await until(page, () => window.__calls.length === 1);
      await until(page, () => document.getElementById('pal-sync').classList.contains('hidden'));
      await page.evaluate(() => (window.location.hash = '#league/win/matches/m5'));
      await expect(text(page, '#pal-match-error')).resolves.toBe(
        'Rack 1 is scored already: Ann Lee won it. Yours was dropped.'
      );
    }
  );

  run('a call whose answer was lost is sent again and done once', { hash: M5 }, async (page) => {
    await page.locator('#pal-live').waitFor();
    await page.evaluate(() => (window.__lose = 1));
    await rack(page, 'p2');
    await until(page, () => window.__calls.length === 1);
    await expect(sign(page)).resolves.toBe('Syncing (1)');
    // Sent again after a wait; the server knew it (the same request): done.
    await until(page, () => window.__calls.length === 2);
    await until(page, () => document.getElementById('pal-sync').classList.contains('hidden'));
    const [first, again] = await calls(page);
    expect(again).toEqual(first);
    const m5 = await page.evaluate(() => window.__data.palaestra_matches.m5);
    expect(m5.games).toHaveLength(1);
    await expect(digits(page, 'p2')).resolves.toBe('1');
  });

  // #1079: an undo takes back only the rack its phone saw.
  const again = 'Rack 1 was scored again since: it is someone else’s now. Yours was dropped';
  for (const [what, requestId] of [
    ['a tapped rack', 'ann-phone-1'],
    ['a rack the games editor wrote', undefined],
  ]) {
    run(
      `an undo of ${what} queued offline leaves the one the other phone scored since, and says so`,
      { hash: M5 },
      async (page) => {
        const push = (winnerId, id, version, quiet) =>
          page.evaluate(
            ([w, rid, v, q]) =>
              window.__push(
                'm5',
                {
                  games: [{ rack: 1, winnerId: w, flags: [], ...(rid ? { requestId: rid } : {}) }],
                  score: { p1: w === 'p1' ? 1 : 0, p2: w === 'p2' ? 1 : 0 },
                  gamesVersion: v,
                },
                q
              ),
            [winnerId, id, version, quiet]
          );
        const score = async () => [await digits(page, 'p1'), await digits(page, 'p2')];
        await page.locator('#pal-live').waitFor();
        await push('p1', requestId, 1);
        await page.locator('[data-action="undo-last"]:not(.hidden)').waitFor();
        await offline(page, true);
        await page.locator('[data-action="undo-last"]').click();
        await expect(sign(page)).resolves.toBe('Offline · 1 waiting');
        await expect(score()).resolves.toEqual(['0', '0']);
        // Rack 1 scored again on top of the undo, for Ann.
        await rack(page, 'p1');
        await expect(sign(page)).resolves.toBe('Offline · 2 waiting');

        // Meanwhile Bob's phone took rack 1 back and scored it for Bob. Heard
        // here before the undo goes, it shows as it is.
        await push('p2', 'bob-phone-1', 3);
        await until(
          page,
          () => document.querySelector('[data-player="p2"] .pal-half-score').textContent === '1'
        );
        await expect(score()).resolves.toEqual(['0', '1']);

        await offline(page, false);
        await until(
          page,
          (w) => document.getElementById('pal-match-status').textContent === w,
          `${again}, and the call queued after it.`
        );
        expect(await calls(page)).toEqual([
          {
            name: 'palaestraUndoGame',
            payload: { matchId: 'm5', rack: 1, requestId: requestId || null },
          },
        ]);
        await expect(score()).resolves.toEqual(['0', '1']);
        const m5 = await page.evaluate(() => window.__data.palaestra_matches.m5);
        expect(m5.games.map((g) => g.requestId)).toEqual(['bob-phone-1']);
        await expect(visible(page, '#pal-sync')).resolves.toBe(false);
      }
    );
  }

  run(
    'an undo whose answer was lost, sent again, leaves the rack scored in between',
    { hash: M5 },
    async (page) => {
      await page.locator('#pal-live').waitFor();
      await rack(page, 'p1');
      await until(page, () => document.getElementById('pal-sync').classList.contains('hidden'));
      await page.evaluate(() => (window.__lose = 1));
      await page.locator('[data-action="undo-last"]').click();
      await until(page, () => window.__calls.length === 2);
      // The undo was taken, its answer lost; Bob's phone scores rack 1 for Bob.
      await page.evaluate(() =>
        window.__push(
          'm5',
          {
            games: [{ rack: 1, winnerId: 'p2', flags: [], requestId: 'bob-phone-1' }],
            score: { p1: 0, p2: 1 },
            gamesVersion: 3,
          },
          true
        )
      );
      await until(
        page,
        (w) => document.getElementById('pal-match-status').textContent === w,
        `${again}.`
      );
      const [, first, second] = await calls(page);
      expect(second).toEqual(first);
      await expect(digits(page, 'p2')).resolves.toBe('1');
      await expect(digits(page, 'p1')).resolves.toBe('0');
    }
  );

  run(
    'Undo last rack takes a queued rack back from the queue, offline',
    { hash: M5 },
    async (page) => {
      await page.locator('#pal-live').waitFor();
      await offline(page, true);
      await rack(page, 'p2');
      await rack(page, 'p1');
      await page.locator('[data-action="undo-last"]').click();
      await expect(text(page, '#pal-match-status')).resolves.toBe('Took back rack 2.');
      await expect(sign(page)).resolves.toBe('Offline · 1 waiting');
      await expect(digits(page, 'p1')).resolves.toBe('0');
      await offline(page, false);
      await until(page, () => document.getElementById('pal-sync').classList.contains('hidden'));
      expect((await sent(page)).map((c) => [c.name, c.rack])).toEqual([['palaestraRecordGame', 1]]);
    }
  );

  run(
    'Start is held offline, and goes once back online',
    { hash: '#league/win/matches/new' },
    async (page) => {
      await page.locator('#pal-setup-opponent').selectOption('p2');
      await page.locator('input[name="pal-setup-break"]').nth(1).check();
      await offline(page, true);
      await page.locator('#pal-match-setup [type=submit]').click();
      await expect(text(page, '#pal-setup-error')).resolves.toBe(
        'Starting a match needs a connection: the server sets the race. Try again when you are back online.'
      );
      expect(await calls(page)).toEqual([]);
      await offline(page, false);
      await page.locator('#pal-match-setup [type=submit]').click();
      await page.locator('#pal-match-card').waitFor();
      expect((await calls(page)).map((c) => c.name)).toEqual(['palaestraStartMatch']);
    }
  );

  run(
    'void, the quick result and Edit games say they need a connection, and send nothing',
    { hash: M5 },
    async (page) => {
      await page.locator('#pal-live').waitFor();
      await offline(page, true);
      await page.locator('[data-action="void"]').click();
      await page.locator('.pal-confirm [data-action="confirm"]').click();
      await expect(text(page, '#pal-match-error')).resolves.toBe(
        'Voiding a match needs a connection. Try again when you are back online.'
      );
      await page.locator('.pal-confirm button:not([data-action])').click();
      await quickResult(page);
      await step(page, 'p1', 'up', 2);
      await page.locator('[data-action="submit-score"]').click();
      await page.locator('.pal-confirm [data-action="confirm"]').click();
      await expect(text(page, '#pal-match-error')).resolves.toBe(
        'The final score needs a connection. Try again when you are back online.'
      );
      await page.locator('.pal-confirm button:not([data-action])').click();
      await page.locator('[data-action="cancel-score"]').click();
      await rack(page, 'p2');
      await page.locator('#pal-live [data-action="edit-games"]').click();
      await expect(text(page, '#pal-match-error')).resolves.toBe(
        'Editing racks needs a connection. Try again when you are back online.'
      );
      await expect(visible(page, '#pal-games')).resolves.toBe(false);
      expect(await calls(page)).toEqual([]);
    }
  );

  run(
    'reads offline: persistence asked for in every tab, before the first read',
    { hash: M5 },
    async (page) => {
      await page.locator('#pal-live').waitFor();
      await expect(page.evaluate(() => window.__persistence)).resolves.toEqual({
        settings: { synchronizeTabs: true },
        readsBefore: 0,
      });
    }
  );
});
