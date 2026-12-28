'use strict';

/**
 * The Palaestra's Leagues screen and a league's page (planning/the-palaestra-
 * design.md §13.1 to §13.3; P-202 / #959) in headless Chrome, on the real page
 * and scripts with Firebase stubbed by a small in-memory Firestore and the
 * three league callables: an app admin makes a league from the Leagues screen,
 * adds players to it, removes one, and saves its settings; the league page's
 * tabs, its Players tab with each member's tier, and who sees Settings and the
 * add and remove buttons (an app admin, a league's admin, never a plain
 * member). On a phone it doesn't scroll sideways and its controls are 48 px.
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest palaestra-leagues-page --verbose
 */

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
const APP_ADMIN = { apps: ['palaestra'], roles: { palaestra: 'admin' }, passkey: true };
const PLAYER = { apps: ['palaestra'] };

const stat = { matches: 0, matchesWon: 0, breakAndRuns: 0, breakIns: 0, moneyScratches: 0 };
const player = (name, over = {}) => ({
  name,
  nickname: null,
  uid: null,
  seedRating: 400,
  displayRating: 400,
  provisional: true,
  games: 0,
  leagueIds: [],
  stats: stat,
  ...over,
});
const PLAYERS = {
  p1: player('Ann Lee', { uid: 'u-ann', displayRating: 455.2, games: 41, leagueIds: ['tue'] }),
  p2: player('Bob Marsh', { nickname: 'The Shark', displayRating: 650, leagueIds: ['tue'] }),
  p3: player('Cy Young', { uid: 'u-cy', displayRating: 310, games: 12, leagueIds: ['tue'] }),
  p4: player('Dee Wu', { displayRating: 520 }),
  p5: player('Eli Fox', { displayRating: 380 }),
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
    admins: ['lea', 'u-ann'],
    playerIds: ['p1', 'p2', 'p3'],
    memberUids: ['u-ann', 'u-cy'],
    settings: DEFAULTS,
    currentCycle: 1,
  },
  thu: {
    name: 'Thursday 9-ball',
    status: 'archived',
    admins: ['lea'],
    playerIds: [],
    memberUids: [],
    settings: DEFAULTS,
    currentCycle: 1,
  },
};

// The league in cycle 4, as the overdue report lists it (P-402): Ann is more
// behind than Bob, so she forfeits; Bob and Cy are level, so it is waived.
const OVERDUE = [
  {
    pairingId: 'p1_p2',
    a: 'p1',
    b: 'p2',
    aName: 'Ann Lee',
    bName: 'Bob Marsh',
    played: 0,
    owed: 3,
    aBehind: 3,
    bBehind: 1,
    suggest: 'forfeitA',
    liveMatchId: null,
  },
  {
    pairingId: 'p2_p3',
    a: 'p2',
    b: 'p3',
    aName: 'Bob Marsh',
    bName: 'Cy Young',
    played: 1,
    owed: 2,
    aBehind: 2,
    bBehind: 2,
    suggest: 'waive',
    liveMatchId: null,
  },
];

// Firebase, stubbed: a signed-in user with a token's claims; collections that
// answer doc().get(), where(array-contains), orderBy and limit; and the three
// league callables, which change the in-memory data as the server would and
// answer with a message (or fail with `callError`). Calls are in window.__calls
// and reads in window.__queries.
function stub({ uid, claims, players, leagues, callError }) {
  const queries = [];
  const calls = [];
  window.__queries = queries;
  window.__calls = calls;
  window.__data = { palaestra_players: players, palaestra_leagues: leagues };
  const data = window.__data;
  // Each league's pairings (P-401): every pair of its players; Tuesday's
  // Ann and Bob have played once.
  Object.keys(leagues).forEach((leagueId) => {
    const ids = leagues[leagueId].playerIds || [];
    const rows = {};
    ids.forEach((a, i) =>
      ids.slice(i + 1).forEach((b) => {
        const [x, y] = a < b ? [a, b] : [b, a];
        rows[`${x}_${y}`] = {
          a: x,
          b: y,
          played: leagueId === 'tue' && x === 'p1' && y === 'p2' ? 1 : 0,
        };
      })
    );
    data[`palaestra_leagues/${leagueId}/pairings`] = rows;
  });
  const snapshot = (docs) => ({
    size: docs.length,
    empty: docs.length === 0,
    docs,
    forEach: (fn) => docs.forEach(fn),
  });
  const makeQuery = (name, filters, order, max) => ({
    orderBy: (field) => makeQuery(name, filters, field, max),
    where: (field, op, value) => makeQuery(name, [...filters, { field, op, value }], order, max),
    limit: (n) => makeQuery(name, filters, order, n),
    get() {
      queries.push({ name, filters, order, limit: max });
      if (window.__failReads)
        return Promise.reject(new Error('Missing or insufficient permissions.'));
      const rows = data[name] || {};
      const ids = Object.keys(rows)
        .filter((id) =>
          filters.every(
            (f) => f.op === 'array-contains' && (rows[id][f.field] || []).includes(f.value)
          )
        )
        .sort((a, b) =>
          order ? String(rows[a][order]).localeCompare(String(rows[b][order])) : a < b ? -1 : 1
        );
      return Promise.resolve(
        snapshot(
          ids.slice(0, max).map((id) => ({ id, data: () => JSON.parse(JSON.stringify(rows[id])) }))
        )
      );
    },
  });
  const collection = (name) => ({
    ...makeQuery(name, [], null, undefined),
    doc: (id) => ({
      collection: (sub) => collection(`${name}/${id}/${sub}`),
      get() {
        queries.push({ name, doc: id });
        if (window.__failReads)
          return Promise.reject(new Error('Missing or insufficient permissions.'));
        const row = (data[name] || {})[id];
        return Promise.resolve({ id, exists: !!row, data: () => JSON.parse(JSON.stringify(row)) });
      },
    }),
  });

  const handlers = {
    palaestraCreateLeague(payload) {
      const id = `new${Object.keys(data.palaestra_leagues).length}`;
      data.palaestra_leagues[id] = {
        name: payload.name,
        status: 'active',
        admins: [],
        playerIds: [],
        memberUids: [],
        settings: { ...window.__defaults },
        currentCycle: 1,
      };
      return { message: `Made the league ${payload.name}.`, data: { league: { id } } };
    },
    palaestraUpdateLeague(payload) {
      const league = data.palaestra_leagues[payload.leagueId];
      league.name = payload.name;
      league.status = payload.status;
      league.settings = { ...league.settings, ...payload.settings };
      league.admins = payload.admins;
      return { message: `Updated ${league.name}.`, data: { league: { id: payload.leagueId } } };
    },
    palaestraSetLeaguePlayers(payload) {
      const league = data.palaestra_leagues[payload.leagueId];
      (payload.add || []).forEach((id) => {
        league.playerIds.push(id);
        data.palaestra_players[id].leagueIds.push(payload.leagueId);
      });
      (payload.remove || []).forEach((id) => {
        league.playerIds = league.playerIds.filter((p) => p !== id);
        data.palaestra_players[id].leagueIds = data.palaestra_players[id].leagueIds.filter(
          (l) => l !== payload.leagueId
        );
      });
      return { message: `${league.name}: changed.`, data: {} };
    },
    // The overdue sweep (P-402): the report lists `window.__overdue`; applying
    // takes the rows it can off it and says what it did, as the server does.
    palaestraOverdueReport() {
      const rows = window.__overdue.map((r) => ({ ...r }));
      return {
        message: `${rows.length} pairings owe 2 or more past cycles in Tuesday 8-ball.`,
        data: {
          leagueId: 'tue',
          name: 'Tuesday 8-ball',
          currentCycle: 4,
          status: 'active',
          threshold: 2,
          rows,
        },
      };
    },
    palaestraApplySweep(payload) {
      let forfeits = 0;
      let waivers = 0;
      const rows = payload.rows.map((r) => {
        if (r.choice === 'leave') return { ...r, status: 'left' };
        const row = window.__overdue.find((o) => o.pairingId === r.pairingId);
        if (!row || row.owed !== r.owed) {
          return { ...r, status: 'refused', reason: 'It has moved since the report.' };
        }
        window.__overdue = window.__overdue.filter((o) => o.pairingId !== r.pairingId);
        if (r.choice === 'waive') waivers += r.owed;
        else forfeits += r.owed;
        return {
          ...r,
          status: 'applied',
          forfeits: r.choice === 'waive' ? 0 : r.owed,
          waivers: r.choice === 'waive' ? r.owed : 0,
        };
      });
      const applied = rows.filter((r) => r.status === 'applied').length;
      return {
        message: `Swept ${applied} pairings in Tuesday 8-ball: ${forfeits} forfeits and ${waivers} waivers.`,
        data: { leagueId: 'tue', applied, forfeits, waivers, rows },
      };
    },
    palaestraAdvanceCycle(payload) {
      const league = data.palaestra_leagues[payload.leagueId];
      league.currentCycle = (league.currentCycle || 1) + 1;
      return {
        message: `${league.name} is in cycle ${league.currentCycle} now.`,
        data: { currentCycle: league.currentCycle },
      };
    },
  };
  const httpsCallable = (name) => (payload) => {
    calls.push({ name, payload: JSON.parse(JSON.stringify(payload)) });
    if (callError) return Promise.reject(new Error(callError));
    return Promise.resolve({ data: { success: true, ...handlers[name](payload) } });
  };
  const user = uid
    ? {
        uid,
        displayName: 'Tester',
        email: 'tester@example.com',
        getIdTokenResult: () => Promise.resolve({ claims }),
      }
    : null;
  window.firebase = {
    auth: () => ({ onAuthStateChanged: (cb) => cb(user), signOut: () => Promise.resolve() }),
    firestore: () => ({ collection }),
    functions: () => ({ httpsCallable }),
    analytics: () => ({ logEvent() {} }),
  };
}

async function openPage({
  screen = DESKTOP,
  uid = 'boss',
  claims = APP_ADMIN,
  failReads,
  hash,
  callError,
  overdue = OVERDUE,
}) {
  const context = await browser.newContext(screen);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/__/firebase/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' })
  );
  await page.route(`${origin}/`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>The Grand Hall</title>' })
  );
  await page.addInitScript(
    (options) => {
      window.__failReads = options.failReads;
      window.__defaults = options.defaults;
      window.__overdue = options.overdue;
    },
    { failReads, defaults: DEFAULTS, overdue }
  );
  await page.addInitScript(stub, {
    uid,
    claims,
    players: PLAYERS,
    leagues: LEAGUES,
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
const members = (page) => page.locator('#pal-league-members .pal-player-name').allInnerTexts();
const visible = (page, selector) => page.locator(selector).isVisible();
const tabs = (page) => page.locator('#pal-league-tabs [data-tab]:not(.hidden)').allInnerTexts();
const TUE = '#league/tue/players';

describe('the Leagues screen', () => {
  run(
    'an app admin opens Leagues from home: every league, with its status and counts',
    {},
    async (page) => {
      const entry = page.locator('[data-entry="leagues"]');
      await entry.waitFor();
      // It is a button like Players now, not a "coming soon" one.
      await expect(entry.getAttribute('aria-disabled')).resolves.toBeNull();
      await expect(entry.innerText()).resolves.toBe('Leagues');
      await entry.click();
      await page.locator('#pal-leagues-list .pal-league').first().waitFor();
      expect(page.url()).toMatch(/#leagues$/);
      await expect(
        page.locator('#pal-leagues-list .pal-league-name').allInnerTexts()
      ).resolves.toEqual(['Thursday 9-ball', 'Tuesday 8-ball']);
      await expect(page.locator('#pal-leagues-count').innerText()).resolves.toBe('2 leagues');
      await expect(
        page.locator('#pal-leagues-list .pal-league[data-id="tue"] .pal-tag').allInnerTexts()
      ).resolves.toEqual(['Active', '3 players', '2 admins']);
      await expect(
        page.locator('#pal-leagues-list .pal-league[data-id="thu"] .pal-tag').first().innerText()
      ).resolves.toBe('Archived');
      await page.locator('#pal-leagues-back').click();
      await page.locator('#pal-home:not(.hidden)').waitFor();
    }
  );

  run(
    'a player never gets it: its address is home and no league list is read',
    { claims: PLAYER, uid: 'zed', hash: '#leagues' },
    async (page) => {
      await page.locator('#pal-home:not(.hidden)').waitFor();
      await expect(visible(page, '#pal-leagues-page')).resolves.toBe(false);
      await expect(visible(page, '[data-entry="leagues"]')).resolves.toBe(false);
    }
  );

  run(
    'a league made from it opens on its Players tab with what was done said',
    { hash: '#leagues' },
    async (page) => {
      await page.locator('#pal-leagues-list .pal-league').first().waitFor();
      await page.locator('#pal-leagues-add').click();
      await expect(visible(page, '#pal-league-new')).resolves.toBe(true);
      await page.locator('#pal-f-league-name').fill('  Friday 10-ball ');
      await page.locator('#pal-league-new button[type=submit]').click();
      await page.locator('#pal-league:not(.hidden)').waitFor();
      await page.locator('#pal-league-title:not(:empty)').waitFor();
      expect((await calls(page))[0]).toEqual({
        name: 'palaestraCreateLeague',
        payload: { name: 'Friday 10-ball' },
      });
      expect(page.url()).toMatch(/#league\/new2\/players$/);
      await expect(page.locator('#pal-league-title').textContent()).resolves.toBe('Friday 10-ball');
      await expect(page.locator('#pal-league-status').innerText()).resolves.toBe(
        'Made the league Friday 10-ball. Add its players next.'
      );
      await expect(page.locator('#pal-league-members-empty').innerText()).resolves.toMatch(
        /^No players yet\. Add the players/
      );
    }
  );

  run(
    'a refusal is shown in the form, which stays open',
    { hash: '#leagues', callError: 'Only a Palaestra admin may make a league.' },
    async (page) => {
      await page.locator('#pal-leagues-list .pal-league').first().waitFor();
      await page.locator('#pal-leagues-add').click();
      await page.locator('#pal-f-league-name').fill('X');
      await page.locator('#pal-league-new button[type=submit]').click();
      await expect(page.locator('#pal-league-new [role=alert]').innerText()).resolves.toBe(
        'Only a Palaestra admin may make a league.'
      );
      await expect(visible(page, '#pal-league-new')).resolves.toBe(true);
      await page.keyboard.press('Escape');
      await expect(visible(page, '#pal-league-new')).resolves.toBe(false);
    }
  );
});

describe('a league’s page', () => {
  run(
    'opens from home, and its tabs and Players tab show members with their tier',
    {},
    async (page) => {
      await page.locator('.pal-league[data-id="tue"] a').click();
      await page.locator('#pal-league-title:not(:empty)').waitFor();
      expect(page.url()).toMatch(/#league\/tue$/);
      await expect(page.locator('#pal-league-title').textContent()).resolves.toBe('Tuesday 8-ball');
      await expect(tabs(page)).resolves.toEqual([
        'Standings',
        'Matches',
        'Players',
        'Tournaments',
        'Maintenance',
        'Audit',
        'Settings',
      ]);
      await expect(page.locator('#pal-league-tabs [aria-selected=true]').innerText()).resolves.toBe(
        'Standings'
      );
      await expect(visible(page, '#pal-tab-standings')).resolves.toBe(true);
      await expect(page.locator('#pal-tab-standings .pal-empty-title').innerText()).resolves.toBe(
        'No standings yet.'
      );

      await page.locator('[data-tab="players"]').click();
      await page.locator('#pal-league-members .pal-player').first().waitFor();
      expect(page.url()).toMatch(/#league\/tue\/players$/);
      await expect(visible(page, '#pal-tab-standings')).resolves.toBe(false);
      await expect(members(page)).resolves.toEqual(['Ann Lee', 'Bob Marsh', 'Cy Young']);
      await expect(
        page.locator('.pal-player[data-id="p1"] .pal-tag').allInnerTexts()
      ).resolves.toEqual(['Tier 5 · Barracuda', '455 rating']);
      // Provisional is said in words, with its progress.
      await expect(
        page.locator('.pal-player[data-id="p3"] .pal-tag').allInnerTexts()
      ).resolves.toEqual(['Tier 2 · Guppy', '310 rating', 'Provisional · 12/30 games']);
      await expect(
        page.locator('.pal-player[data-id="p2"] .pal-nickname').innerText()
      ).resolves.toBe('“The Shark”');
      await expect(page.locator('#pal-league-tags .pal-tag').allInnerTexts()).resolves.toEqual([
        'App admin',
        'Active',
        '3 players',
      ]);
    }
  );

  run(
    'a league without matches says so, Tournaments are empty for now, and back leaves',
    { hash: '#league/tue/matches' },
    async (page) => {
      await page.locator('#pal-matches-empty:not(.hidden)').waitFor();
      await expect(page.locator('#pal-tab-matches .pal-empty-title').innerText()).resolves.toBe(
        'No matches yet.'
      );
      await expect(page.locator('#pal-matches-empty-text').innerText()).resolves.toBe(
        'Start one with New match: pick an opponent, see the race, and play.'
      );
      await page.locator('[data-tab="tournaments"]').click();
      await expect(page.locator('#pal-tab-tournaments .pal-empty-title').innerText()).resolves.toBe(
        'No tournaments yet.'
      );
      await page.locator('#pal-league-back').click();
      await page.locator('#pal-leagues-page:not(.hidden)').waitFor();
    }
  );

  run(
    'a league that can’t be read, or isn’t there, says so',
    { hash: '#league/nope' },
    async (page) => {
      await page.locator('#pal-league-error:not(.hidden)').waitFor();
      await expect(page.locator('#pal-league-error').innerText()).resolves.toBe(
        'The league couldn’t be loaded: There is no such league.'
      );
      await expect(visible(page, '#pal-league-tabs')).resolves.toBe(false);
    }
  );

  run(
    'a league whose read is refused says so',
    { hash: '#league/tue', failReads: true },
    async (page) => {
      await page.locator('#pal-league-error:not(.hidden)').waitFor();
      await expect(page.locator('#pal-league-error').innerText()).resolves.toMatch(
        /^The league couldn’t be loaded: Missing or insufficient permissions\./
      );
    }
  );
});

describe('who sees what', () => {
  run(
    'a plain member has no Settings tab, add or remove, and its address gives Standings',
    { claims: PLAYER, uid: 'u-cy', hash: '#league/tue/settings' },
    async (page) => {
      await page.locator('#pal-league-tabs:not(.hidden)').waitFor();
      await expect(tabs(page)).resolves.toEqual(['Standings', 'Matches', 'Players', 'Tournaments']);
      await expect(visible(page, '#pal-tab-settings')).resolves.toBe(false);
      await expect(visible(page, '#pal-tab-standings')).resolves.toBe(true);
      await page.locator('[data-tab="players"]').click();
      await page.locator('#pal-league-members .pal-player').first().waitFor();
      await expect(visible(page, '#pal-league-add')).resolves.toBe(false);
      await expect(page.locator('[data-action="remove"]').count()).resolves.toBe(0);
      await expect(page.locator('#pal-league-tags .pal-tag').first().innerText()).resolves.toBe(
        'Player'
      );
      await expect(page.locator('#pal-league-back').innerText()).resolves.toBe('← The Palaestra');
      // The league page asked for the league and its members, and no list of all players.
      const queries = await page.evaluate(() => window.__queries);
      expect(
        queries.filter((q) => q.name === 'palaestra_players').every((q) => q.filters.length)
      ).toBe(true);
    }
  );

  run(
    'a league’s admin has Settings, add and remove, but isn’t an app admin',
    { claims: PLAYER, uid: 'lea', hash: TUE },
    async (page) => {
      await page.locator('#pal-league-members .pal-player').first().waitFor();
      await expect(tabs(page)).resolves.toContain('Settings');
      await expect(visible(page, '#pal-league-add')).resolves.toBe(true);
      await expect(page.locator('[data-action="remove"]').count()).resolves.toBe(3);
      await expect(page.locator('#pal-league-tags .pal-tag').first().innerText()).resolves.toBe(
        'League admin'
      );
    }
  );

  run(
    'an archived league can’t have its players changed, and says how to',
    { hash: '#league/thu/players' },
    async (page) => {
      await page.locator('#pal-league-tabs:not(.hidden)').waitFor();
      await expect(visible(page, '#pal-league-add')).resolves.toBe(false);
      await expect(visible(page, '#pal-league-archived')).resolves.toBe(true);
      await expect(page.locator('#pal-league-members-empty').innerText()).resolves.toMatch(
        /^No players yet/
      );
    }
  );
});

describe('adding and removing players', () => {
  run(
    'the picker lists players not in the league, searches, and adds those ticked',
    { hash: TUE },
    async (page) => {
      await page.locator('#pal-league-members .pal-player').first().waitFor();
      await page.locator('#pal-league-add').click();
      await page.locator('#pal-picks .pal-pick').first().waitFor();
      await expect(page.locator('#pal-picks .pal-pick').allInnerTexts()).resolves.toEqual([
        'Dee Wu · Tier 6 · Marlin',
        'Eli Fox · Tier 3 · Perch',
      ]);
      // Nothing ticked: nothing to add.
      await expect(
        page.locator('#pal-league-picker button[type=submit]').isDisabled()
      ).resolves.toBe(true);
      await page.locator('#pal-f-pick-search').fill('eli');
      await expect(page.locator('#pal-picks .pal-pick').allInnerTexts()).resolves.toEqual([
        'Eli Fox · Tier 3 · Perch',
      ]);
      await page.locator('#pal-picks input').check();
      await page.locator('#pal-f-pick-search').fill('dee');
      await page.locator('#pal-picks input').first().check();
      // A ticked player stays listed when the search moves off them.
      await page.locator('#pal-f-pick-search').fill('');
      await expect(
        page.locator('#pal-league-picker button[type=submit]').innerText()
      ).resolves.toBe('Add 2 players');
      await page.locator('#pal-league-picker button[type=submit]').click();
      await page.waitForFunction(
        () => document.querySelectorAll('#pal-league-members .pal-player').length === 5
      );

      expect((await calls(page))[0]).toEqual({
        name: 'palaestraSetLeaguePlayers',
        payload: { leagueId: 'tue', add: ['p4', 'p5'] },
      });
      await expect(members(page)).resolves.toEqual([
        'Ann Lee',
        'Bob Marsh',
        'Cy Young',
        'Dee Wu',
        'Eli Fox',
      ]);
      await expect(page.locator('#pal-league-status').innerText()).resolves.toBe(
        'Tuesday 8-ball: changed.'
      );
      await expect(visible(page, '#pal-league-picker')).resolves.toBe(false);
      await expect(page.locator('#pal-league-tags .pal-tag').last().innerText()).resolves.toBe(
        '5 players'
      );
    }
  );

  run('Cancel and Escape close the picker', { hash: TUE }, async (page) => {
    await page.locator('#pal-league-members .pal-player').first().waitFor();
    await page.locator('#pal-league-add').click();
    await page.locator('#pal-picks .pal-pick').first().waitFor();
    await page.keyboard.press('Escape');
    await expect(visible(page, '#pal-league-picker')).resolves.toBe(false);
    await page.locator('#pal-league-add').click();
    await page.locator('#pal-league-picker button[type=button]').click();
    await expect(visible(page, '#pal-league-picker')).resolves.toBe(false);
    expect(await calls(page)).toEqual([]);
  });

  run(
    'a refusal is shown in the picker, which stays open',
    { hash: TUE, callError: 'Tuesday 8-ball is archived.' },
    async (page) => {
      await page.locator('#pal-league-members .pal-player').first().waitFor();
      await page.locator('#pal-league-add').click();
      await page.locator('#pal-picks input').first().check();
      await page.locator('#pal-league-picker button[type=submit]').click();
      await expect(page.locator('#pal-league-picker [role=alert]').innerText()).resolves.toBe(
        'Tuesday 8-ball is archived.'
      );
      await expect(visible(page, '#pal-league-picker')).resolves.toBe(true);
      await expect(
        page.locator('#pal-league-picker button[type=submit]').isDisabled()
      ).resolves.toBe(false);
    }
  );

  run(
    'Remove asks first, says what it does, and Keep leaves them be',
    { hash: TUE },
    async (page) => {
      await page.locator('#pal-league-members .pal-player').first().waitFor();
      await page.locator('.pal-player[data-id="p2"] [data-action="remove"]').click();
      await expect(
        page.locator('.pal-player[data-id="p2"] .pal-confirm').innerText()
      ).resolves.toMatch(
        /Remove Bob Marsh\? Their unplayed pairings are waived and they leave the standings\. Matches they played stay/
      );
      expect(await calls(page)).toEqual([]);
      await page
        .locator('.pal-player[data-id="p2"] .pal-confirm button', { hasText: 'Keep' })
        .click();
      await expect(page.locator('.pal-confirm').count()).resolves.toBe(0);
      await expect(
        page.locator('.pal-player[data-id="p2"] [data-action="remove"]').isVisible()
      ).resolves.toBe(true);
      expect(await calls(page)).toEqual([]);
    }
  );

  run(
    'confirming a removal calls the callable and the member is gone',
    { hash: TUE },
    async (page) => {
      await page.locator('#pal-league-members .pal-player').first().waitFor();
      await page.locator('.pal-player[data-id="p2"] [data-action="remove"]').click();
      await page.locator('[data-action="confirm-remove"]').click();
      await page.waitForFunction(
        () => document.querySelectorAll('#pal-league-members .pal-player').length === 2
      );
      expect((await calls(page))[0]).toEqual({
        name: 'palaestraSetLeaguePlayers',
        payload: { leagueId: 'tue', remove: ['p2'] },
      });
      await expect(members(page)).resolves.toEqual(['Ann Lee', 'Cy Young']);
    }
  );
});

describe('cycles (P-401)', () => {
  run(
    'the league says where it is in its cycle, and an admin moves it on, asked first',
    { hash: '#league/tue/settings' },
    async (page) => {
      await page.locator('#pal-league-cycle:not(.hidden)').waitFor();
      await expect(page.locator('#pal-league-cycle').innerText()).resolves.toBe(
        'Cycle 1 · 1 of 3 pairings played (33%) · moves on at 75%'
      );
      await page.locator('#pal-cycle-advance').click();
      await expect(page.locator('#pal-cycle-admin').innerText()).resolves.toMatch(
        /Move Tuesday 8-ball on to cycle 2 now, with 1 of 3 pairings played\? It can’t be moved back\./
      );
      // Not now leaves it as it was.
      await page.locator('#pal-cycle-admin button', { hasText: 'Not now' }).click();
      await expect(page.locator('#pal-cycle-advance').innerText()).resolves.toBe(
        'Advance to cycle 2'
      );
      expect(await page.evaluate(() => window.__calls)).toEqual([]);
      await page.locator('#pal-cycle-advance').click();
      await page.locator('#pal-cycle-confirm').click();
      await expect(page.locator('#pal-league-status').innerText()).resolves.toBe(
        'Tuesday 8-ball is in cycle 2 now.'
      );
      expect(await page.evaluate(() => window.__calls)).toEqual([
        { name: 'palaestraAdvanceCycle', payload: { leagueId: 'tue' } },
      ]);
      await expect(page.locator('#pal-league-cycle').innerText()).resolves.toBe(
        'Cycle 2 · 0 of 3 pairings played (0%) · moves on at 75%'
      );
    }
  );

  run(
    'a player sees the cycle but no way to move it on',
    { uid: 'u-cy', claims: PLAYER, hash: '#league/tue/standings' },
    async (page) => {
      await page.locator('#pal-league-cycle:not(.hidden)').waitFor();
      await expect(page.locator('#pal-cycle-admin').isHidden()).resolves.toBe(true);
    }
  );
});

describe('the Maintenance tab (P-402)', () => {
  run(
    'lists the overdue pairings with the rule’s choice preselected; one changed, applied after asking',
    { hash: '#league/tue/maintenance' },
    async (page) => {
      await page.locator('.pal-sweep-row').first().waitFor();
      expect((await calls(page))[0]).toEqual({
        name: 'palaestraOverdueReport',
        payload: { leagueId: 'tue' },
      });
      const titles = await page.locator('.pal-sweep-title').allInnerTexts();
      expect(titles).toEqual([
        'Ann Lee v Bob Marsh · owes 3 past cycles',
        'Bob Marsh v Cy Young · owes 2 past cycles',
      ]);
      // The player more behind forfeits; equally behind, waive (LG10).
      await expect(page.locator('#pal-sweep-p1_p2').inputValue()).resolves.toBe('forfeitA');
      await expect(page.locator('#pal-sweep-p2_p3').inputValue()).resolves.toBe('waive');
      // The choices, in words, and what the choice settles.
      await expect(page.locator('#pal-sweep-p1_p2 option').allInnerTexts()).resolves.toEqual([
        'Ann Lee forfeits',
        'Bob Marsh forfeits',
        'Both forfeit',
        'Waive',
        'Leave',
      ]);
      await expect(page.locator('.pal-sweep-says').first().innerText()).resolves.toBe(
        '3 forfeits (one for each of 3 past cycles): Bob Marsh wins them.'
      );
      await expect(page.locator('.pal-sweep-says').nth(1).innerText()).resolves.toBe(
        '2 past cycles settled with no match and no points.'
      );

      // Change one row: Bob forfeits that pairing instead.
      await page.locator('#pal-sweep-p1_p2').selectOption('forfeitB');
      await expect(page.locator('.pal-sweep-says').first().innerText()).resolves.toBe(
        '3 forfeits (one for each of 3 past cycles): Ann Lee wins them.'
      );

      // Apply asks first, counting what it does; Not now sends nothing.
      await page.locator('#pal-sweep-apply').click();
      await expect(page.locator('.pal-confirm').innerText()).resolves.toMatch(
        /Apply the sweep to 2 pairings: 3 forfeits and 2 waivers\?/
      );
      await page.locator('.pal-confirm button', { hasText: 'Not now' }).click();
      expect(await calls(page)).toHaveLength(1);
      await page.locator('#pal-sweep-apply').click();
      await page.locator('#pal-sweep-confirm').click();
      await page.locator('#pal-sweep-outcome').waitFor();
      expect((await calls(page))[1]).toEqual({
        name: 'palaestraApplySweep',
        payload: {
          leagueId: 'tue',
          rows: [
            { pairingId: 'p1_p2', choice: 'forfeitB', owed: 3 },
            { pairingId: 'p2_p3', choice: 'waive', owed: 2 },
          ],
        },
      });
      const done = await page.locator('#pal-sweep-outcome').innerText();
      expect(done).toContain('Swept 2 pairings in Tuesday 8-ball: 3 forfeits and 2 waivers.');
      expect(done).toContain('Ann Lee v Bob Marsh: 3 forfeits.');
      expect(done).toContain('Bob Marsh v Cy Young: 2 waivers.');
      // The report is read again: nothing is overdue now.
      await page.locator('#pal-sweep-empty').waitFor();
      await expect(page.locator('#pal-sweep-empty').innerText()).resolves.toContain(
        'Nothing is overdue.'
      );
    }
  );

  run(
    'Leave on every row leaves Apply off; a row that moved is refused and said so',
    { hash: '#league/tue/maintenance' },
    async (page) => {
      await page.locator('.pal-sweep-row').first().waitFor();
      await page.locator('#pal-sweep-p1_p2').selectOption('leave');
      await page.locator('#pal-sweep-p2_p3').selectOption('leave');
      await expect(page.locator('#pal-sweep-apply').isDisabled()).resolves.toBe(true);
      await page.locator('#pal-sweep-p1_p2').selectOption('both');
      await expect(page.locator('#pal-sweep-apply').isDisabled()).resolves.toBe(false);
      // Someone else played the pairing since the report.
      await page.evaluate(() => {
        window.__overdue.find((o) => o.pairingId === 'p1_p2').owed = 2;
      });
      await page.locator('#pal-sweep-apply').click();
      await page.locator('#pal-sweep-confirm').click();
      await page.locator('#pal-sweep-outcome').waitFor();
      const text = await page.locator('#pal-sweep-outcome').innerText();
      expect(text).toContain('Ann Lee v Bob Marsh: not applied. It has moved since the report.');
      expect(text).toContain('Bob Marsh v Cy Young: left as it was.');
      // The row stays on the list.
      expect(await page.locator('.pal-sweep-row').count()).toBe(2);
    }
  );

  run(
    'is for the league’s admins: a player has no tab and the address shows Standings',
    { uid: 'u-cy', claims: PLAYER, hash: '#league/tue/maintenance' },
    async (page) => {
      await page.locator('#pal-league-tabs:not(.hidden)').waitFor();
      await expect(tabs(page)).resolves.toEqual(['Standings', 'Matches', 'Players', 'Tournaments']);
      await expect(page.locator('#pal-tab-maintenance').isHidden()).resolves.toBe(true);
      expect((await calls(page)).filter((c) => c.name === 'palaestraOverdueReport')).toEqual([]);
    }
  );

  run(
    'an archived league says to make it active again, and asks for no report',
    { hash: '#league/thu/maintenance' },
    async (page) => {
      await page.locator('#pal-sweep-archived').waitFor();
      await expect(page.locator('#pal-sweep-archived').innerText()).resolves.toBe(
        'This league is archived. Make it active again in Settings to sweep it.'
      );
      expect(await calls(page)).toEqual([]);
    }
  );
});

describe('the settings form', () => {
  run(
    'shows the league’s settings, and saves a change through the callable',
    { hash: '#league/tue/settings' },
    async (page) => {
      await page.locator('#pal-league-settings input').first().waitFor();
      const values = await page.evaluate(() =>
        ['name', 'base', 'short', 'short-at', 'min', 'max', 'advance', 'overdue', 'limit'].reduce(
          (out, key) => {
            out[key] = document.getElementById(`pal-s-${key}`).value;
            return out;
          },
          {}
        )
      );
      expect(values).toEqual({
        name: 'Tuesday 8-ball',
        base: '4',
        short: '3',
        'short-at': '449',
        min: '2',
        max: '6',
        advance: '75',
        overdue: '2',
        limit: '',
      });
      await expect(page.locator('#pal-s-status').inputValue()).resolves.toBe('active');
      await expect(page.locator('#pal-s-break').inputValue()).resolves.toBe('alternate');
      // The inputs carry the server's limits.
      await expect(page.locator('#pal-s-short-at').getAttribute('min')).resolves.toBe('100');
      await expect(page.locator('#pal-s-max').getAttribute('max')).resolves.toBe('15');
      await expect(page.locator('#pal-s-advance').getAttribute('min')).resolves.toBe('50');

      await page.locator('#pal-s-name').fill('Tuesday nights');
      await page.locator('#pal-s-base').fill('5');
      await page.locator('#pal-s-short').fill('4');
      await page.locator('#pal-s-short-at').fill('400');
      await page.locator('#pal-s-min').fill('3');
      await page.locator('#pal-s-max').fill('8');
      await page.locator('#pal-s-break').selectOption('winner');
      await page.locator('#pal-s-advance').fill('80');
      await page.locator('#pal-s-overdue').fill('3');
      await page.locator('#pal-s-limit').fill('6');
      await page.locator('#pal-league-settings button[type=submit]').click();
      await page.waitForFunction(
        () => document.getElementById('pal-league-title').textContent === 'Tuesday nights'
      );

      const call = (await calls(page))[0];
      expect(call.name).toBe('palaestraUpdateLeague');
      expect(call.payload).toEqual({
        leagueId: 'tue',
        name: 'Tuesday nights',
        status: 'active',
        settings: {
          raceBase: 5,
          raceShort: 4,
          raceShortAtOrBelow: 400,
          raceMin: 3,
          raceMax: 8,
          breakFormat: 'winner',
          advanceThreshold: 0.8,
          overdueThreshold: 3,
          cycleLimit: 6,
        },
        admins: ['u-ann', 'lea'],
      });
      await expect(page.locator('#pal-league-status').innerText()).resolves.toBe(
        'Updated Tuesday nights.'
      );
      // The form shows what the league has now, and a cleared limit is sent as none.
      await expect(page.locator('#pal-s-limit').inputValue()).resolves.toBe('6');
      await page.locator('#pal-s-limit').fill('');
      await page.locator('#pal-league-settings button[type=submit]').click();
      await page.waitForFunction(() => window.__calls.length === 2);
      expect((await calls(page))[1].payload.settings.cycleLimit).toBeNull();
    }
  );

  // The live race preview (P-204): §5.2's pairs under the settings being typed.
  const previewRows = (page) =>
    page
      .locator('#pal-race-preview tbody tr')
      .evaluateAll((rows) => rows.map((row) => [...row.cells].map((c) => c.textContent)));

  run(
    'the race preview shows §5.2, and changing the race settings updates it',
    { hash: '#league/tue/settings' },
    async (page) => {
      await page.locator('#pal-race-preview tbody tr').first().waitFor();
      await expect(page.locator('#pal-race-preview caption').innerText()).resolves.toBe(
        'Races under these settings'
      );
      expect(await previewRows(page)).toEqual([
        ['500 vs 500', '4', '4:4', '50.0%'],
        ['520 vs 480', '4', '5:4', '47.9%'],
        ['560 vs 480', '4', '6:4', '42.8%'],
        ['600 vs 500', '4', '5:3', '42.9%'],
        ['650 vs 500', '4', '5:2', '49.2%'],
        // The long odds are said in words, not by colour alone.
        ['650 vs 300', '4', '6:2', '10.5% ⚠ under 35%'],
        ['440 vs 410', '3', '3:3', '40.4%'],
        ['440 vs 380', '3', '4:3', '45.0%'],
        ['440 vs 300', '3', '4:2', '41.9%'],
        ['300 vs 300', '3', '3:3', '50.0%'],
      ]);
      const races = async () => (await previewRows(page)).map((r) => r[2]);

      // A longer race: every even pair above the shorter race's rating plays 5:5.
      await page.locator('#pal-s-base').fill('5');
      const longer = await previewRows(page);
      expect(longer[0].slice(0, 3)).toEqual(['500 vs 500', '5', '5:5']);
      expect(longer.map((r) => r[1])).toEqual(['5', '5', '5', '5', '5', '5', '3', '3', '3', '3']);

      // A lower rating for the shorter race: 440s now play the race.
      await page.locator('#pal-s-short-at').fill('400');
      expect((await previewRows(page)).map((r) => r[1])).toEqual([
        '5',
        '5',
        '5',
        '5',
        '5',
        '5',
        '5',
        '5',
        '5',
        '3',
      ]);

      // The longest race caps the stronger player, the shortest the weaker.
      await page.locator('#pal-s-base').fill('4');
      await page.locator('#pal-s-max').fill('4');
      expect((await races()).every((r) => Number(r.split(':')[0]) <= 4)).toBe(true);
      await page.locator('#pal-s-max').fill('6');
      await page.locator('#pal-s-min').fill('3');
      expect((await races())[5]).toBe('6:3');

      // Out of range or out of order, it says so instead of a table, and comes back when fixed.
      await page.locator('#pal-s-base').fill('70');
      await expect(page.locator('#pal-race-preview table').count()).resolves.toBe(0);
      await expect(page.locator('#pal-race-preview').innerText()).resolves.toMatch(
        /shows once the race settings are in range/
      );
      await page.locator('#pal-s-base').fill('4');
      await page.locator('#pal-s-short').fill('5');
      await expect(page.locator('#pal-race-preview table').count()).resolves.toBe(0);
      await page.locator('#pal-s-short').fill('3');
      await expect(page.locator('#pal-race-preview tbody tr').count()).resolves.toBe(10);
      // Nothing is called to work it out: the page has race.js.
      expect(await calls(page)).toEqual([]);
    }
  );

  run(
    'admins are the linked players ticked, plus accounts kept, plus one added by email',
    { hash: '#league/tue/settings' },
    async (page) => {
      await page.locator('#pal-league-settings input').first().waitFor();
      const labels = await page
        .locator('#pal-league-settings .pal-checks .pal-check')
        .allInnerTexts();
      // Ann and Cy have accounts; 'lea' runs the league but isn't a player in it.
      expect(labels).toEqual(['Ann Lee', 'Cy Young', 'Another account (lea)']);
      const checked = await page
        .locator('.pal-checks input')
        .evaluateAll((boxes) => boxes.map((b) => b.checked));
      expect(checked).toEqual([true, false, true]);

      await page.locator('.pal-checks input').nth(0).uncheck();
      await page.locator('.pal-checks input').nth(1).check();
      await page.locator('#pal-s-extra').fill('sam@example.com');
      await page.locator('#pal-league-settings button[type=submit]').click();
      await page.waitForFunction(() => window.__calls.length === 1);
      expect((await calls(page))[0].payload.admins).toEqual(['u-cy', 'lea', 'sam@example.com']);
    }
  );

  run(
    'a refusal is shown in the form, and what was typed stays',
    { hash: '#league/tue/settings', callError: 'The race is a whole number from 2 to 15.' },
    async (page) => {
      await page.locator('#pal-league-settings input').first().waitFor();
      await page.locator('#pal-s-base').fill('70');
      await page.locator('#pal-league-settings button[type=submit]').click();
      await expect(page.locator('#pal-settings-error').innerText()).resolves.toBe(
        'The race is a whole number from 2 to 15.'
      );
      await expect(page.locator('#pal-s-base').inputValue()).resolves.toBe('70');
      await expect(
        page.locator('#pal-league-settings button[type=submit]').isDisabled()
      ).resolves.toBe(false);
    }
  );

  run(
    'moving between tabs keeps what is typed in the form',
    { hash: '#league/tue/settings' },
    async (page) => {
      await page.locator('#pal-league-settings input').first().waitFor();
      await page.locator('#pal-s-name').fill('Draft name');
      await page.locator('[data-tab="players"]').click();
      await page.locator('[data-tab="settings"]').click();
      await expect(page.locator('#pal-s-name').inputValue()).resolves.toBe('Draft name');
      // The league is read again for its cycle (P-401), but its members only
      // once, and the form isn't drawn again.
      const queries = await page.evaluate(() => window.__queries);
      expect(queries.filter((q) => q.doc === 'tue').length).toBeLessThanOrEqual(3);
      expect(
        queries.filter((q) => !q.doc && q.name === 'palaestra_players' && q.filters.length).length
      ).toBe(1);
    }
  );
});

describe('on a phone (§13.1)', () => {
  run(
    'the league page doesn’t scroll sideways and its controls are 48 px tall',
    { screen: PHONE, hash: '#league/tue/players' },
    async (page) => {
      await page.locator('#pal-league-members .pal-player').first().waitFor();
      await page.locator('#pal-league-add').click();
      await page.locator('#pal-picks .pal-pick').first().waitFor();
      const measure = () =>
        page.evaluate(() => ({
          wide: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          heights: [...document.querySelectorAll('.pal-btn, .pal-input, .pal-tab, .pal-check')]
            .filter((n) => n.offsetParent !== null)
            .map((n) => n.getBoundingClientRect().height),
        }));
      let sizes = await measure();
      expect(sizes.wide).toBe(false);
      expect(sizes.heights.length).toBeGreaterThan(8);
      sizes.heights.forEach((h) => expect(h).toBeGreaterThanOrEqual(47.5));

      await page.locator('[data-tab="settings"]').click();
      await page.locator('#pal-league-settings input').first().waitFor();
      sizes = await measure();
      expect(sizes.wide).toBe(false);
      sizes.heights.forEach((h) => expect(h).toBeGreaterThanOrEqual(47.5));
    }
  );

  run(
    'the Leagues screen’s New league sits at the bottom',
    { screen: PHONE, hash: '#leagues' },
    async (page) => {
      await page.locator('#pal-leagues-list .pal-league').first().waitFor();
      const box = await page.locator('#pal-leagues-add').boundingBox();
      const viewport = page.viewportSize();
      expect(box.height).toBeGreaterThanOrEqual(47.5);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
      expect(box.y).toBeGreaterThan(viewport.height / 2);
      await expect(
        page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth
        )
      ).resolves.toBe(false);
    }
  );
});
