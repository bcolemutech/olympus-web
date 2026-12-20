'use strict';

/**
 * A guard sees a crime (planning/npc-types.md §4.4, RU2, RU4, RF2, RF5;
 * L-753 / #1072), pure, under both built-in systems:
 *
 *   - theft in sight of a guard makes them wary with their type's challenge;
 *     failing its check, or attacking them, turns them hostile;
 *   - striking a neutral person in sight of a group of guards turns the whole
 *     group hostile and starts a fight;
 *   - a guard out of sight doesn't respond, nor one whose type is set aside;
 *   - INTERPRET is given the laws and marks the crime; an attack is violence
 *     by its target, whatever it marked;
 *   - NARRATE is told the response, with a corrupt guard's own rule;
 *   - a custom action an author marked with a crime (L-756) is that crime, so
 *     a click can be a theft the watch challenges, or violence they fight;
 *     one without is none, and one refused is none.
 *
 * Run: cd tests && npx jest loom-npc-types-law --verbose
 */

const mockCallGemini = jest.fn();
jest.mock('../functions/gemini', () => ({
  callGemini: (...args) => mockCallGemini(...args),
}));
jest.mock('../functions/loom-turn/retrieval', () => ({
  retrieveContextForEntities: async () => [],
}));

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const npcTypes = require('../functions/loom-canon/npc-types');
const combat = require('../functions/loom-modules/combat');
const { evaluate } = require('../functions/loom-turn/adjudicate');
const { interpretAction } = require('../functions/loom-turn/interpret');
const { narrateResolution } = require('../functions/loom-turn/narrate');
const law = require('../functions/loom-turn/law');
const { applyStateMutations } = require('../functions/loom-models');
const { COAST } = require('./helpers/coast');

const BRIBES = 'Takes a bribe from anyone who offers one quietly.';
const GUARD_SAYS = npcTypes.typeOf({}, 'guard').challenge.says;

const CASES = {
  'd20-fantasy': {
    system: BUILT_IN['d20-fantasy'],
    bluff: 'Deception',
    block: {
      attributes: { STR: 12, DEX: 12, CON: 10, INT: 8, WIS: 8, CHA: 8 },
      attacks: [{ id: 'spear', name: 'Spear', reach: 1, attack: '1d20 + 2', damage: '1d6' }],
    },
  },
  'pool-scifi': {
    system: BUILT_IN['pool-scifi'],
    bluff: 'Persuade',
    block: {
      attributes: { Body: 3, Reflex: 3, Mind: 2, Presence: 2 },
      attacks: [
        { id: 'baton', name: 'Baton', reach: 1, attack: 'count(4d10, >= 7)', damage: '1d2' },
      ],
    },
  },
};

const sq = (x, y) => ({ x, y });

// The market 12 × 6, in at the west: a wall down x = 8 shuts off the east
// end. A stallholder by the way in; the watch, one of them mid-square and one
// beyond the wall; Sergeant Pike alone beyond it.
const market = (groups) =>
  jest.requireActual('./helpers/grid').gridMap({
    id: 'bm',
    name: 'The market',
    width: 12,
    height: 6,
    entries: [{ id: 'in', x: 1, y: 3 }],
    exits: [{ id: 'out', name: 'the street', x: 0, y: 3, to: 'out' }],
    features: [{ id: 'stall', name: 'a fruit stall', x: 3, y: 2 }],
    walls: [{ points: [sq(8, 0), sq(8, 6)] }],
    doors: [],
    obstacles: [],
    figures: groups,
  });
// Figures are foes unless placed otherwise: these are neutral.
const group = (id, name, block, cells, patch = {}) => ({
  id,
  name,
  statBlock: block,
  cells,
  side: 'neutral',
  ...patch,
});
const groupsFor = (block, { watch = true, pike = true, rat = false } = {}) =>
  [
    group('folk', 'Stallholder', block, [sq(3, 3)], { types: ['merchant'] }),
    watch && group('watch', 'Watchman', block, [sq(5, 2), sq(10, 4)], { types: ['guard'] }),
    pike &&
      group('pike', 'Sergeant Pike', block, [sq(10, 2)], { types: ['guard'], rules: BRIBES }),
    rat && group('rat', 'Rat', block, [sq(2, 4)], { side: 'hostile' }),
  ].filter(Boolean);
const worldOf = (system, groups, patch = {}) => ({
  id: 'w',
  system,
  locations: {
    market: {
      id: 'market',
      name: 'The market',
      geo: { kind: 'poi', x: 1, y: 1 },
      battleMap: { mapId: 'bm' },
      connections: [],
    },
  },
  places: {},
  characters: {},
  battleMaps: { bm: market(groups) },
  ...patch,
});
// The player, tough enough that no fight here ends in its first round.
const tough = (system) => {
  const sheet = sheets.defaultSheet(system);
  for (const r of system.sheet.resources) sheet.resources[r.id] = { current: 500 };
  return sheet;
};
const saveOf = (system, patch = {}) => ({
  location: 'market',
  mapId: 'bm',
  cell: sq(2, 3),
  time: 1000,
  turn: { n: 1, ap: 40, kept: 0, plan: null },
  character: { name: 'Tam', sheet: tough(system) },
  ...patch,
});
const low = () => 1;
const high = (sides) => sides;
// The last value a resolution sets at a path (a fight begun, then joined).
const set = (r, path) =>
  (r.mutations.filter((m) => m.path === path).slice(-1)[0] || {}).value;
const seen = (world, save) => combat.figures.withFigures(world, save);
const THEFT = {
  verb: 'take',
  targets: ['feature:stall'],
  params: { crime: { law: 'theft', kind: 'other' } },
};
const play = (world, save, action, dice = high) =>
  evaluate(action, {}, save, dice, seen(world, save));
// The save after a resolution, for the next turn.
const after = (save, r) => {
  const next = JSON.parse(JSON.stringify(save));
  applyStateMutations(
    next,
    r.mutations.filter((m) => m.target === 'save')
  );
  return next;
};

describe.each(Object.keys(CASES))('a guard sees a crime under %s', (id) => {
  const c = CASES[id];

  test('theft in sight of a guard makes the watch wary with their challenge; no fight', () => {
    const world = worldOf(c.system, groupsFor(c.block));
    const save = saveOf(c.system);
    const r = play(world, save, THEFT);
    expect(set(r, 'sides.fig-watch-1')).toBe('wary');
    expect(set(r, 'sides.fig-watch-2')).toBe('wary');
    expect(set(r, 'sides.fig-pike')).toBeUndefined();
    expect(set(r, 'sides.fig-folk')).toBeUndefined();
    expect(r.lawResponse).toEqual({
      by: ['fig-watch-1', 'fig-watch-2'],
      law: 'theft',
      kind: 'challenge',
    });
    expect(r.constraints).toEqual(expect.arrayContaining(['Watchman 1 is wary of you.']));
    expect(set(r, 'fight')).toBeUndefined();
    // Next turn they challenge with their type's words.
    const next = seen(world, after(save, r));
    expect(next.characters['fig-watch-1']).toMatchObject({
      side: 'wary',
      challenge: { says: GUARD_SAYS },
    });
  });

  test('failing the challenge’s check turns them hostile, and the fight starts', () => {
    const challenge = { says: 'Halt, thief!', check: { skill: c.bluff } };
    const world = worldOf(c.system, groupsFor(c.block), {
      npcTypes: { guard: { challenge } },
    });
    const save = saveOf(c.system, { cell: sq(4, 2) });
    const challenged = after(save, play(world, save, THEFT));
    expect(seen(world, challenged).characters['fig-watch-1'].challenge).toEqual(challenge);
    const answer = {
      verb: 'deceive',
      targets: ['fig-watch-1'],
      params: { check: { skill: c.bluff } },
    };
    const failed = play(world, challenged, answer, low);
    expect(failed.roll.success).toBe(false);
    expect(set(failed, 'sides.fig-watch-1')).toBe('hostile');
    expect(set(failed, 'sides.fig-watch-2')).toBe('hostile');
    expect(set(failed, 'fight')).toMatchObject({ by: 'event' });
    // A passed one turns nobody.
    const passed = play(world, challenged, answer, high);
    expect(passed.roll.success).toBe(true);
    expect(passed.mutations.some((m) => /^sides\./.test(m.path))).toBe(false);
  });

  test('attacking a wary guard turns the watch hostile, and the fight starts', () => {
    const world = worldOf(c.system, groupsFor(c.block));
    const save = saveOf(c.system, { cell: sq(4, 2) });
    const challenged = after(save, play(world, save, THEFT));
    const r = play(world, challenged, { verb: 'attack', targets: ['fig-watch-1'], params: {} });
    expect(set(r, 'sides.fig-watch-1')).toBe('hostile');
    expect(set(r, 'sides.fig-watch-2')).toBe('hostile');
    expect(r.lawResponse).toMatchObject({ kind: 'violence', law: 'violence' });
    const f = set(r, 'fight');
    expect(f).toMatchObject({ by: 'attack' });
    expect(Object.keys(f.combatants)).toEqual(
      expect.arrayContaining(['player', 'fig-watch-1', 'fig-watch-2'])
    );
  });

  test('striking a neutral person in sight of the watch turns the whole group on you', () => {
    const world = worldOf(c.system, groupsFor(c.block));
    const save = saveOf(c.system);
    // Marked as theft by INTERPRET, but an attack is violence by its target.
    const r = play(world, save, {
      verb: 'attack',
      targets: ['fig-folk'],
      params: { crime: { law: 'theft', kind: 'other' } },
    });
    expect(r.lawResponse).toEqual({
      by: ['fig-watch-1', 'fig-watch-2'],
      law: 'violence',
      kind: 'violence',
    });
    // The one beyond the wall turns with the one who saw it; Pike, alone
    // beyond it, sees nothing.
    expect(set(r, 'sides.fig-watch-1')).toBe('hostile');
    expect(set(r, 'sides.fig-watch-2')).toBe('hostile');
    expect(set(r, 'sides.fig-pike')).toBeUndefined();
    // The fight is with the watch (the stallholder in it too, unless felled).
    const f = set(r, 'fight');
    expect(Object.keys(f.combatants)).toEqual(
      expect.arrayContaining(['player', 'fig-watch-1', 'fig-watch-2'])
    );
    expect(f.combatants['fig-pike']).toBeUndefined();
    expect(r.ruled).toBeUndefined();
  });

  test('a guard out of sight doesn’t respond', () => {
    const world = worldOf(c.system, groupsFor(c.block, { watch: false }));
    const r = play(world, saveOf(c.system), THEFT);
    expect(r.lawResponse).toBeUndefined();
    expect(r.mutations.some((m) => /^sides\./.test(m.path))).toBe(false);
  });

  test('a guard whose type is set aside in this save doesn’t respond', () => {
    const world = worldOf(c.system, groupsFor(c.block));
    const aside = { guard: { reason: 'paid off', atTurn: 1 } };
    const save = saveOf(c.system, {
      typesSetAside: { 'fig-watch-1': aside, 'fig-watch-2': aside },
    });
    const r = play(world, save, THEFT);
    expect(r.lawResponse).toBeUndefined();
    // Set aside for one: the other still responds.
    const one = play(world, saveOf(c.system, { typesSetAside: { 'fig-watch-1': aside } }), THEFT);
    expect(one.lawResponse.by).toEqual(['fig-watch-2']);
  });

  test('attacking a hostile is no crime; a refused action is none either', () => {
    const world = worldOf(c.system, groupsFor(c.block, { rat: true }));
    const save = saveOf(c.system);
    const r = play(world, save, { verb: 'attack', targets: ['fig-rat'], params: {} });
    expect(r.lawResponse).toBeUndefined();
    expect(set(r, 'sides.fig-watch-1')).toBeUndefined();
    // Out of reach: turned down, so nothing was done.
    const far = play(world, save, { verb: 'attack', targets: ['fig-watch-1'], params: {} });
    expect(far.outcome).toBe('blocked');
    expect(far.lawResponse).toBeUndefined();
  });

  test('without wary figures in the system, a challenge turns them hostile', () => {
    const system = {
      ...c.system,
      modules: { combat: { ...c.system.modules.combat, wary: false } },
    };
    const world = worldOf(system, groupsFor(c.block));
    const r = play(world, saveOf(system), THEFT);
    expect(set(r, 'sides.fig-watch-1')).toBe('hostile');
    expect(r.lawResponse.kind).toBe('challenge');
    expect(set(r, 'fight')).toBeTruthy();
  });
});

// A custom action on the stall (L-743) that is a crime (L-756): a click, no
// INTERPRET.
const pocket = (crime) => ({
  id: 'pocket-apple',
  label: 'Pocket an apple',
  rule: 'The player slips an apple off the stall into their coat.',
  ...(crime ? { crime } : {}),
});
const withStall = (world, actions) => {
  const map = world.battleMaps.bm;
  map.features = map.features.map((f) => (f.id === 'stall' ? { ...f, actions } : f));
  return world;
};
const CLICK = { verb: 'custom', targets: ['feature:stall'], params: { actionId: 'pocket-apple' } };

describe.each(Object.keys(CASES))('a click that is a crime (L-756) under %s', (id) => {
  const c = CASES[id];

  test('a custom action marked as theft makes the watch wary with their challenge', () => {
    const world = withStall(worldOf(c.system, groupsFor(c.block)), [
      pocket({ law: 'theft', kind: 'other' }),
    ]);
    const save = saveOf(c.system);
    const r = play(world, save, CLICK);
    expect(r.outcome).toBe('success');
    expect(r.custom).toMatchObject({ label: 'Pocket an apple', crime: { law: 'theft' } });
    expect(set(r, 'sides.fig-watch-1')).toBe('wary');
    expect(set(r, 'sides.fig-watch-2')).toBe('wary');
    expect(set(r, 'sides.fig-folk')).toBeUndefined();
    expect(r.lawResponse).toEqual({
      by: ['fig-watch-1', 'fig-watch-2'],
      law: 'theft',
      kind: 'challenge',
    });
    expect(set(r, 'fight')).toBeUndefined();
  });

  test('one marked as violence turns the watch hostile, and the fight starts', () => {
    const world = withStall(worldOf(c.system, groupsFor(c.block)), [
      pocket({ law: 'smashing the stall', kind: 'violence' }),
    ]);
    const r = play(world, saveOf(c.system), CLICK);
    expect(set(r, 'sides.fig-watch-1')).toBe('hostile');
    expect(r.lawResponse).toMatchObject({ law: 'smashing the stall', kind: 'violence' });
    expect(set(r, 'fight')).toBeTruthy();
  });

  test('one without a crime is none; one refused (out of reach) is none either', () => {
    const plain = withStall(worldOf(c.system, groupsFor(c.block)), [pocket(null)]);
    const r = play(plain, saveOf(c.system), CLICK);
    expect(r.outcome).toBe('success');
    expect(r.lawResponse).toBeUndefined();
    expect(set(r, 'sides.fig-watch-1')).toBeUndefined();
    const marked = withStall(worldOf(c.system, groupsFor(c.block)), [pocket({ law: 'theft' })]);
    // Across the market from the stall: not beside it, so turned down.
    const far = play(marked, saveOf(c.system, { cell: sq(6, 5) }), CLICK);
    expect(far.plain).toBe(true);
    expect(far.lawResponse).toBeUndefined();
  });

  test('a guard whose type is set aside doesn’t respond to a clicked theft', () => {
    const world = withStall(worldOf(c.system, groupsFor(c.block, { pike: false })), [
      pocket({ law: 'theft' }),
    ]);
    const save = saveOf(c.system, {
      typesSetAside: {
        'fig-watch-1': { guard: { reason: 'Off duty.', atTurn: 1 } },
        'fig-watch-2': { guard: { reason: 'Off duty.', atTurn: 1 } },
      },
    });
    const r = play(world, save, CLICK);
    expect(r.outcome).toBe('success');
    expect(r.lawResponse).toBeUndefined();
  });
});

describe('a custom action’s crime, as stored (L-756)', () => {
  const customs = require('../functions/loom-canon/custom-actions');
  test('{ law, kind? } is kept, kind other by default; the page is never sent it', () => {
    const { action } = customs.normaliseOne(pocket({ law: ' theft ' }));
    expect(action.crime).toEqual({ law: 'theft', kind: 'other' });
    expect(customs.forPlayer(action)).toEqual({
      id: 'pocket-apple',
      label: 'Pocket an apple',
      category: 'interact',
    });
  });
  test('a crime without a law, of another kind or with other fields is refused', () => {
    expect(customs.normaliseOne(pocket({ kind: 'other' })).problems.join(' ')).toMatch(
      /crime.law must be/
    );
    expect(customs.normaliseOne(pocket({ law: 'x', kind: 'arson' })).problems.join(' ')).toMatch(
      /crime.kind must be violence or other/
    );
    expect(customs.normaliseOne(pocket({ law: 'x', fine: 2 })).problems.join(' ')).toMatch(
      /crime has no "fine"/
    );
    expect(customs.normaliseOne(pocket('theft')).problems.join(' ')).toMatch(/crime must be/);
  });
});

describe('the crime', () => {
  test('INTERPRET’s mark is cleaned: a kind of two, a law of a few words', () => {
    expect(law.cleanCrime({ law: '  theft  ', kind: 'other' })).toEqual({
      law: 'theft',
      kind: 'other',
    });
    expect(law.cleanCrime({ kind: 'violence' })).toEqual({ law: 'violence', kind: 'violence' });
    expect(law.cleanCrime({ law: 'trespass', kind: 'murder?' })).toEqual({
      law: 'trespass',
      kind: 'other',
    });
    expect(law.cleanCrime('theft')).toBeNull();
    expect(law.cleanCrime({ law: 'x'.repeat(400) }).law).toHaveLength(160);
  });

  test('off a battle map, those at the same place respond; those elsewhere in town don’t', () => {
    const world = {
      id: 'w',
      locations: { port: { id: 'port', name: 'Port', factionIds: [] } },
      places: {
        pl_market: { id: 'pl_market', name: 'The market', locationId: 'port' },
        pl_inn: { id: 'pl_inn', name: 'The inn', locationId: 'port' },
      },
      characters: {
        chr_hale: {
          id: 'chr_hale',
          name: 'Captain Hale',
          locationId: 'port',
          placeId: 'pl_market',
          types: ['guard'],
          rules: BRIBES,
        },
        chr_ned: {
          id: 'chr_ned',
          name: 'Ned',
          locationId: 'port',
          placeId: 'pl_inn',
          types: ['guard'],
        },
        chr_ada: {
          id: 'chr_ada',
          name: 'Ada',
          locationId: 'port',
          placeId: 'pl_market',
          types: ['merchant'],
        },
      },
    };
    const save = { location: 'port', placeId: 'pl_market' };
    const r = law.respond(world, save, { law: 'theft', kind: 'other' });
    expect(r.lawResponse).toEqual({ by: ['chr_hale'], law: 'theft', kind: 'challenge' });
    expect(r.turned).toEqual([{ id: 'chr_hale', name: 'Captain Hale', side: 'wary', was: 'neutral' }]);
    expect(law.respond(world, { location: 'port', placeId: 'pl_inn' }, null)).toBeNull();
    // The law's section for NARRATE: what was broken, the challenge, his own rule.
    const section = law.lawSection(world, save, r.lawResponse);
    expect(section).toContain('the player broke the law here (theft)');
    expect(section).toContain(`- chr_hale: Captain Hale. Guard; challenges: "${GUARD_SAYS}"`);
    expect(section).toContain(`their own rules, which win: ${BRIBES}`);
  });
});

describe('INTERPRET and NARRATE', () => {
  function coast() {
    const w = JSON.parse(JSON.stringify(COAST));
    w.factions['pirate-brethren'].laws = 'The code: no thieving from the crew.';
    w.characters['captain-orla-vance'].types = ['guard'];
    w.characters['captain-orla-vance'].rules = BRIBES;
    return w;
  }
  const save = { location: 'widows-reach', recentSummary: '' };

  beforeEach(() => mockCallGemini.mockReset());

  test('INTERPRET is given the laws where the player stands and marks the crime', async () => {
    mockCallGemini.mockResolvedValue({
      verb: 'take',
      targets: [],
      params: { crime: { law: 'thieving from the crew', kind: 'other' } },
    });
    const action = await interpretAction({
      actionText: 'pocket the purse on the table',
      canonWorld: coast(),
      save,
    });
    const [options] = mockCallGemini.mock.calls[0];
    expect(options.systemInstruction).toContain(
      'LAWS HERE: The code: no thieving from the crew.'
    );
    expect(options.systemInstruction).toContain('Attacking someone who is not hostile is violence.');
    expect(action.params.crime).toEqual({ law: 'thieving from the crew', kind: 'other' });
  });

  test('NARRATE is told the response, with a corrupt guard’s own rule', async () => {
    mockCallGemini.mockResolvedValue({
      narration: 'Orla holds out a hand, palm up.',
      inventedEntities: [],
      suggestedActions: [],
    });
    await narrateResolution({
      actionText: 'pocket the purse on the table',
      proposedAction: { verb: 'take', targets: [], params: {} },
      resolution: {
        outcome: 'success',
        mutations: [],
        constraints: ['Captain Orla Vance is wary of you.'],
        lawResponse: {
          by: ['captain-orla-vance'],
          law: 'thieving from the crew',
          kind: 'challenge',
        },
      },
      canonWorld: coast(),
      save,
      worldState: {},
      saveRef: {},
    });
    const [options] = mockCallGemini.mock.calls[0];
    expect(options.userMessage).toContain(
      'THE LAW RESPONDS (decided: narrate it this turn): the player broke the law here ' +
        '(thieving from the crew)'
    );
    expect(options.userMessage).toContain(
      `- captain-orla-vance: Captain Orla Vance. Guard; challenges: "${GUARD_SAYS}"; ` +
        `their own rules, which win: ${BRIBES}.`
    );
  });
});
