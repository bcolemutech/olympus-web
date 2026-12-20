'use strict';

/**
 * The Tournaments tab and home's My next match (planning/the-palaestra-design.md
 * §8.3, §13.1; P-504 / #1083) in headless Chrome at phone size, on the real
 * page and scripts with Firebase stubbed by a small in-memory Firestore and a
 * recorder for the callables: an 11-entrant double elimination bracket with
 * its byes as walkovers, its winners' and losers' tabs and the grand final, a
 * ready match with Play and the My next match pill, a ready match unplayed
 * past `waitDays` labelled "Waiting n days" with an icon (on the bracket and
 * home) and one inside it not, the setup's preview of 11 entrants and 5
 * byes, and starting, forfeiting and withdrawing asking first. Nothing
 * scrolls sideways but the rounds, and the controls are 48 px.
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest palaestra-tournaments-page --verbose
 */

const { serveFixtures } = require('./helpers/fixture-server');
const bracket = require('../public/apps/palaestra/js/bracket.js');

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
const PLAYER = { apps: ['palaestra'] };

const DAY = 86400000;
const NOW = Date.now();
const NAMES = [
  ['Ann Lee', 455],
  ['Bob Marsh', 650],
  ['Cy Young', 310],
  ['Dee Wu', 520],
  ['Eli Fox', 400],
  ['Fay Gray', 580],
  ['Gus Hill', 350],
  ['Hal Ito', 610],
  ['Ivy Jones', 480],
  ['Jo Kim', 430],
  ['Kit Lowe', 540],
];
const IDS = NAMES.map((_, i) => `p${i + 1}`);
const PLAYERS = {};
NAMES.forEach(([name, rating], i) => {
  PLAYERS[IDS[i]] = {
    name,
    nickname: null,
    uid: i === 0 ? 'u-ann' : i === 1 ? 'u-bob' : null,
    seedRating: rating,
    displayRating: rating,
    provisional: false,
    games: 40,
    gamesWon: 20,
    leagueIds: i < 2 ? ['tue', 'quiet'] : ['tue'],
    stats: { matches: 0, matchesWon: 0, breakAndRuns: 0, breakIns: 0, moneyScratches: 0 },
  };
});
const SETTINGS = {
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
const league = (name, over = {}) => ({
  name,
  status: 'active',
  admins: ['lea'],
  playerIds: IDS,
  memberUids: ['u-ann', 'u-bob'],
  settings: SETTINGS,
  currentCycle: 1,
  ...over,
});
const BONUS = { early: 0, semifinals: 1, finals: 2 };

// An 11-entrant double elimination drawn from a seed where Ann's and Bob's
// first matches are both ready, in different places.
let PLAN = null;
for (let seed = 1; seed < 2000 && !PLAN; seed++) {
  const draw = bracket.plan({ format: 'double', entrantIds: IDS, seed, roundBonus: BONUS });
  const ready = bracket.ready(draw, []);
  const of = (id) => ready.find((nd) => nd.slotA === id || nd.slotB === id);
  if (of('p1') && of('p2') && of('p1').id !== of('p2').id) PLAN = { seed, draw };
}
const SPRING = PLAN.draw;
const readyNodes = bracket.ready(SPRING, []);
const annNode = readyNodes.find((nd) => nd.slotA === 'p1' || nd.slotB === 'p1');
const bobNode = readyNodes.find((nd) => nd.slotA === 'p2' || nd.slotB === 'p2');
readyNodes.forEach((nd) => {
  nd.readyAt = NOW - DAY; // inside the 7 days
});
annNode.readyAt = NOW - 9 * DAY - 3600000; // past them: "Waiting 9 days"
bobNode.readyAt = NOW - 2 * DAY - 3600000; // inside: nothing said
const annRival = annNode.slotA === 'p1' ? annNode.slotB : annNode.slotA;

// A four-player single elimination played out.
let WON = bracket.plan({
  format: 'single',
  entrantIds: ['p1', 'p2', 'p3', 'p4'],
  seed: 3,
  roundBonus: BONUS,
});
while (!bracket.isDone(WON)) {
  const nd = bracket.ready(WON, [])[0];
  WON = bracket.advance(WON, nd.id, nd.slotA, []);
}

const tournament = (name, over = {}) => ({
  leagueId: 'tue',
  name,
  format: 'double',
  gameType: 9,
  status: 'live',
  entrantIds: IDS,
  excludedIds: [],
  withdrawnIds: [],
  roundBonus: BONUS,
  waitDays: 7,
  drawSeed: 1,
  bracket: null,
  winnerId: null,
  places: [],
  createdBy: 'lea',
  createdAt: NOW - 10 * DAY,
  ...over,
});

const DATA = {
  palaestra_players: PLAYERS,
  palaestra_leagues: {
    tue: league('Tuesday 9-ball'),
    quiet: league('Quiet league', { playerIds: ['p1', 'p2'] }),
  },
  palaestra_tournaments: {
    spring: tournament('Spring Open', { bracket: SPRING, drawSeed: PLAN.seed }),
    draft: tournament('Autumn Cup', { status: 'setup', createdAt: NOW - DAY }),
    won: tournament('Winter Cup', {
      format: 'single',
      status: 'done',
      entrantIds: ['p1', 'p2', 'p3', 'p4'],
      bracket: WON,
      winnerId: bracket.champion(WON),
      places: bracket.places(WON),
      createdAt: NOW - 60 * DAY,
    }),
    gone: tournament('Summer Cup', { status: 'cancelled', createdAt: NOW - 90 * DAY }),
  },
  palaestra_matches: {
    // A bracket match of Ann's and Bob's being played.
    tm1: {
      leagueId: 'tue',
      tournamentId: 'spring',
      round: annNode.id,
      playerIds: [annNode.slotA, annNode.slotB],
      status: 'live',
      gameType: 9,
      race: { [annNode.slotA]: 5, [annNode.slotB]: 4, base: 4, roundBonus: 0 },
      score: { [annNode.slotA]: 1, [annNode.slotB]: 0 },
      winnerId: null,
      firstBreak: annNode.slotA,
      breakFormat: 'alternate',
      startedAt: NOW - 1000,
    },
  },
};

// Firebase, stubbed: a signed-in user, Firestore over `data` (doc().get(),
// where with ==, >= and array-contains, orderBy, limit), and callables that
// are recorded in window.__calls and answered from window.__replies.
function stub({ uid, claims, data }) {
  window.__calls = [];
  window.__replies = {};
  const value = (v) => (v instanceof Date ? v.getTime() : v);
  const passes = (row, f) => {
    const v = row[f.field];
    if (f.op === '==') return v === value(f.value);
    if (f.op === '>=') return v >= value(f.value);
    return (v || []).includes(f.value);
  };
  const snapshot = (docs) => ({
    size: docs.length,
    empty: docs.length === 0,
    docs,
    forEach: (fn) => docs.forEach(fn),
  });
  const makeQuery = (path, filters, order, max) => ({
    orderBy: (field, dir) => makeQuery(path, filters, { field, dir }, max),
    where: (field, op, v) => makeQuery(path, [...filters, { field, op, value: v }], order, max),
    limit: (n) => makeQuery(path, filters, order, n),
    get() {
      const rows = data[path] || {};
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
  const collection = (path) => ({
    ...makeQuery(path, [], null, undefined),
    doc: (id) => ({
      collection: (sub) => collection(`${path}/${id}/${sub}`),
      get() {
        const row = (data[path] || {})[id];
        return Promise.resolve({ id, exists: !!row, data: () => JSON.parse(JSON.stringify(row)) });
      },
    }),
  });
  const user = {
    uid,
    displayName: 'Tester',
    email: 'tester@example.com',
    getIdTokenResult: () => Promise.resolve({ claims }),
  };
  window.firebase = {
    auth: () => ({ onAuthStateChanged: (cb) => cb(user), signOut: () => Promise.resolve() }),
    firestore: () => ({ collection }),
    functions: () => ({
      httpsCallable: (name) => (payload) => {
        window.__calls.push({ name, data: payload });
        const reply = window.__replies[name];
        if (reply && reply.error) return Promise.reject(new Error(reply.error));
        return Promise.resolve({ data: reply || { message: 'Done.', data: {} } });
      },
    }),
    analytics: () => ({ logEvent() {} }),
  };
}

async function openPage({ screen = PHONE, uid = 'u-ann', claims = PLAYER, hash }) {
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
  await page.addInitScript(stub, { uid, claims, data: DATA });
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

const text = (page, selector) => page.locator(selector).innerText();
const calls = (page) => page.evaluate(() => window.__calls);
const noSideways = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const heights = (page, selector) =>
  page
    .locator(selector)
    .evaluateAll((nodes) =>
      nodes.filter((n) => n.offsetParent !== null).map((n) => n.getBoundingClientRect().height)
    );
const states = (page) =>
  page
    .locator('.pal-node')
    .evaluateAll((nodes) =>
      nodes.map((n) => [n.dataset.node, n.querySelector('.pal-node-state').innerText])
    );
const node = (id) => `.pal-node[data-node="${id}"]`;

describe('the Tournaments list', () => {
  run(
    'groups a league’s tournaments by status',
    { hash: '#league/tue/tournaments' },
    async (page) => {
      await page.locator('#pal-tournament-list .pal-tournament').first().waitFor();
      await expect(
        page.locator('.pal-tournament').evaluateAll((n) => n.map((c) => c.dataset.id))
      ).resolves.toEqual(['spring', 'draft', 'won', 'gone']);
      const spring = await text(page, '.pal-tournament[data-id="spring"]');
      expect(spring).toContain('● Live');
      expect(spring).toContain('Double elimination');
      expect(spring).toContain('9-ball');
      expect(spring).toContain('11 players');
      expect(await text(page, '.pal-tournament[data-id="won"]')).toContain('🏆');
      // Only the league's admins make one.
      await expect(page.locator('#pal-tournament-new').count()).resolves.toBe(0);
      await expect(noSideways(page)).resolves.toBe(true);
    }
  );

  run(
    'gives admins New tournament',
    { uid: 'lea', hash: '#league/tue/tournaments' },
    async (page) => {
      const make = page.locator('#pal-tournament-new');
      await make.waitFor();
      await expect(make.getAttribute('href')).resolves.toBe('#league/tue/tournaments/new');
      const [height] = await heights(page, '#pal-tournament-new');
      expect(height).toBeGreaterThanOrEqual(47.5);
    }
  );

  run('an empty league teaches what to do', { hash: '#league/quiet/tournaments' }, async (page) => {
    await page.locator('#pal-tournaments-empty:not(.hidden)').waitFor();
    expect(await text(page, '#pal-tournaments-empty')).toContain('No tournaments yet.');
  });

  run(
    'a new tournament’s form sets the format, game, bonuses and waiting days',
    { uid: 'lea', hash: '#league/tue/tournaments/new' },
    async (page) => {
      await page.locator('#pal-tournament-form').waitFor();
      await expect(text(page, '#pal-t-shape')).resolves.toContain('11 entrants');
      await page.locator('input[name="pal-t-format"][value="double"]').check();
      await expect(text(page, '#pal-t-shape')).resolves.toContain('5 byes');
      await page.fill('#pal-t-name', 'Cup');
      await page.locator('input[name="pal-t-game"][value="10"]').check();
      await page.fill('#pal-t-bonus-finals', '3');
      await page.fill('#pal-t-wait', '10');
      await page.evaluate(() => {
        window.__replies.palaestraCreateTournament = {
          message: 'Set up Cup.',
          data: { tournament: { id: 'cup' } },
        };
      });
      await page.click('#pal-tournament-form button[type="submit"]');
      await page.waitForFunction(() => window.location.hash === '#league/tue/tournaments/cup');
      await expect(calls(page)).resolves.toEqual([
        {
          name: 'palaestraCreateTournament',
          data: {
            leagueId: 'tue',
            name: 'Cup',
            format: 'double',
            gameType: 10,
            roundBonus: { early: 0, semifinals: 1, finals: 3 },
            waitDays: 10,
          },
        },
      ]);
    }
  );
});

describe('a tournament in setup', () => {
  run(
    'previews 11 entrants and 5 byes, and asks before starting',
    { uid: 'lea', hash: '#league/tue/tournaments/draft' },
    async (page) => {
      await page.locator('#pal-t-setup').waitFor();
      // Every league player is checked.
      await expect(page.locator('.pal-entrants input:checked').count()).resolves.toBe(11);
      const preview = await text(page, '#pal-t-preview');
      expect(preview).toContain('11 entrants');
      expect(preview).toContain('5 byes');
      expect(preview).toContain('bracket of 16');
      // Taking one out changes the preview and enables Save.
      await page.locator('.pal-entrants input').first().uncheck();
      expect(await text(page, '#pal-t-preview')).toContain('10 entrants');
      expect(await text(page, '#pal-t-preview')).toContain('6 byes');
      await page.locator('.pal-entrants input').first().check();

      await page.click('[data-action="start"]');
      expect(await text(page, '.pal-confirm')).toContain('the field is locked');
      await expect(calls(page)).resolves.toEqual([]); // nothing until it is confirmed
      await page.evaluate(() => {
        window.__replies.palaestraStartTournament = { message: 'Started Autumn Cup.', data: {} };
      });
      await page.click('.pal-confirm [data-action="confirm"]');
      await page.waitForFunction(() => window.__calls.length === 1);
      await expect(calls(page)).resolves.toEqual([
        { name: 'palaestraStartTournament', data: { tournamentId: 'draft' } },
      ]);
    }
  );

  run(
    'Delete asks first too',
    { uid: 'lea', hash: '#league/tue/tournaments/draft' },
    async (page) => {
      await page.locator('#pal-t-setup').waitFor();
      await page.click('[data-action="delete"]');
      expect(await text(page, '.pal-confirm')).toContain('hasn’t started');
      await expect(calls(page)).resolves.toEqual([]);
      await page.click('.pal-confirm [data-action="confirm"]');
      await page.waitForFunction(() => window.__calls.length === 1);
      await expect(calls(page)).resolves.toEqual([
        { name: 'palaestraCancelTournament', data: { tournamentId: 'draft' } },
      ]);
    }
  );

  run(
    'a player sees the field and no admin buttons',
    { hash: '#league/tue/tournaments/draft' },
    async (page) => {
      await page.locator('#pal-t-setup').waitFor();
      expect(await text(page, '#pal-t-preview')).toContain('11 entrants');
      await expect(page.locator('[data-action="start"]').count()).resolves.toBe(0);
      await expect(page.locator('.pal-entrants input:disabled').count()).resolves.toBe(11);
    }
  );
});

describe('the bracket', () => {
  const winnersCount = SPRING.nodes.filter((nd) => nd.side === 'winners').length;
  const losersCount = SPRING.nodes.filter((nd) => nd.side === 'losers').length;

  run(
    'draws the winners’ side with its byes as walkovers, and the losers’ side on a tab',
    { hash: '#league/tue/tournaments/spring' },
    async (page) => {
      await page.locator('#pal-t-bracket .pal-node').first().waitFor();
      await expect(page.locator('#pal-t-bracket .pal-node').count()).resolves.toBe(winnersCount);
      const walkovers = (side) =>
        SPRING.nodes.filter((nd) => nd.side === side && nd.done && nd.walkover).length;
      expect(walkovers('winners')).toBe(5);
      const shown = await states(page);
      expect(shown.filter(([, s]) => s === '↷ Walkover')).toHaveLength(5);
      expect(await text(page, '#pal-t-bracket')).toContain('Bye');
      // Round titles, the final one the winners' final.
      const titles = await page
        .locator('.pal-round-title')
        .evaluateAll((n) => n.map((h) => h.textContent));
      expect(titles).toEqual([
        'Winners’ round 1',
        'Winners’ round 2',
        'Winners’ round 3',
        'Winners’ final',
      ]);

      // The losers' side on its tab, then back.
      await expect(page.locator('#pal-t-sides .pal-tab').count()).resolves.toBe(2);
      await page.click('#pal-t-sides [data-side="losers"]');
      await expect(page.locator('#pal-t-bracket .pal-node').count()).resolves.toBe(losersCount);
      await expect(
        page.locator('#pal-t-sides [aria-selected="true"]').getAttribute('data-side')
      ).resolves.toBe('losers');
      const losersTitles = await page
        .locator('#pal-t-bracket .pal-round-title')
        .evaluateAll((n) => n.map((h) => h.textContent));
      expect(losersTitles[0]).toBe('Losers’ round 1');
      expect(losersTitles[losersTitles.length - 1]).toBe('Losers’ final');
      expect(
        (await states(page)).filter(([id, s]) => id.startsWith('L') && s === '↷ Walkover').length
      ).toBe(walkovers('losers'));

      // The grand final and its reset, below the rounds, on either tab.
      await expect(page.locator('#pal-t-final > h3').textContent()).resolves.toBe('Grand final');
      await expect(page.locator(`#pal-t-final ${node('GF')}`).count()).resolves.toBe(1);
      await expect(page.locator(`#pal-t-final ${node('GF2')}`).count()).resolves.toBe(1);
      expect(await text(page, `${node('GF')}`)).toContain('Winner of W');
      expect(await text(page, `${node('GF2')}`)).toContain('The reset');
    }
  );

  run(
    'a ready match shows its race with the round’s bonus, and Play for its player',
    { hash: '#league/tue/tournaments/spring' },
    async (page) => {
      await page.locator(node(annNode.id)).waitFor();
      const card = node(annNode.id);
      expect(await text(page, `${card} .pal-node-state`)).toBe('▶ Ready');
      expect(await text(page, `${card} .pal-node-race`)).toMatch(/\d+ : \d+/);
      const play = page.locator(`${card} [data-action="play"]`);
      await expect(play.getAttribute('href')).resolves.toBe(
        `#league/tue/tournaments/spring/${annNode.id}`
      );
      // Not Bob's match: no Play.
      await expect(page.locator(`${node(bobNode.id)} [data-action="play"]`).count()).resolves.toBe(
        0
      );
      // The pill at the top.
      const pill = page.locator('.pal-tournament-view [data-pal="my-next"]');
      expect(await pill.innerText()).toContain('My next match');
      await expect(pill.getAttribute('href')).resolves.toBe(
        `#league/tue/tournaments/spring/${annNode.id}`
      );
    }
  );

  run(
    'a match ready past waitDays reads Waiting n days with an icon; one inside it does not',
    { hash: '#league/tue/tournaments/spring' },
    async (page) => {
      await page.locator(node(annNode.id)).waitFor();
      expect(await text(page, `${node(annNode.id)} .pal-waiting`)).toBe('⏳ Waiting 9 days');
      expect(await text(page, '.pal-tournament-view [data-pal="my-next"]')).toContain(
        '⏳ Waiting 9 days'
      );
      // Every other ready match is inside the 7 days.
      await expect(page.locator('.pal-waiting').count()).resolves.toBe(1);
      await expect(page.locator(`${node(bobNode.id)} .pal-waiting`).count()).resolves.toBe(0);
    }
  );

  run(
    'shows Bob his own match inside waitDays',
    { uid: 'u-bob', hash: '#league/tue/tournaments/spring' },
    async (page) => {
      await page.locator(node(bobNode.id)).waitFor();
      // His own match is inside the days; Ann's, past them, reads waiting for everyone.
      await expect(page.locator(`${node(bobNode.id)} .pal-waiting`).count()).resolves.toBe(0);
      await expect(page.locator('.pal-waiting').count()).resolves.toBe(1);
      const pill = await text(page, '.pal-tournament-view [data-pal="my-next"]');
      expect(pill).not.toContain('Waiting');
    }
  );

  run(
    'lists the waiting matches for the admins',
    { uid: 'lea', hash: '#league/tue/tournaments/spring' },
    async (page) => {
      await page.locator('#pal-t-waiting').waitFor();
      const list = await text(page, '#pal-t-waiting');
      expect(list).toContain(annNode.id);
      expect(list).toContain('Waiting 9 days');
      expect(list).not.toContain(bobNode.id);
      // Admins get Play on any ready match, and Cancel and Withdraw.
      await expect(page.locator('[data-action="play"]').count()).resolves.toBe(
        bracket.ready(SPRING, []).length
      );
      await expect(page.locator('[data-action="cancel"]').count()).resolves.toBe(1);
      await expect(page.locator('#pal-t-withdraw-who option').count()).resolves.toBe(11);
    }
  );

  run(
    'phone: nothing scrolls sideways but the rounds, which snap; controls are 48 px',
    { hash: '#league/tue/tournaments/spring' },
    async (page) => {
      await page.locator(node(annNode.id)).waitFor();
      await expect(noSideways(page)).resolves.toBe(true);
      const snap = await page
        .locator('.pal-rounds')
        .evaluate((n) => getComputedStyle(n).scrollSnapType);
      expect(snap).toMatch(/^x/);
      const scrolls = await page
        .locator('.pal-rounds')
        .evaluate((n) => n.scrollWidth > n.clientWidth);
      expect(scrolls).toBe(true);
      for (const sel of ['.pal-node .pal-btn', '#pal-t-sides .pal-tab', '[data-pal="my-next"]']) {
        const sizes = await heights(page, sel);
        expect(sizes.length).toBeGreaterThan(0);
        sizes.forEach((h) => expect(h).toBeGreaterThanOrEqual(47.5));
      }
    }
  );

  run(
    'a done tournament shows its places',
    { hash: '#league/tue/tournaments/won' },
    async (page) => {
      await page.locator('#pal-t-places').waitFor();
      const places = await text(page, '#pal-t-places');
      expect(places).toContain('🏆');
      expect(places).toContain('1st');
      expect(places).toContain('2nd');
      expect(places).toContain('3rd–4th');
      await expect(page.locator('[data-action="play"]').count()).resolves.toBe(0);
    }
  );

  run(
    'a cancelled tournament says so and offers nothing',
    { hash: '#league/tue/tournaments/gone' },
    async (page) => {
      await page.locator('.pal-tournament-head').waitFor();
      expect(await text(page, '.pal-tournament-view')).toContain('cancelled');
      await expect(page.locator('[data-action]').count()).resolves.toBe(0);
    }
  );
});

describe('playing, forfeiting and withdrawing', () => {
  run(
    'Play opens the match setup with the race and game set',
    { hash: `#league/tue/tournaments/spring/${annNode.id}` },
    async (page) => {
      await page.locator('#pal-t-play').waitFor();
      expect(await text(page, '#pal-t-play')).toContain('9-ball, set by the tournament');
      const race = await text(page, '#pal-t-race');
      expect(race).toMatch(/\d+ : \d+/);
      // A who-breaks choice first, nothing sent without one.
      await expect(page.locator('#pal-t-play button[type="submit"]').isDisabled()).resolves.toBe(
        true
      );
      await page.locator('#pal-t-breaks input').first().check();
      await page.evaluate(() => {
        window.__replies.palaestraStartMatch = {
          message: 'Started.',
          data: { match: { id: 'tm1' } },
        };
      });
      await page.click('#pal-t-play button[type="submit"]');
      await page.waitForFunction(() => window.__calls.length === 1);
      const [call] = await calls(page);
      expect(call.name).toBe('palaestraStartMatch');
      expect(call.data).toEqual({
        tournamentId: 'spring',
        nodeId: annNode.id,
        playerIds: [annNode.slotA, annNode.slotB],
        firstBreak: annNode.slotA,
      });
    }
  );

  run(
    'Forfeit asks first, then forfeits for the player',
    { hash: '#league/tue/tournaments/spring' },
    async (page) => {
      await page.locator(node(annNode.id)).waitFor();
      await page.click(`${node(annNode.id)} [data-action="forfeit"]`);
      expect(await text(page, `${node(annNode.id)} .pal-confirm`)).toContain(
        'Only an admin can correct it'
      );
      await expect(calls(page)).resolves.toEqual([]);
      await page.click(`${node(annNode.id)} .pal-confirm [data-action="confirm"]`);
      await page.waitForFunction(() => window.__calls.length === 1);
      const [call] = await calls(page);
      expect(call.name).toBe('palaestraTournamentForfeit');
      expect(call.data).toMatchObject({
        tournamentId: 'spring',
        playerId: 'p1',
        nodeId: annNode.id,
      });
      expect(call.data.requestId).toMatch(/^[0-9a-f]{24}$/);
    }
  );

  run(
    'an admin chooses who forfeits',
    { uid: 'lea', hash: '#league/tue/tournaments/spring' },
    async (page) => {
      await page.locator(node(bobNode.id)).waitFor();
      await page.click(`${node(bobNode.id)} [data-action="forfeit"]`);
      const second = page.locator(`${node(bobNode.id)} .pal-confirm input[type="radio"]`).nth(1);
      await second.check();
      await page.click(`${node(bobNode.id)} .pal-confirm [data-action="confirm"]`);
      await page.waitForFunction(() => window.__calls.length === 1);
      const [call] = await calls(page);
      expect(call.data.playerId).toBe(bobNode.slotB);
    }
  );

  run(
    'Withdraw asks first and says what it does',
    { hash: '#league/tue/tournaments/spring' },
    async (page) => {
      await page.locator('#pal-t-manage').waitFor();
      await page.click('[data-action="withdraw"]');
      expect(await text(page, '#pal-t-manage .pal-confirm')).toContain('becomes a walkover');
      await expect(calls(page)).resolves.toEqual([]);
      await page.click('#pal-t-manage .pal-confirm [data-action="confirm"]');
      await page.waitForFunction(() => window.__calls.length === 1);
      const [call] = await calls(page);
      expect(call.name).toBe('palaestraTournamentForfeit');
      expect(call.data).toMatchObject({ tournamentId: 'spring', playerId: 'p1', withdraw: true });
      expect(call.data.nodeId).toBeUndefined();
    }
  );

  run('Cancel asks first', { uid: 'lea', hash: '#league/tue/tournaments/spring' }, async (page) => {
    await page.locator('[data-action="cancel"]').waitFor();
    await page.click('[data-action="cancel"]');
    expect(await text(page, '#pal-t-manage .pal-confirm')).toContain('voided');
    await expect(calls(page)).resolves.toEqual([]);
    await page.click('#pal-t-manage .pal-confirm [data-action="confirm"]');
    await page.waitForFunction(() => window.__calls.length === 1);
    await expect(calls(page)).resolves.toEqual([
      { name: 'palaestraCancelTournament', data: { tournamentId: 'spring' } },
    ]);
  });

  run(
    'a refusal is said in words and the buttons come back',
    { hash: '#league/tue/tournaments/spring' },
    async (page) => {
      await page.locator(node(annNode.id)).waitFor();
      await page.evaluate(() => {
        window.__replies.palaestraTournamentForfeit = { error: 'Spring Open has been cancelled.' };
      });
      await page.click(`${node(annNode.id)} [data-action="forfeit"]`);
      await page.click(`${node(annNode.id)} .pal-confirm [data-action="confirm"]`);
      const error = `${node(annNode.id)} .pal-forfeit-error`;
      await page.locator(`${error}:not(.hidden)`).waitFor();
      expect(await text(page, error)).toBe('Spring Open has been cancelled.');
      await expect(
        page.locator(`${node(annNode.id)} .pal-confirm [data-action="confirm"]`).isEnabled()
      ).resolves.toBe(true);
    }
  );

  run(
    'a live bracket match concedes through the tournament',
    { hash: '#league/tue/matches/tm1' },
    async (page) => {
      await page.locator('#pal-match-card').waitFor();
      expect(await text(page, '#pal-match-card')).toContain(`Tournament · ${annNode.id}`);
      await expect(page.locator('.pal-match-bracket').getAttribute('href')).resolves.toBe(
        '#league/tue/tournaments/spring'
      );
      await page.click('[data-pal="forfeit"] [data-action="forfeit"]');
      await page.click('.pal-confirm [data-action="confirm"]');
      await page.waitForFunction(() => window.__calls.length === 1);
      const [call] = await calls(page);
      expect(call.name).toBe('palaestraTournamentForfeit');
      expect(call.data).toMatchObject({
        tournamentId: 'spring',
        playerId: 'p1',
        nodeId: annNode.id,
      });
    }
  );
});

describe('home', () => {
  run(
    'My next match, and the match first in Play next, with its waiting',
    { hash: '' },
    async (page) => {
      await page.locator('#pal-my-next:not(.hidden)').waitFor();
      const pill = await text(page, '#pal-my-next');
      expect(pill).toContain('My next match');
      expect(pill).toContain(`Spring Open`);
      expect(pill).toContain('⏳ Waiting 9 days');
      await expect(page.locator('#pal-my-next').getAttribute('href')).resolves.toBe(
        `#league/tue/tournaments/spring/${annNode.id}`
      );
      const first = page.locator('#pal-play-next-list .pal-next').first();
      await expect(first.getAttribute('data-tournament')).resolves.toBe('spring');
      expect(await first.innerText()).toContain(PLAYERS[annRival].name);
      expect(await first.innerText()).toContain('⏳ Waiting 9 days');
      expect(await first.innerText()).toMatch(/\d+ : \d+/);
      await expect(first.locator('a.pal-next-play').getAttribute('href')).resolves.toBe(
        `#league/tue/tournaments/spring/${annNode.id}`
      );
      await expect(noSideways(page)).resolves.toBe(true);
      const sizes = await heights(page, '#pal-my-next, .pal-next-tournament .pal-next-play');
      sizes.forEach((h) => expect(h).toBeGreaterThanOrEqual(47.5));
    }
  );

  run(
    'a match inside waitDays says Ready, not Waiting',
    { uid: 'u-bob', hash: '' },
    async (page) => {
      await page.locator('#pal-my-next:not(.hidden)').waitFor();
      expect(await text(page, '#pal-my-next')).not.toContain('Waiting');
      const first = page.locator('#pal-play-next-list .pal-next-tournament').first();
      expect(await first.innerText()).toContain('▶ Ready');
      await expect(first.locator('.pal-tag-overdue').count()).resolves.toBe(0);
    }
  );

  run(
    'a player with no ready tournament match has no pill',
    { uid: 'lea', hash: '' },
    async (page) => {
      await page.locator('#pal-leagues').waitFor({ state: 'attached' });
      await expect(page.locator('#pal-my-next.hidden').count()).resolves.toBe(1);
    }
  );
});
