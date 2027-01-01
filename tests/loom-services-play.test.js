'use strict';

/**
 * Services in play (planning/businesses.md §4.5; RB4, RB6, RB10; L-785 / #1153),
 * through loomPlayTurn and loomGetMap with Gemini stubbed, under both built-in
 * systems' rests (MD2), at Mira's inn on the Shattered Coast:
 *
 *   - a long rest in town is refused without a bed, costing nothing; "I'll take a
 *     room" pays for one, told once; then it restores as it always did;
 *   - healing and a job are paid for from her menu, told by the GM, who moves
 *     nothing more; without the model the rules' own lines stand;
 *   - a bed offered in the story is recorded and slept in; one the GM charges for
 *     on a trader's behalf isn't.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-services-play --verbose"
 */

const PROJECT = 'demo-loom-services-play';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const clock = require('../functions/loom-canon/clock');
const shops = require('../functions/loom-modules/trade/shops');

const mockState = { system: null, intent: null, silent: false, tells: {} };
const mockItem = (id, kind, value, more = {}) => ({
  id,
  name: id,
  kind,
  description: '',
  value,
  weight: 0,
  stackable: true,
  ...more,
});
const mockInn = () =>
  jest.requireActual('./helpers/grid').gridMap({
    id: 'bm_inn',
    name: 'The Gull and Anchor',
    width: 12,
    height: 6,
    image: null,
    entries: [{ id: 'door', x: 1, y: 3 }],
    exits: [{ id: 'out', name: 'the street door', x: 0, y: 3, to: 'out' }],
    features: [],
    walls: [],
    doors: [],
    hazards: [],
    figures: [],
  });
const mockWorld = () => {
  const { COAST } = jest.requireActual('./helpers/coast');
  return {
    ...COAST,
    system: mockState.system,
    items: {
      copper: mockItem('copper', 'coin', 1),
      ale: mockItem('ale', 'consumable', 2),
      knife: mockItem('knife', 'tool', 20),
      crown: mockItem('crown', 'treasure', 900, { stackable: false, unique: true }),
    },
    currency: {
      denominations: [{ itemId: 'copper', name: 'copper', plural: 'coppers' }],
      starting: 0,
    },
    places: {
      plc_inn: {
        id: 'plc_inn',
        locationId: 'widows-reach',
        name: 'The Gull and Anchor',
        kind: 'inn',
        description: 'A low tavern by the quay.',
        sources: { description: 'mcp' },
        connections: [],
        npcIds: [],
        rules: {},
        entrance: { via: [] },
        battleMap: { mapId: 'bm_inn' },
      },
    },
    characters: {
      ...COAST.characters,
      mira: {
        id: 'mira',
        name: 'Mira',
        description: 'The innkeeper.',
        locationId: 'widows-reach',
        placeId: 'plc_inn',
        cell: { x: 3, y: 2 },
        ...(mockState.noShop
          ? {}
          : {
              business: {
                kind: 'tavern',
                name: 'The Gull and Anchor',
                stock: [
                  { itemId: 'ale', qty: 10, restock: 'daily' },
                  { itemId: 'knife', qty: 2, restock: 'weekly' },
                  { itemId: 'crown', qty: 1, restock: null },
                ],
                till: 100,
                services: [
                  { id: 'room', kind: 'room', label: 'A room for the night', price: 5 },
                  {
                    id: 'physic',
                    kind: 'healing',
                    label: 'Healing',
                    price: 10,
                    use: { restore: { health: '2' } },
                  },
                  {
                    id: 'edge',
                    kind: 'job',
                    label: 'Sharpen a blade',
                    price: 1,
                    rule: 'It gleams.',
                  },
                ],
              },
            }),
      },
    },
    battleMaps: { bm_inn: mockInn() },
  };
};
jest.mock('../functions/loom-canon', () => {
  const real = jest.requireActual('../functions/loom-canon');
  return {
    ...real,
    loadWorld: async (worldId, options) =>
      worldId === 'shattered-coast' ? mockWorld() : real.loadWorld(worldId, options),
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
    if (mockState.silent) throw new Error('no model');
    return {
      narration: 'Mira counts it out. "A pleasure."',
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
const { loomPlayTurn, loomGetMap } = require('../functions/index');
const { makeSave } = require('../functions/loom-models');
const db = getFirestore();
const PLAYER = { uid: 'player-001', token: { apps: ['loom'] } };
const at = (day, hour) => (day - 1) * clock.DAY + hour * clock.HOUR;

afterAll(async () => {
  await db.recursiveDelete(db.collection('loom_saves'));
  await db.recursiveDelete(db.collection('loom_world_state'));
  functionsTest.cleanup();
});

describe.each(['d20-fantasy', 'pool-scifi'])('services under %s', (id) => {
  beforeAll(() => {
    mockState.system = BUILT_IN[id];
  });
  beforeEach(() => {
    mockPrompts.length = 0;
    mockRead.length = 0;
    Object.assign(mockState, { silent: false, tells: {}, noShop: false });
  });

  async function game(saveId, items, fields = {}) {
    const ref = db.collection('loom_saves').doc(`${id}-${saveId}`);
    await ref.set({
      ...makeSave({
        ownerUid: PLAYER.uid,
        worldId: 'shattered-coast',
        name: 'Voyage',
        character: {
          name: 'Tam',
          items: items.map((e, i) => ({ id: `i${i + 1}`, qty: 1, where: 'pack', ...e })),
          sheet: sheets.defaultSheet(mockState.system),
        },
        location: 'widows-reach',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      placeId: 'plc_inn',
      mapId: 'bm_inn',
      cell: { x: 2, y: 3 },
      turn: { n: 1, ap: 0, kept: 0, plan: null },
      time: at(1, 12),
      ...fields,
    });
    return ref;
  }
  const on = (ref) => ({ worldId: 'shattered-coast', saveId: ref.id });
  const say = (ref, actionText, intent) => {
    mockState.intent = { params: {}, ...intent };
    return loomPlayTurn.run({ data: { ...on(ref), actionText }, auth: PLAYER });
  };
  const act = (ref, action) => loomPlayTurn.run({ data: { ...on(ref), action }, auth: PLAYER });
  const dataOf = async (ref) => (await ref.get()).data();
  const turnsOf = async (ref) =>
    (await ref.collection('loom_turns').get()).docs.map((d) => d.data());
  const shopOf = async (ref) => {
    const { battleMap } = await loomGetMap.run({ data: on(ref), auth: PLAYER });
    return battleMap.people.find((p) => p.id === 'mira').shop;
  };
  const has = (save) =>
    Object.fromEntries(save.character.items.map((e) => [e.itemId || e.soft.name, e.qty]));

  const FRESH = { turn: { n: 1, ap: 20, kept: 0, plan: null } };
  const REST = { verb: 'rest', rest: 'long' };
  const healthOf = (save) => save.character.sheet.resources.health.current;
  const hurt = (ref) => ref.update({ 'character.sheet.resources.health.current': 1 });
  const nameHealth = () => mockState.system.sheet.resources.find((r) => r.id === 'health').name;

  test('no long rest without a bed; a room in words; then it restores', async () => {
    const ref = await game('room', [{ itemId: 'copper', qty: 50 }]);
    await hurt(ref);
    const before = await dataOf(ref);
    const no = await act(ref, REST);
    expect(no).toMatchObject({ refused: true });
    expect(no.narration).toMatch(
      /^You need a bed to rest long in .*\. Mira at The Gull and Anchor has a room for 5 coppers\./
    );
    expect(await dataOf(ref)).toEqual(before);

    mockState.tells = { bed: { by: 'mira', reason: 'the room' } }; // and not twice over
    const answer = await say(ref, "I'll take a room", {
      verb: 'trade',
      targets: ['mira'],
      params: { trade: { service: 'room' } },
    });
    expect(answer.itemLines).toEqual([
      'You have a room at The Gull and Anchor until midday tomorrow.',
      'You paid 5 coppers to Mira.',
    ]);
    expect(mockRead[0]).toContain('SERVICES: A room for the night [room], 5 coppers');
    expect(mockPrompts[0]).toMatch(/A SERVICE PAID FOR, from Mira/);
    expect(mockPrompts[0]).toContain('has NOT slept yet');
    const [room] = (await shopOf(ref)).services;
    expect(room).toMatchObject({ yours: 'until midday tomorrow' });

    mockState.tells = {};
    await ref.update({ time: at(1, 22) });
    const slept = await act(ref, REST);
    expect(slept.refused).toBeUndefined();
    const save = await dataOf(ref);
    expect(has(save)).toEqual({ copper: 45 });
    expect(healthOf(save)).toBe(sheets.maxima(mockState.system, save.character.sheet).health);
    expect([save.time, save.bed]).toEqual([at(2, 7), null]);
  });

  test('healing from her menu: paid, told, and no more than the rules gave', async () => {
    const ref = await game('healing', [{ itemId: 'copper', qty: 50 }]);
    const whole = { verb: 'service', with: 'mira', id: 'physic', price: 10 };
    // Hale, it would do nothing, and costs nothing.
    expect((await act(ref, whole)).narration).toBe('It would do nothing for you now.');
    await hurt(ref);
    mockState.tells = {
      moneyChanges: [
        { from: 'player', to: 'mira', coins: { copper: 9 }, by: 'agreed', reason: 'more' },
      ],
    };
    const answer = await act(ref, whole);
    const save = await dataOf(ref);
    const max = sheets.maxima(mockState.system, save.character.sheet).health;
    const now = Math.min(max, 3);
    expect(healthOf(save)).toBe(now);
    expect(has(save)).toEqual({ copper: 40 });
    expect(answer.itemLines).toEqual([
      `${nameHealth()}: 1 → ${now}.`,
      'You paid 10 coppers to Mira.',
    ]);
    const [turn] = await turnsOf(ref);
    expect(turn.resolution.trade.service).toEqual({
      id: 'physic',
      kind: 'healing',
      label: 'Healing',
    });
  });

  test('a job is told by its rule; without the model, by the rules’ line', async () => {
    const ref = await game('job', [{ itemId: 'copper', qty: 50 }]);
    const job = { verb: 'service', with: 'mira', id: 'edge', price: 1 };
    const told = await act(ref, job);
    expect(mockPrompts[0]).toContain('It gleams.');
    expect(JSON.stringify(told)).not.toContain('It gleams.');
    expect(JSON.stringify(await turnsOf(ref))).not.toContain('It gleams.');
    mockState.silent = true;
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    const answer = await act(ref, job);
    quiet.mockRestore();
    expect(answer.narration).toBe('You pay Mira 1 copper: sharpen a blade.');
    expect(has(await dataOf(ref))).toEqual({ copper: 48 });
    await expect(act(ref, { ...job, price: 'one' })).rejects.toThrow(/action must be/);
  });

  test('a suggestion to take a room asks first, with its price', async () => {
    const ref = await game('suggested', [{ itemId: 'copper', qty: 50 }]);
    mockState.intent = { verb: 'trade', targets: ['mira'], params: { trade: { service: 'room' } } };
    const card = await act(ref, { verb: 'suggested', text: 'take a room' });
    expect(card.confirm.lines).toEqual(['Pay Mira 5 coppers: a room for the night.']);
    await act(ref, { verb: 'confirm' });
    expect((await dataOf(ref)).bed).toMatchObject({ placeId: 'plc_inn', by: 'Mira' });
  });

  test('a bed offered in the story is slept in; one charged for a trader is not', async () => {
    const paying = { verb: 'pay', targets: ['mira'], params: { pays: true } };
    const bed = { by: 'mira', reason: 'the night' };
    const sold = await game('sold', [{ itemId: 'copper', qty: 50 }], FRESH);
    mockState.tells = {
      bed,
      moneyChanges: [
        { from: 'player', to: 'mira', coins: { copper: 2 }, by: 'agreed', reason: 'a bed' },
      ],
    };
    await say(sold, 'I pay her for somewhere to sleep', paying);
    expect(has(await dataOf(sold))).toEqual({ copper: 50 });
    expect((await dataOf(sold)).bed).toBeUndefined();
    expect((await act(sold, REST)).refused).toBe(true);

    const ref = await game('offered', [{ itemId: 'copper', qty: 50 }], FRESH);
    mockState.tells = { bed };
    const answer = await say(ref, 'I tell her my troubles', { verb: 'talk', targets: ['mira'] });
    expect(mockPrompts[1]).toMatch(/BEDS: in .* a long rest needs a bed/);
    expect(answer.itemLines).toEqual(['You have a bed for the night, from Mira.']);
    mockState.tells = {};
    expect((await act(ref, REST)).refused).toBeUndefined();
    expect((await dataOf(ref)).bed).toBeNull();
  });
});
