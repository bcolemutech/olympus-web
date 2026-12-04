'use strict';

/**
 * The Muse's Timeline page (planning/the-muse.md §3 TV1–TV5, D14, D15; M-303
 * / #924) in headless Chrome, on the real page and scripts with Firebase
 * stubbed (./helpers/muse-stub.js), at desktop and iPad sizes: a war zoomed
 * out shows only significance 4–5, zoomed in its minor battles in their
 * lanes under its bar; with "Edit" on a tap in a lane opens a new event at
 * that date and lane, with it off a tap only picks; hiding a lane, a class
 * and an element narrow it; a phone lists it by date under era and year
 * headings; and 2,000 items pan and zoom without a frame over 50 ms.
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest muse-timeline-page --verbose
 */

const { serveFixtures } = require('./helpers/fixture-server');
const { stub } = require('./helpers/muse-stub');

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

const SCREENS = {
  desktop: { viewport: { width: 1280, height: 900 } },
  iPad: devices['iPad (gen 7)'] || { viewport: { width: 810, height: 1080 }, hasTouch: true },
};
const PHONE = devices['iPhone 13'] || { viewport: { width: 390, height: 844 }, hasTouch: true };

const own = (when, significance, lane = null, partOf = null) => ({
  key: null,
  when,
  significance,
  lane,
  partOf,
});
const blank = {
  aliases: [],
  bio: '',
  fields: {},
  images: [],
  primary: null,
  mentions: [],
  classes: [],
  shard: '0',
  retired: false,
};
const klass = (classification, parent, depth, name) => ({
  classification,
  parent,
  depth,
  name,
  description: '',
  images: [],
  primary: null,
  mentions: [],
});

// The Border War: an epoch in its own lane with a siege as its part, two
// minor battles on two fronts, a treaty and a coronation of note, and a king
// born before it all, related to one battle.
const WAR = { from: { year: 1190 }, to: { year: 1210 } };
const SIEGE = { from: { year: 1196, month: 2 }, to: { year: 1196, month: 9 } };
const FORD = { year: 1195, month: 3, day: 4 };
const RAID = { year: 1192, month: 5, day: 1 };
const TREATY = { year: 1210, month: 6, day: 21 };
const CROWN = { year: 1185, circa: true };
const ELEMENTS = {
  el_war: {
    type: 'epoch',
    name: 'The Border War',
    when: WAR,
    significance: 5,
    lane: 'lwar',
    partOf: null,
    timeline: [own(WAR, 5, 'lwar')],
    bio: 'Twenty years of **raids** and [sieges](muse:el/el_siege) along the river.',
  },
  el_siege: {
    type: 'epoch',
    name: 'The Siege of Harl',
    when: SIEGE,
    significance: 3,
    lane: 'lwar',
    partOf: 'el_war',
    timeline: [own(SIEGE, 3, 'lwar', 'el_war')],
  },
  el_ford: {
    type: 'event',
    name: 'Battle of the Ford',
    when: FORD,
    significance: 2,
    lane: 'lnorth',
    partOf: 'el_war',
    classes: ['cl_battle'],
    timeline: [own(FORD, 2, 'lnorth', 'el_war')],
  },
  el_raid: {
    type: 'event',
    name: 'The Raid on Dunmere',
    when: RAID,
    significance: 2,
    lane: 'lsouth',
    partOf: 'el_war',
    classes: ['cl_skirmish'],
    timeline: [own(RAID, 2, 'lsouth', 'el_war')],
  },
  el_treaty: {
    type: 'event',
    name: 'Treaty of Harl',
    when: TREATY,
    significance: 4,
    lane: null,
    partOf: null,
    classes: ['cl_treaty'],
    timeline: [own(TREATY, 4)],
  },
  el_crown: {
    type: 'event',
    name: 'Peter Crowned',
    when: CROWN,
    significance: 4,
    lane: 'lpeter',
    partOf: null,
    timeline: [own(CROWN, 4, 'lpeter')],
  },
  el_peter: {
    type: 'character',
    name: 'King Peter',
    fields: { born_ab: { year: 1150 } },
    appearance: '',
    residence: null,
    timeline: [{ key: 'born_ab', when: { year: 1150 }, significance: 4, lane: null, partOf: null }],
  },
};
const index = (elements) => ({
  entries: Object.fromEntries(
    Object.entries(elements).map(([id, e]) => [
      id,
      {
        type: e.type,
        name: e.name,
        aliases: [],
        primary: null,
        classes: e.classes || [],
        timeline: e.timeline,
      },
    ])
  ),
  last: 'el_peter',
});
const WAR_PROJECT = {
  'muse_projects/p_war': {
    owner: 'ann',
    title: 'The Border War',
    short: '',
    summary: '',
    cover: null,
    updatedAt: 1,
    lanes: [
      { id: 'lwar', name: 'The War', element: 'el_war' },
      { id: 'lnorth', name: 'North front', element: null },
      { id: 'lsouth', name: 'South front', element: null },
      { id: 'lpeter', name: 'Peter’s own', element: 'el_peter' },
    ],
    fields: {
      character: [{ key: 'born_ab', label: 'Born', kind: 'date', timeline: { significance: 4 } }],
    },
  },
  ...Object.fromEntries(
    Object.entries(ELEMENTS).map(([id, e]) => [
      'muse_projects/p_war/elements/' + id,
      { ...blank, ...e },
    ])
  ),
  'muse_projects/p_war/index/0': index(ELEMENTS),
  'muse_projects/p_war/classifications/cf_kind': { type: 'event', name: 'Kinds', multiple: false },
  'muse_projects/p_war/classes/cl_battle': klass('cf_kind', null, 1, 'Battles'),
  'muse_projects/p_war/classes/cl_skirmish': klass('cf_kind', 'cl_battle', 2, 'Skirmishes'),
  'muse_projects/p_war/classes/cl_treaty': klass('cf_kind', null, 1, 'Treaties'),
  'muse_projects/p_war/relationships/r1': {
    a: 'el_peter',
    b: 'el_ford',
    aToB: 'fought at',
    bToA: 'was fought by',
    description: '',
    ends: ['el_peter', 'el_ford'],
  },
};

async function open(options, { hash, extra = WAR_PROJECT }) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/__/firebase/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' })
  );
  await page.addInitScript(stub, { apps: ['muse'], docs: extra });
  await page.goto(`${origin}/apps/muse/index.html${hash}`);
  return { context, page, errors };
}

const skip = (name) => {
  if (browser) return false;
  console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
  return true;
};

const run = (
  name,
  fn,
  { hash = '#/p/p_war/timeline', screens = SCREENS, extra, ready = '#muse-timeline' } = {}
) =>
  Object.entries(screens).forEach(([screen, options]) =>
    test(`${name} (${screen})`, async () => {
      if (skip(name)) return;
      const { context, page, errors } = await open(options, { hash, extra });
      try {
        await page.waitForSelector(ready + ':not(.hidden)');
        await fn(page, screen);
        expect(errors).toEqual([]);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(overflow).toBeLessThanOrEqual(0);
      } finally {
        await context.close();
      }
    })
  );

// What the last frame drew, once it has drawn one since `after` frames.
const frame = async (page, after = 0) => {
  await page.waitForFunction((n) => window.Muse.timelinePage.debug().stats.frames > n, after);
  return page.evaluate(() => window.Muse.timelinePage.debug());
};
const drawn = (d) => Object.fromEntries(d.drawn.map((h) => [h.uid, h]));

// Zooms by the wheel about a moment until the view is narrower than `years`,
// then drags that moment to the middle.
async function zoomTo(page, date, years) {
  const box = await page.locator('#muse-tl-canvas').boundingBox();
  const xOf = () => page.evaluate((at) => window.Muse.timelinePage.xOf(at), date);
  for (let i = 0; i < 80; i++) {
    const d = await page.evaluate(() => window.Muse.timelinePage.debug());
    if (d.span < years) {
      const x = await xOf();
      await page.mouse.move(box.x + x, box.y + 30);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2, box.y + 30, { steps: 5 });
      await page.mouse.up();
      return frame(page, d.stats.frames);
    }
    const x = await xOf();
    await page.mouse.move(box.x + Math.max(5, Math.min(box.width - 5, x)), box.y + 30);
    await page.mouse.wheel(0, -150);
    await page.waitForFunction(
      (n) => window.Muse.timelinePage.debug().stats.frames > n,
      d.stats.frames
    );
  }
  throw new Error('Never zoomed in that far');
}

// A point in the page for a moment in a lane's row of points.
async function inLane(page, laneId, date) {
  const box = await page.locator('#muse-tl-canvas').boundingBox();
  const d = await page.evaluate(() => window.Muse.timelinePage.debug());
  const lane = d.lanes.find((l) => l.id === laneId);
  const x = await page.evaluate((at) => window.Muse.timelinePage.xOf(at), date);
  return { x: box.x + x, y: box.y + d.axis + lane.top - d.scrollY + lane.pointsAt };
}

describe('the timeline, on a desktop and an iPad (TV2)', () => {
  run(
    'zoomed out over the war only significance 4–5 show; zoomed in, the minor battles appear in their lanes under its bar',
    async (page) => {
      let d = await frame(page);
      // The whole span: from the king's birth to the treaty, 60 years and more.
      expect(d.span).toBeGreaterThan(50);
      expect(d.minSignificance).toBe(4);
      await expect(page.locator('#muse-tl-showing').innerText()).resolves.toMatch(
        /significance 4 and up/
      );
      let at = drawn(d);
      expect(Object.keys(at).sort()).toEqual([
        'el_crown:',
        'el_peter:born_ab',
        'el_siege:',
        'el_treaty:',
        'el_war:',
      ]);
      // Every point drawn is 4 or 5; the epochs show always, the siege (3) thinner.
      d.drawn
        .filter((h) => !h.bar)
        .forEach((h) => expect(h.significance).toBeGreaterThanOrEqual(4));
      expect(at['el_war:'].thin).toBe(false);
      expect(at['el_siege:'].thin).toBe(true);
      // The siege, the war's part in its own lane, sits in the row under it.
      expect(at['el_siege:'].lane).toBe('lwar');
      expect(at['el_siege:'].y1).toBeGreaterThan(at['el_war:'].y1);
      expect(at['el_siege:'].x1).toBeGreaterThan(at['el_war:'].x1);
      // Lanes in the project's order, then "No lane".
      expect(d.lanes.map((l) => l.name)).toEqual([
        'The War',
        'North front',
        'South front',
        'Peter’s own',
        'No lane',
      ]);

      // Zoomed in about the battles: a few years across.
      d = await zoomTo(page, { year: 1193, month: 10 }, 5);
      expect(d.minSignificance).toBe(2);
      at = drawn(d);
      expect(at['el_ford:']).toBeDefined();
      expect(at['el_raid:']).toBeDefined();
      expect(at['el_ford:'].lane).toBe('lnorth');
      expect(at['el_raid:'].lane).toBe('lsouth');
      // Under the war's bar: lower down, and within its span across.
      const war = at['el_war:'];
      expect(war.thin).toBe(false);
      [at['el_ford:'], at['el_raid:']].forEach((battle) => {
        expect(battle.y1).toBeGreaterThan(war.y2);
        expect(battle.x1).toBeGreaterThanOrEqual(war.x1);
        expect(battle.x2).toBeLessThanOrEqual(war.x2);
      });
      // Each battle's name is shown beside it.
      expect(at['el_ford:'].labelShown).toBe(true);

      // "−" and "All" zoom back out.
      await page.click('#muse-tl-out');
      d = await frame(page, d.stats.frames);
      expect(d.span).toBeGreaterThan(5);
      await page.click('#muse-tl-all');
      d = await frame(page, d.stats.frames);
      expect(d.minSignificance).toBe(4);
    }
  );

  run('a drag pans along it and down the lanes; the keys do too', async (page, screen) => {
    let d = await frame(page);
    const box = await page.locator('#muse-tl-canvas').boundingBox();
    const before = d.t0;
    if (screen === 'desktop') {
      await page.mouse.move(box.x + 400, box.y + 120);
      await page.mouse.down();
      await page.mouse.move(box.x + 300, box.y + 110, { steps: 4 });
      await page.mouse.up();
    } else {
      await page.focus('#muse-tl-canvas');
      await page.keyboard.press('ArrowRight');
    }
    d = await frame(page, d.stats.frames);
    expect(d.t0).toBeGreaterThan(before);
    // A drag is not a pick.
    await expect(page.locator('#muse-tl-card').isHidden()).resolves.toBe(true);
    await page.focus('#muse-tl-canvas');
    await page.keyboard.press('+');
    const narrower = await frame(page, d.stats.frames);
    expect(narrower.span).toBeLessThan(d.span);
  });

  run(
    'picking an item opens its card; with "Edit" off a tap elsewhere only puts it down',
    async (page) => {
      let d = await frame(page);
      const war = drawn(d)['el_war:'];
      const box = await page.locator('#muse-tl-canvas').boundingBox();
      await page.mouse.click(box.x + (war.x1 + war.x2) / 2, box.y + (war.y1 + war.y2) / 2);
      await page.waitForSelector('#muse-tl-card:not(.hidden)');
      await expect(page.locator('#muse-tl-card-name').innerText()).resolves.toBe('The Border War');
      await expect(page.locator('#muse-tl-card-when').innerText()).resolves.toBe(
        '1190 CE – 1210 CE'
      );
      await expect(page.locator('#muse-tl-card-lane').innerText()).resolves.toBe('In The War.');
      await expect(page.locator('#muse-tl-card-type').textContent()).resolves.toMatch(
        /Epoch · Significance 5 of 5/
      );
      // Its first lines, as words.
      await page.waitForFunction(() => document.getElementById('muse-tl-card-lines').textContent);
      await expect(page.locator('#muse-tl-card-lines').innerText()).resolves.toBe(
        'Twenty years of raids and sieges along the river.'
      );
      await expect(page.locator('#muse-tl-card-open').getAttribute('href')).resolves.toBe(
        '#/p/p_war/e/el_war'
      );
      await expect(page.locator('#muse-tl-card-edit').isHidden()).resolves.toBe(true);

      // A tap on an empty place in a lane, with "Edit" off: nothing is added.
      const spot = await inLane(page, 'lnorth', { year: 1200 });
      d = await page.evaluate(() => window.Muse.timelinePage.debug());
      await page.mouse.click(spot.x, spot.y);
      await page.waitForSelector('#muse-tl-card.hidden', { state: 'attached' });
      await expect(page.locator('#muse-tl-new-form').isHidden()).resolves.toBe(true);
      const count = await page.evaluate(
        () => [...window.__store.keys()].filter((k) => k.includes('/elements/')).length
      );
      expect(count).toBe(Object.keys(ELEMENTS).length);
    }
  );

  run(
    'with "Edit" on, a tap in a lane opens a new event at that date and in that lane',
    async (page) => {
      let d = await frame(page);
      // Zoomed in to months, so the tap names a month.
      d = await zoomTo(page, { year: 1194, month: 7 }, 4);
      await page.click('#muse-tl-edit');
      await expect(page.locator('#muse-tl-edit').getAttribute('aria-pressed')).resolves.toBe(
        'true'
      );
      await expect(page.locator('#muse-tl-edit-hint').isVisible()).resolves.toBe(true);
      const spot = await inLane(page, 'lsouth', { year: 1194, month: 7, day: 15 });
      await page.mouse.click(spot.x, spot.y);
      await page.waitForSelector('#muse-tl-new-form:not(.hidden)');
      await expect(page.locator('#muse-tl-new-lane').inputValue()).resolves.toBe('lsouth');
      await expect(page.locator('[aria-label="Date: year"]').inputValue()).resolves.toBe('1194');
      await expect(page.locator('[aria-label="Date: month"]').inputValue()).resolves.toBe('7');
      // A name is needed.
      await page.click('#muse-tl-new-btn');
      await expect(page.locator('#muse-tl-new-error').innerText()).resolves.toMatch(/name/i);
      await page.fill('#muse-tl-new-name', 'The Burning of Sallow');
      await page.selectOption('#muse-tl-new-significance', '3');
      d = await page.evaluate(() => window.Muse.timelinePage.debug());
      await page.click('#muse-tl-new-btn');
      await page.waitForSelector('#muse-tl-new-form.hidden', { state: 'attached' });
      // Made, as an event in that lane at that date, and picked.
      const made = await page.evaluate(() =>
        [...window.__store.entries()].find(([, v]) => v.name === 'The Burning of Sallow')
      );
      expect(made[1]).toMatchObject({
        type: 'event',
        when: { year: 1194, month: 7 },
        significance: 3,
        lane: 'lsouth',
      });
      await page.waitForSelector('#muse-tl-card:not(.hidden)');
      await expect(page.locator('#muse-tl-card-name').innerText()).resolves.toBe(
        'The Burning of Sallow'
      );
      d = await frame(page, d.stats.frames);
      const id = made[0].split('/').pop();
      expect(drawn(d)[id + ':']).toMatchObject({ lane: 'lsouth' });

      // A tap on an item while editing picks it, as ever; its card offers its edit.
      const ford = drawn(d)['el_ford:'];
      const box = await page.locator('#muse-tl-canvas').boundingBox();
      await page.mouse.click(box.x + ford.x1 + 4, box.y + (ford.y1 + ford.y2) / 2);
      await expect(page.locator('#muse-tl-card-name').innerText()).resolves.toBe(
        'Battle of the Ford'
      );
      await expect(page.locator('#muse-tl-new-form').isHidden()).resolves.toBe(true);
      await expect(page.locator('#muse-tl-card-edit').isVisible()).resolves.toBe(true);

      // "Done" hides tap-to-add again.
      await page.click('#muse-tl-edit');
      await expect(page.locator('#muse-tl-edit').textContent()).resolves.toMatch(/^\s*Edit\s*$/);
      await page.mouse.click(spot.x + 30, spot.y);
      await page.waitForTimeout(100);
      await expect(page.locator('#muse-tl-new-form').isHidden()).resolves.toBe(true);

      // The card's "Edit it" opens the element's page for editing (M-601), its
      // form open.
      await page.click('#muse-tl-edit');
      await page.mouse.click(box.x + ford.x1 + 4, box.y + (ford.y1 + ford.y2) / 2);
      await page.click('#muse-tl-card-edit');
      await page.waitForSelector('#muse-element:not(.hidden)');
      await page.waitForSelector('#muse-e-form:not(.hidden)');
      await expect(page.locator('#muse-e-edit').getAttribute('aria-pressed')).resolves.toBe('true');
      await expect(page.locator('#muse-e-name-input').inputValue()).resolves.toBe(
        'Battle of the Ford'
      );
    }
  );

  run('hiding a lane, a class and an element narrow what shows (TV3)', async (page) => {
    // What the lanes and filters keep, after the frame that follows a change.
    const shown = async (after) => {
      const d = await frame(page, after);
      return { d, ids: [...new Set(d.shown.map((uid) => uid.split(':')[0]))].sort() };
    };
    let { d, ids: now } = await shown(0);
    expect(now).toEqual(Object.keys(ELEMENTS).sort());

    // North front hidden: its row and its battle go.
    await page.click('[aria-label="Show North front"]');
    ({ d, ids: now } = await shown(d.stats.frames));
    await expect(
      page.locator('[aria-label="Show North front"]').getAttribute('aria-pressed')
    ).resolves.toBe('false');
    expect(d.lanes.map((l) => l.name)).not.toContain('North front');
    expect(now).not.toContain('el_ford');
    expect(now).toContain('el_raid');

    // Battles, with everything beneath it (CL5): the raid is a skirmish.
    await page.selectOption('#muse-tl-class', 'cl_battle');
    ({ d, ids: now } = await shown(d.stats.frames));
    expect(now).toEqual(['el_raid']);
    await page.click('[aria-label="Show North front"]');
    ({ d, ids: now } = await shown(d.stats.frames));
    expect(now).toEqual(['el_ford', 'el_raid']);
    await page.selectOption('#muse-tl-class', 'cl_skirmish');
    ({ d, ids: now } = await shown(d.stats.frames));
    expect(now).toEqual(['el_raid']);
    await page.selectOption('#muse-tl-class', '');

    // Only what concerns King Peter: himself, his lane, what he's related to.
    await page.selectOption('#muse-tl-concern', 'el_peter');
    await page.waitForFunction(() =>
      window.Muse.timelinePage.debug().shown.every((uid) => !uid.startsWith('el_war'))
    );
    ({ d, ids: now } = await shown(0));
    expect(now).toEqual(['el_crown', 'el_ford', 'el_peter']);
    // Fitted to them.
    expect(d.t0).toBeLessThan(1149);
    expect(d.t0 + d.span).toBeGreaterThan(1195);

    // Only what concerns the war: its lane and its parts, at any depth.
    await page.selectOption('#muse-tl-concern', 'el_war');
    await page.waitForFunction(() =>
      window.Muse.timelinePage.debug().shown.every((uid) => !uid.startsWith('el_peter'))
    );
    ({ d, ids: now } = await shown(0));
    expect(now).toEqual(['el_ford', 'el_raid', 'el_siege', 'el_war']);
  });

  run(
    'an element’s page opens the timeline narrowed to it, and its events open it there (TV1)',
    async (page) => {
      await page.evaluate(() => {
        window.location.hash = '#/p/p_war/e/el_peter';
      });
      await page.waitForSelector('#muse-element:not(.hidden)');
      await page.waitForSelector('#muse-e-timeline:not(.hidden)');
      await page.click('#muse-e-timeline');
      await page.waitForSelector('#muse-timeline:not(.hidden)');
      await expect(page.locator('#muse-tl-concern').inputValue()).resolves.toBe('el_peter');
      let d = await frame(page);
      expect(d.shown.sort()).toEqual(['el_crown:', 'el_ford:', 'el_peter:born_ab']);

      // His events' rows open it at each, its card open.
      await page.evaluate(() => {
        window.location.hash = '#/p/p_war/e/el_peter';
      });
      await page.waitForSelector('#muse-e-events:not(.hidden)');
      await page.click('#muse-ev-list .muse-el-row:has-text("Battle of the Ford")');
      await page.waitForSelector('#muse-timeline:not(.hidden)');
      await page.waitForSelector('#muse-tl-card:not(.hidden)');
      await expect(page.locator('#muse-tl-card-name').innerText()).resolves.toBe(
        'Battle of the Ford'
      );
      d = await frame(page);
      // Opened close enough in that the battle (2) shows.
      expect(d.minSignificance).toBeLessThanOrEqual(2);
      expect(drawn(d)['el_ford:']).toBeDefined();

      // The project's home links to the timeline too.
      await page.evaluate(() => {
        window.location.hash = '#/p/p_war';
      });
      await page.waitForSelector('#muse-project:not(.hidden)');
      await page.click('.muse-section-tile[data-type="timeline"]');
      await page.waitForSelector('#muse-timeline:not(.hidden)');
      await expect(page.locator('#muse-tl-concern').inputValue()).resolves.toBe('');
    },
    { hash: '#/p/p_war', ready: '#muse-project' }
  );
});

describe('the timeline on a phone (TV2)', () => {
  run(
    'a list by date, under era and year headings, with the same filters',
    async (page) => {
      await page.waitForSelector('#muse-tl-list:not(.hidden)');
      await expect(page.locator('#muse-tl-stage').isHidden()).resolves.toBe(true);
      await expect(page.locator('#muse-tl-edit').isHidden()).resolves.toBe(true);
      const read = () =>
        page.$$eval('#muse-tl-list > *', (nodes) =>
          nodes.map((n) =>
            n.tagName === 'A'
              ? '  ' + n.innerText.replace(/\s+/g, ' ').trim()
              : n.tagName + ' ' + n.textContent
          )
        );
      expect(await read()).toEqual([
        'H2 Common Era',
        'H3 1150 CE',
        '  King Peter · Born 1150 CE · Character · Peter’s own',
        'H3 1185 CE',
        '  Peter Crowned c. 1185 CE · Event · Peter’s own',
        'H3 1190 CE',
        '  The Border War 1190 CE – 1210 CE · Epoch · The War',
        'H3 1192 CE',
        '  The Raid on Dunmere 1 May 1192 CE · Event · South front',
        'H3 1195 CE',
        '  Battle of the Ford 4 March 1195 CE · Event · North front',
        'H3 1196 CE',
        '  The Siege of Harl February 1196 CE – September 1196 CE · Epoch · The War',
        'H3 1210 CE',
        '  Treaty of Harl 21 June 1210 CE · Event',
      ]);
      // Approximate dates are drawn softer.
      await expect(
        page.locator('.muse-tl-row[data-uid="el_crown:"]').getAttribute('class')
      ).resolves.toMatch(/muse-tl-circa/);

      // The same filters: a lane hidden, a class.
      await page.click('[aria-label="Show The War"]');
      expect((await read()).filter((l) => l.startsWith('  ')).length).toBe(5);
      await page.selectOption('#muse-tl-class', 'cl_battle');
      expect(await read()).toEqual([
        'H2 Common Era',
        'H3 1192 CE',
        '  The Raid on Dunmere 1 May 1192 CE · Event · South front',
        'H3 1195 CE',
        '  Battle of the Ford 4 March 1195 CE · Event · North front',
      ]);
      // A row opens its element's page.
      await page.click('.muse-tl-row:has-text("Battle of the Ford")');
      await page.waitForSelector('#muse-element:not(.hidden)');
      await expect(page.locator('#muse-e-name').innerText()).resolves.toBe('Battle of the Ford');
    },
    { screens: { phone: PHONE } }
  );
});

describe('speed (D15)', () => {
  // 2,000 items over a thousand years in six lanes: events of every
  // significance, short ranges, epochs with parts, and lives.
  const many = () => {
    const lanes = ['la', 'lb', 'lc', 'ld', 'le', null];
    const elements = {};
    for (let i = 0; i < 2000; i++) {
      const year = 1000 + ((i * 487) % 1000);
      const lane = lanes[i % 6];
      let el;
      if (i % 25 === 0) {
        const when = { from: { year }, to: { year: year + 5 + (i % 60) } };
        el = { type: 'epoch', when, timeline: [own(when, 1 + (i % 5), lane)] };
      } else if (i % 25 === 1) {
        const when = { from: { year, month: 3 }, to: { year, month: 3, day: 9 } };
        el = { type: 'event', when, timeline: [own(when, 1 + (i % 5), lane, 'e' + (i - 1))] };
      } else if (i % 25 === 2) {
        el = {
          type: 'character',
          fields: { born_ab: { year: year - 40 } },
          timeline: [
            {
              key: 'born_ab',
              when: { from: { year: year - 40 }, to: { year } },
              significance: 1 + (i % 5),
              lane: null,
              partOf: null,
            },
          ],
        };
      } else {
        const when = { year, month: 1 + (i % 12), day: 1 + (i % 28) };
        el = { type: 'event', when, timeline: [own(when, 1 + (i % 5), lane)] };
      }
      elements['e' + i] = { name: 'Item number ' + i, ...el };
    }
    return {
      'muse_projects/p_big': {
        owner: 'ann',
        title: 'A Thousand Years',
        short: '',
        summary: '',
        cover: null,
        updatedAt: 1,
        lanes: ['la', 'lb', 'lc', 'ld', 'le'].map((id) => ({
          id,
          name: 'Lane ' + id,
          element: null,
        })),
        fields: {
          character: [
            { key: 'born_ab', label: 'Born', kind: 'date', timeline: { significance: 2 } },
          ],
        },
      },
      'muse_projects/p_big/index/0': index(elements),
    };
  };

  run(
    '2,000 items pan and zoom without a frame over 50 ms',
    async (page, screen) => {
      let d = await frame(page);
      expect(d.span).toBeGreaterThan(900);
      await page.evaluate(() => window.Muse.timelinePage.resetStats());
      const box = await page.locator('#muse-tl-canvas').boundingBox();
      const before = d.stats.frames;
      // Zoom in by the wheel, from the whole span to a few years, then pan.
      await page.mouse.move(box.x + box.width / 2, box.y + 150);
      for (let i = 0; i < 14; i++) {
        await page.mouse.wheel(0, -350);
        await page.waitForTimeout(20);
      }
      await page.mouse.down();
      for (let i = 0; i < 20; i++) {
        await page.mouse.move(box.x + box.width / 2 - i * 25, box.y + 150 + (i % 5) * 10);
      }
      await page.mouse.up();
      for (let i = 0; i < 14; i++) {
        await page.mouse.wheel(0, 350);
        await page.waitForTimeout(20);
      }
      for (let i = 0; i < 10; i++) await page.click('#muse-tl-in');
      for (let i = 0; i < 10; i++) await page.click('#muse-tl-out');
      d = await frame(page, 0);
      expect(d.stats.frames).toBeGreaterThan(20);
      // Drawn while zoomed out: many items, each frame under 50 ms.
      console.log(
        `${screen}: ${d.stats.frames} frames of 2,000 items, slowest ${d.stats.max.toFixed(1)} ms`
      );
      expect(d.stats.max).toBeLessThan(50);
      expect(before).toBeGreaterThan(0);
    },
    { hash: '#/p/p_big/timeline', extra: many() }
  );
});
