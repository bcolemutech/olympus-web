'use strict';

/**
 * Asking someone things (planning/npc-types.md §4.5, IN1, IN3, IN4, RF1;
 * L-754 / #1073), pure, under both built-in systems:
 *
 *   - each built-in type's interactions, a world's own type's, a world's
 *     override of a rule per type, and its checks;
 *   - an innkeeper offers Ask for rumours and Ask for work; a guard Ask the
 *     way; someone with no types, neither; a figure group with a type offers
 *     its interactions; a type set aside in a save drops its own there;
 *   - choosing one is a `custom` turn: reach, sight and AP as any custom
 *     action's, the rule and what it draws on handed on;
 *   - the answer draws on the lore the person would know, and nothing from
 *     elsewhere; when nothing is known it says so; work and a blessing are
 *     told in narration only;
 *   - NARRATE is given the rule (a world's override too) and what they know.
 *
 * Run: cd tests && npx jest loom-npc-types-interact --verbose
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
const customs = require('../functions/loom-turn/custom');
const interact = require('../functions/loom-turn/interact');
const { evaluate } = require('../functions/loom-turn/adjudicate');
const { narrateResolution } = require('../functions/loom-turn/narrate');

const sq = (x, y) => ({ x, y });
const ids = (list) => list.map((a) => a.id);

const CASES = {
  'd20-fantasy': {
    system: BUILT_IN['d20-fantasy'],
    block: {
      attributes: { STR: 12, DEX: 12, CON: 10, INT: 8, WIS: 8, CHA: 8 },
      attacks: [{ id: 'spear', name: 'Spear', reach: 1, attack: '1d20 + 2', damage: '1d6' }],
    },
  },
  'pool-scifi': {
    system: BUILT_IN['pool-scifi'],
    block: {
      attributes: { Body: 3, Reflex: 3, Mind: 2, Presence: 2 },
      attacks: [
        { id: 'baton', name: 'Baton', reach: 1, attack: 'count(4d10, >= 7)', damage: '1d2' },
      ],
    },
  },
};

// The Gull inn 12 × 6, in at the west: Ada the innkeeper, Captain Hale the
// guard, Bo with no type, Sister Wren the priest, Far Fenn an innkeeper at
// the far end; a watch of two by the door.
const inn = (block) =>
  jest.requireActual('./helpers/grid').gridMap({
    id: 'bm_inn',
    name: 'The Gull',
    width: 12,
    height: 6,
    entries: [{ id: 'door', x: 1, y: 3 }],
    exits: [{ id: 'out', name: 'the street door', x: 0, y: 3, to: 'out' }],
    features: [],
    walls: [],
    doors: [],
    obstacles: [],
    figures: [
      {
        id: 'watch',
        name: 'Watchman',
        statBlock: block,
        cells: [sq(5, 5), sq(6, 5)],
        side: 'neutral',
        types: ['guard'],
      },
    ],
  });

const LORE = (id, title, text, entityRefs, extra = {}) => ({
  id,
  title,
  text,
  entityRefs,
  ...extra,
});

function world(system, block, patch = {}) {
  return {
    id: 'w',
    system,
    locations: {
      port: {
        id: 'port',
        name: 'Port',
        factionIds: ['fac_crown'],
        geo: { kind: 'settlement', x: 100, y: 100, regionId: 'reg_west' },
        connections: ['farhold'],
      },
      farhold: { id: 'farhold', name: 'Farhold', factionIds: [], connections: ['port'] },
      distant: { id: 'distant', name: 'Distant', factionIds: [], connections: [] },
    },
    factions: { fac_crown: { id: 'fac_crown', name: 'The Crown' } },
    regions: { reg_west: { id: 'reg_west', name: 'The Westmark' } },
    places: {
      pl_inn: {
        id: 'pl_inn',
        name: 'The Gull',
        locationId: 'port',
        battleMap: { mapId: 'bm_inn' },
      },
      pl_smithy: { id: 'pl_smithy', name: 'The Smithy', locationId: 'port' },
      pl_mill: { id: 'pl_mill', name: 'The Mill', locationId: 'port', retired: true },
    },
    characters: {
      chr_ada: {
        id: 'chr_ada',
        name: 'Ada',
        locationId: 'port',
        placeId: 'pl_inn',
        cell: sq(4, 3),
        types: ['innkeeper'],
      },
      chr_hale: {
        id: 'chr_hale',
        name: 'Captain Hale',
        locationId: 'port',
        placeId: 'pl_inn',
        cell: sq(5, 1),
        types: ['guard'],
      },
      chr_bo: { id: 'chr_bo', name: 'Bo', locationId: 'port', placeId: 'pl_inn', cell: sq(3, 4) },
      chr_wren: {
        id: 'chr_wren',
        name: 'Sister Wren',
        locationId: 'port',
        placeId: 'pl_inn',
        cell: sq(3, 2),
        types: ['priest'],
      },
      chr_fenn: {
        id: 'chr_fenn',
        name: 'Far Fenn',
        locationId: 'port',
        placeId: 'pl_inn',
        cell: sq(11, 5),
        types: ['innkeeper'],
      },
      chr_elsewhere: {
        id: 'chr_elsewhere',
        name: 'Elsewhere',
        locationId: 'distant',
        types: ['innkeeper'],
      },
    },
    lore: {
      own: LORE('own', 'Ada’s cellar', 'Ada keeps a locked cellar nobody has seen.', ['chr_ada']),
      inn: LORE('inn', 'The Gull’s ghost', 'A drowned sailor haunts the back stair.', ['pl_inn']),
      port: LORE('port', 'The harbour tax', 'The Crown has doubled the harbour tax.', ['port']),
      crown: LORE('crown', 'The King’s ill', 'They say the King is ill.', ['fac_crown']),
      region: LORE('region', 'The wolves', 'Wolves have come down from the Westmark hills.', [
        'reg_west',
      ]),
      hale: LORE('hale', 'Hale’s debts', 'Captain Hale owes the smugglers money.', ['chr_hale']),
      far: LORE('far', 'Farhold’s fire', 'Half of Farhold burned last winter.', ['farhold']),
      distant: LORE('distant', 'The Distant tower', 'A tower stands alone at Distant.', [
        'distant',
      ]),
      loose: LORE('loose', 'Everywhere', 'A thing true of the whole world.', []),
      gone: LORE('gone', 'Old news', 'Nobody remembers this.', ['chr_ada'], { retired: true }),
    },
    battleMaps: { bm_inn: inn(block) },
    ...patch,
  };
}

const saveOf = (system, patch = {}) => ({
  location: 'port',
  placeId: 'pl_inn',
  mapId: 'bm_inn',
  cell: sq(2, 3),
  time: 1000,
  turn: { n: 1, ap: 40, kept: 0, plan: null },
  character: { name: 'Tam', sheet: sheets.defaultSheet(system) },
  ...patch,
});
const seen = (w, save) => combat.figures.withFigures(w, save);
const ASK = (target, actionId) => ({
  verb: 'custom',
  targets: [target],
  params: { actionId },
});
const play = (w, save, action) => evaluate(action, {}, save, (sides) => sides, seen(w, save));

describe('what each type offers', () => {
  test('the built-in types, from the design’s table', () => {
    const of = (...types) => ids(npcTypes.interactionActions(npcTypes.activeTypes({}, { types })));
    expect(of('innkeeper')).toEqual(['ask-rumours', 'ask-work']);
    expect(of('entertainer')).toEqual(['ask-rumours']);
    expect(of('merchant')).toEqual(['ask-rumours', 'ask-work']);
    expect(of('commoner')).toEqual(['ask-rumours', 'ask-way']);
    expect(of('guide')).toEqual(['ask-way']);
    expect(of('guard')).toEqual(['ask-way']);
    expect(of('crafter')).toEqual(['ask-work']);
    expect(of('priest')).toEqual(['ask-blessing']);
    expect(of()).toEqual([]);
    // Two types give each once, the first type’s order.
    expect(of('innkeeper', 'commoner')).toEqual(['ask-rumours', 'ask-work', 'ask-way']);
  });

  test('each is a Talk action with a rule of its own, and what it draws on', () => {
    const all = npcTypes.interactionActions(
      npcTypes.activeTypes({}, { types: ['innkeeper', 'commoner', 'priest'] })
    );
    expect(all.map((a) => [a.id, a.label, a.category, a.knows])).toEqual([
      ['ask-rumours', 'Ask for rumours', 'talk', ['lore']],
      ['ask-work', 'Ask for work', 'talk', ['lore']],
      ['ask-way', 'Ask the way', 'talk', ['places']],
      ['ask-blessing', 'Ask for a blessing or healing', 'talk', []],
    ]);
    for (const a of all) expect(a.rule.length).toBeGreaterThan(40);
  });

  test('a world’s own type lists its own; a hidden one gives nothing', () => {
    const w = {
      npcTypes: {
        smuggler: { custom: true, label: 'Smuggler', interactions: ['rumours', 'way'] },
        priest: { hidden: true },
      },
    };
    const of = (types) => ids(npcTypes.interactionActions(npcTypes.activeTypes(w, { types })));
    expect(of(['smuggler'])).toEqual(['ask-rumours', 'ask-way']);
    expect(of(['priest'])).toEqual([]);
  });

  test('a world’s override of a rule reaches its action, per type', () => {
    const w = {
      npcTypes: {
        innkeeper: { interactionRules: { rumours: 'Ada only ever gossips about the Crown.' } },
      },
    };
    const [rumours, work] = npcTypes.interactionActions(
      npcTypes.activeTypes(w, { types: ['innkeeper'] })
    );
    expect(rumours.rule).toBe('Ada only ever gossips about the Crown.');
    // Another interaction of that type, and another type, keep the default.
    expect(work.rule).toBe(npcTypes.INTERACTIONS.work.rule);
    const [merchant] = npcTypes.interactionActions(
      npcTypes.activeTypes(w, { types: ['merchant'] })
    );
    expect(merchant.rule).toBe(npcTypes.INTERACTIONS.rumours.rule);
  });

  test('the override is checked: one it offers, as text, short', () => {
    const check = (id, entry) => npcTypes.checkEntry(id, entry);
    expect(check('innkeeper', { interactionRules: { rumours: 'Gossips.' } })).toEqual([]);
    expect(check('guard', { interactionRules: { way: 'Points.' } })).toEqual([]);
    expect(check('guard', { interactionRules: { work: 'Hires.' } })).toEqual([
      expect.stringMatching(/doesn't offer "work"/),
    ]);
    // Offering it in the same entry makes it valid.
    expect(
      check('guard', { interactions: ['way', 'work'], interactionRules: { work: 'Hires.' } })
    ).toEqual([]);
    expect(check('guard', { interactionRules: { fly: 'x' } })).toEqual([
      expect.stringMatching(/no interaction "fly"/),
    ]);
    expect(check('guard', { interactionRules: { way: '   ' } })).toEqual([
      expect.stringMatching(/must be text/),
    ]);
    expect(
      check('guard', { interactionRules: { way: 'x'.repeat(npcTypes.MAX_RULES + 1) } })
    ).toEqual([expect.stringMatching(/characters or fewer/)]);
    expect(check('guard', { interactionRules: ['way'] })).toEqual([
      expect.stringMatching(/must be \{ interaction: rule \}/),
    ]);
  });

  test('set_npc_types keeps it, and removing the type puts the default back', () => {
    const set = { innkeeper: { interactionRules: { work: 'No work for strangers.' } } };
    const done = npcTypes.merge({}, set, []);
    expect(done.npcTypes.innkeeper.interactionRules).toEqual({ work: 'No work for strangers.' });
    expect(npcTypes.typeOf({ npcTypes: done.npcTypes }, 'innkeeper').interactionRules).toEqual({
      work: 'No work for strangers.',
    });
    expect(npcTypes.merge(done.npcTypes, {}, ['innkeeper']).npcTypes).toEqual({});
  });
});

describe.each(Object.keys(CASES))('interactions on a battle map under %s', (id) => {
  const c = CASES[id];
  const make = (patch) => world(c.system, c.block, patch);

  test('an innkeeper offers rumours and work; a guard the way; no types, neither', () => {
    const w = make();
    const save = saveOf(c.system);
    const offered = (who) =>
      customs.viewOf(seen(w, save), save, w.characters[who], { person: true });
    expect(offered('chr_ada')).toEqual([
      { id: 'ask-rumours', label: 'Ask for rumours', category: 'talk' },
      { id: 'ask-work', label: 'Ask for work', category: 'talk' },
    ]);
    expect(ids(offered('chr_hale'))).toEqual(['ask-way']);
    expect(ids(offered('chr_wren'))).toEqual(['ask-blessing']);
    expect(offered('chr_bo')).toEqual([]);
    // The page is never sent a rule.
    expect(JSON.stringify(offered('chr_ada'))).not.toContain(npcTypes.INTERACTIONS.work.rule);
  });

  test('a figure group with a type offers its interactions', () => {
    const w = seen(make(), saveOf(c.system));
    const watchman = w.characters['fig-watch-1'];
    expect(watchman.types).toEqual(['guard']);
    expect(ids(customs.viewOf(w, saveOf(c.system), watchman, { person: true }))).toEqual([
      'ask-way',
    ]);
  });

  test('their own action of the same id wins over the type’s', () => {
    const w = make();
    w.characters.chr_ada.actions = [
      { id: 'ask-rumours', label: 'Ask about the smugglers', rule: 'Ada glances at the door.' },
    ];
    const save = saveOf(c.system);
    const view = customs.viewOf(w, save, w.characters.chr_ada, { person: true });
    expect(view.map((a) => a.label)).toEqual(['Ask about the smugglers', 'Ask for work']);
    const done = play(w, save, ASK('chr_ada', 'ask-rumours'));
    expect(done.custom).toMatchObject({ rule: 'Ada glances at the door.' });
    expect(done.custom.interaction).toBeUndefined();
  });

  test('a type set aside in this save drops its interactions there, not in another', () => {
    const w = make();
    const aside = { typesSetAside: { chr_ada: { innkeeper: { reason: 'sold up', atTurn: 1 } } } };
    const here = saveOf(c.system, aside);
    expect(customs.viewOf(w, here, w.characters.chr_ada, { person: true })).toEqual([]);
    const refused = play(w, here, ASK('chr_ada', 'ask-rumours'));
    expect(refused.outcome).toBe('blocked');
    expect(refused.constraints).toEqual(["There's nothing like that to do here."]);
    // Another save still has it.
    const other = saveOf(c.system);
    expect(ids(customs.viewOf(w, other, w.characters.chr_ada, { person: true }))).toEqual([
      'ask-rumours',
      'ask-work',
    ]);
    // One of a group of figures: set aside for him, the rest keep theirs.
    const one = saveOf(c.system, {
      typesSetAside: { 'fig-watch-1': { guard: { reason: 'deserted', atTurn: 1 } } },
    });
    const seenOne = seen(w, one);
    expect(
      customs.viewOf(seenOne, one, seenOne.characters['fig-watch-1'], { person: true })
    ).toEqual([]);
    expect(
      ids(customs.viewOf(seenOne, one, seenOne.characters['fig-watch-2'], { person: true }))
    ).toEqual(['ask-way']);
  });

  test('a hidden type gives nothing; nor does someone hostile or down', () => {
    const hidden = make({ npcTypes: { innkeeper: { hidden: true } } });
    const save = saveOf(c.system);
    expect(customs.viewOf(hidden, save, hidden.characters.chr_ada, { person: true })).toEqual([]);
    const w = make();
    w.characters.chr_ada.side = 'hostile';
    expect(customs.viewOf(w, save, w.characters.chr_ada, { person: true })).toEqual([]);
    const down = saveOf(c.system, { figures: { chr_hale: { down: true } } });
    expect(customs.viewOf(make(), down, make().characters.chr_hale, { person: true })).toEqual([]);
  });

  test('choosing one: in sight and in range, it costs AP and hands the GM its rule', () => {
    const w = make();
    const save = saveOf(c.system);
    const r = play(w, save, ASK('chr_ada', 'ask-rumours'));
    expect(r.outcome).toBe('success');
    expect(r.constraints).toEqual(['You ask for rumours.']);
    expect(r.custom).toEqual({
      label: 'Ask for rumours',
      on: 'Ada',
      kind: 'character',
      target: 'chr_ada',
      rule: npcTypes.INTERACTIONS.rumours.rule,
      interaction: 'rumours',
      knows: ['lore'],
    });
    const turn = r.mutations.find((m) => m.path === 'turn').value;
    expect(turn.ap).toBeLessThan(save.turn.ap);
    // A figure of a group asks the way, too.
    const way = play(w, save, ASK('fig-watch-1', 'ask-way'));
    expect(way.outcome).toBe('success');
    expect(way.custom).toMatchObject({ interaction: 'way', knows: ['places'], on: 'Watchman 1' });
  });

  test('someone with no types has nothing to ask; far off, it is refused and costs nothing', () => {
    const w = make();
    const save = saveOf(c.system);
    const none = play(w, save, ASK('chr_bo', 'ask-rumours'));
    expect(none.outcome).toBe('blocked');
    expect(none.constraints).toEqual(["There's nothing like that to do here."]);
    // A guard doesn’t take rumours either.
    expect(play(w, save, ASK('chr_hale', 'ask-rumours')).outcome).toBe('blocked');
    const far = play(w, save, ASK('chr_fenn', 'ask-work'));
    expect(far.outcome).toBe('blocked');
    expect(far.constraints[0]).toMatch(/closer to Far Fenn/);
    expect(far.mutations).toEqual([]);
  });

  test('a world’s override is the rule the turn carries', () => {
    const w = make({
      npcTypes: { innkeeper: { interactionRules: { work: 'Ada has no work for strangers.' } } },
    });
    const r = play(w, saveOf(c.system), ASK('chr_ada', 'ask-work'));
    expect(r.custom.rule).toBe('Ada has no work for strangers.');
    expect(r.custom).toMatchObject({ interaction: 'work', knows: ['lore'] });
  });
});

describe('what they know', () => {
  const c = CASES['d20-fantasy'];
  const w = world(c.system, c.block);

  test('lore about them, their place, settlement, faction, region and people, nearest first', () => {
    expect(interact.knownLore(w, w.characters.chr_ada).map((l) => l.title)).toEqual([
      'Ada’s cellar',
      'The Gull’s ghost',
      'The harbour tax',
      'The King’s ill',
      'The wolves',
      'Hale’s debts',
    ]);
  });

  test('nothing from elsewhere: far places, loose lore and retired entries are left out', () => {
    const titles = interact.knownLore(w, w.characters.chr_ada).map((l) => l.title);
    for (const out of ['Farhold’s fire', 'The Distant tower', 'Everywhere', 'Old news']) {
      expect(titles).not.toContain(out);
    }
    // Someone elsewhere knows only what is there.
    expect(interact.knownLore(w, w.characters.chr_elsewhere).map((l) => l.title)).toEqual([
      'The Distant tower',
    ]);
  });

  test('a long list is cut, and a long entry', () => {
    const many = { ...w, lore: {} };
    for (let i = 0; i < 12; i++) {
      many.lore['l' + i] = LORE('l' + i, 'Rumour ' + String(i).padStart(2, '0'), 'x'.repeat(900), [
        'port',
      ]);
    }
    const found = interact.knownLore(many, many.characters.chr_ada);
    expect(found).toHaveLength(interact.MAX_LORE);
    expect(found[0].text.length).toBeLessThanOrEqual(interact.MAX_LORE_TEXT);
  });

  test('the places a person can point to: the town’s, not their own nor a closed one, and the roads', () => {
    expect(interact.knownPlaces(w, w.characters.chr_ada)).toEqual({
      here: ['The Smithy'],
      roads: ['Farhold'],
    });
    expect(interact.knownPlaces(w, { id: 'x', locationId: 'wild:map' })).toEqual({
      here: [],
      roads: [],
    });
  });

  const used = (interaction, knows, target = 'chr_ada') => ({ interaction, knows, target });

  test('rumours: the lore they know, and no instruction to invent', () => {
    const section = interact.knowledgeSection(w, used('rumours', ['lore']));
    expect(section).toContain('WHAT THEY KNOW (all the world holds that Ada would know');
    expect(section).toContain('- Ada’s cellar: Ada keeps a locked cellar nobody has seen.');
    expect(section).toContain('- The wolves: Wolves have come down');
    expect(section).not.toContain('Farhold’s fire');
    expect(section).not.toContain('Places here');
  });

  test('when nothing is known, it says so', () => {
    const bare = { ...w, lore: {} };
    expect(interact.knowledgeSection(bare, used('rumours', ['lore']))).toContain(
      '(nothing: the world holds nothing they would know of this. They say so'
    );
  });

  test('the way: the places and roads; work and a blessing: narration alone', () => {
    const way = interact.knowledgeSection(w, used('way', ['places'], 'chr_hale'));
    expect(way).toContain('- Places here: The Smithy.');
    expect(way).toContain('- Roads lead to: Farhold.');
    expect(way).not.toContain('Ada’s cellar');
    const blessing = interact.knowledgeSection(w, used('blessing', [], 'chr_wren'));
    expect(blessing).toContain('told in narration alone, and changes nothing in the rules');
    // Not an interaction, or no one there: nothing added.
    expect(interact.knowledgeSection(w, { rule: 'x', target: 'chr_ada' })).toBeNull();
    expect(interact.knowledgeSection(w, used('rumours', ['lore'], 'nobody'))).toBeNull();
  });
});

describe('NARRATE', () => {
  const c = CASES['pool-scifi'];
  beforeEach(() => mockCallGemini.mockReset());

  async function asked(w, who, actionId) {
    const save = saveOf(c.system);
    const resolution = play(w, save, ASK(who, actionId));
    mockCallGemini.mockResolvedValue({
      narration: 'Ada leans on the bar.',
      inventedEntities: [],
      suggestedActions: [],
    });
    const told = await narrateResolution({
      actionText: resolution.custom.label,
      proposedAction: ASK(who, actionId),
      resolution,
      canonWorld: seen(w, save),
      save,
      worldState: {},
      saveRef: {},
    });
    return { told, message: mockCallGemini.mock.calls[0][0].userMessage };
  }

  test('is given the rule and only the lore they know, and the answer is theirs', async () => {
    const { told, message } = await asked(world(c.system, c.block), 'chr_ada', 'ask-rumours');
    expect(message).toContain('CUSTOM ACTION: the player chose "Ask for rumours" at Ada.');
    expect(message).toContain(npcTypes.INTERACTIONS.rumours.rule);
    expect(message).toContain('WHAT THEY KNOW');
    expect(message).toContain('Ada keeps a locked cellar nobody has seen.');
    expect(message).toContain('Wolves have come down from the Westmark hills.');
    expect(message).not.toContain('Half of Farhold burned');
    expect(message).not.toContain('A tower stands alone at Distant');
    // She is the one the player talked to.
    expect(told.talkingTo).toBe('chr_ada');
    // Her type’s rules are there too, in PEOPLE (L-752).
    expect(message).toContain('Types: Innkeeper (innkeeper)');
  });

  test('a world’s override of the rule reaches it, in place of the default', async () => {
    const w = world(c.system, c.block, {
      npcTypes: {
        innkeeper: { interactionRules: { rumours: 'Ada only gossips about the Crown.' } },
      },
    });
    const { message } = await asked(w, 'chr_ada', 'ask-rumours');
    expect(message).toContain('Ada only gossips about the Crown.');
    expect(message).not.toContain(npcTypes.INTERACTIONS.rumours.rule);
  });

  test('a blessing is told in narration only: it heals nothing and no lore is drawn on', async () => {
    const { message } = await asked(world(c.system, c.block), 'chr_wren', 'ask-blessing');
    expect(message).toContain('CUSTOM ACTION: the player chose "Ask for a blessing or healing"');
    expect(message).toContain('heals nothing and gives no bonus');
    expect(message).toContain('told in narration alone');
    expect(message).not.toContain('Ada keeps a locked cellar');
  });

  test('a lore-less world: they say they know nothing', async () => {
    const { message } = await asked(
      world(c.system, c.block, { lore: {} }),
      'chr_ada',
      'ask-rumours'
    );
    expect(message).toContain('(nothing: the world holds nothing they would know of this.');
  });
});
