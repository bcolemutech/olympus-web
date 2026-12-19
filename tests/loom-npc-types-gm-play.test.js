'use strict';

/**
 * NPC types for the GM through loomPlayTurn and loomGetMap (planning/
 * npc-types.md §4.3, TY6; L-752 / #1071), the full pipeline against the
 * Firestore emulator, with the model stubbed, on the Shattered Coast with
 * Captain Orla Vance a mercenary of her own ways and the Brethren's laws:
 *
 *   - NARRATE's prompt carries the PEOPLE section and the laws;
 *   - a type NARRATE sets aside is kept on the save, with its reason and the
 *     turn, and in the turn's record; one for someone not present, or a type
 *     they don't have, is refused;
 *   - the next turn's PEOPLE line has it set aside; another save's still has
 *     it; restoring it brings it back;
 *   - loomGetMap sends the People panel her types and the set-aside one.
 *
 * Run: firebase emulators:exec --only firestore --project demo-loom-test \
 *        "cd tests && npx jest loom-npc-types-gm-play --verbose"
 */

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || 'localhost:8080';
process.env.GCLOUD_PROJECT = 'demo-loom-test';

const mockCallGemini = jest.fn();
jest.mock('../functions/loom-canon', () => {
  const real = jest.requireActual('../functions/loom-canon');
  const world = JSON.parse(JSON.stringify(require('./fixtures/coast-world')));
  world.characters['captain-orla-vance'].types = ['mercenary'];
  world.characters['captain-orla-vance'].rules = 'Never fights for the Crown.';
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

const { loomPlayTurn, loomGetMap } = require('../functions/index');
const { makeSave, validateSave } = require('../functions/loom-models');

const UID = 'types-gm-player';
const WORLD_ID = 'shattered-coast';
const SAVES = ['types-gm-save', 'types-gm-other'];
const ORLA = 'captain-orla-vance';
const ALVA = 'commandant-de-alva';

const saveRef = (id = SAVES[0]) => db.collection('loom_saves').doc(id);
const auth = { uid: UID, token: { apps: ['loom'], admin: false } };

async function clear() {
  for (const id of SAVES) {
    const turns = await saveRef(id).collection('loom_turns').get();
    await Promise.all(turns.docs.map((d) => d.ref.delete()));
    await saveRef(id)
      .delete()
      .catch(() => {});
  }
}

async function seed(id) {
  await saveRef(id).set(
    makeSave({
      ownerUid: UID,
      worldId: WORLD_ID,
      name: 'Types',
      character: { name: 'Tam' },
      location: 'widows-reach',
      createdAt: new Date(),
      updatedAt: new Date(),
    })
  );
}

// The model: INTERPRET looks around, NARRATE says `told`.
function stub(told = {}) {
  mockCallGemini.mockImplementation((options) => {
    if (options.systemInstruction.includes('INTERPRET stage')) {
      return Promise.resolve({ verb: 'look', targets: [], params: {} });
    }
    if (options.systemInstruction.includes('summarizer')) return Promise.resolve('Summary.');
    return Promise.resolve({
      narration: 'Gulls wheel over the harbour.',
      inventedEntities: [],
      suggestedActions: [],
      ...told,
    });
  });
}

const play = (saveId = SAVES[0]) =>
  loomPlayTurn.run({ data: { worldId: WORLD_ID, saveId, actionText: 'look around' }, auth });
const getMap = () => loomGetMap.run({ data: { worldId: WORLD_ID, saveId: SAVES[0] }, auth });
const saved = async (id = SAVES[0]) => (await saveRef(id).get()).data();

// The PEOPLE section NARRATE was last given.
function lastPeople() {
  const calls = mockCallGemini.mock.calls.filter(
    ([o]) => !o.systemInstruction.includes('INTERPRET stage') && o.userMessage.includes('PEOPLE')
  );
  const message = calls[calls.length - 1][0].userMessage;
  return message.slice(message.indexOf('PEOPLE ('));
}

const ASIDE = {
  characterId: ORLA,
  typeId: 'mercenary',
  setAside: true,
  reason: 'swore off the sword',
};

beforeEach(async () => {
  await clear();
  for (const id of SAVES) await seed(id);
  mockCallGemini.mockReset();
});

afterAll(async () => {
  await clear();
  functionsTest.cleanup();
});

test('NARRATE is given her types, her own rules and the laws where the player is', async () => {
  stub();
  await play();
  const section = lastPeople();
  expect(section).toContain(`- ${ORLA}: Captain Orla Vance. Types: Mercenary (mercenary).`);
  expect(section).toContain("Their own rules, which win over their types': Never fights for the Crown.");
  expect(section).toContain(
    'LAWS HERE (the laws of The Pirate Brethren): The code: no thieving from the crew.'
  );
});

test('a type set aside is kept on the save and the turn; the wrong ones are refused', async () => {
  stub({
    typeChanges: [
      ASIDE,
      // She is a mercenary, not a merchant.
      { characterId: ORLA, typeId: 'merchant', setAside: true, reason: 'x' },
      // He is at Fort Augustine, not here.
      { characterId: ALVA, typeId: 'guard', setAside: true, reason: 'x' },
    ],
  });
  await play();
  const save = await saved();
  expect(save.typesSetAside).toEqual({
    [ORLA]: { mercenary: { reason: 'swore off the sword', atTurn: 0 } },
  });
  expect(validateSave(save).valid).toBe(true);
  const turns = await saveRef().collection('loom_turns').get();
  expect(turns.docs[0].data().resolution.typeChanges).toEqual([ASIDE]);
});

test('set aside in one save, still there in another; restored, back again', async () => {
  stub({ typeChanges: [ASIDE] });
  await play();
  stub();
  await play();
  expect(lastPeople()).toContain(
    `- ${ORLA}: Captain Orla Vance. No type. Their own rules, which win over their types': ` +
      'Never fights for the Crown. Set aside in this game, giving nothing: Mercenary ' +
      '(mercenary) — swore off the sword.'
  );
  // The other save never set it aside.
  await play(SAVES[1]);
  expect(lastPeople()).toContain('Types: Mercenary (mercenary). As mercenary:');
  expect((await saved(SAVES[1])).typesSetAside).toBeUndefined();
  // Restored.
  stub({ typeChanges: [{ ...ASIDE, setAside: false, reason: 'took up the sword again' }] });
  await play();
  expect((await saved()).typesSetAside).toBeUndefined();
  stub();
  await play();
  expect(lastPeople()).toContain('Types: Mercenary (mercenary). As mercenary:');
});

test('loomGetMap sends the People panel her types, and the one set aside', async () => {
  stub();
  await play();
  let orla = (await getMap()).met.find((p) => p.characterId === ORLA);
  expect(orla.types).toEqual([{ id: 'mercenary', label: 'Mercenary', icon: 'swords' }]);
  stub({ typeChanges: [ASIDE] });
  await play();
  orla = (await getMap()).met.find((p) => p.characterId === ORLA);
  expect(orla.types).toBeUndefined();
  expect(orla.setAside).toEqual([
    { id: 'mercenary', label: 'Mercenary', icon: 'swords', reason: 'swore off the sword' },
  ]);
  // Never her rules.
  expect(JSON.stringify(orla)).not.toContain('Never fights');
});
