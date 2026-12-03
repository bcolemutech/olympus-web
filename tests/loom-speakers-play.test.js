'use strict';

/**
 * Speaking portraits through loomPlayTurn (planning/portraits-and-tokens.md
 * §4.5, PT3; L-731 / #937), the full pipeline against the Firestore
 * emulator, with the model stubbed, on the Shattered Coast with a portrait
 * given to Captain Orla Vance:
 *
 *   - talking to Orla: her spoken line is kept with the turn as a span of
 *     its narration, and the answer carries it with her name and token, and
 *     her as the one talked to; a line given to someone not there is dropped;
 *   - a turn with no speech keeps none and sends none;
 *   - words the narration doesn't hold are dropped.
 *
 * Run: firebase emulators:exec --only firestore --project demo-loom-test "cd tests && npx jest loom-speakers-play --verbose"
 */

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || 'localhost:8080';
process.env.GCLOUD_PROJECT = 'demo-loom-test';

const mockCallGemini = jest.fn();
const ORLA_TOKEN = {
  imageId: 'img_0000000000000071',
  link: 'https://example.test/orla.png',
  width: 512,
  height: 768,
  format: 'png',
  crop: { x: 0.5, y: 0.25, zoom: 1.5 },
};
// The coast, Orla with a portrait.
jest.mock('../functions/loom-canon', () => {
  const real = jest.requireActual('../functions/loom-canon');
  const world = JSON.parse(JSON.stringify(require('./fixtures/coast-world')));
  world.characters['captain-orla-vance'].token = {
    imageId: 'img_0000000000000071',
    link: 'https://example.test/orla.png',
    width: 512,
    height: 768,
    format: 'png',
    crop: { x: 0.5, y: 0.25, zoom: 1.5 },
  };
  return {
    ...real,
    loadWorld: async (worldId, options) =>
      worldId === world.id ? world : real.loadWorld(worldId, options),
  };
});
jest.mock('../functions/gemini', () => ({
  callGemini: (...args) => mockCallGemini(...args),
}));

const functionsTest = require('firebase-functions-test')({ projectId: 'demo-loom-test' }, null);
const admin = require('firebase-admin');
if (admin.apps.length === 0) admin.initializeApp({ projectId: 'demo-loom-test' });
const db = admin.firestore();

const { loomPlayTurn } = require('../functions/index');
const { makeSave } = require('../functions/loom-models');

const UID = 'speaker-player';
const WORLD_ID = 'shattered-coast';
const SAVE_ID = 'speakers-save';
const ORLA = 'captain-orla-vance';

const saveRef = () => db.collection('loom_saves').doc(SAVE_ID);

async function clear() {
  const turns = await saveRef().collection('loom_turns').get();
  await Promise.all(turns.docs.map((d) => d.ref.delete()));
  await saveRef()
    .delete()
    .catch(() => {});
}

async function seed() {
  await saveRef().set(
    makeSave({
      ownerUid: UID,
      worldId: WORLD_ID,
      name: 'Speakers',
      character: { name: 'Tam' },
      location: 'widows-reach',
      createdAt: new Date(),
      updatedAt: new Date(),
    })
  );
}

// The model: INTERPRET reads `action`, NARRATE says `told`.
function stub(action, told) {
  mockCallGemini.mockImplementation((options) => {
    if (options.systemInstruction.includes('INTERPRET stage')) return Promise.resolve(action);
    if (options.systemInstruction.includes('summarizer')) return Promise.resolve('Summary.');
    return Promise.resolve({ inventedEntities: [], suggestedActions: [], ...told });
  });
}

const play = (actionText) =>
  loomPlayTurn.run({
    data: { worldId: WORLD_ID, saveId: SAVE_ID, actionText },
    auth: { uid: UID, token: { apps: ['loom'], admin: false } },
  });

async function lastTurn() {
  const snap = await saveRef().collection('loom_turns').orderBy('index', 'desc').limit(1).get();
  return snap.docs[0].data();
}

beforeEach(async () => {
  await clear();
  await seed();
  mockCallGemini.mockReset();
});

afterAll(async () => {
  await clear();
  functionsTest.cleanup();
});

const NARRATION =
  'Orla looks up from her charts. "Sit, if you’re buying," she says. From the door a ' +
  'stranger mutters, "Not here."';

test('talking to Orla: her line kept with the turn and sent with her portrait', async () => {
  stub(
    { verb: 'talk', targets: [ORLA], params: {} },
    {
      narration: NARRATION,
      speech: [
        { characterId: ORLA, words: 'Sit, if you’re buying,' },
        // Not in this scene: dropped.
        { characterId: 'commandant-de-alva', words: 'Not here.' },
      ],
    }
  );
  const answer = await play('talk to Orla');

  const line = '"Sit, if you’re buying,"';
  const from = answer.narration.indexOf(line);
  expect(from).toBeGreaterThan(0);
  expect(answer.speakers).toEqual([
    {
      characterId: ORLA,
      name: 'Captain Orla Vance',
      token: { link: ORLA_TOKEN.link, crop: ORLA_TOKEN.crop },
      from,
      to: from + line.length,
    },
  ]);
  expect(answer.talking).toEqual({
    characterId: ORLA,
    name: 'Captain Orla Vance',
    token: { link: ORLA_TOKEN.link, crop: ORLA_TOKEN.crop },
  });

  // Kept with the turn: the span alone, against the narration kept there.
  const turn = await lastTurn();
  expect(turn.speakers).toEqual([{ characterId: ORLA, from, to: from + line.length }]);
  expect(turn.narration.slice(turn.speakers[0].from, turn.speakers[0].to)).toBe(line);
  expect(turn.talkingTo).toBe(ORLA);
  // Nothing about the library image beyond its link reaches the page.
  expect(JSON.stringify(answer)).not.toContain(ORLA_TOKEN.imageId);
});

test('a turn with no speech keeps none and sends none', async () => {
  stub({ verb: 'look', targets: [], params: {} }, { narration: 'Gulls wheel over the harbour.' });
  const answer = await play('look around');
  expect(answer).not.toHaveProperty('speakers');
  expect(answer).not.toHaveProperty('talking');
  const turn = await lastTurn();
  expect(turn).not.toHaveProperty('speakers');
  expect(turn).not.toHaveProperty('talkingTo');
});

test('words the narration doesn’t hold are dropped', async () => {
  stub(
    { verb: 'look', targets: [], params: {} },
    {
      narration: 'Orla says nothing at all.',
      speech: [{ characterId: ORLA, words: 'Welcome aboard!' }],
    }
  );
  const answer = await play('look around');
  expect(answer).not.toHaveProperty('speakers');
  expect(await lastTurn()).not.toHaveProperty('speakers');
});
