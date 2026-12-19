'use strict';

/**
 * NPC types for the GM (planning/npc-types.md §4.3, RU1–RU4, TY6; L-752 /
 * #1071), pure:
 *
 *   - the PEOPLE section: each person present with their types' rules and
 *     their own, marked as winning; figures of one group on one line;
 *   - the laws where the player stands: the realm's, followed from one realm
 *     to another, else the world's, else theft and violence;
 *   - a type set aside in one save gives nothing there, and stays in another;
 *     restoring it brings it back;
 *   - COMMIT's check: only a type the person has, and only someone present;
 *   - what the page is sent (types and set-aside ones, never rules);
 *   - NARRATE given the section, and its typeChanges read back.
 *
 * Run: cd tests && npx jest loom-npc-types-gm --verbose
 */

const mockCallGemini = jest.fn();
jest.mock('../functions/gemini', () => ({
  callGemini: (...args) => mockCallGemini(...args),
}));
jest.mock('../functions/loom-turn/retrieval', () => ({
  retrieveContextForEntities: async () => [],
}));

const people = require('../functions/loom-turn/people');
const npcTypes = require('../functions/loom-canon/npc-types');
const { narrateResolution } = require('../functions/loom-turn/narrate');
const { makeSave, validateSave } = require('../functions/loom-models');
const { COAST } = require('./helpers/coast');

const GUARD_RULES = npcTypes.typeOf({}, 'guard').rules;
const BRIBES = 'Takes a bribe from anyone who offers one quietly.';

// A world map 1000 × 1000: the Westmark (the Crown's) in the west and
// Eastholm (the Free Cities') in the east; Port in the Crown, Eastgate in
// Eastholm with no realm of its own, a guard and his watch in each.
function world(overrides = {}) {
  return {
    id: 'w',
    frame: { mapId: 'map_world' },
    maps: {
      map_world: {
        kind: 'region',
        parent: null,
        name: 'The world',
        space: { width: 1000, height: 1000 },
        geometry: {
          zones: [
            { id: 'west', region: 'reg_west', shape: { rect: { x: 0, y: 0, w: 500, h: 1000 } } },
            { id: 'east', region: 'reg_east', shape: { rect: { x: 500, y: 0, w: 500, h: 1000 } } },
          ],
        },
      },
    },
    regions: {
      reg_west: { id: 'reg_west', name: 'The Westmark', factionId: 'fac_crown' },
      reg_east: { id: 'reg_east', name: 'Eastholm', factionId: 'fac_free' },
    },
    factions: {
      fac_crown: { id: 'fac_crown', name: 'The Crown', laws: 'No blades drawn in the King’s peace.' },
      fac_free: { id: 'fac_free', name: 'The Free Cities' },
    },
    locations: {
      loc_port: {
        id: 'loc_port',
        name: 'Port',
        factionIds: ['fac_crown'],
        geo: { kind: 'settlement', x: 100, y: 100 },
      },
      loc_east: {
        id: 'loc_east',
        name: 'Eastgate',
        factionIds: [],
        geo: { kind: 'settlement', x: 900, y: 900 },
      },
    },
    characters: {
      chr_hale: {
        id: 'chr_hale',
        name: 'Captain Hale',
        locationId: 'loc_port',
        types: ['guard'],
        rules: BRIBES,
      },
      chr_ada: { id: 'chr_ada', name: 'Ada', locationId: 'loc_port', types: ['innkeeper'] },
      chr_bo: { id: 'chr_bo', name: 'Bo', locationId: 'loc_port' },
      'fig-watch-1': { id: 'fig-watch-1', name: 'Watchman 1', figure: 'watch', types: ['guard'] },
      'fig-watch-2': { id: 'fig-watch-2', name: 'Watchman 2', figure: 'watch', types: ['guard'] },
    },
    ...overrides,
  };
}

const at = (location) => ({ location });
const wild = (x, y) => ({ location: null, wild: { x, y } });

describe('the PEOPLE section', () => {
  test('a guard’s rules and a corrupt guard’s own rule both reach the GM, his own winning', () => {
    const section = people.peopleSection(world(), {}, at('loc_port'), ['chr_hale']);
    expect(section).toContain('a person’s own rules win over their types’');
    expect(section).toContain(
      `- chr_hale: Captain Hale. Types: Guard (guard). As guard: ${GUARD_RULES} ` +
        `Their own rules, which win over their types': ${BRIBES}`
    );
  });

  test('figures of one group share a line; nobody untyped is listed', () => {
    const section = people.peopleSection(world(), {}, at('loc_port'), [
      'chr_ada',
      'chr_bo',
      'fig-watch-1',
      'fig-watch-2',
    ]);
    const lines = section.split('\n').filter((l) => l.startsWith('- '));
    expect(lines).toEqual([
      expect.stringMatching(/^- chr_ada: Ada\. Types: Innkeeper \(innkeeper\)\. As innkeeper: /),
      expect.stringMatching(/^- fig-watch-1, fig-watch-2: Watchman\. Types: Guard \(guard\)\. /),
    ]);
    // How to set a type aside, since someone here has one.
    expect(section).toContain('"typeChanges"');
  });

  test('nobody present: no section; nobody typed: the laws alone', () => {
    expect(people.peopleSection(world(), {}, at('loc_port'), [])).toBeNull();
    const plain = people.peopleSection(world(), {}, at('loc_port'), ['chr_bo']);
    expect(plain).toContain('(nobody here has a type)');
    expect(plain).toContain('LAWS HERE');
    expect(plain).not.toContain('typeChanges');
  });

  test('a hidden type gives nothing', () => {
    const w = world({ npcTypes: { guard: { hidden: true } } });
    const section = people.peopleSection(w, {}, at('loc_port'), ['chr_hale']);
    expect(section).toContain('- chr_hale: Captain Hale. No type. Their own rules');
    expect(section).not.toContain('As guard');
  });
});

describe('the laws where the player stands', () => {
  test('follow the player from one realm to another, and fall back to the world’s and the default', () => {
    const w = world({ laws: 'Debts are paid before sundown.' });
    w.factions.fac_free.laws = 'Every cargo pays the toll.';
    // In Port, the Crown's; out in the west, still the Crown's.
    expect(people.lawsHere(w, at('loc_port'))).toEqual({
      text: 'No blades drawn in the King’s peace.',
      from: 'realm',
      factionId: 'fac_crown',
      realm: 'The Crown',
    });
    expect(people.lawsHere(w, wild(200, 500)).realm).toBe('The Crown');
    // Across into Eastholm: the Free Cities', in the wilds and in Eastgate,
    // which no realm holds but which stands on their land.
    expect(people.lawsHere(w, wild(800, 500))).toMatchObject({
      from: 'realm',
      realm: 'The Free Cities',
      text: 'Every cargo pays the toll.',
    });
    expect(people.lawsHere(w, at('loc_east')).realm).toBe('The Free Cities');
    // A realm without laws: the world's. A world without: theft and violence.
    delete w.factions.fac_free.laws;
    expect(people.lawsHere(w, at('loc_east'))).toEqual({
      text: 'Debts are paid before sundown.',
      from: 'world',
    });
    delete w.laws;
    expect(people.lawsHere(w, at('loc_east'))).toEqual({
      text: npcTypes.DEFAULT_LAWS,
      from: 'default',
    });
    // Off every painted region, nothing to go by but the world.
    expect(people.realmHere(w, wild(1500, 1500))).toBeNull();
  });

  test('the section names where its laws come from', () => {
    const w = world({ laws: 'Debts are paid before sundown.' });
    expect(people.peopleSection(w, {}, at('loc_port'), ['chr_bo'])).toContain(
      'LAWS HERE (the laws of The Crown): No blades drawn in the King’s peace.'
    );
    expect(people.peopleSection(w, {}, at('loc_east'), ['chr_bo'])).toContain(
      'LAWS HERE (the laws of this world): Debts are paid before sundown.'
    );
    delete w.laws;
    expect(people.peopleSection(w, {}, at('loc_east'), ['chr_bo'])).toContain(
      `LAWS HERE (no laws written here, so): ${npcTypes.DEFAULT_LAWS}`
    );
  });
});

describe('setting a type aside (TY6)', () => {
  test('gone from one save’s PEOPLE line, still in another; restoring brings it back', () => {
    const w = world();
    const one = {};
    const other = {};
    const { accepted } = people.checkTypeChanges(
      w,
      [{ characterId: 'chr_hale', typeId: 'guard', setAside: true, reason: 'dismissed' }],
      ['chr_hale']
    );
    people.applyTypeChanges(one, accepted, 4);
    expect(one.typesSetAside).toEqual({ chr_hale: { guard: { reason: 'dismissed', atTurn: 4 } } });
    const saved = makeSave({
      ownerUid: 'u',
      worldId: 'w',
      name: 'n',
      character: { name: 'Tam' },
      location: 'loc_port',
      createdAt: new Date(),
      updatedAt: new Date(),
      ...one,
    });
    expect(saved.typesSetAside).toEqual(one.typesSetAside);
    expect(validateSave(saved).errors).toEqual([]);
    expect(validateSave({ ...saved, typesSetAside: { chr_hale: { guard: 'x' } } }).valid).toBe(false);

    const aside = people.peopleSection(w, one, at('loc_port'), ['chr_hale']);
    expect(aside).not.toContain('As guard');
    expect(aside).toContain('No type.');
    expect(aside).toContain('Set aside in this game, giving nothing: Guard (guard) — dismissed.');
    // His own rules stay.
    expect(aside).toContain(BRIBES);
    expect(people.peopleSection(w, other, at('loc_port'), ['chr_hale'])).toContain(
      `As guard: ${GUARD_RULES}`
    );

    // Restored.
    people.applyTypeChanges(
      one,
      [{ characterId: 'chr_hale', typeId: 'guard', setAside: false, reason: 'rehired' }],
      7
    );
    expect(one.typesSetAside).toBeUndefined();
    expect(people.peopleSection(w, one, at('loc_port'), ['chr_hale'])).toContain(
      `As guard: ${GUARD_RULES}`
    );
  });

  test('one figure of a group loses it, the rest keep it', () => {
    const w = world();
    const save = { typesSetAside: { 'fig-watch-2': { guard: { reason: 'deserted', atTurn: 1 } } } };
    const lines = people
      .peopleSection(w, save, at('loc_port'), ['fig-watch-1', 'fig-watch-2'])
      .split('\n')
      .filter((l) => l.startsWith('- '));
    expect(lines).toEqual([
      expect.stringMatching(/^- fig-watch-1: Watchman\. Types: Guard/),
      expect.stringMatching(/^- fig-watch-2: Watchman\. No type\. Set aside .*deserted/),
    ]);
  });

  test('COMMIT refuses a type they don’t have, and someone not present', () => {
    const w = world({ npcTypes: { entertainer: { hidden: true } } });
    w.characters.chr_ada.types = ['innkeeper', 'entertainer'];
    const change = (characterId, typeId) => ({ characterId, typeId, setAside: true, reason: '' });
    const { accepted, refused } = people.checkTypeChanges(
      w,
      [
        change('chr_hale', 'guard'),
        change('chr_hale', 'merchant'),
        change('chr_ada', 'innkeeper'),
        change('chr_ada', 'entertainer'),
        change('chr_nobody', 'guard'),
      ],
      ['chr_hale', 'fig-watch-1']
    );
    expect(accepted).toEqual([change('chr_hale', 'guard')]);
    expect(refused.map((r) => [r.change.characterId, r.change.typeId, r.why])).toEqual([
      ['chr_hale', 'merchant', 'no such type'],
      ['chr_ada', 'innkeeper', 'not present'],
      ['chr_ada', 'entertainer', 'not present'],
      ['chr_nobody', 'guard', 'not present'],
    ]);
    // Present, but a hidden type is none of theirs.
    expect(people.checkTypeChanges(w, [change('chr_ada', 'entertainer')], ['chr_ada']).refused)
      .toHaveLength(1);
  });

  test('NARRATE’s changes are read only when well formed, at most six', () => {
    expect(
      people.sanitizeTypeChanges([
        { characterId: 'chr_hale', typeId: 'guard', setAside: true, reason: '  sacked  ' },
        { characterId: 'chr_hale', typeId: 'guard', setAside: 'yes' },
        { characterId: 3, typeId: 'guard', setAside: true },
        'nonsense',
      ])
    ).toEqual([{ characterId: 'chr_hale', typeId: 'guard', setAside: true, reason: 'sacked' }]);
    expect(people.sanitizeTypeChanges(null)).toEqual([]);
    const many = Array.from({ length: 9 }, () => ({
      characterId: 'a',
      typeId: 'guard',
      setAside: true,
    }));
    expect(people.sanitizeTypeChanges(many)).toHaveLength(6);
  });
});

describe('what the page is sent', () => {
  test('types and set-aside ones with labels and icons, never rules', () => {
    const w = world();
    const save = { typesSetAside: { chr_hale: { guard: { reason: 'dismissed', atTurn: 2 } } } };
    expect(people.typesView(w, {}, w.characters.chr_hale)).toEqual({
      types: [{ id: 'guard', label: 'Guard', icon: 'shield' }],
    });
    expect(people.typesView(w, save, w.characters.chr_hale)).toEqual({
      setAside: [{ id: 'guard', label: 'Guard', icon: 'shield', reason: 'dismissed' }],
    });
    expect(people.typesView(w, {}, w.characters.chr_bo)).toEqual({});
    // The People panel's entries carry them too.
    const met = { chr_hale: { firstAtTurn: 0, lastAtTurn: 0, placeId: null, locationId: 'loc_port' } };
    const [entry] = people.viewOf(w, { ...save, met });
    expect(entry).toMatchObject({ characterId: 'chr_hale', setAside: [expect.any(Object)] });
    expect(JSON.stringify(entry)).not.toContain(BRIBES);
  });
});

describe('NARRATE', () => {
  // The coast with Orla a mercenary of her own ways, and the Brethren's laws.
  function coast() {
    const w = JSON.parse(JSON.stringify(COAST));
    w.characters['captain-orla-vance'].types = ['mercenary'];
    w.characters['captain-orla-vance'].rules = 'Never fights for the Crown.';
    w.factions['pirate-brethren'].laws = 'The code: no thieving from the crew.';
    return w;
  }
  const params = (canonWorld) => ({
    actionText: 'look around',
    proposedAction: { verb: 'look', targets: [], params: {} },
    resolution: { outcome: 'acknowledged', mutations: [], constraints: [] },
    canonWorld,
    save: { location: 'widows-reach', recentSummary: '' },
    worldState: {},
    saveRef: {},
  });

  beforeEach(() => mockCallGemini.mockReset());

  test('is given the PEOPLE section and the laws, and asked for typeChanges', async () => {
    mockCallGemini.mockResolvedValue({
      narration: 'Orla looks up.',
      inventedEntities: [],
      suggestedActions: [],
      typeChanges: [
        {
          characterId: 'captain-orla-vance',
          typeId: 'mercenary',
          setAside: true,
          reason: 'swore off the sword',
        },
      ],
    });
    const told = await narrateResolution(params(coast()));
    const [options] = mockCallGemini.mock.calls[0];
    expect(options.systemInstruction).toContain('"typeChanges"?:');
    expect(options.userMessage).toContain(
      '- captain-orla-vance: Captain Orla Vance. Types: Mercenary (mercenary). As mercenary: '
    );
    expect(options.userMessage).toContain(
      "Their own rules, which win over their types': Never fights for the Crown."
    );
    expect(options.userMessage).toContain(
      'LAWS HERE (the laws of The Pirate Brethren): The code: no thieving from the crew.'
    );
    // Its answer, and who was present for COMMIT to check it against.
    expect(told.typeChanges).toEqual([
      {
        characterId: 'captain-orla-vance',
        typeId: 'mercenary',
        setAside: true,
        reason: 'swore off the sword',
      },
    ]);
    expect(told.present).toContain('captain-orla-vance');
  });
});
