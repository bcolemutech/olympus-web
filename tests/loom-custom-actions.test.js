'use strict';

/**
 * Custom actions' rules (planning/click-actions.md §4.4; L-743 / #942): the
 * shape of an action, its checks, merging a patch over a list, and what the
 * page is sent. Pure; no emulator.
 *
 * Run: cd tests && npx jest loom-custom-actions.test --verbose
 */

const custom = require('../functions/loom-canon/custom-actions');

const ok = { id: 'pull-lever', label: 'Pull the lever', rule: 'The gate rises.' };

describe('an action', () => {
  test('is kept as given, with the defaults left out', () => {
    expect(custom.normalise([ok])).toEqual({ actions: [ok] });
    const full = {
      id: 'bribe',
      label: '  Bribe the guard ',
      category: 'talk',
      rule: ' He pockets it. ',
      requires: { item: ' silver coin ' },
      ap: 0,
    };
    expect(custom.normalise([full]).actions).toEqual([
      {
        id: 'bribe',
        label: 'Bribe the guard',
        category: 'talk',
        rule: 'He pockets it.',
        requires: { item: 'silver coin' },
        ap: 0,
      },
    ]);
    // The default category isn't stored.
    expect(custom.normalise([{ ...ok, category: 'interact' }]).actions).toEqual([ok]);
  });

  test('a door it requires is { map, id, state }', () => {
    const door = { map: 'bm_keep', id: 'gate', state: 'open' };
    expect(custom.normalise([{ ...ok, requires: { door } }]).actions[0].requires).toEqual({ door });
    for (const bad of [
      { door: { map: 'bm_keep', id: 'gate', state: 'ajar' } },
      { door: { id: 'gate', state: 'open' } },
      { item: 'a key', door },
      { item: '' },
      {},
      'a key',
    ]) {
      expect(custom.normalise([{ ...ok, requires: bad }]).problems).toBeTruthy();
    }
  });

  test('is refused with each fault named', () => {
    const faults = (a) => (custom.normalise([a]).problems || []).join(' ');
    expect(faults({ ...ok, id: 'Pull It' })).toMatch(/id must be lowercase/);
    expect(faults({ ...ok, label: '' })).toMatch(/label must be 1 to 40/);
    expect(faults({ ...ok, label: 'x'.repeat(41) })).toMatch(/label must be 1 to 40/);
    expect(faults({ ...ok, rule: '  ' })).toMatch(/rule must be 1 to 600/);
    expect(faults({ ...ok, category: 'fight' })).toMatch(/fighting is the combat module/);
    expect(faults({ ...ok, category: 'wander' })).toMatch(/category must be one of/);
    expect(faults({ ...ok, ap: 1.5 })).toMatch(/ap must be a whole number/);
    expect(faults({ ...ok, ap: -1 })).toMatch(/ap must be a whole number/);
    expect(faults({ ...ok, loot: 1 })).toMatch(/"loot" is not a field/);
    expect(faults('pull')).toMatch(/must be \{ id, label, rule \}/);
    // Every fault of one action at once.
    expect(custom.normalise([{ id: 'X', label: '', rule: '' }]).problems).toHaveLength(3);
  });

  test('a list has unique ids and at most twelve', () => {
    expect(custom.normalise([ok, ok]).problems).toEqual([
      'actions[1]: the id "pull-lever" is used twice.',
    ]);
    const thirteen = Array.from({ length: 13 }, (_, i) => ({ ...ok, id: `a${i}` }));
    expect(custom.normalise(thirteen).problems).toEqual(['A thing carries at most 12 actions.']);
    expect(custom.normalise('no').problems).toEqual(['actions must be a list.']);
  });
});

describe('a patch', () => {
  const second = { id: 'kick-door', label: 'Kick the door', rule: 'It splinters.' };

  test('adds, replaces whole by id, and removes', () => {
    const added = custom.merge([ok], { set: [second] });
    expect(added).toMatchObject({ added: ['kick-door'], changed: [], removed: [] });
    expect(added.actions).toEqual([ok, second]);
    const changed = custom.merge(added.actions, { set: [{ ...ok, label: 'Heave the lever' }] });
    expect(changed).toMatchObject({ added: [], changed: ['pull-lever'] });
    expect(changed.actions.map((a) => a.label)).toEqual(['Heave the lever', 'Kick the door']);
    const removed = custom.merge(changed.actions, { remove: ['pull-lever'] });
    expect(removed).toMatchObject({ removed: ['pull-lever'], actions: [second] });
    expect(custom.merge([ok], { remove: ['pull-lever'] }).actions).toEqual([]);
  });

  test('refuses what isn’t there to remove, a bad action, and more than twelve in all', () => {
    expect(custom.merge([ok], { remove: ['nothing'] }).problems).toEqual([
      'There is no action "nothing" to remove.',
    ]);
    expect(custom.merge([], { set: [{ ...ok, rule: '' }] }).problems).toBeTruthy();
    const eleven = Array.from({ length: 11 }, (_, i) => ({ ...ok, id: `a${i}` }));
    expect(custom.merge(eleven, { set: [second, { ...second, id: 'other' }] }).problems).toEqual([
      'A thing carries at most 12 actions.',
    ]);
  });
});

describe('what a thing carries', () => {
  test('only valid actions, found by id', () => {
    const thing = { actions: [ok, { id: 'BAD' }, null, { id: 'half', label: 'Half' }] };
    expect(custom.actionsOf(thing)).toEqual([ok]);
    expect(custom.find(thing, 'pull-lever')).toEqual(ok);
    expect(custom.find(thing, 'half')).toBeNull();
    expect(custom.actionsOf(null)).toEqual([]);
    expect(custom.actionsOf({ actions: 'nope' })).toEqual([]);
  });

  test('the page is sent its id, label and category, never its rule or requirement', () => {
    expect(custom.forPlayer({ ...ok, requires: { item: 'key' }, ap: 3, category: 'talk' })).toEqual(
      { id: 'pull-lever', label: 'Pull the lever', category: 'talk' }
    );
    expect(custom.forPlayer(ok).category).toBe('interact');
    expect(custom.requirementOf({ requires: { item: 'key' } })).toEqual({ item: 'key' });
    expect(custom.requirementOf(ok)).toBeNull();
  });
});
