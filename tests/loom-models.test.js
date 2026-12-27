'use strict';

/**
 * Unit tests for functions/loom-models.js (L-102).
 *
 * Pure-function constructors/validators/mutation-application — no
 * Firestore emulator required.
 *
 * Run: cd tests && npx jest loom-models --verbose
 */

const {
  applyMutation,
  applyStateMutations,
  validateWorldState,
  validateCharacter,
  validateSave,
  validateTurn,
  makeWorldState,
  makeCharacter,
  makeSave,
  makeTurn,
  apOf,
  turnStateOf,
  nextTurnState,
} = require('../functions/loom-models');

describe('applyMutation', () => {
  it('add: pushes a value onto an array at path', () => {
    const state = { locations: { tavern: { presentEntities: [] } } };
    applyMutation(state, {
      op: 'add',
      path: 'locations.tavern.presentEntities',
      value: 'npc-doral',
    });
    expect(state.locations.tavern.presentEntities).toEqual(['npc-doral']);
  });

  it('add: is idempotent for an already-present value', () => {
    const state = { locations: { tavern: { presentEntities: ['npc-doral'] } } };
    applyMutation(state, {
      op: 'add',
      path: 'locations.tavern.presentEntities',
      value: 'npc-doral',
    });
    expect(state.locations.tavern.presentEntities).toEqual(['npc-doral']);
  });

  it('add: creates missing intermediate objects and the array itself', () => {
    const state = {};
    applyMutation(state, {
      op: 'add',
      path: 'locations.tavern.presentEntities',
      value: 'npc-doral',
    });
    expect(state.locations.tavern.presentEntities).toEqual(['npc-doral']);
  });

  it('remove: removes a matching value from an array at path', () => {
    const state = { locations: { tavern: { presentEntities: ['npc-doral', 'npc-mara'] } } };
    applyMutation(state, {
      op: 'remove',
      path: 'locations.tavern.presentEntities',
      value: 'npc-doral',
    });
    expect(state.locations.tavern.presentEntities).toEqual(['npc-mara']);
  });

  it('remove: is a no-op when the value is not present', () => {
    const state = { locations: { tavern: { presentEntities: ['npc-mara'] } } };
    applyMutation(state, {
      op: 'remove',
      path: 'locations.tavern.presentEntities',
      value: 'npc-doral',
    });
    expect(state.locations.tavern.presentEntities).toEqual(['npc-mara']);
  });

  it('increment: adds to an existing number', () => {
    const state = { factions: { pirates: { standing: 5 } } };
    applyMutation(state, { op: 'increment', path: 'factions.pirates.standing', value: 3 });
    expect(state.factions.pirates.standing).toBe(8);
  });

  it('increment: defaults missing values to 0 before adding', () => {
    const state = { factions: { pirates: {} } };
    applyMutation(state, { op: 'increment', path: 'factions.pirates.standing', value: -2 });
    expect(state.factions.pirates.standing).toBe(-2);
  });

  it('set-flag: sets an arbitrary value at path, creating intermediates', () => {
    const state = {};
    applyMutation(state, { op: 'set-flag', path: 'globalFlags.metCaptain', value: true });
    expect(state.globalFlags.metCaptain).toBe(true);
  });

  it('throws on an unknown op', () => {
    expect(() => applyMutation({}, { op: 'overwrite', path: 'x', value: 1 })).toThrow(/unknown op/);
  });

  it('throws on a missing path', () => {
    expect(() => applyMutation({}, { op: 'set-flag', value: 1 })).toThrow(/path is required/);
  });
});

describe('applyStateMutations', () => {
  it('applies an ordered list of mutations in place and returns the same object', () => {
    const state = { worldClock: 0, globalFlags: {} };
    const result = applyStateMutations(state, [
      { op: 'increment', path: 'worldClock', value: 1 },
      { op: 'set-flag', path: 'globalFlags.stormPassed', value: true },
    ]);
    expect(result).toBe(state);
    expect(state.worldClock).toBe(1);
    expect(state.globalFlags.stormPassed).toBe(true);
  });

  it('treats a missing/empty mutation list as a no-op', () => {
    const state = { worldClock: 0 };
    applyStateMutations(state, undefined);
    expect(state.worldClock).toBe(0);
  });
});

describe('validateWorldState', () => {
  it('accepts a well-formed world state', () => {
    const result = validateWorldState({
      worldId: 'world-001',
      locations: {},
      factions: {},
      globalFlags: {},
      worldClock: 0,
    });
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('rejects a missing worldId', () => {
    const result = validateWorldState({
      locations: {},
      factions: {},
      globalFlags: {},
      worldClock: 0,
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('worldId must be a non-empty string');
  });

  it('rejects worldClock as a non-number', () => {
    const result = validateWorldState({
      worldId: 'world-001',
      locations: {},
      factions: {},
      globalFlags: {},
      worldClock: '0',
    });
    expect(result.valid).toBe(false);
  });
});

describe('validateCharacter', () => {
  it('accepts a well-formed character', () => {
    const result = validateCharacter({
      name: 'Ishmael',
      condition: 'healthy',
      inventory: [],
      abilities: [],
      goals: [],
    });
    expect(result.valid).toBe(true);
  });

  it('takes items, and refuses a list that is not one (L-772)', () => {
    const having = (items) =>
      validateCharacter({ name: 'Ishmael', condition: 'healthy', items, abilities: [], goals: [] });
    const soft = { name: 'a lamp', kind: 'other', value: 0, weight: 0, description: '' };
    expect(having([{ id: 'i1', soft, qty: 1, where: 'pack' }]).valid).toBe(true);
    expect(having([{ id: 'i1', itemId: 'lamp', qty: 2, where: 'main-hand' }]).valid).toBe(true);
    for (const bad of [
      'a lamp',
      ['a lamp'],
      [{ id: 'i1', qty: 1, where: 'pack' }],
      [{ id: 'i1', itemId: 'lamp', soft, qty: 1, where: 'pack' }],
      [{ id: 'i1', itemId: 'lamp', qty: 0, where: 'pack' }],
      [{ id: 'i1', itemId: 'lamp', qty: 1 }],
      [
        { id: 'i1', itemId: 'lamp', qty: 1, where: 'pack' },
        { id: 'i1', itemId: 'rope', qty: 1, where: 'pack' },
      ],
    ]) {
      expect(having(bad).valid).toBe(false);
    }
  });

  it('rejects a character missing name', () => {
    const result = validateCharacter({
      condition: 'healthy',
      inventory: [],
      abilities: [],
      goals: [],
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('character.name must be a non-empty string');
  });
});

describe('validateSave', () => {
  const validSave = {
    ownerUid: 'uid-001',
    worldId: 'world-001',
    name: 'My Save',
    character: { name: 'Ishmael', condition: 'healthy', inventory: [], abilities: [], goals: [] },
    location: 'tavern',
    privateFlags: {},
    relationships: {},
    recentSummary: '',
  };

  it('accepts a well-formed save', () => {
    expect(validateSave(validSave).valid).toBe(true);
  });

  it('rejects a save missing ownerUid', () => {
    const data = Object.assign({}, validSave);
    delete data.ownerUid;
    const result = validateSave(data);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('ownerUid must be a non-empty string');
  });

  it('surfaces nested character validation errors', () => {
    const data = Object.assign({}, validSave, { character: {} });
    const result = validateSave(data);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('character.name must be a non-empty string');
  });
});

describe('validateTurn', () => {
  const validTurn = {
    index: 0,
    actionText: 'look around',
    proposedAction: { verb: 'look', targets: [], params: {} },
    resolution: { outcome: 'success', mutations: [], constraints: [] },
    narration: 'You see a dimly lit tavern.',
    entityRefs: [],
  };

  it('accepts a well-formed turn', () => {
    expect(validateTurn(validTurn).valid).toBe(true);
  });

  it('rejects a negative index', () => {
    const result = validateTurn(Object.assign({}, validTurn, { index: -1 }));
    expect(result.valid).toBe(false);
  });

  it('rejects a malformed proposedAction', () => {
    const result = validateTurn(Object.assign({}, validTurn, { proposedAction: { verb: 'look' } }));
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('proposedAction.targets must be an array');
  });

  it('rejects a malformed resolution', () => {
    const result = validateTurn(
      Object.assign({}, validTurn, { resolution: { outcome: 'success' } })
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('resolution.mutations must be an array');
  });
});

describe('makeWorldState', () => {
  it('fills in §8 defaults for omitted fields', () => {
    const worldState = makeWorldState({ worldId: 'world-001' });
    expect(worldState).toEqual({
      worldId: 'world-001',
      updatedAt: undefined,
      locations: {},
      factions: {},
      globalFlags: {},
      worldClock: 0,
    });
  });

  it('throws when worldId is missing', () => {
    expect(() => makeWorldState({})).toThrow(/invalid world state/);
  });
});

describe('makeCharacter', () => {
  it('fills in §8 defaults for omitted fields', () => {
    expect(makeCharacter({ name: 'Ishmael' })).toEqual({
      name: 'Ishmael',
      condition: 'healthy',
      items: [],
      abilities: [],
      goals: [],
      speed: 20,
    });
  });
});

describe('makeSave', () => {
  it('builds a valid save with default character/flags/relationships', () => {
    const save = makeSave({
      ownerUid: 'uid-001',
      worldId: 'world-001',
      name: 'My Save',
      character: { name: 'Ishmael' },
    });
    expect(save.ownerUid).toBe('uid-001');
    expect(save.character).toEqual({
      name: 'Ishmael',
      condition: 'healthy',
      items: [],
      abilities: [],
      goals: [],
      speed: 20,
    });
    expect(save.privateFlags).toEqual({});
    expect(save.relationships).toEqual({});
    expect(save.recentSummary).toBe('');
    expect(save.turn).toEqual({ n: 1, ap: 20, kept: 0, plan: null });
  });

  it('throws when the character is missing a name', () => {
    expect(() =>
      makeSave({ ownerUid: 'uid-001', worldId: 'world-001', name: 'My Save', character: {} })
    ).toThrow(/invalid save/);
  });

  it('throws when ownerUid is missing', () => {
    expect(() =>
      makeSave({ worldId: 'world-001', name: 'My Save', character: { name: 'Ishmael' } })
    ).toThrow(/invalid save/);
  });
});

describe('makeTurn', () => {
  it('builds a valid turn with default nested shapes', () => {
    const turn = makeTurn({ index: 0, actionText: 'look around' });
    expect(turn.proposedAction).toEqual({ verb: '', targets: [], params: {} });
    expect(turn.resolution).toEqual({ outcome: '', mutations: [], constraints: [] });
    expect(turn.entityRefs).toEqual([]);
  });

  it('throws when actionText is missing', () => {
    expect(() => makeTurn({ index: 0 })).toThrow(/invalid turn/);
  });

  it('throws when index is missing', () => {
    expect(() => makeTurn({ actionText: 'look around' })).toThrow(/invalid turn/);
  });
});

describe('the turn (L-611), on action points (L-832)', () => {
  const save = (fields = {}) =>
    makeSave({ ownerUid: 'u', worldId: 'w', name: 'n', character: { name: 'Tam' }, ...fields });

  it("a fresh turn has the character's pool, nothing kept", () => {
    expect(save({ character: { name: 'Wren', speed: 30 } }).turn).toEqual({
      n: 1,
      ap: 30,
      kept: 0,
      plan: null,
    });
  });

  it.each([
    ['n 0', { n: 0, ap: 1, kept: 0, plan: null }, /turn\.n/],
    ['n not whole', { n: 1.5, ap: 1, kept: 0, plan: null }, /turn\.n/],
    ['AP below 0', { n: 1, ap: -1, kept: 0, plan: null }, /turn\.ap/],
    ['AP not whole', { n: 1, ap: 2.5, kept: 0, plan: null }, /turn\.ap/],
    ['kept not a number', { n: 1, ap: 1, kept: 'some', plan: null }, /turn\.kept/],
    ['the plan a list', { n: 1, ap: 1, kept: 0, plan: [] }, /plan/],
    ['no plan field', { n: 1, ap: 1, kept: 0 }, /plan/],
    [
      'a long action without its need',
      { n: 1, ap: 1, kept: 0, plan: null, long: { key: 'x', put: 3 } },
      /turn\.long/,
    ],
    [
      'the turn from before AP',
      { n: 1, movementLeft: 1, actionUsed: false, plan: null },
      /turn\.ap/,
    ],
  ])('refuses a turn with %s', (_label, turn, message) => {
    expect(() => save({ turn })).toThrow(message);
  });

  it.each([[0], [-3], [2.5], [1001], ['fast']])('refuses a pool of %p', (speed) => {
    expect(() => save({ character: { name: 'Tam', speed } })).toThrow(/character\.speed/);
  });

  it('an older save, with no turn or pool, is valid and reads as a fresh turn', () => {
    const older = save();
    delete older.turn;
    delete older.character.speed;
    expect(validateSave(older)).toEqual({ valid: true, errors: [] });
    expect(apOf(older)).toBe(20);
    expect(turnStateOf(older)).toEqual({ n: 1, ap: 20, kept: 0, plan: null });
  });

  it('a turn from before AP reads as one on AP: its movement left is its AP (MG1)', () => {
    const plan = { layer: 'battleMap', to: { x: 2, y: 3 }, path: [] };
    const older = { character: { name: 'Wren', speed: 30 } };
    older.turn = { n: 3, ap: 12, kept: 0, plan };
    expect(turnStateOf(older)).toEqual({ n: 3, ap: 12, kept: 0, plan });
    // Its next turn has the full pool.
    expect(nextTurnState(older)).toEqual({ n: 4, ap: 30, kept: 0, plan });
  });

  it('a sheet’s pool is its AP; a sheet from before AP has it as speed', () => {
    expect(apOf({ character: { name: 'Tam', sheet: { ap: 24 } } })).toBe(24);
    expect(apOf({ character: { name: 'Tam', sheet: { speed: 22 } } })).toBe(22);
    expect(apOf({ character: { name: 'Tam', sheet: {} } })).toBe(20);
  });

  it('the next turn refills the pool and keeps the plan and any long action', () => {
    const plan = { layer: 'battleMap', to: { x: 2, y: 3 }, path: [] };
    const long = { key: 'pick door:cellar', name: 'picking the lock', put: 12, need: 30 };
    const now = save({
      character: { name: 'Wren', speed: 30 },
      turn: { n: 4, ap: 0, kept: 0, plan, moved: 6, long },
    });
    expect(nextTurnState(now)).toEqual({ n: 5, ap: 30, kept: 0, plan, long });
  });
});

describe("a save's doors (L-624)", () => {
  const save = (doors) =>
    makeSave({ ownerUid: 'u', worldId: 'w', name: 'n', character: { name: 'Tam' }, doors });

  it('records each map’s doors by state', () => {
    expect(save({ bm_tavern: { cellar: 'open', vault: 'locked' } }).doors).toEqual({
      bm_tavern: { cellar: 'open', vault: 'locked' },
    });
  });

  it.each([
    ['a list', []],
    ['a state that is no state', { bm_tavern: { cellar: 'ajar' } }],
    ['doors not by map', { cellar: 'open' }],
  ])('refuses %s', (_label, doors) => {
    expect(() => save(doors)).toThrow(/doors must be/);
  });
});
