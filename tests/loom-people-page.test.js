'use strict';

/**
 * The People panel on the page (planning/portraits-and-tokens.md §4.6, PT4;
 * L-732 / #938) in headless Chrome, on the real panel (public/apps/loom/js/
 * people.js, fixtures/people/), given the people as loomGetMap sends them (the
 * server's own view, functions/loom-turn/people.js):
 *
 *   - the menu bar gets a People button, which opens the panel;
 *   - it lists two characters met, each with their picture (or initials),
 *     where they were met and how they feel, the most recently seen first;
 *   - tapping one opens their card (picture, name, feeling, a line about them,
 *     where met), Back or Escape returns to the list and Escape on the list
 *     shuts the panel;
 *   - with nobody met it says so, and it follows the people the map brings
 *     after a turn.
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest loom-people-page --verbose
 */

const people = require('../functions/loom-turn/people');
const { serveFixtures } = require('./helpers/fixture-server');

let chromium = null;
try {
  ({ chromium } = require('playwright'));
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

const portrait = (file, crop) => ({
  imageId: 'img_' + file,
  link: '/fixtures/tokens/' + file + '.png',
  width: 256,
  height: 256,
  format: 'png',
  crop,
});

// Orla has a picture and was met in a place in town; Tam the lookout has none
// and was met out on the road; Doone was met first of all.
const WORLD = {
  locations: { port: { id: 'port', name: "Widow's Reach" } },
  places: { anchor: { id: 'anchor', name: 'The Drowned Anchor' } },
  factions: { crew: { id: 'crew', disposition: 'friendly' }, crown: { disposition: 'hostile' } },
  characters: {
    orla: {
      id: 'orla',
      name: 'Orla Vance',
      factionId: 'crew',
      description: 'Weathered and sharp-eyed. She built the place.',
      token: portrait('chief', { x: 0.5, y: 0.3, zoom: 1 }),
    },
    tam: { id: 'tam', name: 'Tam Reed', description: 'A lookout with a long memory.' },
    doone: { id: 'doone', name: 'Doone', factionId: 'crown', description: '' },
  },
};
const SAVE = {
  relationships: { tam: 'wary' },
  met: {
    doone: { firstAtTurn: 0, lastAtTurn: 1, placeId: null, locationId: 'port' },
    orla: { firstAtTurn: 2, lastAtTurn: 8, placeId: 'anchor', locationId: 'port' },
    tam: { firstAtTurn: 5, lastAtTurn: 5, placeId: null, locationId: null },
  },
};
const PEOPLE = people.viewOf(WORLD, SAVE);

const SCREENS = {
  desktop: { viewport: { width: 1200, height: 800 } },
  phone: { viewport: { width: 390, height: 800 }, hasTouch: true },
};

const each = (name, fn) =>
  Object.entries(SCREENS).forEach(([screen, options]) =>
    test(`${name} (${screen})`, async () => {
      if (!browser) {
        console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
        return;
      }
      const context = await browser.newContext(options);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));
      await page.goto(`${origin}/fixtures/people/index.html`);
      await page.waitForFunction(() => Boolean(window.Loom && window.Loom.ui));
      try {
        await fn(page);
        expect(errors).toEqual([]);
      } finally {
        await context.close();
      }
    })
  );

// The panel, mounted with these people as the map brought them.
async function mount(page, list) {
  await page.evaluate((p) => {
    Loom.store.set({ map: { met: p } });
    Loom.people.mount();
  }, list);
}

const press = (page) => page.evaluate(() => document.getElementById('loom-menu-people').click());

each('a People button joins the menu bar and opens the panel', async (page) => {
  await mount(page, PEOPLE);
  expect(await page.evaluate(() => window.__menu.label)).toBe('People');
  expect(await page.locator('#loom-people').count()).toBe(0);
  await press(page);
  await page.waitForSelector('#loom-people');
  expect(await page.textContent('#loom-people-title')).toMatch(/People\s*·\s*3/);
  // Pressing it again shuts it.
  await press(page);
  expect(await page.locator('#loom-people').count()).toBe(0);
});

each('it lists everyone met, with picture, where and feeling, last seen first', async (page) => {
  await mount(page, PEOPLE);
  await press(page);
  await page.waitForSelector('#loom-people-list .loom-person');
  // Pictures load a moment after the list shows.
  await page.waitForSelector('[data-person="orla"] .loom-token-circle img');

  // Orla (turn 8), Tam (turn 5), Doone (turn 1).
  const rows = await page.$$eval('#loom-people-list .loom-person', (items) =>
    items.map((el) => ({
      id: el.dataset.person,
      name: el.querySelector('.loom-person-name').textContent,
      where: el.querySelector('.loom-person-where').textContent,
      feeling: el.querySelector('.loom-person-feeling').textContent,
      friendly: el.querySelector('.loom-person-feeling').classList.contains('is-friendly'),
      hostile: el.querySelector('.loom-person-feeling').classList.contains('is-hostile'),
      picture: Boolean(el.querySelector('.loom-token-circle img')),
      initials: (el.querySelector('.loom-token-initials') || {}).textContent || null,
    }))
  );
  expect(rows).toEqual([
    {
      id: 'orla',
      name: 'Orla Vance',
      where: "Met at The Drowned Anchor, Widow's Reach",
      feeling: 'friendly',
      friendly: true,
      hostile: false,
      picture: true,
      initials: null,
    },
    {
      id: 'tam',
      name: 'Tam Reed',
      where: 'Met on the road',
      feeling: 'wary',
      friendly: false,
      hostile: false,
      picture: false,
      initials: 'TR',
    },
    {
      id: 'doone',
      name: 'Doone',
      where: "Met at Widow's Reach",
      feeling: 'hostile',
      friendly: false,
      hostile: true,
      picture: false,
      initials: 'D',
    },
  ]);

  // Orla's picture is her token, cut to a circle at its size.
  const src = await page.getAttribute('[data-person="orla"] .loom-token-circle img', 'src');
  expect(src).toContain('/fixtures/tokens/chief.png');
});

each('tapping one opens their card, and Back returns to the list', async (page) => {
  await mount(page, PEOPLE);
  await press(page);
  await page.click('[data-person="orla"]');
  await page.waitForSelector('#loom-person-card');

  expect(await page.textContent('#loom-person-card .loom-person-card-name')).toBe('Orla Vance');
  expect(await page.textContent('#loom-person-card .loom-person-feeling')).toBe('friendly');
  expect(await page.textContent('#loom-person-card .loom-person-line')).toBe(
    'Weathered and sharp-eyed.'
  );
  expect(await page.textContent('#loom-person-card .loom-person-met')).toBe(
    "Met at The Drowned Anchor, Widow's Reach"
  );
  // Her picture, larger than the list's.
  await page.waitForSelector('#loom-person-card .loom-token-circle img');
  const size = await page.$eval('#loom-person-card .loom-token-circle', (el) => el.offsetWidth);
  expect(size).toBe(96);
  // The list is out of the way while the card shows.
  expect(await page.locator('#loom-people-list').count()).toBe(0);

  await page.click('#loom-person-back');
  await page.waitForSelector('#loom-people-list');
  expect(await page.locator('#loom-person-card').count()).toBe(0);
  expect(await page.locator('#loom-people-list .loom-person').count()).toBe(3);
});

each(
  'a card for someone with no picture or line shows initials and what there is',
  async (page) => {
    await mount(page, PEOPLE);
    await press(page);
    await page.click('[data-person="doone"]');
    await page.waitForSelector('#loom-person-card');
    expect(await page.textContent('#loom-person-card .loom-token-initials')).toBe('D');
    expect(await page.locator('#loom-person-card .loom-person-line').count()).toBe(0);
    expect(await page.textContent('#loom-person-card .loom-person-met')).toBe(
      "Met at Widow's Reach"
    );
  }
);

each('Escape goes back from a card, then shuts the panel; focus stays in it', async (page) => {
  await mount(page, PEOPLE);
  await press(page);
  await page.waitForSelector('#loom-people-list');
  await page.click('[data-person="tam"]');
  await page.waitForSelector('#loom-person-card');
  // Focus moved to Back when the list's button went, so the key still reaches the panel.
  expect(await page.evaluate(() => document.activeElement.id)).toBe('loom-person-back');

  await page.keyboard.press('Escape');
  await page.waitForSelector('#loom-people-list');
  expect(await page.locator('#loom-person-card').count()).toBe(0);
  // Back on the list, focus is on the entry they came from.
  expect(await page.evaluate(() => document.activeElement.dataset.person)).toBe('tam');

  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('loom-people'));
  // And focus goes back to the menu's button.
  expect(await page.evaluate(() => document.activeElement.id)).toBe('loom-menu-people');
});

each('with nobody met it says so, and follows the people each turn brings', async (page) => {
  await mount(page, []);
  await press(page);
  await page.waitForSelector('#loom-people-empty');
  expect(await page.textContent('#loom-people-empty')).toMatch(/haven't met anyone yet/);
  expect(await page.locator('#loom-people-list').count()).toBe(0);

  // A turn later the map brings one.
  await page.evaluate((p) => Loom.store.set({ map: { met: p } }), PEOPLE.slice(0, 1));
  await page.waitForSelector('#loom-people-list .loom-person');
  expect(await page.locator('#loom-people-list .loom-person').count()).toBe(1);
  expect(await page.locator('#loom-people-empty').count()).toBe(0);
});

each('the backdrop and Close shut the panel', async (page) => {
  await mount(page, PEOPLE);
  await press(page);
  await page.waitForSelector('#loom-people');
  await page.click('#loom-people .loom-rules-close');
  expect(await page.locator('#loom-people').count()).toBe(0);

  await press(page);
  await page.waitForSelector('#loom-people');
  await page.mouse.click(2, 2); // the backdrop, outside the dialog
  await page.waitForFunction(() => !document.getElementById('loom-people'));
});
