'use strict';

/**
 * The People panel's data through loomPlayTurn and loomGetMap (planning/
 * portraits-and-tokens.md §4.1, §4.6, PT4; L-732 / #938), the full pipeline
 * against the Firestore emulator, with the model stubbed, on the Shattered
 * Coast with a portrait given to Captain Orla Vance:
 *
 *   - a turn at Widow's Reach notes Orla in `save.met` with the turn and where,
 *     and nobody who isn't there;
 *   - a later turn doesn't add her again: where and when she was first met stay,
 *     and when she was last seen moves on;
 *   - someone the player's words name but who isn't there isn't met, unless
 *     they speak;
 *   - loomGetMap sends the panel (`met`) only the people met, with their picture, where
 *     and how they feel, and nothing about anyone who hasn't been;
 *   - a save from before (no `met`) is sent nobody and fills as it plays on.
 *
 * Run: firebase emulators:exec --only firestore --project demo-loom-test "cd tests && npx jest loom-people-play --verbose"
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

const { loomPlayTurn, loomGetMap } = require('../functions/index');
const { makeSave, validateSave } = require('../functions/loom-models');

const UID = 'people-player';
const WORLD_ID = 'shattered-coast';
const SAVE_ID = 'people-save';
const ORLA = 'captain-orla-vance';
const ALVA = 'commandant-de-alva';
const DOONE = 'quartermaster-doone';

const saveRef = () => db.collection('loom_saves').doc(SAVE_ID);
const auth = { uid: UID, token: { apps: ['loom'], admin: false } };

async function clear() {
  const turns = await saveRef().collection('loom_turns').get();
  await Promise.all(turns.docs.map((d) => d.ref.delete()));
  await saveRef()
    .delete()
    .catch(() => {});
}

async function seed(fields = {}) {
  await saveRef().set(
    makeSave({
      ownerUid: UID,
      worldId: WORLD_ID,
      name: 'People',
      character: { name: 'Tam' },
      location: 'widows-reach',
      createdAt: new Date(),
      updatedAt: new Date(),
      ...fields,
    })
  );
}

// The model: INTERPRET reads `action`, NARRATE says `told`.
function stub(action, told = {}) {
  mockCallGemini.mockImplementation((options) => {
    if (options.systemInstruction.includes('INTERPRET stage')) return Promise.resolve(action);
    if (options.systemInstruction.includes('summarizer')) return Promise.resolve('Summary.');
    return Promise.resolve({
      narration: 'Gulls wheel over the harbour.',
      inventedEntities: [],
      suggestedActions: [],
      ...told,
    });
  });
}

const play = (actionText) =>
  loomPlayTurn.run({ data: { worldId: WORLD_ID, saveId: SAVE_ID, actionText }, auth });

const getMap = () => loomGetMap.run({ data: { worldId: WORLD_ID, saveId: SAVE_ID }, auth });

const metOf = async () => (await saveRef().get()).data().met;

beforeEach(async () => {
  await clear();
  await seed();
  mockCallGemini.mockReset();
});

afterAll(async () => {
  await clear();
  functionsTest.cleanup();
});

test('a turn notes who is there, with the turn and where, and nobody who isn’t', async () => {
  stub({ verb: 'look', targets: [], params: {} });
  await play('look around');

  const met = await metOf();
  expect(met).toEqual({
    [ORLA]: { firstAtTurn: 0, lastAtTurn: 0, placeId: null, locationId: 'widows-reach' },
  });
  // The save still checks out as a save.
  expect(validateSave((await saveRef().get()).data()).valid).toBe(true);
});

test('a later turn doesn’t add her again: first met stays, last seen moves on', async () => {
  stub({ verb: 'look', targets: [], params: {} });
  await play('look around');
  await play('look around again');
  await play('and once more');

  const met = await metOf();
  expect(Object.keys(met)).toEqual([ORLA]);
  expect(met[ORLA]).toEqual({
    firstAtTurn: 0,
    lastAtTurn: 2,
    placeId: null,
    locationId: 'widows-reach',
  });
});

test('someone only the player’s words name, who isn’t there, isn’t met', async () => {
  stub({ verb: 'look', targets: [ALVA], params: {} });
  await play('look for Commandant de Alva');

  expect(Object.keys(await metOf())).toEqual([ORLA]);
  const answer = await getMap();
  expect(answer.met.map((p) => p.characterId)).toEqual([ORLA]);
  expect(JSON.stringify(answer.met)).not.toMatch(/Alva|Augustine/);
});

test('someone who speaks is met, though not in the scene', async () => {
  const narration = 'Orla grins. Doone leans in the doorway. "Pay up," he says.';
  stub(
    { verb: 'talk', targets: [DOONE], params: {} },
    { narration, speech: [{ characterId: DOONE, words: 'Pay up,' }] }
  );
  await play('talk to Doone');

  const met = await metOf();
  expect(met[DOONE]).toEqual({
    firstAtTurn: 0,
    lastAtTurn: 0,
    placeId: null,
    locationId: 'widows-reach',
  });
  expect(met[ORLA]).toBeDefined();
});

test('loomGetMap sends the people met, with picture, where and feeling, and no one else', async () => {
  // Orla has been met; Mireille (at Skeleton Cove) and the rest have not.
  await seed({
    met: {
      [ORLA]: { firstAtTurn: 0, lastAtTurn: 3, placeId: null, locationId: 'widows-reach' },
    },
  });
  const answer = await getMap();

  expect(answer.met).toHaveLength(1);
  expect(answer.met[0]).toEqual({
    characterId: ORLA,
    name: 'Captain Orla Vance',
    line: expect.stringMatching(
      /^Weathered, sharp-eyed, and missing two fingers on her left hand\./
    ),
    token: { link: ORLA_TOKEN.link, crop: ORLA_TOKEN.crop },
    where: "Widow's Reach",
    feeling: 'friendly', // the pirates' default
  });
  // Nothing of the library record, nor of anyone not met.
  const text = JSON.stringify(answer.met);
  expect(text).not.toContain(ORLA_TOKEN.imageId);
  for (const hidden of ['Mireille', 'Skeleton Cove', 'Doone', 'Alva']) {
    expect(text).not.toContain(hidden);
  }
});

test('the save’s own word for how they feel wins over their faction’s default', async () => {
  await seed({
    relationships: { [ORLA]: 'trusted' },
    met: { [ORLA]: { firstAtTurn: 0, lastAtTurn: 0, placeId: null, locationId: 'widows-reach' } },
  });
  expect((await getMap()).met[0].feeling).toBe('trusted');
});

test('a save from before, with no `met`, is sent nobody and fills as it plays on', async () => {
  expect((await saveRef().get()).data()).not.toHaveProperty('met');
  expect((await getMap()).met).toEqual([]);

  stub({ verb: 'look', targets: [], params: {} });
  await play('look around');
  const answer = await getMap();
  expect(answer.met.map((p) => [p.characterId, p.where])).toEqual([[ORLA, "Widow's Reach"]]);
});

test('moving on meets the next person and keeps the order: last seen first', async () => {
  stub({ verb: 'look', targets: [], params: {} });
  await play('look around'); // Orla, at Widow's Reach
  await saveRef().update({ location: 'skeleton-cove' });
  await play('look around'); // Mireille, at Skeleton Cove
  await saveRef().update({ location: 'widows-reach' });
  await play('look around'); // Orla again

  const answer = await getMap();
  expect(answer.met.map((p) => p.characterId)).toEqual([ORLA, 'old-mireille']);
  expect(answer.met[1].where).toBe('Skeleton Cove');
  expect(answer.met[1].feeling).toBe('friendly');
  const met = await metOf();
  expect(met[ORLA]).toMatchObject({ firstAtTurn: 0, lastAtTurn: 2 });
  expect(met['old-mireille']).toMatchObject({ firstAtTurn: 1, lastAtTurn: 1 });
});
