'use strict';

/**
 * The turn in saves (planning/the-loom-movement-and-vision.md §3; L-611 /
 * #441): ending a turn through loomPlayTurn refills movement and the action,
 * counts the turn, keeps the plan, records a plain line, and never calls
 * Gemini; loomGetMap carries the turn; older saves start a fresh one. Played
 * on the hand-authored Shattered Coast in the Firestore emulator.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-end-turn --verbose"
 */

const PROJECT = 'demo-loom-end-turn';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

// Ending a turn must never reach the model: any call fails the test.
const mockCallGemini = jest.fn(async () => {
  throw new Error('Gemini was called');
});
// The Shattered Coast is a test fixture now, not a built-in world (L-686).
jest.mock('../functions/loom-canon', () => require('./helpers/coast').canonWithCoast());
jest.mock('../functions/gemini', () => ({
  callGemini: (...args) => mockCallGemini(...args),
}));

const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const { loomPlayTurn, loomGetMap } = require('../functions/index');
const { makeSave } = require('../functions/loom-models');

const path = require('path');
const functionsDir = path.resolve(__dirname, '../functions');
const { getFirestore } = require(
  require.resolve('firebase-admin/firestore', { paths: [functionsDir] })
);
const db = getFirestore();

const PLAYER = { uid: 'player-001', token: { apps: ['loom'] } };
const WORLD = 'shattered-coast';

const play = (saveId, data) =>
  loomPlayTurn.run({ data: { worldId: WORLD, saveId, ...data }, auth: PLAYER });
const endTurn = (saveId) => play(saveId, { action: { verb: 'end-turn' } });
const saveOf = async (saveId) => (await db.collection('loom_saves').doc(saveId).get()).data();
const turnsOf = async (saveId) =>
  (
    await db.collection('loom_saves').doc(saveId).collection('loom_turns').orderBy('index').get()
  ).docs.map((d) => d.data());
const clock = async () =>
  ((await db.collection('loom_world_state').doc(WORLD).get()).data() || {}).worldClock;

async function seed(saveId, fields = {}) {
  const save = makeSave({
    ownerUid: PLAYER.uid,
    worldId: WORLD,
    name: 'Voyage',
    character: { name: 'Tam' },
    location: 'widows-reach',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...fields,
  });
  await db.collection('loom_saves').doc(saveId).set(save);
  return save;
}

beforeEach(() => mockCallGemini.mockClear());

afterAll(async () => {
  await db.recursiveDelete(db.collection('loom_saves'));
  await db.recursiveDelete(db.collection('loom_world_state'));
  functionsTest.cleanup();
});

describe('ending a turn', () => {
  test('a new save starts on turn 1 with its full speed', async () => {
    const save = await seed('save-new');
    expect(save.character.speed).toBe(20);
    expect(save.turn).toEqual({ n: 1, ap: 20, kept: 0, plan: null });
  });

  test('refills the pool of AP, counts the turn, and keeps the plan', async () => {
    const plan = { layer: 'battleMap', to: { x: 9, y: 3 }, path: [{ x: 8, y: 3 }] };
    await seed('save-spent', { turn: { n: 3, ap: 0, kept: 0, plan } });
    const before = (await clock()) || 0;
    const result = await endTurn('save-spent');
    expect(result).toEqual({
      narration: 'Turn 3 ends.',
      stateSummary: '',
      suggestedActions: [],
      // The time, for the map's clock (L-376): 08:00 and a 5-minute turn.
      time: { seconds: 8 * 3600 + 300, label: 'Day 1, morning' },
    });
    expect((await saveOf('save-spent')).turn).toEqual({ n: 4, ap: 20, kept: 0, plan });
    expect(await clock()).toBe(before + 1);
    expect(mockCallGemini).not.toHaveBeenCalled();
  });

  test('is recorded in the turn history with a plain line, not narration', async () => {
    await seed('save-log');
    await endTurn('save-log');
    await endTurn('save-log');
    const turns = await turnsOf('save-log');
    expect(turns.map((t) => [t.actionText, t.narration])).toEqual([
      ['end turn', 'Turn 1 ends.'],
      ['end turn', 'Turn 2 ends.'],
    ]);
    expect(turns[0].proposedAction).toEqual({ verb: 'end-turn', targets: [], params: {} });
    expect(mockCallGemini).not.toHaveBeenCalled();
  });

  test('a character with its own pool refills to it', async () => {
    await seed('save-quick', {
      character: { name: 'Wren', speed: 30 },
      turn: { n: 1, ap: 4, kept: 0, plan: null },
    });
    await endTurn('save-quick');
    expect((await saveOf('save-quick')).turn).toMatchObject({ n: 2, ap: 30 });
  });

  test('an older save, with no turn or speed, starts a fresh turn and plays', async () => {
    const older = await seed('save-old');
    delete older.turn;
    delete older.character.speed;
    await db.collection('loom_saves').doc('save-old').set(older);
    await endTurn('save-old');
    expect((await saveOf('save-old')).turn).toEqual({ n: 2, ap: 20, kept: 0, plan: null });
  });

  test('a turn from before AP is converted: its movement left is its AP, then a full pool', async () => {
    const older = await seed('save-movement');
    older.turn = { n: 5, movementLeft: 7, actionUsed: true, plan: null };
    await db.collection('loom_saves').doc('save-movement').set(older);
    const view = await loomGetMap.run({
      data: { worldId: WORLD, saveId: 'save-movement' },
      auth: PLAYER,
    });
    expect(view.turn).toMatchObject({ n: 5, ap: 7, pool: 20, kept: 0 });
    await endTurn('save-movement');
    expect((await saveOf('save-movement')).turn).toEqual({ n: 6, ap: 20, kept: 0, plan: null });
  });

  test('anything else is still refused', async () => {
    await seed('save-bad');
    await expect(play('save-bad', { action: { verb: 'end' } })).rejects.toMatchObject({
      code: 'invalid-argument',
      message: expect.stringContaining('{ verb: "end-turn" }'),
    });
    await expect(
      play('save-bad', { action: { verb: 'end-turn' }, actionText: 'end it' })
    ).rejects.toMatchObject({ code: 'invalid-argument' });
  });
});

describe('game time (L-371)', () => {
  test('a new save starts on Day 1 at 08:00', async () => {
    expect((await seed('save-clock-new')).time).toBe(8 * 3600);
  });

  test('End turn off a battle map takes 5 minutes, turn after turn', async () => {
    await seed('save-clock-town');
    await endTurn('save-clock-town');
    expect((await saveOf('save-clock-town')).time).toBe(8 * 3600 + 300);
    await endTurn('save-clock-town');
    expect((await saveOf('save-clock-town')).time).toBe(8 * 3600 + 600);
  });

  test('an older save without a clock reads as 08:00 and gets one on its next turn', async () => {
    const older = await seed('save-clock-old');
    delete older.time;
    await db.collection('loom_saves').doc('save-clock-old').set(older);
    expect((await saveOf('save-clock-old')).time).toBeUndefined();
    await endTurn('save-clock-old');
    expect((await saveOf('save-clock-old')).time).toBe(8 * 3600 + 300);
  });

  test('worldClock still counts turns', async () => {
    await seed('save-clock-count');
    const before = (await clock()) || 0;
    await endTurn('save-clock-count');
    expect(await clock()).toBe(before + 1);
  });
});

describe('loomGetMap carries the turn', () => {
  test('the turn number, the AP left of the pool, the plan and what a step costs', async () => {
    await seed('save-view', { turn: { n: 7, ap: 12, kept: 0, plan: null } });
    const view = await loomGetMap.run({
      data: { worldId: WORLD, saveId: 'save-view' },
      auth: PLAYER,
    });
    expect(view.turn).toEqual({
      n: 7,
      ap: 12,
      pool: 20,
      kept: 0,
      plan: null,
      prices: {
        move: 1,
        difficult: 2,
        climb: 4,
        door: 2,
        doors: {},
        // Each action's cost, and each feature's, for the click menu (L-837).
        actions: {
          speak: 2,
          standUp: 5,
          lock: 5,
          object: 5,
          take: 1,
          withdraw: 5,
          dodge: 8,
          attack: 10,
          // Only in a fight (L-774).
          equip: 0,
          search: 10,
        },
        features: {},
      },
    });
  });

  test('an older save shows a fresh turn', async () => {
    const older = await seed('save-view-old');
    delete older.turn;
    await db.collection('loom_saves').doc('save-view-old').set(older);
    const view = await loomGetMap.run({
      data: { worldId: WORLD, saveId: 'save-view-old' },
      auth: PLAYER,
    });
    expect(view.turn).toMatchObject({ n: 1, ap: 20, pool: 20, kept: 0, plan: null });
  });
});
