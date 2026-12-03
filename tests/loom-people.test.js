'use strict';

/**
 * The people a save has met (planning/portraits-and-tokens.md §4.1, §4.6,
 * PT4; L-732 / #938; functions/loom-turn/people.js): who is noted as met
 * (in sight, or spoken with), once, with where and when; and what the People
 * panel is sent, only for those. Pure; loom-people-play runs it through
 * loomPlayTurn and loomGetMap.
 *
 * Run: cd tests && npx jest loom-people.test --verbose
 */

const people = require('../functions/loom-turn/people');
const { makeSave, validateSave } = require('../functions/loom-models');
const { gridMap } = require('./helpers/grid');
const { COAST } = require('./helpers/coast');

const ORLA = 'captain-orla-vance';
const MIREILLE = 'old-mireille';
const DOONE = 'quartermaster-doone';
const ALVA = 'commandant-de-alva';

const at = (location, extra = {}) => ({ location, placeId: null, ...extra });

describe('note: who is met', () => {
  it('notes the scene’s people once, with the turn and where', () => {
    const save = at('widows-reach');
    expect(people.note(save, COAST, 3)).toEqual([ORLA]);
    expect(save.met).toEqual({
      [ORLA]: { firstAtTurn: 3, lastAtTurn: 3, placeId: null, locationId: 'widows-reach' },
    });
  });

  it('meets someone again without moving where and when they were first met', () => {
    const save = at('widows-reach');
    people.note(save, COAST, 3);
    save.location = 'skeleton-cove';
    expect(people.note(save, COAST, 7)).toEqual([MIREILLE]);
    save.location = 'widows-reach';
    expect(people.note(save, COAST, 9)).toEqual([]);
    expect(save.met[ORLA]).toEqual({
      firstAtTurn: 3,
      lastAtTurn: 9,
      placeId: null,
      locationId: 'widows-reach',
    });
    expect(save.met[MIREILLE]).toMatchObject({ firstAtTurn: 7, lastAtTurn: 7 });
  });

  it('notes nobody, and leaves the save as it was, where nobody is', () => {
    const save = at('the-drowned-shoals');
    expect(people.note(save, COAST, 0)).toEqual([]);
    expect(save).not.toHaveProperty('met');
  });

  it('notes nobody in the wilds, where no settlement is', () => {
    const save = { location: null, placeId: null, wild: { x: 10, y: 20 } };
    expect(people.note(save, COAST, 0)).toEqual([]);
    expect(save).not.toHaveProperty('met');
  });

  it('counts someone who speaks or is talked to, though not in the scene', () => {
    const save = at('widows-reach');
    expect(people.note(save, COAST, 0, [DOONE])).toEqual(expect.arrayContaining([ORLA, DOONE]));
    expect(save.met[DOONE]).toEqual({
      firstAtTurn: 0,
      lastAtTurn: 0,
      placeId: null,
      locationId: 'widows-reach',
    });
  });

  it('does not count a name that is not a character of the world', () => {
    const save = at('the-drowned-shoals');
    people.note(save, COAST, 0, ['pirate-brethren', 'widows-reach', 'nobody', 42]);
    expect(save).not.toHaveProperty('met');
  });

  it('never meets a figure from a stat block, or a retired character', () => {
    const world = {
      ...COAST,
      characters: {
        ...COAST.characters,
        'fig-bandit-1': { id: 'fig-bandit-1', name: 'Bandit 1', figure: 'grp_bandit' },
        [MIREILLE]: { ...COAST.characters[MIREILLE], retired: true },
      },
    };
    const save = at('skeleton-cove');
    people.note(save, world, 0, ['fig-bandit-1', MIREILLE]);
    expect(save).not.toHaveProperty('met');
  });

  describe('on a battle map', () => {
    // The ruin of two halves (tests/loom-seen.test.js): the save at (2, 1) in
    // the west sees the guard; the thief and the ghost are walled off in the
    // east, and the hermit stands on no square.
    const sq = (x, y) => ({ x, y });
    const RUIN = gridMap({
      id: 'bm_ruin',
      name: 'The ruin',
      width: 8,
      height: 4,
      image: null,
      entries: [{ id: 'gate', x: 0, y: 1 }],
      exits: [{ id: 'gate', name: 'the gate', x: 0, y: 2, to: 'out' }],
      features: [],
      walls: [{ points: [sq(4, 0), sq(4, 4)] }, { points: [sq(0, 4), sq(8, 4)] }],
      doors: [],
      obstacles: [],
    });
    const world = {
      locations: { loc_9: { id: 'loc_9', name: 'The ruin', battleMap: { mapId: 'bm_ruin' } } },
      places: {},
      battleMaps: { bm_ruin: RUIN },
      characters: {
        chr_hermit: { id: 'chr_hermit', name: 'The hermit', locationId: 'loc_9' },
        chr_guard: { id: 'chr_guard', name: 'A guard', locationId: 'loc_9', cell: sq(1, 1) },
        chr_thief: { id: 'chr_thief', name: 'A thief', locationId: 'loc_9', cell: sq(6, 1) },
      },
    };

    it('notes the people in sight there, not those out of it', () => {
      const save = { location: 'loc_9', placeId: null, mapId: 'bm_ruin', cell: sq(2, 1) };
      expect(people.note(save, world, 4)).toEqual(['chr_guard']);
      expect(save.met).toEqual({
        chr_guard: { firstAtTurn: 4, lastAtTurn: 4, placeId: null, locationId: 'loc_9' },
      });
    });

    it('notes the thief once he is in sight, and not before', () => {
      const save = { location: 'loc_9', placeId: null, mapId: 'bm_ruin', cell: sq(2, 1) };
      people.note(save, world, 4);
      save.cell = sq(5, 1); // the east half
      expect(people.note(save, world, 5)).toEqual(['chr_thief']);
      expect(save.met.chr_thief.firstAtTurn).toBe(5);
    });
  });
});

describe('viewOf: what the People panel is sent', () => {
  const met = (turn, extra = {}) => ({
    firstAtTurn: turn,
    lastAtTurn: turn,
    placeId: null,
    locationId: 'widows-reach',
    ...extra,
  });

  it('is the people in `met` only: nothing about anyone not met', () => {
    const save = { met: { [ORLA]: met(1) } };
    const view = people.viewOf(COAST, save);
    expect(view.map((p) => p.characterId)).toEqual([ORLA]);
    const text = JSON.stringify(view);
    for (const hidden of [MIREILLE, 'Mireille', DOONE, ALVA, 'de Alva']) {
      expect(text).not.toContain(hidden);
    }
  });

  it('is empty for a save from before, with no `met`', () => {
    expect(people.viewOf(COAST, {})).toEqual([]);
    expect(people.viewOf(COAST, null)).toEqual([]);
  });

  it('puts the most recently seen first, then by name', () => {
    const save = {
      met: {
        [ORLA]: met(2, { lastAtTurn: 9 }),
        [MIREILLE]: met(4, { lastAtTurn: 12 }),
        [DOONE]: met(6, { lastAtTurn: 9 }),
      },
    };
    expect(people.viewOf(COAST, save).map((p) => p.characterId)).toEqual([MIREILLE, ORLA, DOONE]);
  });

  it('says where they were met, in the place and settlement’s names', () => {
    const world = {
      ...COAST,
      locations: { ...COAST.locations },
      places: { place_anchor: { id: 'place_anchor', name: 'The Drowned Anchor' } },
    };
    const save = {
      met: {
        [ORLA]: met(1, { placeId: 'place_anchor' }),
        [MIREILLE]: met(2, { locationId: 'skeleton-cove' }),
        [DOONE]: met(3, { locationId: null }),
      },
    };
    const by = Object.fromEntries(people.viewOf(world, save).map((p) => [p.characterId, p.where]));
    expect(by).toEqual({
      [ORLA]: "The Drowned Anchor, Widow's Reach",
      [MIREILLE]: 'Skeleton Cove',
      [DOONE]: null, // out on the road
    });
  });

  it('finds a settlement on another map the world holds', () => {
    const world = {
      ...COAST,
      locations: {},
      regionLocations: { map_world: COAST.locations },
    };
    const view = people.viewOf(world, { met: { [ORLA]: met(1) } });
    expect(view[0].where).toBe("Widow's Reach");
  });

  it('says how they feel: the save’s own word, else their faction’s default, else neutral', () => {
    const world = {
      ...COAST,
      characters: { ...COAST.characters, stray: { id: 'stray', name: 'A stray' } },
    };
    const save = {
      relationships: { [MIREILLE]: ' wary ' },
      met: { [ORLA]: met(1), [MIREILLE]: met(2), [ALVA]: met(3), [DOONE]: met(4), stray: met(5) },
    };
    const by = Object.fromEntries(
      people.viewOf(world, save).map((p) => [p.characterId, p.feeling])
    );
    expect(by).toEqual({
      [ORLA]: 'friendly', // the pirates' default
      [MIREILLE]: 'wary', // the save's own word, over the pirates' default
      [ALVA]: 'hostile', // the Crown's
      [DOONE]: 'neutral', // the Guild's
      stray: 'neutral', // no faction
    });
  });

  it('gives a line of their description: its first sentence, kept short', () => {
    expect(people.lineOf('Weathered and sharp-eyed. She built the place.   Nobody forgets.')).toBe(
      'Weathered and sharp-eyed.'
    );
    expect(people.lineOf('No full stop at all')).toBe('No full stop at all');
    expect(people.lineOf('')).toBe('');
    expect(people.lineOf(undefined)).toBe('');
    const long = people.lineOf('x'.repeat(400));
    expect(long).toHaveLength(160);
    expect(long.endsWith('…')).toBe(true);
  });

  it('sends their token picture as the page draws it, never the library record', () => {
    const world = {
      ...COAST,
      characters: {
        ...COAST.characters,
        [ORLA]: {
          ...COAST.characters[ORLA],
          token: {
            imageId: 'img_0000000000000071',
            link: 'https://example.test/orla.png',
            width: 512,
            height: 768,
            format: 'png',
            crop: { x: 0.5, y: 0.25, zoom: 1.5 },
          },
        },
      },
    };
    const view = people.viewOf(world, { met: { [ORLA]: met(1), [MIREILLE]: met(2) } });
    const by = Object.fromEntries(view.map((p) => [p.characterId, p]));
    expect(by[ORLA].token).toEqual({
      link: 'https://example.test/orla.png',
      crop: { x: 0.5, y: 0.25, zoom: 1.5 },
    });
    expect(JSON.stringify(view)).not.toContain('img_0000000000000071');
    expect(by[MIREILLE]).not.toHaveProperty('token');
  });

  it('leaves out a character the world dropped, and marks one who is gone', () => {
    const world = {
      ...COAST,
      characters: {
        ...COAST.characters,
        [MIREILLE]: { ...COAST.characters[MIREILLE], retired: true },
        [ALVA]: { ...COAST.characters[ALVA], retired: true, gone: 'fled' },
      },
    };
    const save = { met: { [ORLA]: met(1), [MIREILLE]: met(2), [ALVA]: met(3), ghost: met(4) } };
    const view = people.viewOf(world, save);
    expect(view.map((p) => p.characterId).sort()).toEqual([ALVA, ORLA].sort());
    expect(view.find((p) => p.characterId === ALVA).gone).toBe(true);
    expect(view.find((p) => p.characterId === ORLA)).not.toHaveProperty('gone');
  });
});

describe('the save’s `met`', () => {
  const base = () =>
    makeSave({ ownerUid: 'u', worldId: 'w', name: 'n', character: { name: 'c' }, location: 'x' });

  it('a new save has none, and is valid', () => {
    const save = base();
    expect(save).not.toHaveProperty('met');
    expect(validateSave(save).valid).toBe(true);
  });

  it('is kept, and valid, in its shape', () => {
    const met = {
      a: { firstAtTurn: 0, lastAtTurn: 4, placeId: 'p', locationId: 'l' },
      b: { firstAtTurn: 2, lastAtTurn: 2, placeId: null, locationId: null },
    };
    const save = makeSave({
      ownerUid: 'u',
      worldId: 'w',
      name: 'n',
      character: { name: 'c' },
      location: 'x',
      met,
    });
    expect(save.met).toEqual(met);
    expect(validateSave(save).valid).toBe(true);
  });

  it.each([
    ['a list', []],
    [
      'a turn that is not whole',
      { a: { firstAtTurn: 1.5, lastAtTurn: 2, placeId: null, locationId: null } },
    ],
    [
      'a last turn before the first',
      { a: { firstAtTurn: 3, lastAtTurn: 2, placeId: null, locationId: null } },
    ],
    [
      'a place that is not an id or null',
      { a: { firstAtTurn: 0, lastAtTurn: 0, placeId: 5, locationId: null } },
    ],
    ['no places at all', { a: { firstAtTurn: 0, lastAtTurn: 0 } }],
    ['an entry that is not an object', { a: 'met' }],
  ])('is refused as %s', (_name, met) => {
    const result = validateSave({ ...base(), met });
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toMatch(/met must be/);
  });
});
