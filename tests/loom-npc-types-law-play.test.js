'use strict';

/**
 * A guard sees a crime through loomPlayTurn (planning/npc-types.md §4.4;
 * L-753 / #1072), the full pipeline against the Firestore emulator, with the
 * model stubbed, on the Shattered Coast with Captain Orla Vance a guard who
 * takes bribes, under the Brethren's laws:
 *
 *   - INTERPRET is given the laws and marks a theft; Orla, there, turns wary
 *     (`sides` on the save) and the turn's record has the law's response;
 *   - NARRATE is told the response, with her own rule;
 *   - with her guard type set aside in the save, she lets it pass;
 *   - an action that breaks no law brings no response.
 *
 * Run: firebase emulators:exec --only firestore --project demo-loom-test \
 *        "cd tests && npx jest loom-npc-types-law-play --verbose"
 */

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || 'localhost:8080';
process.env.GCLOUD_PROJECT = 'demo-loom-test';

const BRIBES = 'Takes a bribe from anyone who offers one quietly.';

const mockCallGemini = jest.fn();
jest.mock('../functions/loom-canon', () => {
  const real = jest.requireActual('../functions/loom-canon');
  const world = JSON.parse(JSON.stringify(require('./fixtures/coast-world')));
  world.characters['captain-orla-vance'].types = ['guard'];
  world.characters['captain-orla-vance'].rules =
    'Takes a bribe from anyone who offers one quietly.';
  world.factions['pirate-brethren'].laws = 'The code: no thieving from the crew.';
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

const UID = 'types-law-player';
const WORLD_ID = 'shattered-coast';
const SAVE = 'types-law-save';
const ORLA = 'captain-orla-vance';

const saveRef = () => db.collection('loom_saves').doc(SAVE);
const auth = { uid: UID, token: { apps: ['loom'], admin: false } };

async function clear() {
  const turns = await saveRef().collection('loom_turns').get();
  await Promise.all(turns.docs.map((d) => d.ref.delete()));
  await saveRef()
    .delete()
    .catch(() => {});
}

async function seed(patch = {}) {
  await saveRef().set({
    ...makeSave({
      ownerUid: UID,
      worldId: WORLD_ID,
      name: 'The law',
      character: { name: 'Tam' },
      location: 'widows-reach',
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    ...patch,
  });
}

// The model: INTERPRET reads `intent`, NARRATE says a line.
function stub(intent) {
  mockCallGemini.mockImplementation((options) => {
    if (options.systemInstruction.includes('INTERPRET stage')) return Promise.resolve(intent);
    if (options.systemInstruction.includes('summarizer')) return Promise.resolve('Summary.');
    return Promise.resolve({
      narration: 'Orla holds out a hand, palm up.',
      inventedEntities: [],
      suggestedActions: [],
    });
  });
}

const THEFT = {
  verb: 'take',
  targets: [],
  params: { crime: { law: 'thieving from the crew', kind: 'other' }, plausibility: 'possible' },
};

const play = (actionText = 'pocket the purse on the table') =>
  loomPlayTurn.run({ data: { worldId: WORLD_ID, saveId: SAVE, actionText }, auth });
const saved = async () => (await saveRef().get()).data();
const lastTurn = async () => {
  const turns = await saveRef().collection('loom_turns').orderBy('index', 'desc').limit(1).get();
  return turns.docs[0].data();
};
const prompt = (stage) =>
  mockCallGemini.mock.calls
    .map(([o]) => o)
    .filter((o) =>
      stage === 'interpret'
        ? o.systemInstruction.includes('INTERPRET stage')
        : !o.systemInstruction.includes('INTERPRET stage') &&
          !o.systemInstruction.includes('summarizer')
    )
    .slice(-1)[0];

beforeEach(async () => {
  await clear();
  mockCallGemini.mockReset();
});

afterAll(async () => {
  await clear();
  functionsTest.cleanup();
});

test('a theft in her sight: INTERPRET has the laws, Orla turns wary, NARRATE is told', async () => {
  await seed();
  stub(THEFT);
  await play();
  expect(prompt('interpret').systemInstruction).toContain(
    'LAWS HERE: The code: no thieving from the crew.'
  );
  expect((await saved()).sides).toEqual({ [ORLA]: 'wary' });
  const turn = await lastTurn();
  expect(turn.proposedAction.params.crime).toEqual({
    law: 'thieving from the crew',
    kind: 'other',
  });
  expect(turn.resolution.lawResponse).toEqual({
    by: [ORLA],
    law: 'thieving from the crew',
    kind: 'challenge',
  });
  const message = prompt('narrate').userMessage;
  expect(message).toContain('THE LAW RESPONDS (decided: narrate it this turn)');
  expect(message).toContain(`their own rules, which win: ${BRIBES}`);
});

test('with her guard type set aside in this save, she lets it pass', async () => {
  await seed({
    typesSetAside: { [ORLA]: { guard: { reason: 'off duty for good', atTurn: 0 } } },
  });
  stub(THEFT);
  await play();
  expect((await saved()).sides || {}).toEqual({});
  expect((await lastTurn()).resolution.lawResponse).toBeUndefined();
  expect(prompt('narrate').userMessage).not.toContain('THE LAW RESPONDS');
});

test('an action that breaks no law brings no response', async () => {
  await seed();
  stub({ verb: 'look', targets: [], params: {} });
  await play('look around');
  expect((await saved()).sides || {}).toEqual({});
  expect((await lastTurn()).resolution.lawResponse).toBeUndefined();
});
