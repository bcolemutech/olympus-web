'use strict';

/**
 * Asking someone things through loomPlayTurn and loomGetMap (planning/
 * npc-types.md §4.5; L-754 / #1073), the full pipeline against the Firestore
 * emulator with the model stubbed, under both built-in systems, in the Gull
 * and Anchor on the Shattered Coast:
 *
 *   - the map offers Mira the innkeeper Ask for rumours and Ask for work,
 *     Brin the guard Ask the way, a watch of figures the same, and Bo, who
 *     has no type, nothing: in the Talk group, with AP costs, never a rule;
 *   - choosing one is a turn with no INTERPRET call: NARRATE is given the rule
 *     and the lore Mira would know (hers, her inn's, the town's, its faction's,
 *     the people about her) and nothing from elsewhere; she is the one the
 *     player talked to;
 *   - a world's override of the rule reaches NARRATE; work and the way work as
 *     well;
 *   - a type set aside in one save drops its interactions there and in no
 *     other, and a refused one costs nothing.
 *
 * Run: firebase emulators:exec --only firestore --project demo-loom-test \
 *        "cd tests && npx jest loom-npc-types-interact-play --verbose"
 */

const PROJECT = 'demo-loom-test';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const npcTypes = require('../functions/loom-canon/npc-types');

const pt = (x, y) => ({ x, y });

const mockCases = {
  'd20-fantasy': BUILT_IN['d20-fantasy'],
  'pool-scifi': BUILT_IN['pool-scifi'],
};
const mockState = { id: 'd20-fantasy', override: null };

// The Gull and Anchor 12 × 6: Mira, Bo and Brin about the taproom, a watch of
// two by the hearth.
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
    figures: [
      {
        id: 'watch',
        name: 'Watchman',
        statBlock: {
          attributes: { STR: 12, DEX: 12, CON: 10, INT: 8, WIS: 8, CHA: 8, Body: 3, Reflex: 3 },
          attacks: [{ id: 'spear', name: 'Spear', reach: 1, attack: '1d20 + 2', damage: '1d6' }],
        },
        cells: [pt(8, 4), pt(9, 4)],
        side: 'neutral',
        types: ['guard'],
      },
    ],
  });

const lore = (id, title, text, entityRefs) => ({ id, title, text, entityRefs });

jest.mock('../functions/loom-canon', () => {
  const real = jest.requireActual('../functions/loom-canon');
  const { COAST } = jest.requireActual('./helpers/coast');
  return {
    ...real,
    loadWorld: async (worldId, options) => {
      if (worldId !== COAST.id) return real.loadWorld(worldId, options);
      return {
        ...COAST,
        system: mockCases[mockState.id],
        ...(mockState.override ? { npcTypes: mockState.override } : {}),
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
            entrance: null,
            position: pt(200, 800),
            battleMap: { mapId: 'bm_inn' },
          },
          plc_smithy: {
            id: 'plc_smithy',
            locationId: 'widows-reach',
            name: 'The Smithy',
            kind: 'smithy',
            description: 'A forge.',
            sources: { description: 'mcp' },
            connections: [],
            npcIds: [],
            rules: {},
            entrance: null,
            position: pt(300, 800),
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
            cell: pt(4, 2),
            types: ['innkeeper'],
          },
          bo: {
            id: 'bo',
            name: 'Bo',
            description: 'A potboy.',
            locationId: 'widows-reach',
            placeId: 'plc_inn',
            cell: pt(3, 4),
          },
          brin: {
            id: 'brin',
            name: 'Brin',
            description: 'A guard off duty.',
            locationId: 'widows-reach',
            placeId: 'plc_inn',
            cell: pt(5, 4),
            types: ['guard'],
          },
        },
        lore: {
          mira: lore('mira', 'Mira’s cellar', 'Mira keeps a cellar nobody has been shown.', [
            'mira',
          ]),
          inn: lore('inn', 'The back stair', 'A drowned sailor haunts the Gull’s back stair.', [
            'plc_inn',
          ]),
          town: lore('town', 'The quay tax', 'The Brethren have doubled the quay tax.', [
            'widows-reach',
          ]),
          faction: lore('faction', 'The code', 'The Brethren hang those who steal from the crew.', [
            'pirate-brethren',
          ]),
          far: lore('far', 'The Cove’s cairn', 'A cairn on Skeleton Cove hides a map.', [
            'skeleton-cove',
          ]),
          loose: lore('loose', 'The old war', 'The old war ended before anyone remembers.', []),
        },
        battleMaps: { bm_inn: mockInn() },
      };
    },
  };
});

const prompts = [];
let interpreted = 0;
// The WHAT THEY KNOW section of a prompt, up to the next blank line.
const knowing = (prompt) => {
  const from = prompt.indexOf('WHAT THEY KNOW');
  return from < 0 ? '' : prompt.slice(from).split('\n\n')[0];
};
jest.mock('../functions/gemini', () => ({
  callGemini: async (options) => {
    if (options.systemInstruction.includes('summarizer')) return 'A summary.';
    if (options.systemInstruction.includes('INTERPRET stage')) {
      interpreted += 1;
      return { verb: 'look', targets: [], params: {} };
    }
    prompts.push(options.userMessage);
    return { narration: 'Mira wipes the bar.', inventedEntities: [], suggestedActions: [] };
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
const PLAYER = { uid: 'player-interact', token: { apps: ['loom'] } };
const WORLD = 'shattered-coast';

afterAll(async () => {
  await db.recursiveDelete(db.collection('loom_saves'));
  functionsTest.cleanup();
});

describe.each(Object.keys(mockCases))('Asking people things under %s', (id) => {
  const system = mockCases[id];
  beforeAll(() => {
    mockState.id = id;
  });
  beforeEach(() => {
    mockState.override = null;
    prompts.length = 0;
    interpreted = 0;
  });

  async function newSave(saveId, patch = {}) {
    const ref = db.collection('loom_saves').doc(`${id}-${saveId}`);
    await ref.set({
      ...makeSave({
        ownerUid: PLAYER.uid,
        worldId: WORLD,
        name: 'Voyage',
        character: { name: 'Tam', sheet: sheets.defaultSheet(system) },
        location: 'widows-reach',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      placeId: 'plc_inn',
      mapId: 'bm_inn',
      cell: pt(2, 3),
      discovered: ['widows-reach', 'skeleton-cove', 'the-drowned-shoals'],
      ...patch,
    });
    return ref;
  }
  const play = (ref, action) =>
    loomPlayTurn.run({ data: { worldId: WORLD, saveId: ref.id, action }, auth: PLAYER });
  const ask = (ref, target, actionId) => play(ref, { verb: 'custom', target, actionId });
  const mapOf = (ref) => loomGetMap.run({ data: { worldId: WORLD, saveId: ref.id }, auth: PLAYER });
  const person = async (ref, who) => (await mapOf(ref)).battleMap.people.find((p) => p.id === who);
  const apLeft = async (ref) => (await mapOf(ref)).turn.ap;
  const turns = async (ref) => (await ref.collection('loom_turns').get()).size;

  test('the map offers each type’s interactions in Talk, with costs and never a rule', async () => {
    const ref = await newSave('menu');
    const mira = await person(ref, 'mira');
    expect(mira.actions).toEqual([
      expect.objectContaining({ id: 'ask-rumours', label: 'Ask for rumours', category: 'talk' }),
      expect.objectContaining({ id: 'ask-work', label: 'Ask for work', category: 'talk' }),
    ]);
    for (const a of mira.actions) expect(a.cost).toBeGreaterThan(0);
    expect((await person(ref, 'brin')).actions.map((a) => a.id)).toEqual(['ask-way']);
    expect((await person(ref, 'bo')).actions).toBeUndefined();
    // A group of figures with a type offers its interactions too.
    expect((await person(ref, 'fig-watch-1')).actions.map((a) => a.id)).toEqual(['ask-way']);
    const sent = JSON.stringify(await mapOf(ref));
    expect(sent).not.toContain(npcTypes.INTERACTIONS.rumours.rule);
    expect(sent).not.toContain('Mira keeps a cellar');
  });

  test('Ask for rumours: no INTERPRET; NARRATE has the rule and the lore she knows, no more', async () => {
    const ref = await newSave('rumours');
    const before = await apLeft(ref);
    const answer = await ask(ref, 'mira', 'ask-rumours');
    expect(answer.refused).toBeUndefined();
    expect(interpreted).toBe(0);
    expect(prompts).toHaveLength(1);
    const prompt = prompts[0];
    expect(prompt).toContain('PLAYER ACTION:\nAsk for rumours');
    expect(prompt).toContain('CUSTOM ACTION: the player chose "Ask for rumours" at Mira.');
    expect(prompt).toContain(npcTypes.INTERACTIONS.rumours.rule);
    expect(prompt).toContain('WHAT THEY KNOW');
    for (const known of [
      'Mira keeps a cellar nobody has been shown.',
      'A drowned sailor haunts the Gull’s back stair.',
      'The Brethren have doubled the quay tax.',
      'The Brethren hang those who steal from the crew.',
    ]) {
      expect(prompt).toContain(known);
    }
    expect(knowing(prompt)).not.toContain('A cairn on Skeleton Cove hides a map.');
    expect(knowing(prompt)).not.toContain('The old war ended');
    expect(prompt).not.toContain('The old war ended');
    expect(await apLeft(ref)).toBeLessThan(before);
    // She is the one the player talked to, and the turn says so.
    expect(answer.talking).toMatchObject({ characterId: 'mira', name: 'Mira' });
    const [turn] = (await ref.collection('loom_turns').get()).docs.map((d) => d.data());
    expect(turn.talkingTo).toBe('mira');
    expect(turn.resolution.custom).toMatchObject({
      interaction: 'rumours',
      target: 'mira',
      knows: ['lore'],
    });
  });

  test('Ask the way (a guard, and a figure) draws on the places and roads, not lore', async () => {
    const ref = await newSave('way');
    expect((await ask(ref, 'brin', 'ask-way')).refused).toBeUndefined();
    expect(prompts[0]).toContain('CUSTOM ACTION: the player chose "Ask the way" at Brin.');
    expect(prompts[0]).toContain('- Places here: The Smithy.');
    expect(prompts[0]).toMatch(/- Roads lead to: .*Skeleton Cove/);
    expect(knowing(prompts[0])).not.toContain('Mira keeps a cellar');
    const next = await newSave('way-figure');
    expect((await ask(next, 'fig-watch-1', 'ask-way')).refused).toBeUndefined();
    expect(prompts[1]).toContain('at Watchman 1.');
  });

  test('a world’s override of the rule is the one NARRATE gets', async () => {
    mockState.override = {
      innkeeper: { interactionRules: { work: 'Mira has no work for anyone off the boats.' } },
    };
    const ref = await newSave('override');
    await ask(ref, 'mira', 'ask-work');
    expect(prompts[0]).toContain('Mira has no work for anyone off the boats.');
    expect(prompts[0]).not.toContain(npcTypes.INTERACTIONS.work.rule);
    // Work is narration only: no change to the save but the AP spent.
    const saved = (await ref.get()).data();
    expect(saved.sides).toBeUndefined();
    expect(saved.inventory || []).toEqual([]);
  });

  test('someone with no type, a type they lack, or out of reach: refused, nothing spent', async () => {
    const ref = await newSave('refused');
    const before = await apLeft(ref);
    expect(await ask(ref, 'bo', 'ask-rumours')).toMatchObject({
      refused: true,
      narration: "There's nothing like that to do here.",
    });
    expect(await ask(ref, 'brin', 'ask-rumours')).toMatchObject({ refused: true });
    const far = await newSave('far', { cell: pt(1, 0) });
    const mira = await ask(far, 'fig-watch-2', 'ask-way');
    expect(mira).toMatchObject({ refused: true });
    expect(mira.narration).toMatch(/closer to Watchman 2/);
    expect(prompts).toHaveLength(0);
    expect(await apLeft(ref)).toBe(before);
    expect(await turns(ref)).toBe(0);
  });

  test('a type set aside in one save: gone from its map and refused there, not in another', async () => {
    const aside = await newSave('aside', {
      typesSetAside: { mira: { innkeeper: { reason: 'sold up', atTurn: 1 } } },
    });
    expect((await person(aside, 'mira')).actions).toBeUndefined();
    expect(await ask(aside, 'mira', 'ask-rumours')).toMatchObject({ refused: true });
    expect(prompts).toHaveLength(0);
    const other = await newSave('aside-other');
    expect((await person(other, 'mira')).actions.map((a) => a.id)).toEqual([
      'ask-rumours',
      'ask-work',
    ]);
  });
});
