'use strict';

/**
 * Speaking portraits on the page (planning/portraits-and-tokens.md §4.5,
 * PT3; L-731 / #937) in headless Chrome, on the real narration panel
 * (public/apps/loom/js/journal.js, fixtures/journal/), given turns as
 * loomPlayTurn sends them (the server's own spans and speakers,
 * functions/loom-turn/speakers.js):
 *
 *   - a turn with two speakers shows each one's portrait beside their lines,
 *     cut to its circle at the token's crop, and the rest is plain narration;
 *   - a speaker with no picture shows their initials;
 *   - talking to a character shows their full portrait at the top of the
 *     turn, with their name; someone with no picture gets none;
 *   - while a turn is still being revealed, each face shows once, at its
 *     line's start;
 *   - what the story gave and took (L-776) stands under it, a line each;
 *   - every blow that hurt the player in the others' turns is added up there,
 *     and each foe's card says its damage (L-778).
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest loom-speakers-page --verbose
 */

const speakers = require('../functions/loom-turn/speakers');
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

// Two with pictures (a character's own, and a figure's from its stat block)
// and one without.
const WORLD = {
  characters: {
    orla: { id: 'orla', name: 'Orla Vance', token: portrait('chief', { x: 0.5, y: 0.3, zoom: 1 }) },
    'fig-bandit': { id: 'fig-bandit', name: 'Bandit', statBlock: 'bandit' },
    'old-tam': { id: 'old-tam', name: 'Old Tam' },
  },
  statBlocks: { bandit: { id: 'bandit', token: portrait('bandit') } },
};
const PRESENT = Object.keys(WORLD.characters);

// A turn as loomPlayTurn answers it: the model's speech turned to spans, then
// to the page's shape, as COMMIT does.
function turnOf(narration, speech, talkingTo) {
  const spans = speakers.checkedSpans(narration, speakers.spansOf(narration, speech, PRESENT));
  return {
    narration,
    speakers: speakers.forPage(WORLD, spans),
    ...(talkingTo ? { talking: speakers.personOf(WORLD, talkingTo) } : {}),
  };
}

const TWO = turnOf(
  'Orla sets down her cup. "The road north is watched," she says. The bandit spits. ' +
    '"Then we go by the marsh." Old Tam only shrugs: "Your funeral."',
  [
    { characterId: 'orla', words: 'The road north is watched,' },
    { characterId: 'fig-bandit', words: 'Then we go by the marsh.' },
    { characterId: 'old-tam', words: 'Your funeral.' },
  ],
  'orla'
);

const each = (name, fn, options = {}) =>
  test(name, async () => {
    if (!browser) {
      console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
      return;
    }
    const context = await browser.newContext({
      viewport: { width: 420, height: 800 },
      reducedMotion: options.motion ? 'no-preference' : 'reduce',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`${origin}/fixtures/journal/index.html`);
    await page.waitForFunction(() => Boolean(window.Loom && window.Loom.journal));
    try {
      await fn(page);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

// Adds a turn to the panel as play.js does.
const addTurn = (page, action, turn) =>
  page.evaluate(
    ([a, t]) =>
      Loom.journal.add(a, t.narration, null, { speakers: t.speakers, talking: t.talking }),
    [action, turn]
  );

// Each spoken line shown: who, its words, and its face (a picture's source,
// or initials).
const linesOf = (page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('.loom-log-narration .loom-speech')).map((el) => {
      // The words alone: the face is a picture (aria-hidden), not text.
      const words = (node) => {
        const copy = node.cloneNode(true);
        copy.querySelectorAll('.loom-speech-face').forEach((f) => f.remove());
        return copy.textContent.trim();
      };
      const face = el.querySelector('.loom-speech-face');
      const img = face && face.querySelector('img');
      const initials = face && face.querySelector('.loom-token-initials');
      return {
        speaker: el.dataset.speaker,
        text: words(el),
        face: img
          ? new URL(img.src).pathname
          : initials
            ? 'initials:' + initials.textContent
            : null,
      };
    })
  );

each('a turn with two speakers shows each portrait beside its lines', async (page) => {
  await addTurn(page, 'ask Orla about the road', TWO);
  await page.waitForFunction(() => document.querySelectorAll('.loom-speech-face img').length === 2);
  const lines = await linesOf(page);
  expect(lines).toEqual([
    {
      speaker: 'orla',
      text: '"The road north is watched,"',
      face: '/fixtures/tokens/chief.png',
    },
    {
      speaker: 'fig-bandit',
      text: '"Then we go by the marsh."',
      face: '/fixtures/tokens/bandit.png',
    },
    // A character with no picture: their initials.
    { speaker: 'old-tam', text: '"Your funeral."', face: 'initials:OT' },
  ]);
  // The whole narration is there, the rest of it plain.
  const text = await page.$eval('.loom-log-narration', (el) => {
    const copy = el.cloneNode(true);
    copy.querySelectorAll('.loom-speech-face').forEach((f) => f.remove());
    return copy.textContent;
  });
  expect(text.replace(/\s+/g, ' ').trim()).toBe(TWO.narration);
  // The face is a small circle beside the line, cut at the crop.
  const box = await page.$eval('.loom-speech-face .loom-token-circle', (el) => {
    const r = el.getBoundingClientRect();
    return { w: r.width, h: r.height, radius: getComputedStyle(el).borderRadius };
  });
  expect(box).toEqual({ w: 24, h: 24, radius: '50%' });
});

each('talking to a character shows their full portrait at the top', async (page) => {
  await addTurn(page, 'ask Orla about the road', TWO);
  await page.waitForSelector('.loom-talking img');
  const top = await page.$eval('.loom-log-entry', (entry) => {
    const first = entry.firstElementChild;
    const img = first.querySelector('img');
    return {
      first: first.className,
      speaker: first.dataset.speaker,
      src: new URL(img.src).pathname,
      name: first.querySelector('.loom-talking-name').textContent,
      whole: getComputedStyle(img).objectFit,
      wide: img.getBoundingClientRect().width > 200,
    };
  });
  expect(top).toEqual({
    first: 'loom-talking',
    speaker: 'orla',
    src: '/fixtures/tokens/chief.png',
    name: 'Orla Vance',
    whole: 'contain',
    wide: true,
  });
});

each('no full portrait without talking, or for someone with no picture', async (page) => {
  await addTurn(page, 'look around', turnOf(TWO.narration, []));
  await addTurn(
    page,
    'talk to Old Tam',
    turnOf('Old Tam squints. "Eh?"', [{ characterId: 'old-tam', words: 'Eh?' }], 'old-tam')
  );
  await page.waitForFunction(() => document.querySelectorAll('.loom-log-entry').length === 2);
  expect(await page.$$('.loom-talking')).toHaveLength(0);
  // The first turn had no speech: plain narration.
  const first = await page.$$eval('.loom-log-entry:first-child .loom-speech', (els) => els.length);
  expect(first).toBe(0);
  expect(await linesOf(page)).toEqual([{ speaker: 'old-tam', text: '"Eh?"', face: 'initials:OT' }]);
});

each(
  'while revealed, each face shows once, at its line',
  async (page) => {
    await addTurn(page, 'ask Orla about the road', TWO);
    // Part way through: shown and unshown both hold the words, the faces once.
    await page.waitForFunction(() => {
      const p = document.querySelector('.loom-log-narration');
      return p && Number(p.dataset.shown) > 40 && p.classList.contains('is-revealing');
    });
    const faces = await page.$$eval('.loom-speech-face', (els) => els.length);
    expect(faces).toBe(3);
    // Once read, the same.
    await page.evaluate(() => Loom.journal.finishReveal());
    await page.waitForFunction(() => !document.querySelector('.loom-log-narration.is-revealing'));
    expect((await linesOf(page)).map((l) => l.speaker)).toEqual(['orla', 'fig-bandit', 'old-tam']);
  },
  { motion: true }
);

each('what the story gave and took stands under it, a line each', async (page) => {
  await page.evaluate(() =>
    Loom.journal.add('thank Odo', 'Odo hands you a shield.', null, {
      itemLines: ['You now have the Shield.', 'You no longer have the Signet Ring.'],
    })
  );
  await page.waitForSelector('.loom-log-earned li');
  expect(
    await page.$$eval('.loom-log-earned li', (list) => list.map((li) => li.textContent))
  ).toEqual(['You now have the Shield.', 'You no longer have the Signet Ring.']);
});

each('every blow that hurt the player is added up, and on its card', async (page) => {
  await page.evaluate(() => {
    const card = (name, total) => ({
      name,
      total,
      line: 'd20 (' + (total - 4) + ') + 4',
      dice: [{ sides: 20, value: total - 4, kept: true }],
      difficulty: 14,
      against: 'you',
      success: total >= 14,
      verdict: total >= 14 ? 'Success' : 'Failure',
    });
    const blow = (name, weapon, total, damage, more) => ({
      id: name,
      name,
      path: [],
      attack: {
        target: 'player',
        hit: total >= 14,
        damage,
        card: card(weapon, total),
        ...more,
      },
    });
    const turns = [
      blow('Bandit archer 1', 'Shortbow', 15, 7),
      blow('Bandit 1', 'Short sword', 5),
      blow('Wynn', 'Longsword', 23, 17, { felled: true }),
      // One at someone else is no harm to the player.
      { id: 'x', name: 'Guard', path: [], attack: { target: 'grell', hit: true, damage: 4 } },
    ];
    Loom.journal.add('end the turn', 'Steel rings out.', null, {
      turns,
      cards: turns
        .filter((t) => t.attack.card)
        .map((t) => ({
          name: t.name + ' · ' + t.attack.card.name,
          roll: t.attack.card,
          damage: t.attack.damage,
        })),
    });
  });
  await page.waitForSelector('.loom-log-earned li');
  expect(
    await page.$$eval('.loom-log-earned li', (list) => list.map((li) => li.textContent))
  ).toEqual([
    'You take 24 damage from 2 hits: Bandit archer 1 (Shortbow) 7; ' +
      'Wynn (Longsword) 17, which brings you down.',
  ]);
  expect(
    await page.$$eval('.loom-log-foe-name', (list) => list.map((el) => el.textContent))
  ).toEqual([
    'Bandit archer 1 · Shortbow · 7 damage',
    'Bandit 1 · Short sword',
    'Wynn · Longsword · 17 damage',
  ]);
});
