'use strict';

/**
 * The click actions' registry (planning/click-actions.md §4.1, §4.2, CK1;
 * L-741 / #940): public/apps/loom/js/actions.js, loaded as the browser loads
 * it but through module.exports. Each action's `available` (hidden, offered,
 * or greyed out with its reason) and `build` (the structured action it
 * sends), on battle, town, region and world maps; the menu's order, a turn
 * under way, a double-click's first action, and grouping a long menu. Pure;
 * no emulator.
 *
 * Run: cd tests && npx jest loom-actions --verbose
 */

const actions = require('../public/apps/loom/js/actions.js');

// The entries a thing's menu offers, as the menu shows them.
const menu = (ctx, thing) =>
  actions.entries(ctx, thing).map((e) => ({
    id: e.id,
    label: e.label,
    note: e.note,
    disabled: e.disabled,
  }));
const labels = (ctx, thing) => actions.entries(ctx, thing).map((e) => e.label);
const entry = (ctx, thing, id) => actions.entries(ctx, thing).find((e) => e.id === id);
const built = (ctx, thing, id) => entry(ctx, thing, id).build();

// ── Battle maps ───────────────────────────────────────────────────────

const PRICES = {
  actions: { lock: 6, object: 10, search: 10, dodge: 10, withdraw: 10, standUp: 5 },
  door: 2,
};
const TURN = { ap: 20, pool: 20, apOff: false, prices: PRICES };
const battle = (extra = {}) => ({ level: 'battle', busy: false, turn: TURN, ...extra });

const HERE = { x: 2, y: 2 };
const PREVIEW = {
  walked: [
    { x: 12.5, y: 12.5 },
    { x: 22.5, y: 12.5 },
  ],
  short: false,
  turns: 1,
  cost: 2,
  feet: 10,
  doors: [],
};
const square = (cell, extra = {}) => ({
  kind: 'square',
  cell,
  here: HERE,
  about: {
    title: `Square (${cell.x}, ${cell.y})`,
    go: 'Move here',
    coords: `(${cell.x}, ${cell.y})`,
  },
  preview: PREVIEW,
  seen: true,
  mapId: 'bm',
  feature: null,
  ...extra,
});
const SWORD = { id: 'sword', name: 'Sword', ap: 10, attack: '+5 · 1d8', reach: 1 };
const BOW = { id: 'bow', name: 'Bow', ap: 10, attack: '+4 · 1d6', range: { normal: 16, long: 64 } };
const COMBAT = { attacks: [SWORD, BOW] };
const person = (extra = {}, bands = {}) => ({
  kind: 'person',
  cell: { x: 3, y: 2 },
  here: HERE,
  about: { title: 'Grub', go: 'Go to Grub' },
  preview: { beside: { name: 'Grub' } },
  seen: true,
  mapId: 'bm',
  person: { id: 'grub', name: 'Grub', side: 'foe', ...extra },
  bands,
});

describe('battle: Move', () => {
  test('a square: Move here at its cost, building the move and the walk', () => {
    const ctx = battle();
    expect(menu(ctx, square({ x: 4, y: 2 }))[0]).toEqual({
      id: 'battle.move',
      label: 'Move here',
      note: '2 AP · this turn',
      disabled: false,
    });
    expect(built(ctx, square({ x: 4, y: 2 }), 'battle.move')).toEqual({
      verb: 'move',
      cell: { x: 4, y: 2 },
      said: 'move to (4, 2)',
      mapId: 'bm',
      points: PREVIEW.walked,
    });
  });

  test('greyed out with the reason: unseen, no way, beside someone', () => {
    const ctx = battle();
    expect(
      entry(ctx, square({ x: 9, y: 9 }, { preview: { unseen: true } }), 'battle.move').note
    ).toBe("You haven't seen that.");
    expect(
      entry(ctx, square({ x: 9, y: 9 }, { preview: { none: true } }), 'battle.move')
    ).toMatchObject({
      disabled: true,
      note: "There's no way there from here.",
    });
    expect(entry(ctx, person(), 'battle.move')).toMatchObject({
      label: 'Go to Grub',
      disabled: true,
      note: "You're beside Grub.",
    });
  });

  test('to someone, a feature or an exit: said as its label', () => {
    const ctx = battle();
    const thing = square({ x: 4, y: 2 }, { about: { title: 'The altar', go: 'Go to the altar' } });
    expect(built(ctx, thing, 'battle.move').said).toBe('go to the altar');
  });

  test('a walk beyond this turn says when it gets there, and the doors it opens', () => {
    const ctx = battle();
    const long = { ...PREVIEW, short: true, turns: 3, doors: ['the oak door', 'the gate'] };
    expect(entry(ctx, square({ x: 4, y: 2 }, { preview: long }), 'battle.move').note).toBe(
      '2 AP · 3 turns · opens the oak door and the gate'
    );
    // With AP off (L-838), in feet.
    const off = battle({ turn: { apOff: true } });
    expect(entry(off, square({ x: 4, y: 2 }), 'battle.move').note).toBe('10 ft · this turn');
  });
});

describe('battle: doors', () => {
  const door = (state, beside = true, extra = {}) => ({
    kind: 'door',
    door: { id: 'd1', name: 'the oak door', state, ...extra },
    beside,
  });

  test('Open, Close or Try, at the door’s cost, building the door action', () => {
    const ctx = battle();
    expect(menu(ctx, door('closed'))[0]).toEqual({
      id: 'battle.door',
      label: 'Open the oak door',
      note: '2 AP',
      disabled: false,
    });
    expect(labels(ctx, door('open'))[0]).toBe('Close the oak door');
    expect(menu(ctx, door('locked'))[0]).toMatchObject({
      label: 'Try the oak door (locked)',
      note: '6 AP',
    });
    expect(built(ctx, door('closed'), 'battle.door')).toEqual({
      verb: 'door',
      door: 'd1',
      open: true,
      said: 'open the oak door',
    });
    expect(built(ctx, door('open'), 'battle.door')).toMatchObject({
      open: false,
      said: 'close the oak door',
    });
  });

  test('its own price, if it has one; free with AP off', () => {
    const own = battle({ turn: { ...TURN, prices: { ...PRICES, doors: { d1: 4 } } } });
    expect(entry(own, door('closed'), 'battle.door').note).toBe('4 AP');
    const off = battle({ turn: { apOff: true } });
    expect(entry(off, door('closed'), 'battle.door').note).toBe('free');
  });

  test('from afar: greyed out, out of reach; too few AP: greyed out, not out of reach', () => {
    const far = entry(battle(), door('closed', false), 'battle.door');
    expect(far).toMatchObject({
      disabled: true,
      note: 'Walk beside it to open or close it.',
      outOfReach: true,
    });
    const poor = entry(battle({ turn: { ...TURN, ap: 1 } }), door('closed'), 'battle.door');
    expect(poor).toMatchObject({
      disabled: true,
      note: 'Costs 2 AP; you have 1.',
      outOfReach: false,
    });
  });

  test('then Look at it, free (L-742)', () => {
    expect(labels(battle(), door('closed'))).toEqual(['Open the oak door', 'Look at the oak door']);
    expect(built(battle(), door('closed'), 'battle.look')).toEqual({
      verb: 'look',
      target: { door: 'd1' },
      said: 'look at the oak door',
    });
  });
});

describe('battle: objects', () => {
  const chest = (beside = true, actionList) => ({
    kind: 'object',
    object: {
      id: 'chest',
      name: 'the chest',
      actions: actionList || [{ id: 'unlock', name: 'Unlock', cost: 10 }],
    },
    beside,
  });

  test('each of its actions at its cost, then Look at it', () => {
    expect(menu(battle(), chest())).toEqual([
      { id: 'battle.object', label: 'Unlock', note: '10 AP', disabled: false },
      { id: 'battle.look', label: 'Look at the chest', note: 'Free', disabled: false },
    ]);
    expect(built(battle(), chest(), 'battle.object')).toEqual({
      verb: 'object',
      object: 'chest',
      action: 'unlock',
      said: 'unlock the chest',
    });
    expect(built(battle(), chest(), 'battle.look')).toMatchObject({ target: { object: 'chest' } });
  });

  test('a long action is put in over turns; out of reach, it says to walk beside it', () => {
    const pick = [{ id: 'unlock', name: 'Pick the lock', long: 30 }];
    expect(
      entry(battle({ turn: { ...TURN, ap: 1 } }), chest(true, pick), 'battle.object')
    ).toMatchObject({
      note: '30 AP of work, over turns',
      disabled: false,
    });
    expect(entry(battle(), chest(false), 'battle.object')).toMatchObject({
      note: 'Walk beside it to unlock.',
      disabled: true,
      outOfReach: true,
    });
  });

  test('with AP off: your action, once a turn', () => {
    const fresh = battle({ turn: { apOff: true, acted: false } });
    expect(entry(fresh, chest(), 'battle.object').note).toBe('your action');
    const done = battle({ turn: { apOff: true, acted: true } });
    expect(entry(done, chest(), 'battle.object')).toMatchObject({
      disabled: true,
      note: "You've acted this turn.",
    });
  });
});

describe('battle: features, people and attacks', () => {
  const altar = (at) => ({ id: 'altar', name: 'the altar', x: at.x, y: at.y });

  test('a feature beside you: Move, Use at its cost, What’s here?', () => {
    const thing = square({ x: 3, y: 3 }, { feature: altar({ x: 3, y: 3 }) });
    expect(labels(battle(), thing)).toEqual(['Move here', 'Use the altar', "What's here?"]);
    expect(entry(battle(), thing, 'battle.use').note).toBe('10 AP');
    expect(built(battle(), thing, 'battle.use')).toEqual({
      verb: 'tactic',
      tactic: 'use',
      extra: { feature: 'altar' },
      said: 'use the altar',
    });
    const far = square({ x: 8, y: 8 }, { feature: altar({ x: 8, y: 8 }) });
    expect(entry(battle(), far, 'battle.use')).toMatchObject({
      disabled: true,
      note: 'Walk beside it to use it.',
      outOfReach: true,
    });
  });

  test('a plain square: Move and What’s here?; unseen, nothing to tell', () => {
    expect(labels(battle(), square({ x: 4, y: 2 }))).toEqual(['Move here', "What's here?"]);
    const unseen = square({ x: 9, y: 9 }, { seen: false, preview: { unseen: true } });
    expect(entry(battle(), unseen, 'battle.look')).toMatchObject({
      disabled: true,
      note: "You haven't seen that spot.",
    });
    expect(built(battle(), square({ x: 4, y: 2 }), 'battle.look')).toEqual({
      verb: 'look',
      target: { cell: { x: 4, y: 2 } },
      said: "what's here at (4, 2)",
    });
  });

  test('someone wary: Talk; a foe: an attack with each weapon, with its reach and cover', () => {
    const wary = person({ side: 'wary' });
    expect(labels(battle(), wary)).toEqual(['Go to Grub', 'Talk to Grub', 'Look at Grub']);
    expect(built(battle(), wary, 'battle.talk')).toEqual({
      verb: 'talk',
      target: 'grub',
      said: 'talk to Grub',
    });
    // Look at someone (L-742): at them, not their square.
    expect(built(battle(), wary, 'battle.look')).toEqual({
      verb: 'look',
      target: { person: 'grub' },
      said: 'look at Grub',
    });
    const ctx = battle({ combat: COMBAT });
    const foe = person({ cover: 'half' }, { sword: 'reach', bow: null });
    expect(menu(ctx, foe).slice(1, 3)).toEqual([
      {
        id: 'battle.attack',
        label: 'Attack with sword',
        note: '10 AP · in reach · half cover · +5 · 1d8',
        disabled: false,
      },
      {
        id: 'battle.attack',
        label: 'Attack with bow',
        note: 'Out of range (320 ft).',
        disabled: true,
      },
    ]);
    expect(actions.entries(ctx, foe)[1].build()).toEqual({
      verb: 'attack',
      target: 'grub',
      attack: 'sword',
      said: 'attack Grub with sword',
    });
  });

  test('no attacks at someone down, on your side, or outside a fight', () => {
    const ctx = battle({ combat: COMBAT });
    expect(labels(ctx, person({ down: true }))).not.toContain('Attack with sword');
    expect(labels(ctx, person({ side: 'party' }))).not.toContain('Attack with sword');
    expect(labels(battle(), person())).not.toContain('Attack with sword');
  });

  test('subduing: a lethal attack says so', () => {
    const ctx = battle({ combat: { attacks: [{ ...SWORD, lethal: true }] }, subdue: true });
    expect(entry(ctx, person({}, { sword: 'reach' }), 'battle.attack').note).toMatch(/to subdue$/);
  });

  test('a bow says what is left to shoot; with none it can’t be used or readied (L-777)', () => {
    const withArrows = (left) =>
      battle({
        fight: { round: 1 },
        combat: { attacks: [{ ...BOW, uses: { name: 'Arrow', left } }] },
      });
    const foe = person({}, { bow: 'normal' });
    const some = entry(withArrows(3), foe, 'battle.attack');
    expect(some.disabled).toBe(false);
    expect(some.note).toMatch(/ · Arrow: 3 left$/);
    expect(entry(withArrows(0), foe, 'battle.attack')).toMatchObject({
      disabled: true,
      note: 'Arrow: none left.',
    });
    // Out of range comes first: that is what to mend.
    expect(entry(withArrows(0), person({}, { bow: null }), 'battle.attack').note).toMatch(
      /^Out of range/
    );
    const self = { kind: 'self', cell: HERE, here: HERE, seen: true };
    const ready = (left) => entry(withArrows(left), self, 'battle.ready');
    expect(ready(1).disabled).toBe(false);
    expect(ready(0)).toMatchObject({ disabled: true, note: 'Arrow: none left.' });
  });
});

describe('battle: your own square', () => {
  const self = { kind: 'self', cell: HERE, here: HERE, seen: true };

  test('out of a fight: Search, What’s here?; lying down, Stand up first', () => {
    expect(labels(battle(), self)).toEqual(['Search', "What's here?"]);
    expect(entry(battle(), self, 'battle.search').note).toBe('10 AP · for what is hidden in sight');
    expect(built(battle(), self, 'battle.search')).toEqual({
      verb: 'tactic',
      tactic: 'search',
      extra: null,
      said: 'search the area',
    });
    expect(labels(battle({ lying: true }), self)).toEqual(['Stand up', 'Search', "What's here?"]);
    expect(built(battle({ lying: true }), self, 'battle.standUp')).toMatchObject({
      tactic: 'stand',
    });
  });

  test('in a fight: Dodge, Withdraw and Ready each attack', () => {
    const ctx = battle({ fight: { round: 1 }, combat: COMBAT });
    expect(labels(ctx, self)).toEqual([
      'Search',
      'Dodge',
      'Withdraw',
      'Ready sword',
      'Ready bow',
      "What's here?",
    ]);
    const bow = actions.entries(ctx, self).find((e) => e.label === 'Ready bow');
    expect(bow.note).toBe('10 AP · set aside: strikes the first foe to come into its range');
    expect(bow.build()).toEqual({
      verb: 'tactic',
      tactic: 'ready',
      extra: { attack: 'bow' },
      said: 'ready bow',
    });
    expect(built(ctx, self, 'battle.withdraw')).toMatchObject({ tactic: 'withdraw' });
    expect(built(ctx, self, 'battle.dodge')).toMatchObject({ tactic: 'dodge' });
  });

  test('a cost that can’t be paid greys it out', () => {
    const ctx = battle({ turn: { ...TURN, ap: 4 } });
    expect(entry(ctx, self, 'battle.search')).toMatchObject({
      disabled: true,
      note: 'Costs 10 AP; you have 4.',
    });
  });
});

describe('a turn under way', () => {
  test('greys out every action that sends a turn, with the reason', () => {
    const ctx = battle({ busy: true });
    expect(menu(ctx, square({ x: 4, y: 2 }))).toEqual([
      { id: 'battle.move', label: 'Move here', note: 'A turn is under way.', disabled: true },
      { id: 'battle.look', label: "What's here?", note: 'A turn is under way.', disabled: true },
    ]);
  });

  test('Look on a town or the world map too, since the GM describes it (L-742)', () => {
    const ctx = { level: 'town', busy: true };
    const thing = {
      kind: 'place',
      place: { id: 'inn', name: 'The inn', open: true },
      walking: false,
      here: false,
      next: true,
    };
    expect(menu(ctx, thing)).toEqual([
      { id: 'town.move', label: 'Move', note: 'A turn is under way.', disabled: true },
      {
        id: 'town.look',
        label: 'Look at The inn',
        note: 'A turn is under way.',
        disabled: true,
      },
    ]);
  });
});

// ── Towns ─────────────────────────────────────────────────────────────

describe('towns', () => {
  const town = { level: 'town', busy: false };
  const WALK = {
    path: {
      points: [
        { x: 0, y: 0 },
        { x: 300, y: 0 },
      ],
    },
    walked: [{ x: 0, y: 0 }],
    metres: 320,
    thisTurn: true,
    turns: 1,
  };
  const place = (extra = {}, facts = {}) => ({
    kind: 'place',
    place: { id: 'inn', name: 'The inn', open: true, ...extra },
    walking: false,
    atDoor: false,
    here: false,
    next: true,
    walk: null,
    exits: [],
    away: true,
    ...facts,
  });

  test('a place a way leads to: Move, travelling there, and Look at it', () => {
    expect(labels(town, place())).toEqual(['Move', 'Look at The inn']);
    expect(built(town, place(), 'town.move')).toEqual({
      verb: 'travel',
      to: 'inn',
      said: 'The inn',
    });
    // Look (L-742): the GM describes it; the place is selected too.
    expect(built(town, place(), 'town.look')).toEqual({
      verb: 'look',
      target: { place: 'inn' },
      view: { verb: 'view', place: 'inn' },
      said: 'look at The inn',
    });
    expect(entry(town, place(), 'town.look').note).toBe('Free');
  });

  test('Enter (L-742): offered only where the server says it can be done now', () => {
    expect(labels(town, place({ enter: true }, { here: true }))).toEqual([
      'Enter The inn',
      'Look at The inn',
    ]);
    expect(built(town, place({ enter: true }, { here: true }), 'town.enter')).toEqual({
      verb: 'enter',
      place: 'inn',
      said: 'go into The inn',
    });
    expect(actions.primary(town, place({ enter: true }, { here: true })).entry.id).toBe(
      'town.enter'
    );
    // Far off, or with nothing to go into: hidden (C9).
    expect(labels(town, place())).not.toContain('Enter The inn');
  });

  test('Move greyed out: here, not next, closed, gone', () => {
    const note = (thing) => entry(town, thing, 'town.move').note;
    expect(note(place({}, { here: true }))).toBe('You are here.');
    expect(note(place({}, { next: false }))).toBe("There's no open way there from here.");
    expect(note(place({ open: false }))).toBe('Not built yet. The way is closed.');
    expect(note(place({ retired: true }))).toBe("That place can't be reached anymore.");
  });

  test('on a town with ground: walking there, this turn or over turns; at the door, Enter', () => {
    const walking = place({}, { walking: true, walk: WALK });
    expect(menu(town, walking)[0]).toEqual({
      id: 'town.move',
      label: 'Move',
      note: '320 m · this turn',
      disabled: false,
    });
    expect(built(town, walking, 'town.move')).toEqual({
      verb: 'walk',
      target: { target: 'inn' },
      there: false,
      said: 'walk to The inn',
      points: WALK.path.points,
    });
    const far = place({}, { walking: true, walk: { ...WALK, thisTurn: false, turns: 3 } });
    expect(built(town, far, 'town.move')).toMatchObject({ there: true });
    expect(entry(town, far, 'town.move').note).toBe('320 m · 3 turns');
    const door = place({ enter: true }, { walking: true, atDoor: true, walk: WALK });
    expect(labels(town, door)).toEqual(['Enter The inn', 'Look at The inn']);
    expect(built(town, door, 'town.enter')).toEqual({
      verb: 'enter',
      place: 'inn',
      said: 'go into The inn',
    });
    // At the door of a place with nothing to go into: walking there, as before.
    const bare = place({}, { walking: true, atDoor: true, walk: WALK });
    expect(labels(town, bare)).toEqual(['Move', 'Look at The inn']);
  });

  test('a spot in the street: Move, walking to it; where no one can stand, why not', () => {
    const street = { kind: 'street', point: { x: 120, y: 340 }, walk: WALK };
    expect(labels(town, street)).toEqual(['Move', 'Look']);
    // Look at the street there (L-742).
    expect(built(town, street, 'town.look')).toEqual({
      verb: 'look',
      target: { point: { x: 120, y: 340 }, street: true },
      said: 'look at the street there',
    });
    expect(built(town, street, 'town.move')).toMatchObject({
      verb: 'walk',
      target: { point: { x: 120, y: 340 } },
      said: 'walk to a spot in the street',
    });
    expect(entry(town, { ...street, walk: { blocked: true } }, 'town.move').note).toBe(
      "You can't stand there."
    );
  });

  test('a way out: Set out along each route, walking there first; a closed one greyed out', () => {
    const exits = [
      {
        id: 'r1',
        name: 'Hatham',
        via: 'the north road',
        open: true,
        travel: { label: 'about 6 hours' },
      },
      { id: 'r2', name: 'Carrow', open: false },
    ];
    const gate = place({ entranceFor: ['the north road'] }, { exits });
    expect(menu(town, gate)).toEqual([
      { id: 'town.move', label: 'Move', note: undefined, disabled: false },
      {
        id: 'town.setOut',
        label: 'Set out for Hatham by the north road',
        note: 'Walking to The inn first · about 6 hours',
        disabled: false,
      },
      {
        id: 'town.setOut',
        label: 'Set out for Carrow',
        note: 'The way is closed.',
        disabled: true,
      },
      { id: 'town.look', label: 'Look at The inn', note: 'Free', disabled: false },
    ]);
    expect(actions.entries(town, gate)[1].build()).toEqual({
      verb: 'travel',
      to: 'r1',
      said: 'Hatham',
    });
    // By sea where passage is sold (L-786), its price with its time.
    const sea = { ...exits[0], via: 'sea', travel: { label: 'about 5 hours', passage: '30 silver' } };
    expect(menu(town, place({ entranceFor: ['sea'] }, { exits: [sea] }))[1].note).toBe(
      'Walking to The inn first · about 5 hours · passage 30 silver'
    );
  });
});

// ── Region and world maps ─────────────────────────────────────────────

describe('region and world maps', () => {
  const world = { level: 'world', busy: false };
  const place = (extra = {}, facts = {}) => ({
    kind: 'place',
    place: { id: 'ashby', name: 'Ashby', open: true, ...extra },
    here: 'home',
    via: 'road',
    trip: 'about 6 hours by road',
    cross: null,
    offRoad: false,
    ...facts,
  });

  test('a neighbour: Travel there with the trip’s time, then Look', () => {
    expect(labels(world, place())).toEqual([
      'Travel to Ashby · about 6 hours by road',
      'Look at Ashby',
    ]);
    expect(built(world, place(), 'world.travel')).toEqual({
      verb: 'travel',
      to: 'ashby',
      said: 'Ashby',
    });
    // Look (L-742): the GM describes it; it is brought into view too.
    expect(built(world, place(), 'world.look')).toEqual({
      verb: 'look',
      target: { place: 'ashby' },
      view: { verb: 'view', place: 'ashby' },
      said: 'look at Ashby',
    });
  });

  test('Enter (L-742): the place you stand at, when the server says it can be', () => {
    const at = place({ id: 'home', name: 'The barrow', enter: true });
    expect(labels(world, at)).toEqual(['Enter The barrow', 'Move', 'Look at The barrow']);
    expect(built(world, at, 'world.enter')).toEqual({
      verb: 'enter',
      place: 'home',
      said: 'go into The barrow',
    });
    // A double-click goes in.
    expect(actions.primary(world, at).entry.id).toBe('world.enter');
    expect(labels(world, place({ id: 'home' }))).not.toContain('Enter Ashby');
  });

  test('Move greyed out: here, closed, not a neighbour; a turn under way says Move', () => {
    const note = (thing, ctx = world) => entry(ctx, thing, 'world.travel');
    expect(note(place({ id: 'home' }))).toMatchObject({ label: 'Move', note: 'You are here.' });
    expect(note(place({ open: false })).note).toBe('Not built yet. The way is closed.');
    expect(note(place({}, { via: undefined })).note).toBe('Not directly reachable from here.');
    expect(note(place(), { ...world, busy: true })).toMatchObject({
      label: 'Move',
      note: 'A turn is under way.',
      disabled: true,
    });
  });

  test('a place you’ve been, not a neighbour: a journey there, through the towns passed', () => {
    const journey = { label: 'about 3 days', through: ['Hatham', 'Bridgeford'] };
    const thing = place({ journey }, { via: undefined });
    expect(labels(world, thing)).toEqual([
      'Journey to Ashby · about 3 days, through Hatham and Bridgeford',
      'Look at Ashby',
    ]);
    expect(built(world, thing, 'world.journey')).toEqual({
      verb: 'travel',
      to: 'ashby',
      said: 'Ashby',
    });
    // What its sailing costs, where passage is sold (L-786).
    const sailed = place({ journey: { ...journey, passage: '30 silver' } }, { via: undefined });
    expect(labels(world, sailed)[0]).toBe(
      'Journey to Ashby · about 3 days, through Hatham and Bridgeford · passage 30 silver'
    );
    const lost = place({ journey: false }, { via: undefined });
    expect(entry(world, lost, 'world.journey')).toMatchObject({
      disabled: true,
      note: 'No way you know leads there.',
    });
  });

  test('across country: beside the route; in the wilds, the only way', () => {
    const cross = {
      x: 10,
      y: 20,
      placeId: 'ashby',
      name: 'Ashby',
      plan: { legs: [] },
      summary: { time: '2 days', rating: 'rough' },
    };
    expect(labels(world, place({}, { cross }))).toEqual([
      'Travel to Ashby · about 6 hours by road',
      'Travel across country · 2 days, rough',
      'Look at Ashby',
    ]);
    expect(built(world, place({}, { cross }), 'world.across')).toEqual({
      verb: 'across',
      to: 'ashby',
      said: 'set out across country for Ashby',
    });
    expect(labels(world, place({}, { cross, offRoad: true }))).toEqual([
      'Travel across country · 2 days, rough',
      'Look at Ashby',
    ]);
  });

  test('open ground: across country to the point, or why not', () => {
    const ground = (cross) => ({ kind: 'ground', cross });
    const point = { x: 10.12345, y: 20.98765, plan: {}, summary: null };
    expect(built(world, ground(point), 'world.across')).toEqual({
      verb: 'across',
      to: { point: { x: 10.123, y: 20.988 } },
      said: 'set out across country',
    });
    expect(entry(world, ground(null), 'world.across').note).toBe(
      'There is nowhere to set out from here.'
    );
    expect(entry(world, ground({ x: 1, y: 1, plan: null }), 'world.across').note).toBe(
      'There is no way across country there that you can take.'
    );
    // Look at the country there (L-742), with its point.
    const at = { kind: 'ground', cross: null, point: { x: 10.12345, y: 20.98765 } };
    expect(built(world, at, 'world.look')).toEqual({
      verb: 'look',
      target: { point: { x: 10.123, y: 20.988 } },
      said: 'look at the country there',
    });
    expect(labels(world, ground(null))).not.toContain('Look');
  });

  test('a route: Look, lighting it; your token on a journey: Continue and Stop', () => {
    const link = { from: 'a', to: 'b' };
    expect(labels(world, { kind: 'route', link })).toEqual(['Look']);
    expect(built(world, { kind: 'route', link }, 'world.look')).toEqual({
      verb: 'look',
      target: { route: { from: 'a', to: 'b' } },
      view: { verb: 'view', route: link },
      said: 'look at the way',
    });
    expect(labels(world, { kind: 'you', journey: true })).toEqual(['Continue', 'Stop']);
    expect(built(world, { kind: 'you', journey: true }, 'world.journeyOn')).toEqual({
      verb: 'journeyOn',
    });
    expect(built(world, { kind: 'you', journey: true }, 'world.journeyStop')).toEqual({
      verb: 'journeyStop',
    });
    expect(labels(world, { kind: 'you', journey: false })).toEqual([]);
  });
});

// ── A double-click (CK1) ──────────────────────────────────────────────

describe('a double-click’s action', () => {
  test('on ground a move; on a door, opening it; on an object, its first action', () => {
    expect(actions.primary(battle(), square({ x: 4, y: 2 })).entry.id).toBe('battle.move');
    const door = { kind: 'door', door: { id: 'd1', state: 'closed' }, beside: true };
    expect(actions.primary(battle(), door)).toMatchObject({ entry: { id: 'battle.door' } });
    expect(actions.primary(battle(), door).approach).toBeUndefined();
    const chest = {
      kind: 'object',
      object: { id: 'c', name: 'the chest', actions: [{ id: 'open', name: 'Open', cost: 5 }] },
      beside: true,
    };
    expect(actions.primary(battle(), chest).entry.label).toBe('Open');
  });

  test('out of reach: walk to it (approach); short of AP or busy: none (the menu)', () => {
    const far = { kind: 'door', door: { id: 'd1', state: 'closed' }, beside: false };
    expect(actions.primary(battle(), far)).toMatchObject({ approach: true });
    const near = { kind: 'door', door: { id: 'd1', state: 'closed' }, beside: true };
    expect(actions.primary(battle({ turn: { ...TURN, ap: 0 } }), near)).toBeNull();
    expect(actions.primary(battle({ busy: true }), square({ x: 4, y: 2 }))).toBeNull();
  });

  test('never an attack: on a foe, a move toward them; nothing on your own square', () => {
    const ctx = battle({ combat: COMBAT });
    const foe = { ...person({}, { sword: 'reach' }), preview: PREVIEW };
    expect(actions.primary(ctx, foe).entry.id).toBe('battle.move');
    // Beside them, there is no move: still never the attack.
    expect(actions.primary(ctx, person({}, { sword: 'reach' }))).toBeNull();
    const self = { kind: 'self', cell: HERE, here: HERE, seen: true };
    expect(actions.primary(battle({ fight: {}, combat: COMBAT }), self)).toBeNull();
    actions.list().forEach((a) => {
      if (a.category === 'fight') expect(a.primary).toBeFalsy();
    });
  });

  test('on a town and the world map: the move; never setting out of town, nor Look', () => {
    const town = { level: 'town', busy: false };
    const here = {
      kind: 'place',
      place: { id: 'gate', name: 'The gate', open: true, entranceFor: ['road'] },
      walking: false,
      here: true,
      next: false,
      exits: [{ id: 'r1', name: 'Hatham', open: true }],
    };
    expect(actions.primary(town, here)).toBeNull();
    const world = { level: 'world', busy: false };
    const ashby = {
      kind: 'place',
      place: { id: 'ashby', name: 'Ashby', open: true },
      here: 'home',
      via: 'road',
    };
    expect(actions.primary(world, ashby).entry.id).toBe('world.travel');
    expect(actions.primary(world, { kind: 'route', link: {} })).toBeNull();
  });
});

// ── Things (L-774; planning/inventory.md §4.6) ────────────────────────

describe('things', () => {
  const SLOTS = [
    { id: 'main-hand', name: 'Main hand', hand: true, count: 1 },
    { id: 'off-hand', name: 'Off hand', hand: true, count: 1 },
    { id: 'body', name: 'Body', hand: false, count: 1 },
  ];
  const thing = (id, name, extra = {}) => ({
    id,
    name,
    qty: 1,
    where: 'pack',
    weight: 1,
    ...extra,
  });
  const SWORD_I = thing('i1', 'Short Sword', { slot: 'main-hand', where: 'main-hand' });
  const BOW_I = thing('i2', 'Long Bow', { slot: 'main-hand', hands: 2 });
  const MAIL = thing('i3', 'Mail Shirt', { slot: 'body' });
  const POUCH = thing('i4', 'Pouch', { capacity: 1 });
  const NOTE = thing('i5', 'Letter', { text: 'Come at once.', where: 'i4', weight: 0 });
  const carrying = (items, extra = {}) => ({
    items,
    slots: SLOTS,
    weight: items.reduce((n, i) => n + i.weight * i.qty, 0),
    limit: null,
    unit: 'lb',
    over: false,
    full: false,
    ...extra,
  });
  const ALL = [SWORD_I, BOW_I, MAIL, POUCH, NOTE];
  const priced = {
    ...TURN,
    prices: { ...PRICES, actions: { ...PRICES.actions, object: 5, take: 1, equip: 3 } },
  };
  const ctx = (extra = {}) => battle({ turn: priced, carrying: carrying(ALL), ...extra });
  const itemMenu = (c, item) => menu(c, { kind: 'item', item });
  const KEY = thing('item-key', 'Brass Key');
  const ARROWS = thing('item-arrows', 'Arrow', { qty: 20, weight: 0.05 });

  test('what lies on a square: picked up at its price, with the walk first from afar', () => {
    const near = square({ x: 3, y: 2 }, { lying: [KEY, ARROWS] });
    expect(menu(ctx(), near).slice(1, 4)).toEqual([
      { id: 'battle.takeAll', label: 'Pick up everything', note: '2 AP', disabled: false },
      { id: 'battle.take', label: 'Pick up the Brass Key', note: '1 AP', disabled: false },
      { id: 'battle.take', label: 'Pick up Arrow × 20', note: '1 AP', disabled: false },
    ]);
    expect(built(ctx(), near, 'battle.take')).toEqual({
      verb: 'item',
      action: { act: 'take', item: 'item-key', from: 'map' },
      said: 'pick up the Brass Key',
    });
    const far = square({ x: 9, y: 2 }, { lying: [KEY] });
    expect(entry(ctx(), far, 'battle.take')).toMatchObject({
      note: '1 AP · walk there first',
      disabled: false,
    });
    expect(entry(ctx(), far, 'battle.takeAll')).toBeUndefined(); // one thing alone
    // Too few AP greys it out where it is at hand; so does the action used.
    const low = ctx({ turn: { ...priced, ap: 0 } });
    expect(entry(low, near, 'battle.take').disabled).toBe(true);
    const off = { ...TURN, apOff: true, prices: undefined };
    expect(entry(ctx({ turn: off }), near, 'battle.take')).toMatchObject({
      note: 'your action',
      disabled: false,
    });
    expect(entry(ctx({ turn: { ...off, acted: true } }), near, 'battle.take').disabled).toBe(true);
    // Never what a double-click does.
    expect(actions.primary(ctx(), near).entry.id).toBe('battle.move');
  });

  test('everything at once: each at its price, five at most paid for (L-778)', () => {
    const seven = Array.from({ length: 7 }, (_, i) => thing('left:' + i, 'Thing ' + i));
    const near = square({ x: 3, y: 2 }, { lying: seven });
    expect(entry(ctx(), near, 'battle.takeAll')).toMatchObject({ note: '5 AP', disabled: false });
    expect(built(ctx(), near, 'battle.takeAll')).toEqual({
      verb: 'item',
      action: { act: 'take-all', things: seven.map((t) => ({ item: t.id, from: 'map' })) },
      said: 'pick up everything',
    });
    const low = ctx({ turn: { ...priced, ap: 4 } });
    expect(entry(low, near, 'battle.takeAll')).toMatchObject({
      note: 'Costs 5 AP; you have 4.',
      disabled: true,
    });
    expect(entry(low, near, 'battle.take').disabled).toBe(false);
    // From an open chest and the fallen, by their names.
    const down = person({ down: 'dead', items: [KEY, ARROWS] });
    expect(entry(ctx(), down, 'battle.takeAll').label).toBe('Take everything');
    expect(built(ctx(), down, 'battle.takeAll')).toMatchObject({
      action: { things: [{ item: KEY.id, from: 'person:grub' }, { from: 'person:grub' }] },
      said: 'take everything from Grub',
    });
    // More than they can lift together, and none of it at all.
    const weighed = (weight) =>
      square({ x: 3, y: 2 }, { lying: seven.map((t) => ({ ...t, weight })) });
    const limited = ctx({ carrying: carrying([], { limit: 10 }) });
    expect(entry(limited, weighed(4), 'battle.takeAll')).toMatchObject({
      note: '5 AP · as much as you can carry',
      disabled: false,
    });
    expect(entry(limited, weighed(21), 'battle.takeAll')).toMatchObject({
      note: "That's more than you can carry.",
      disabled: true,
    });
  });

  test('past twice what they can carry, greyed out with the reason', () => {
    const near = square({ x: 3, y: 2 }, { lying: [{ ...KEY, weight: 17 }] });
    const at = (limit) => entry(ctx({ carrying: carrying(ALL, { limit }) }), near, 'battle.take');
    expect(at(10)).toMatchObject({ disabled: true, note: "That's more than you can carry." });
    expect(at(10.5).disabled).toBe(false);
  });

  test('an open chest: each thing taken out; a menu of theirs to put in', () => {
    const chest = {
      kind: 'object',
      object: { id: 'chest', name: 'the chest', state: 'open', actions: [], items: [KEY] },
      beside: true,
      seen: true,
    };
    expect(built(ctx(), chest, 'battle.take')).toMatchObject({
      action: { act: 'take', item: 'item-key', from: 'object:chest' },
      said: 'take the Brass Key from the chest',
    });
    const put = entry(ctx(), chest, 'battle.put').group;
    expect(put.map((e) => e.label)).toEqual(ALL.map((i) => i.name));
    expect(put[0]).toMatchObject({ note: '5 AP', disabled: false });
    expect(put[0].build().action).toEqual({ act: 'put', item: 'i1', to: 'object:chest' });
    expect(put[3]).toMatchObject({ note: 'Empty it first.', disabled: true });
    const shut = { ...chest, object: { ...chest.object, state: 'closed', items: undefined } };
    expect(entry(ctx(), shut, 'battle.put')).toBeUndefined();
    expect(entry(ctx(), shut, 'battle.take')).toBeUndefined();
  });

  test('the fallen: searched, then what they carry taken; not anyone standing', () => {
    expect(entry(ctx(), person(), 'battle.searchFallen')).toBeUndefined();
    const down = person({ down: 'dead' });
    expect(entry(ctx(), down, 'battle.searchFallen')).toMatchObject({
      label: 'Search Grub',
      note: '5 AP',
    });
    expect(built(ctx(), down, 'battle.searchFallen').action).toEqual({
      act: 'search',
      from: 'person:grub',
    });
    const searched = person({ down: 'dead', items: [KEY] });
    expect(entry(ctx(), searched, 'battle.searchFallen')).toBeUndefined();
    expect(built(ctx(), searched, 'battle.take').action).toEqual({
      act: 'take',
      item: 'item-key',
      from: 'person:grub',
    });
  });

  test('Your things: worn and wielded first, each with its own menu', () => {
    const self = { kind: 'self', cell: HERE, here: HERE, seen: true };
    const mine = entry(ctx(), self, 'things');
    expect(mine).toMatchObject({ label: 'Your things', note: '5 things · 4 lb' });
    expect(mine.group.map((g) => [g.label, g.note])).toEqual([
      ['Short Sword', 'Main hand'],
      ['Long Bow', 'in your pack'],
      ['Mail Shirt', 'in your pack'],
      ['Pouch', 'in your pack'],
      ['Letter', 'in the Pouch'],
    ]);
    expect(entry(ctx({ carrying: carrying([]) }), self, 'things')).toBeUndefined();
    // In a town and on the world map too, where they are.
    const place = { id: 'inn', name: 'The inn', open: true };
    const town = { level: 'town', busy: false, carrying: carrying(ALL) };
    expect(labels(town, { kind: 'place', place, here: true })).toContain('Your things');
    expect(labels(town, { kind: 'place', place, here: false })).not.toContain('Your things');
    const world = { ...town, level: 'world' };
    expect(labels(world, { kind: 'you', journey: false })).toContain('Your things');
    expect(labels(world, { kind: 'place', place, here: 'inn' })).toContain('Your things');
    expect(labels(world, { kind: 'place', place, here: 'other' })).not.toContain('Your things');
  });

  test('out of a fight, what is worn and wielded changes free', () => {
    expect(itemMenu(ctx(), BOW_I)).toEqual([
      {
        id: 'item.equip',
        label: 'Wield',
        note: 'Free · in place of the Short Sword',
        disabled: false,
      },
      { id: 'item.stow', label: 'Put in the Pouch', note: 'Free', disabled: false },
      { id: 'item.drop', label: 'Drop', note: 'Free', disabled: false },
    ]);
    expect(itemMenu(ctx(), SWORD_I).map((e) => e.label)).toEqual([
      'Wield, off hand',
      'Put away',
      'Put in the Pouch',
      'Drop',
    ]);
    expect(itemMenu(ctx(), MAIL)[0]).toMatchObject({
      label: 'Wear',
      note: 'Free',
      disabled: false,
    });
    expect(built(ctx(), { kind: 'item', item: SWORD_I }, 'item.equip').action).toEqual({
      act: 'equip',
      item: 'i1',
      slot: 'off-hand',
    });
  });

  test('in a fight: 3 AP for a hand, body armour greyed out, dropping free', () => {
    const fight = ctx({ fight: {}, combat: COMBAT });
    expect(itemMenu(fight, BOW_I)[0]).toMatchObject({
      note: '3 AP · in place of the Short Sword',
      disabled: false,
    });
    expect(itemMenu(fight, MAIL)[0]).toMatchObject({
      disabled: true,
      note: 'Body armour can’t be changed in a fight.',
    });
    const worn = itemMenu(fight, { ...MAIL, where: 'body' });
    expect(worn.map((e) => [e.id, e.disabled])).toEqual([
      ['item.unequip', true],
      ['item.stow', true],
      ['item.drop', true],
    ]);
    expect(entry(fight, { kind: 'item', item: BOW_I }, 'item.drop').note).toBe('Free');
    const low = ctx({ fight: {}, combat: COMBAT, turn: { ...priced, ap: 2 } });
    expect(itemMenu(low, BOW_I)[0].disabled).toBe(true);
    const off = ctx({ fight: {}, combat: COMBAT, turn: { apOff: true, acted: true } });
    expect(itemMenu(off, BOW_I)[0].disabled).toBe(true);
  });

  test('Use, for a consumable: its cost, free off a battle map, why not (L-777)', () => {
    const potion = (use) => thing('i6', 'Healing Potion', { use, qty: 2 });
    const mine = { kind: 'item', item: potion({ cost: 5 }) };
    expect(itemMenu(ctx(), mine.item)[0]).toEqual({
      id: 'item.use',
      label: 'Use',
      note: '5 AP',
      disabled: false,
    });
    expect(built(ctx(), mine, 'item.use')).toEqual({
      verb: 'item',
      action: { act: 'use', item: 'i6' },
      said: 'use the Healing Potion',
    });
    expect(entry(ctx({ turn: { ...priced, ap: 4 } }), mine, 'item.use').disabled).toBe(true);
    const off = { kind: 'item', item: potion({}) };
    expect(entry(ctx({ turn: { ...TURN, apOff: true } }), off, 'item.use')).toMatchObject({
      note: 'your action',
      disabled: false,
    });
    expect(
      entry(ctx({ turn: { ...TURN, apOff: true, acted: true } }), off, 'item.use').disabled
    ).toBe(true);
    const town = { level: 'town', busy: false, carrying: carrying(ALL) };
    expect(entry(town, off, 'item.use')).toMatchObject({ note: 'Free', disabled: false });
    const no = 'It would do nothing for you now.';
    const well = { kind: 'item', item: potion({ cost: 5, no }) };
    expect(entry(ctx(), well, 'item.use')).toMatchObject({ disabled: true, note: no });
    expect(entry(ctx(), { kind: 'item', item: MAIL }, 'item.use')).toBeUndefined();
  });

  test('bags, reading, and leaving something for good off a battle map', () => {
    const inBag = { kind: 'item', item: NOTE };
    expect(labels(ctx(), inBag)).toEqual(['Read', 'Take out', 'Drop']);
    expect(built(ctx(), inBag, 'item.read')).toEqual({ verb: 'read', item: NOTE });
    // Reading waits for no turn under way.
    expect(entry(ctx({ busy: true }), inBag, 'item.read').disabled).toBe(false);
    expect(entry(ctx({ busy: true }), inBag, 'item.drop').disabled).toBe(true);
    const bulky = { kind: 'item', item: { ...BOW_I, weight: 2 } };
    expect(entry(ctx(), bulky, 'item.stow')).toMatchObject({
      disabled: true,
      note: "It won't fit.",
    });
    const town = { level: 'town', busy: false, carrying: carrying(ALL) };
    const leave = entry(town, inBag, 'item.leave');
    expect(leave).toMatchObject({ label: 'Leave behind', note: 'You won’t find it again' });
    expect(leave.group.map((e) => e.label)).toEqual(['Leave the Letter for good']);
    expect(leave.group[0].build().action).toEqual({ act: 'drop', item: 'i5', forGood: true });
  });
});

// ── Grouping a long menu (§4.1) ───────────────────────────────────────

describe('grouping', () => {
  test('a short menu is as it is', () => {
    const items = actions.entries(battle(), square({ x: 4, y: 2 }));
    expect(actions.group(items)).toBe(items);
  });

  test('past LONG items, by category: one alone shows its item, several a group', () => {
    const many = [{ id: 'axe', name: 'Axe', ap: 10, reach: 1 }].concat(
      ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, name: 'Knife ' + id, ap: 5, reach: 1 }))
    );
    const ctx = battle({ combat: { attacks: many } });
    const bands = Object.fromEntries(many.map((a) => [a.id, 'reach']));
    const foe = { ...person({ side: 'wary' }, bands), preview: PREVIEW };
    const items = actions.entries(ctx, foe);
    expect(items.length).toBeGreaterThan(actions.LONG);
    const grouped = actions.group(items);
    expect(grouped.map((g) => g.label)).toEqual([
      'Go to Grub',
      'Talk to Grub',
      'Fight',
      'Look at Grub',
    ]);
    const fight = grouped[2];
    expect(fight.group).toHaveLength(7);
    expect(fight.note).toBe('7 of 7 possible now');
    expect(fight.group[0].label).toBe('Attack with axe');
  });
});

test('every action is data: an id, a category, the kinds it applies to, available and build', () => {
  const ids = new Set();
  actions.list().forEach((a) => {
    expect(typeof a.id).toBe('string');
    expect(ids.has(a.id)).toBe(false);
    ids.add(a.id);
    // A category is a name, or (for actions offered once per option, such as an
    // author's own, L-743) a function that names it for each.
    if (typeof a.category === 'function') expect(a.options).toBeDefined();
    else expect(Object.keys(actions.CATEGORIES)).toContain(a.category);
    expect(a.appliesTo.length).toBeGreaterThan(0);
    a.appliesTo.forEach((k) => expect(k).toMatch(/^(battle|town|world):[a-z]+$/));
    expect(typeof a.available).toBe('function');
    // What it sends, or the menu of its own it opens (L-774).
    expect(typeof (a.build || a.group)).toBe('function');
  });
});

test('register adds an action, or replaces one in its place', () => {
  const before = actions.list().length;
  actions.register({
    id: 'test.wave',
    label: 'Wave',
    category: 'talk',
    appliesTo: ['world:you'],
    available: () => true,
    build: () => ({ verb: 'wave' }),
  });
  expect(actions.list()).toHaveLength(before + 1);
  expect(labels({ level: 'world' }, { kind: 'you', journey: false })).toEqual(['Wave']);
  actions.register({ ...actions.get('test.wave'), label: 'Wave again' });
  expect(actions.list()).toHaveLength(before + 1);
  expect(labels({ level: 'world' }, { kind: 'you', journey: false })).toEqual(['Wave again']);
});
