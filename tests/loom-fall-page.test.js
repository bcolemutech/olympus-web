'use strict';

/**
 * The player's fall as its own moment on the page (L-778 / #1112; combat
 * DF9), in headless Chrome, on the real play.js and fall.js (the inventory
 * fixture's page), with the server's answers and the map's playback stubbed:
 *
 *   - struck down and carried off, the blows play out first, then the card
 *     says what brought them down; the map loads and the story goes on only
 *     once its button is pressed, and nothing else shuts it;
 *   - killed on arriving somewhere the map doesn't show yet, the card alone;
 *   - a death offers the epilogue; down while someone fights on, says so;
 *   - a round that brings nobody down shows no card.
 *
 * Run: cd tests && npx jest loom-fall-page --verbose
 */

const { serveFixtures } = require('./helpers/fixture-server');

let chromium = null;
try {
  ({ chromium } = require('playwright'));
} catch {
  chromium = null;
}

jest.setTimeout(60000);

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

const blow = (name, damage, more = {}) => ({
  id: name,
  name,
  path: [],
  attack: {
    target: 'player',
    hit: damage > 0,
    ...(damage ? { damage } : {}),
    card: { name: 'Shortbow', total: damage ? 18 : 9, difficulty: 16 },
    ...more,
  },
});
const TURNS = [
  blow('Bandit archer 1', 7),
  blow('Bandit archer 1', 0),
  blow('Bandit archer 2', 6),
  blow('Bandit archer 2', 8, { felled: true }),
];
const FALLEN = {
  outcome: 'fate',
  fate: 'rescued',
  place: "The King's Road Ambush",
  mapId: 'oak',
  to: 'Millbrook',
};

// A page whose next turn answers `answer`; what it does is kept in __log.
const onPage = (name, answer, fn) =>
  test(name, async () => {
    if (!browser) {
      console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
      return;
    }
    const page = await browser.newPage({ viewport: { width: 390, height: 780 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${origin}/fixtures/inventory/index.html`);
    await page.evaluate((data) => {
      const log = (window.__log = []);
      window.__call = async () => data;
      Loom.map.load = async () => log.push('map');
      Loom.journal.add = () => log.push('story');
      Loom.battle.current = () => ({ id: 'oak' });
      Loom.battle.placeYou = () => log.push('stand');
      Loom.battle.skipPlayback = () => {};
      // Plays until the test ends it.
      Loom.battle.playOut = () => {
        log.push('blows');
        return new Promise((resolve) => (window.__over = resolve));
      };
      Loom.play.submitTurn('go on');
    }, answer);
    try {
      await fn(page);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

const log = (page) => page.evaluate(() => window.__log);
const soon = (page) => page.evaluate(() => new Promise((r) => setTimeout(r, 150)));
const cardOf = (page) =>
  page.$eval('#loom-fall', (el) => ({
    title: el.querySelector('.loom-fall-title').textContent,
    how: el.querySelector('.loom-fall-how').textContent,
    blows: [...el.querySelectorAll('.loom-fall-blows li')].map((li) =>
      [...li.children].map((c) => c.textContent).join(': ')
    ),
    button: el.querySelector('#loom-fall-go').textContent.trim(),
    wide: el.getBoundingClientRect().right <= innerWidth,
    focus: document.activeElement.id,
  }));

onPage(
  'carried off: the blows, then the card, and the rest only once it is answered',
  {
    narration: 'You wake.',
    turns: TURNS,
    fallen: FALLEN,
    step: { fight: true, cell: { x: 6, y: 6 }, lines: [] },
  },
  async (page) => {
    await page.waitForFunction(() => window.__over);
    await soon(page);
    expect(await log(page)).toEqual(['stand', 'blows']);
    expect(await page.$('#loom-fall')).toBeNull();
    await page.evaluate(() => window.__over());
    await page.waitForSelector('#loom-fall');
    expect(await cardOf(page)).toEqual({
      title: 'You have fallen',
      how: "Bandit archer 2 (Shortbow) brings you down at the King's Road Ambush.",
      blows: [
        'Bandit archer 1 · Shortbow: 7 damage',
        'Bandit archer 2 · Shortbow: 6 damage',
        'Bandit archer 2 · Shortbow: 8 damage',
      ],
      button: 'Wake up',
      wide: true,
      focus: 'loom-fall-go',
    });
    // Neither Escape nor a click beside it shuts it, and no turn is taken.
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 5);
    await page.evaluate(() => Loom.play.submitTurn('look around'));
    await soon(page);
    expect(await page.$('#loom-fall')).not.toBeNull();
    expect(await log(page)).toEqual(['stand', 'blows']);
    await page.click('#loom-fall-go');
    await page.waitForFunction(() => window.__log.includes('map'));
    expect(await log(page)).toEqual(['stand', 'blows', 'story', 'map']);
    expect(await page.$('#loom-fall')).toBeNull();
  }
);

onPage(
  'struck down where the map is not drawn yet: the card alone',
  { narration: 'You wake.', turns: TURNS, fallen: { ...FALLEN, mapId: 'elsewhere' } },
  async (page) => {
    await page.waitForSelector('#loom-fall');
    expect(await log(page)).toEqual([]);
    await page.click('#loom-fall-go');
    await page.waitForFunction(() => window.__log.includes('map'));
    expect(await log(page)).toEqual(['story', 'map']);
  }
);

onPage(
  'a death: its card opens the epilogue',
  { narration: 'They sing of you.', fallen: { outcome: 'dead', place: 'The Oak', mapId: 'oak' } },
  async (page) => {
    await page.waitForSelector('#loom-fall');
    expect(await cardOf(page)).toMatchObject({
      title: 'You have died',
      how: 'You go down at the Oak.',
      blows: [],
      button: 'Read your epilogue',
    });
  }
);

onPage(
  'down while someone fights beside them: told after the round has played',
  { narration: 'You fall.', turns: TURNS },
  async (page) => {
    await page.waitForFunction(() => window.__over);
    expect(await log(page)).toEqual(['story', 'map', 'blows']);
    await page.evaluate(() => window.__over());
    await page.waitForSelector('#loom-fall');
    expect(await cardOf(page)).toMatchObject({ title: 'You are down', button: 'Go on' });
    await page.click('#loom-fall-go');
    expect(await page.$('#loom-fall')).toBeNull();
  }
);

onPage(
  'hurt but standing: the round plays, with no card',
  { narration: 'You are hit.', turns: TURNS.slice(0, 3) },
  async (page) => {
    await page.waitForFunction(() => window.__over);
    await page.evaluate(() => window.__over());
    await soon(page);
    expect(await log(page)).toEqual(['story', 'map', 'blows']);
    expect(await page.$('#loom-fall')).toBeNull();
  }
);
