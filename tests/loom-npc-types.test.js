'use strict';

/**
 * NPC types in canon (planning/npc-types.md §4.1–§4.3; L-751 / #1070):
 *
 *   - the built-in types, and a world's own over them: renamed, hidden,
 *     changed, or added (custom);
 *   - a person's types and rules checked against the world's;
 *   - a type's guard challenge checked against the world's system, with the
 *     d20 and the dice-pool built-ins, whose skills differ;
 *   - laws: a realm's, else the world's, else theft and violence;
 *   - the grading criteria (character.types, settlement.types), the hint a
 *     place's kind gives, and groups of figures counting;
 *   - figures carrying their group's types and rules.
 *
 * Run: cd tests && npx jest loom-npc-types --verbose
 */

const npcTypes = require('../functions/loom-canon/npc-types');
const { CRITERIA, RUBRIC_VERSION, WEIGHTS } = require('../functions/loom-canon/grading');
const { BUILT_IN: SYSTEMS } = require('../functions/loom-canon/systems');
const figures = require('../functions/loom-modules/combat/figures');
const { gridMap } = require('./helpers/grid');

const D20 = SYSTEMS['d20-fantasy'];
const POOL = SYSTEMS['pool-scifi'];
const check = (id, world, entity) => CRITERIA.find((c) => c.id === id).check(world, entity);

function world(overrides = {}) {
  return {
    id: 'types-test',
    locations: {
      town: {
        id: 'town',
        name: 'Saltmere',
        npcIds: ['chr_a', 'chr_b'],
        factionIds: ['fac_1'],
        geo: { kind: 'settlement', population: 2000 },
      },
      hamlet: {
        id: 'hamlet',
        name: 'Ash',
        npcIds: [],
        geo: { kind: 'settlement', population: 40 },
      },
    },
    places: {
      plc_inn: { id: 'plc_inn', locationId: 'town', name: 'The Gull', kind: 'inn' },
      plc_gate: { id: 'plc_gate', locationId: 'town', name: 'North Gate', kind: 'gate' },
    },
    characters: {
      chr_a: { id: 'chr_a', name: 'Ada', locationId: 'town', placeId: 'plc_inn' },
      chr_b: { id: 'chr_b', name: 'Bram', locationId: 'town' },
    },
    factions: { fac_1: { id: 'fac_1', name: 'Pendonia' } },
    battleMaps: {},
    ...overrides,
  };
}

describe('the built-in types', () => {
  test('ten, each with a label, an icon, rules and known interactions', () => {
    expect(npcTypes.BUILT_IN.map((t) => t.id)).toEqual([
      'commoner',
      'merchant',
      'innkeeper',
      'guard',
      'priest',
      'crafter',
      'guide',
      'mercenary',
      'trainer',
      'entertainer',
    ]);
    for (const type of npcTypes.BUILT_IN) {
      expect(type.label).toEqual(expect.any(String));
      expect(npcTypes.ICONS).toContain(type.icon);
      expect(type.rules.length).toBeGreaterThan(20);
      expect(type.rules.length).toBeLessThanOrEqual(npcTypes.MAX_RULES);
      for (const i of type.interactions) expect(npcTypes.INTERACTIONS[i]).toBeDefined();
    }
    // Only the guard enforces the law, with a challenge.
    expect(npcTypes.BUILT_IN.filter((t) => t.enforcesLaw).map((t) => t.id)).toEqual(['guard']);
    expect(npcTypes.typeOf({}, 'guard').challenge).toEqual({
      says: 'Stop! In the name of the law.',
    });
  });

  test('a world with none of its own has them all', () => {
    expect(npcTypes.typesOf({}).map((t) => t.id)).toEqual(npcTypes.BUILT_IN.map((t) => t.id));
    expect(npcTypes.typeOf({}, 'merchant')).toMatchObject({
      id: 'merchant',
      label: 'Merchant',
      icon: 'coin',
      builtIn: true,
      interactions: ['rumours', 'work'],
    });
    expect(npcTypes.typeOf({}, 'smuggler')).toBeNull();
  });
});

describe('a world’s own types', () => {
  const own = {
    guard: { label: 'Watch', rules: 'The Watch answers to the Harbour Council.' },
    entertainer: { hidden: true },
    smuggler: {
      custom: true,
      label: 'Smuggler',
      icon: 'key',
      interactions: ['rumours'],
      rules: 'Moves goods past the Watch for a price.',
    },
  };

  test('rename, hide and add over the built-ins', () => {
    const w = { npcTypes: own };
    const list = npcTypes.typesOf(w);
    expect(list.map((t) => t.id)).toEqual([
      ...npcTypes.BUILT_IN.map((t) => t.id),
      'smuggler',
    ]);
    // Renamed, with new rules, keeping its icon, interactions and challenge.
    expect(npcTypes.typeOf(w, 'guard')).toMatchObject({
      label: 'Watch',
      icon: 'shield',
      rules: 'The Watch answers to the Harbour Council.',
      enforcesLaw: true,
      challenge: { says: 'Stop! In the name of the law.' },
    });
    expect(npcTypes.typeOf(w, 'entertainer').hidden).toBe(true);
    expect(npcTypes.typeOf(w, 'smuggler')).toMatchObject({
      label: 'Smuggler',
      builtIn: false,
      interactions: ['rumours'],
    });
  });

  test('merge sets whole entries, removes, and refuses what is wrong', () => {
    const { npcTypes: next } = npcTypes.merge(own, { priest: { label: 'Oracle' } }, ['guard']);
    expect(Object.keys(next).sort()).toEqual(['entertainer', 'priest', 'smuggler']);
    expect(npcTypes.merge({}, { thief: { label: 'Thief' } }).problems[0]).toMatch(
      /isn't a built-in type .* mark it custom: true/
    );
    expect(npcTypes.merge({}, { guard: { custom: true } }).problems[0]).toMatch(
      /is a built-in type/
    );
    expect(npcTypes.merge({}, { thief: { custom: true } }).problems).toEqual([
      "thief: a type of the world's own needs a label.",
    ]);
    expect(npcTypes.merge({}, { thief: { custom: true, label: 'T', hidden: true } }).problems)
      .toEqual(["thief: only built-in types are hidden; remove a world's own instead."]);
    expect(npcTypes.merge({}, { guard: { icon: 'dragon' } }).problems[0]).toMatch(
      /guard.icon must be one of/
    );
    expect(npcTypes.merge({}, { guard: { interactions: ['haggle'] } }).problems[0]).toMatch(
      /no interaction "haggle"/
    );
    expect(npcTypes.merge({}, {}, ['thief']).problems).toEqual(['The world has no type "thief".']);
  });

  test('a guard’s challenge is checked against the system: d20 and dice pool', () => {
    const insight = { enforcesLaw: true, challenge: { says: 'Halt.', check: { skill: 'Insight' } } };
    const notice = { enforcesLaw: true, challenge: { says: 'Halt.', check: { skill: 'Notice' } } };
    // The d20 system has Insight but no Notice; the dice pool the other way.
    expect(npcTypes.checkEntry('guard', insight, D20)).toEqual([]);
    expect(npcTypes.checkEntry('guard', notice, D20)[0]).toMatch(
      /guard.challenge.check: the system has no skill "Notice"/
    );
    expect(npcTypes.checkEntry('guard', notice, POOL)).toEqual([]);
    expect(npcTypes.checkEntry('guard', insight, POOL)[0]).toMatch(/no skill "Insight"/);
    // An attribute, likewise.
    const wis = { challenge: { says: 'Halt.', check: { attribute: 'WIS' } } };
    expect(npcTypes.checkEntry('guard', wis, D20)).toEqual([]);
    expect(npcTypes.checkEntry('guard', wis, POOL)[0]).toMatch(/no attribute "WIS"/);
    expect(npcTypes.checkEntry('guard', { challenge: { says: '' } }, D20)[0]).toMatch(
      /challenge.says is required/
    );
  });
});

describe('a person’s types and rules', () => {
  const w = world({ npcTypes: { entertainer: { hidden: true } } });

  test('checked against the world’s types', () => {
    expect(npcTypes.checkPerson(w, { types: ['guard', 'merchant'], rules: 'Honest.' })).toEqual([]);
    expect(npcTypes.checkPerson(w, { types: null, rules: null })).toEqual([]);
    expect(npcTypes.checkPerson(w, { types: ['smuggler'] })[0]).toMatch(
      /the world has no type "smuggler" \(commoner, .*; set_npc_types adds one\)/
    );
    expect(npcTypes.checkPerson(w, { types: ['entertainer'] })).toEqual([
      'types: "entertainer" is hidden in this world (set_npc_types).',
    ]);
    expect(npcTypes.checkPerson(w, { types: ['guard', 'guard'] })).toEqual([
      'types: "guard" is listed twice.',
    ]);
    expect(
      npcTypes.checkPerson(w, { types: ['guard', 'merchant', 'priest', 'crafter', 'guide'] })
    ).toEqual(['types: at most 4 types each.']);
    expect(npcTypes.checkPerson(w, { rules: 'x'.repeat(601) }, 'figures[0]')).toEqual([
      'figures[0].rules must be 600 characters or fewer.',
    ]);
  });

  test('stored: the list, or null for one cleared', () => {
    expect(npcTypes.personFields({ types: ['guard'], rules: '  Stern.  ' })).toEqual({
      types: ['guard'],
      rules: 'Stern.',
    });
    expect(npcTypes.personFields({ types: [], rules: '' })).toEqual({ types: null, rules: null });
    expect(npcTypes.personFields({})).toEqual({});
  });

  test('active types leave out a hidden one, primary first', () => {
    const person = { types: ['entertainer', 'merchant', 'guard'] };
    expect(npcTypes.activeTypes(w, person).map((t) => t.id)).toEqual(['merchant', 'guard']);
  });

  test('who has a type: characters and groups of figures', () => {
    const map = { id: 'bm_1', figures: [{ id: 'watch', name: 'Watchman', types: ['guard'] }] };
    const typed = world({
      characters: { chr_a: { id: 'chr_a', name: 'Ada', types: ['guard'] } },
      battleMaps: { bm_1: map },
    });
    expect(npcTypes.inUse(typed, 'guard')).toEqual([
      { kind: 'character', id: 'chr_a', name: 'Ada' },
      { kind: 'figure', id: 'bm_1/watch', name: 'Watchman' },
    ]);
  });
});

describe('laws', () => {
  test('a realm’s, else the world’s, else theft and violence', () => {
    const w = world();
    expect(npcTypes.lawsOf(w, 'fac_1')).toEqual({ text: npcTypes.DEFAULT_LAWS, from: 'default' });
    w.laws = 'No blades drawn in the market.';
    expect(npcTypes.lawsOf(w, 'fac_1')).toEqual({
      text: 'No blades drawn in the market.',
      from: 'world',
    });
    w.factions.fac_1.laws = 'Smuggling is hanged.';
    expect(npcTypes.lawsOf(w, 'fac_1')).toEqual({
      text: 'Smuggling is hanged.',
      from: 'realm',
      factionId: 'fac_1',
    });
    expect(npcTypes.lawsOf(w, null).from).toBe('world');
    expect(npcTypes.checkLaws('x'.repeat(1001))).toEqual([
      'laws must be 1000 characters or fewer.',
    ]);
  });
});

describe('grading (rubric 19)', () => {
  test('the criteria and their weights', () => {
    expect(RUBRIC_VERSION).toBe(19);
    expect(WEIGHTS.character.types).toBe(15);
    expect(WEIGHTS.settlement.types).toBe(10);
  });

  test('a character wants a type, and a place’s kind suggests one', () => {
    const w = world();
    expect(check('character.types', w, w.characters.chr_a)).toEqual({
      progress: 0,
      message:
        'They have no type: give them one with update_character (types); at The Gull, an inn, ' +
        'an innkeeper ("innkeeper") would fit.',
    });
    expect(check('character.types', w, w.characters.chr_b).message).toBe(
      'They have no type: give them one with update_character (types).'
    );
    expect(check('character.types', w, { ...w.characters.chr_a, types: ['merchant'] })).toEqual({
      progress: 1,
    });
    // A hidden type doesn't count.
    const hidden = { ...w, npcTypes: { merchant: { hidden: true } } };
    expect(check('character.types', hidden, { types: ['merchant'] }).progress).toBe(0);
  });

  test('a town wants four types among its people, a guard and a merchant among them', () => {
    const w = world();
    const start = check('settlement.types', w, w.locations.town);
    expect(start).toMatchObject({ progress: 0, have: 0, want: 4, lacking: ['guard', 'merchant'] });
    expect(start.message).toBe(
      'A town wants people of 4 types, among them a guard and a merchant (it has 0). ' +
        'The Gull (an inn) has no innkeeper; North Gate (a gate) has no guard. Give people ' +
        'types with update_character, or groups of figures with place_figures.'
    );
    w.characters.chr_a.types = ['innkeeper', 'merchant'];
    // Two of four types, one of the two it needs: (0.5 + 0.5) / 2.
    expect(check('settlement.types', w, w.locations.town)).toMatchObject({
      progress: 0.5,
      have: 2,
      lacking: ['guard'],
    });
    w.characters.chr_b.types = ['guard', 'priest'];
    expect(check('settlement.types', w, w.locations.town)).toEqual({ progress: 1 });
  });

  test('groups of figures on its places’ own maps count', () => {
    const map = {
      ...gridMap({ id: 'bm_gate', name: 'Gate', width: 6, height: 6 }),
      figures: [{ id: 'watch', name: 'Watchman', types: ['guard'], cells: [{ x: 1, y: 1 }] }],
    };
    const w = world({ battleMaps: { bm_gate: map } });
    w.places.plc_gate.battleMap = { mapId: 'bm_gate' };
    expect(check('settlement.types', w, w.locations.town)).toMatchObject({
      have: 1,
      lacking: ['merchant'],
    });
  });

  test('a village wants two types, any; hidden ones are never asked for', () => {
    const w = world();
    const village = { ...w.locations.hamlet, npcIds: ['chr_a'] };
    w.characters.chr_a.types = ['commoner', 'priest'];
    expect(check('settlement.types', w, village)).toEqual({ progress: 1 });
    const noGuards = { ...w, npcTypes: { guard: { hidden: true } } };
    expect(npcTypes.spreadFor(noGuards, 'town')).toEqual({ count: 4, needs: ['merchant'] });
    expect(npcTypes.spreadFor(w, 'great city').needs).toEqual([
      'guard',
      'merchant',
      'priest',
      'crafter',
    ]);
  });
});

describe('figures carry their group’s types', () => {
  test('each instance has them, and a group with an unknown type is refused', () => {
    const map = gridMap({ id: 'bm_1', name: 'Yard', width: 6, height: 6 });
    const statBlock = { attributes: { STR: 12, DEX: 12, CON: 12, INT: 10, WIS: 10, CHA: 10 } };
    const group = {
      id: 'watch',
      name: 'Watchman',
      statBlock,
      side: 'wary',
      challenge: { says: 'Halt.', check: { skill: 'Insight' } },
      types: ['guard'],
      rules: 'Lets anyone with a council seal pass.',
      cells: [
        { x: 1, y: 1 },
        { x: 2, y: 1 },
      ],
    };
    const w = world();
    expect(figures.validateFigures(w, D20, map, [group])).toEqual([]);
    const made = figures.instancesOf(D20, group, w);
    expect(made.map((f) => [f.name, f.types, f.rules])).toEqual([
      ['Watchman 1', ['guard'], 'Lets anyone with a council seal pass.'],
      ['Watchman 2', ['guard'], 'Lets anyone with a council seal pass.'],
    ]);
    expect(
      figures.validateFigures(w, D20, map, [{ ...group, types: ['smuggler'] }]).join(' ')
    ).toMatch(/figures\[0\]\.types: the world has no type "smuggler"/);
  });
});
