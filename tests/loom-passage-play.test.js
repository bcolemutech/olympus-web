'use strict';

/**
 * Passage by sea in play (planning/businesses.md §4.5; RB5; L-786 / #1154),
 * through loomPlayTurn with Gemini stubbed, under both built-in systems:
 *
 *   - from the map or in words, its price is asked on a card; Do it pays and sails,
 *     told once, and anything else forgets it, having spent nothing;
 *   - across a town with ground, the walk to the quay comes after the yes;
 *   - a word from the model never agrees to a price;
 *   - from the captain's menu it is paid at a press, and in words asked first.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-passage-play --verbose"
 */

const PROJECT = 'demo-loom-passage-play';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const clock = require('../functions/loom-canon/clock');
const travel = require('../functions/loom-canon/travel');

const mockState = { system: null, ground: false, intent: null, tells: {} };
const mockWorld = () => {
  const world = jest.requireActual('./helpers/harbour').harbour(mockState.system);
  if (mockState.ground) {
    world.locations.dunmere.town = {
      ground: {
        buildings: [
          {
            name: 'the market hall',
            points: [
              { x: 800, y: 400 },
              { x: 900, y: 400 },
              { x: 900, y: 500 },
              { x: 800, y: 500 },
            ],
          },
        ],
        water: [],
        walls: [],
        crossings: [],
      },
    };
  }
  return world;
};
jest.mock('../functions/loom-canon', () => {
  const real = jest.requireActual('../functions/loom-canon');
  return {
    ...real,
    loadWorld: async (worldId, options) =>
      worldId === 'w' ? mockWorld() : real.loadWorld(worldId, options),
  };
});
const mockPrompts = [];
const mockRead = [];
jest.mock('../functions/gemini', () => ({
  callGemini: async (options) => {
    if (options.systemInstruction.includes('summarizer')) return 'A summary.';
    if (options.systemInstruction.includes('INTERPRET stage')) {
      mockRead.push(options.systemInstruction);
      return JSON.parse(JSON.stringify(mockState.intent));
    }
    mockPrompts.push(options.userMessage);
    return {
      narration: 'You go aboard.',
      inventedEntities: [],
      suggestedActions: [],
      ...mockState.tells,
    };
  },
}));

const path = require('path');
const functionsDir = path.resolve(__dirname, '../functions');
const { getFirestore } = require(
  require.resolve('firebase-admin/firestore', { paths: [functionsDir] })
);
const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const { loomPlayTurn } = require('../functions/index');
const { makeSave } = require('../functions/loom-models');
const db = getFirestore();
const PLAYER = { uid: 'player-001', token: { apps: ['loom'] } };
const at = (day, hour) => (day - 1) * clock.DAY + hour * clock.HOUR;

afterAll(async () => {
  await db.recursiveDelete(db.collection('loom_saves'));
  await db.recursiveDelete(db.collection('loom_world_state'));
  functionsTest.cleanup();
});

describe.each(['d20-fantasy', 'pool-scifi'])('passage in play under %s', (id) => {
  beforeEach(() => {
    mockPrompts.length = 0;
    mockRead.length = 0;
    Object.assign(mockState, { system: BUILT_IN[id], ground: false, tells: {} });
  });

  async function game(saveId, fields = {}) {
    const ref = db.collection('loom_saves').doc(`${id}-${saveId}`);
    await ref.set({
      ...makeSave({
        ownerUid: PLAYER.uid,
        worldId: 'w',
        name: 'Voyage',
        character: {
          name: 'Tam',
          items: [{ id: 'i1', itemId: 'copper', qty: 50, where: 'pack' }],
          sheet: sheets.defaultSheet(mockState.system),
        },
        location: 'dunmere',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      placeId: 'd_gate',
      visited: ['dunmere'],
      waysKnown: { dunmere: 'all' },
      discovered: ['dunmere', 'keton', 'carrow'],
      turn: { n: 1, ap: 20, kept: 0, plan: null },
      time: at(1, 10),
      ...fields,
    });
    return ref;
  }
  const play = (ref, data) =>
    loomPlayTurn.run({ data: { worldId: 'w', saveId: ref.id, ...data }, auth: PLAYER });
  const act = (ref, action) => play(ref, { action });
  const say = (ref, actionText, intent) => {
    mockState.intent = { targets: [], params: {}, ...intent };
    return play(ref, { actionText });
  };
  const dataOf = async (ref) => (await ref.get()).data();
  const turnsOf = async (ref) =>
    (await ref.collection('loom_turns').orderBy('index').get()).docs.map((d) => d.data());
  const coppers = (save) =>
    save.character.items.reduce((n, e) => n + e.qty * (e.itemId === 'penny' ? 10 : 1), 0);
  const TO_KETON = { verb: 'move', target: 'keton' };
  const sailing = () => travel.trip(mockWorld(), 'dunmere', 'keton', at(1, 10)).seconds;
  const PRICE = /^Passage from Dunmere to Keton with Vell: 1 penny, 2 coppers, about .*\.$/;

  test('from the map: its price on a card; Do it pays, sails, and is told once', async () => {
    const ref = await game('map');
    const before = await dataOf(ref);
    const card = await act(ref, TO_KETON);
    expect(card).toMatchObject({ refused: true, confirm: { action: 'travel to Keton' } });
    expect(card.confirm.lines).toEqual(['Travel to Keton.', expect.stringMatching(PRICE)]);
    const { pending, ...waiting } = await dataOf(ref);
    expect(pending.proposedAction.params.fare).toEqual({ total: 12 });
    expect(waiting).toEqual(before);
    expect(mockPrompts).toEqual([]);

    // The GM moves no more money for it.
    mockState.tells = {
      moneyChanges: [
        { from: 'player', to: 'vell', coins: { copper: 9 }, by: 'agreed', reason: 'the fare' },
      ],
    };
    const answer = await act(ref, { verb: 'confirm' });
    expect(answer.refused).toBeUndefined();
    expect(answer.itemLines).toEqual(['You paid 1 penny, 2 coppers to Vell.']);
    expect(mockPrompts[0]).toContain('You pay Vell 1 penny, 2 coppers for passage to Keton.');
    expect(mockPrompts[0]).toContain('PASSAGE PAID FOR, to Vell');
    const save = await dataOf(ref);
    expect([save.location, save.placeId, coppers(save)]).toEqual(['keton', 'k_quay', 38]);
    expect(save.time).toBeGreaterThanOrEqual(at(1, 10) + sailing());
    expect(save.businesses.vell.till).toBe(62);
    const [turn] = await turnsOf(ref);
    expect(turn.resolution.payments).toEqual([
      expect.objectContaining({ to: 'vell', amount: 12, why: 'passage' }),
    ]);
  });

  test('anything else instead of Do it, and nothing was paid', async () => {
    const ref = await game('instead');
    await act(ref, TO_KETON);
    await act(ref, { verb: 'move', target: 'carrow' });
    expect(await act(ref, { verb: 'confirm' })).toMatchObject({ refused: true });
    const save = await dataOf(ref);
    expect([save.location, coppers(save)]).toEqual(['carrow', 50]);
  });

  test('in words: asked the same; and no word of the model agrees to it', async () => {
    const ref = await game('words');
    const sail = { verb: 'move', targets: ['keton'] };
    const card = await say(ref, 'sail to Keton', { ...sail, params: { fare: { total: 99 } } });
    expect(card.confirm.lines[1]).toMatch(PRICE);
    expect((await dataOf(ref)).location).toBe('dunmere');
    const suggested = await act(ref, {
      verb: 'suggested',
      text: 'Sail to Keton',
      act: { verb: 'move', target: 'keton' },
    });
    expect(suggested.confirm.lines).toEqual(['Sail to Keton.', expect.stringMatching(PRICE)]);
    await act(ref, { verb: 'confirm' });
    expect((await dataOf(ref)).location).toBe('keton');
  });

  test('shut, or too poor: turned down with nothing done', async () => {
    const ref = await game('shut', { time: at(1, 20) });
    const before = await dataOf(ref);
    const no = await act(ref, TO_KETON);
    expect(no).toMatchObject({ refused: true });
    expect(no.confirm).toBeUndefined();
    expect(no.narration).toMatch(/and is shut: they open /);
    expect(await dataOf(ref)).toEqual(before);
    await ref.update({ time: at(1, 10), 'character.items': [] });
    expect((await act(ref, TO_KETON)).narration).toMatch(/You have no money\.$/);
    expect(await turnsOf(ref)).toEqual([]);
  });

  test('across a town with ground: a yes first, then the walk to the quay', async () => {
    mockState.ground = true;
    const ref = await game('ground', { placeId: null, townPoint: { x: 500, y: 200 } });
    const card = await act(ref, TO_KETON);
    expect(card.confirm.lines[1]).toMatch(PRICE);
    expect((await dataOf(ref)).townPoint).toEqual({ x: 500, y: 200 });
    const answer = await act(ref, { verb: 'confirm' });
    expect(answer.narration).toMatch(/^You make your way to The Quay\./);
    const save = await dataOf(ref);
    expect([save.location, coppers(save)]).toEqual(['keton', 38]);
  });

  describe('from the captain', () => {
    const aboard = { placeId: 'd_rest', mapId: 'bm_rest', cell: { x: 4, y: 2 } };
    const fare = { verb: 'service', with: 'vell', id: 'to-keton', price: 12 };

    test('his menu: paid at a press, and they sail', async () => {
      const ref = await game('menu', aboard);
      const answer = await act(ref, fare);
      expect(answer.itemLines).toEqual(['You paid 1 penny, 2 coppers to Vell.']);
      expect(mockPrompts[0]).toContain('PASSAGE PAID FOR, to Vell');
      const save = await dataOf(ref);
      expect([save.location, save.placeId, save.mapId]).toEqual(['keton', 'k_quay', null]);
      expect([coppers(save), save.discovered]).toEqual([38, expect.arrayContaining(['lirra'])]);
      expect(save.time).toBeGreaterThan(at(1, 10) + sailing());
    });

    test('in words: a card first, since a voyage is no small thing', async () => {
      const ref = await game('ask', aboard);
      const card = await say(ref, "I'll pay you for passage to Keton", {
        verb: 'trade',
        targets: ['vell'],
        params: { trade: { service: 'to-keton' } },
      });
      expect(mockRead[0]).toContain('Passage to keton [to-keton]');
      expect(card.confirm.lines).toEqual([
        expect.stringMatching(/^Sail to Keton with Vell for 1 penny, 2 coppers: about .*\.$/),
      ]);
      expect((await dataOf(ref)).location).toBe('dunmere');
      await act(ref, { verb: 'confirm' });
      const save = await dataOf(ref);
      expect([save.location, coppers(save)]).toEqual(['keton', 38]);
    });
  });
});
