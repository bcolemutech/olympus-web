'use strict';

/**
 * What a player does with items from the click menu (planning/inventory.md
 * §4.4, §4.6; L-774 / #1108, L-777 / #1111): the `item` verb, `{ verb: 'item', act, … }`, with
 * no INTERPRET call.
 *
 *   take     { item, from, qty? }     from the ground (`from: 'map'`), an open
 *                                     container ('object:<id>') or someone down
 *                                     and searched ('person:<id>'), to the pack
 *   take-all { things: [{ item, from }] }  several at once, as many as they can
 *                                     carry (L-778)
 *   put      { item, to, qty? }       into an open container ('object:<id>')
 *   search   { from: 'person:<id>' }  someone down or dead: what they carry is
 *                                     open to the player from then on (RI5)
 *   use      { item }                 one of a consumable: what it restores,
 *                                     ends and puts on them (RI4)
 *   drop     { item, qty?, forGood? } on the player's own square; off a battle
 *                                     map it is gone, so only with `forGood`
 *   equip    { item, slot? }          worn or wielded; what is in the way goes to
 *                                     the pack
 *   unequip  { item }                 back to the pack
 *   stow     { item, to, qty? }       to the pack ('pack') or a carried container
 *
 * The first five are ADJUDICATE's, at the `object` cost (a consumable's own
 * `ap` in its place), but for taking: `take` for each thing, a stack as one,
 * and never more than five of them (L-778). Each is a turn of the save's record
 * in the rules' own words. The first four touch the world, so they need the player beside the thing
 * (`outOfReach` when they aren't, for the walk there to be offered;
 * ./reach.js). Taking what has an owner, or from the fallen,
 * is a crime the law's enforcers in sight answer (./law.js), unless it is
 * someone canon has as hostile's.
 *
 * The rest move the player's own things (`isOwn`): like a step they are
 * applied at once, in a transaction, with no call to the GM and no turn
 * recorded (./index.js), and free but for one thing: in a fight, changing
 * what is worn or wielded costs `equip`, and body armour can't be (RI6).
 *
 *   read(action)                        it checked, as the page sent it, or null
 *   isOwn(act)                          whether it only moves their own things
 *   targetsOf(action)                   what it is aimed at, as a proposed action's
 *   priceOf(action)                     what it costs to do, once there
 *   takingPrice(count)                  what picking up so many things costs
 *   typed(canonWorld, save, proposed)   a typed "drink the potion" as `use`
 *   saysOf(canonWorld, save, action)    it in words, for the turn's record
 *   plan(canonWorld, save, action)      { priced, mutations, lines, crime? } or
 *                                       { refused, outOfReach? }
 *   resolve(canonWorld, save, action)   the resolution, paid for
 *
 * The last two take `{ dice }`, for what a consumable restores. Pure.
 */

const maps = require('../loom-canon/maps');
const sight = require('../loom-canon/sight');
const mapObjects = require('../loom-canon/objects');
const items = require('../loom-canon/items');
const sheets = require('../loom-canon/sheets');
const clock = require('../loom-canon/clock');
const effects = require('../loom-canon/effects');
const { systemOf } = require('../loom-canon/checks');
const { figures, play, rests } = require('../loom-modules/combat');
const { carried, placed, moves, gear } = require('../loom-modules/items');
const { doorStatesOf, objectStatesOf } = require('./steps');
const { applyStateMutations } = require('../loom-models');
// ./adjudicate.js needs this file: required when used.
const adjudicate = () => require('./adjudicate');

const OWN = ['drop', 'equip', 'unequip', 'stow'];

// What each act is told, checked as it arrives from the page.
const isId = (v) => typeof v === 'string' && /^[A-Za-z0-9_:-]{1,80}$/.test(v);
const isPlace = (v) =>
  typeof v === 'string' && /^(map|(object|person):[A-Za-z0-9_-]{1,80})$/.test(v);
const isMany = (v) => Number.isInteger(v) && v >= 1 && v <= 100000;
const MOST_TAKEN = 60; // things taken at once
const isThings = (v) =>
  Array.isArray(v) &&
  v.length >= 1 &&
  v.length <= MOST_TAKEN &&
  v.every(
    (t) =>
      t && typeof t === 'object' && Object.keys(t).length === 2 && isId(t.item) && isPlace(t.from)
  );
const FIELDS = {
  take: { item: isId, from: isPlace, 'qty?': isMany },
  'take-all': { things: isThings },
  put: { item: isId, to: isPlace, 'qty?': isMany },
  search: { from: isPlace },
  use: { item: isId },
  drop: { item: isId, 'qty?': isMany, 'forGood?': (v) => v === true },
  equip: { item: isId, 'slot?': isId },
  unequip: { item: isId },
  stow: { item: isId, to: isId, 'qty?': isMany },
};
const isOwn = (act) => OWN.includes(act);

const set = (path, value) => ({ target: 'save', op: 'set-flag', path, value });
const itemsSet = (list) => set('character.items', list);
const refused = (line, more) => ({ refused: line, ...more });
const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const ARMOUR_WAITS = "You can't change body armour in a fight.";
const NOT_THERE = "That isn't there to take.";

// 'object:chest' as { kind: 'object', id: 'chest' }; 'map' as { kind: 'map' }.
function placeOf(text) {
  const [, kind, id] = /^(map|object|person)(?::(.+))?$/.exec(String(text || '')) || [];
  return kind && (kind === 'map') === !id ? { kind, id } : null;
}

/** An action as the page sent it, with only what its act is told; null when it isn't one. */
function read(action) {
  if (!action || action.verb !== 'item' || typeof action.act !== 'string') return null;
  if (!Object.prototype.hasOwnProperty.call(FIELDS, action.act)) return null;
  const kept = { verb: 'item', act: action.act };
  for (const [name, good] of Object.entries(FIELDS[action.act])) {
    const key = name.replace('?', '');
    if (action[key] === undefined && key !== name) continue;
    if (!good(action[key])) return null;
    kept[key] = action[key];
  }
  return kept;
}

// Several things are paid for as no more than this many (L-778).
const PAID_FOR = 5;

/** What picking up `count` things costs: each its own, five at most. */
function takingPrice(count) {
  return { spend: 'take', times: Math.min(count, PAID_FOR), what: 'taking that' };
}

/** What a world action costs once beside the thing, before it is planned. */
function priceOf(action) {
  if (action && action.act === 'take') return takingPrice(1);
  if (action && action.act === 'take-all') return takingPrice(action.things.length);
  return { spend: 'object', what: 'that' };
}

/** What an action is aimed at, as a proposed action's targets. */
function targetsOf(action) {
  if (isOwn(action.act) || action.act === 'use') return [];
  // Several at once were all under one click: the first says where.
  if (action.act === 'take-all') return targetsOf({ act: 'take', ...action.things[0] });
  const place = placeOf(action.act === 'put' ? action.to : action.from);
  if (!place) return [];
  if (place.kind === 'map') return ['item:' + action.item];
  return [place.kind === 'object' ? 'object:' + place.id : place.id];
}

// What the action's place is on the map the save stands on, the way
// ./items/placed.js takes and leaves things there, with what it is called;
// null when there is no such thing.
function holderOf(canonWorld, map, place) {
  if (!map || !place) return null;
  if (place.kind === 'map') return { map };
  if (place.kind === 'object') {
    const object = mapObjects.objectOf(map, place.id);
    return object && object.container ? { map, object, name: mapObjects.nameOf(object) } : null;
  }
  const person = (canonWorld.characters || {})[place.id];
  return person && !person.retired ? { person, name: person.name } : null;
}

const listIn = (canonWorld, save, holder) =>
  holder.person
    ? placed.carriedBy(canonWorld, save, holder.person)
    : holder.object
      ? placed.heldIn(holder.map, holder.object, save)
      : placed.lyingOn(holder.map, save);

/** What an action does, in a few words: "pick up the Brass Key". */
function saysOf(canonWorld, save, action) {
  const { map } = maps.positionOf(canonWorld, save);
  if (action.act === 'take-all') {
    const [{ from }] = action.things;
    const only = action.things.every((t) => t.from === from);
    const held = only && holderOf(canonWorld, map, placeOf(from));
    return held && held.name ? 'take everything from ' + held.name : 'pick up everything';
  }
  const place = placeOf(action.act === 'put' ? action.to : action.from);
  const holder = holderOf(canonWorld, map, place);
  if (action.act === 'search') return 'search ' + (holder ? holder.name : 'them');
  const list = action.act === 'take' ? holder && listIn(canonWorld, save, holder) : null;
  const entry = (list || carried.itemsOf(save)).find((e) => e.id === action.item);
  const thing = entry
    ? placed.nameOf(canonWorld, {
        ...entry,
        qty: action.act === 'use' ? 1 : action.qty || entry.qty,
      })
    : 'something';
  if (action.act === 'put') return `put ${thing} in ${holder ? holder.name : 'it'}`;
  if (action.act !== 'take') return `${action.act} ${thing}`;
  return holder && holder.name ? `take ${thing} from ${holder.name}` : `pick up ${thing}`;
}

// Whether the player sees and is beside what an action is aimed at: null, or
// why not.
function unreached(canonWorld, save, map, target) {
  const thing = adjudicate().mapTarget(canonWorld, save, map, target);
  if (!thing) return refused(NOT_THERE);
  const { cell } = maps.positionOf(canonWorld, save);
  const inSight = sight.inSight(map, maps.viewerOf(canonWorld, save), doorStatesOf(save, map.id));
  if (!thing.squares.some((s) => inSight[s.x + ',' + s.y])) {
    return refused(adjudicate().NOT_SEEN);
  }
  const beside = (s) => Math.max(Math.abs(s.x - cell.x), Math.abs(s.y - cell.y)) <= 1;
  return thing.squares.some(beside)
    ? null
    : refused('You need to be beside ' + thing.name + '.', { outOfReach: true });
}

// Whether something is someone canon has as hostile's: a character's or a
// figure's, or a group of figures' on this map (its id an owner's).
function isFoes(canonWorld, owner) {
  const people = Object.values(canonWorld.characters || {});
  const one = people.find((c) => c.id === owner) || people.find((c) => c.figure === owner);
  return Boolean(one) && figures.canonSideOf(systemOf(canonWorld), one) === 'hostile';
}

// Take, put and search: what they do to the world and the player's things.
function planWorld(canonWorld, save, action) {
  const { map } = maps.positionOf(canonWorld, save);
  const putting = action.act === 'put';
  const place = placeOf(putting ? action.to : action.from);
  const holder = holderOf(canonWorld, map, place);
  if (!holder || (putting && !holder.object)) return refused(NOT_THERE);
  const { person, object, name } = holder;
  const inFight = Boolean(play.fightOf(save));

  if (object && mapObjects.stateOf(object, objectStatesOf(save, map.id)) !== 'open') {
    return refused(cap(name) + " isn't open.");
  }
  if (person && !play.downOf(save, person.id)) return refused(name + " isn't down.");
  const known = Boolean(person && (save.searched || {})[person.id]);
  const far = () => unreached(canonWorld, save, map, targetsOf(action)[0]);
  const robbing = person && !isFoes(canonWorld, person.id) ? { law: 'robbing the fallen' } : null;

  if (action.act === 'search') {
    if (!person) return refused(NOT_THERE);
    if (known) return refused('You have searched ' + name + ' already.');
    const why = far();
    if (why) return why;
    const things = placed.said(canonWorld, listIn(canonWorld, save, holder));
    return {
      priced: { spend: 'object', what: 'searching ' + name },
      mutations: [set('searched.' + person.id, true)],
      lines: [`You search ${name}${things ? ', and find ' + things : ' and find nothing'}.`],
      crime: robbing,
    };
  }

  const mine = carried.itemsOf(save);
  if (putting) {
    const entry = moves.entryIn(mine, action.item);
    const left = moves.leaving(canonWorld, mine, action.item, action.qty);
    if (left.refused) return refused(left.refused);
    if (inFight && moves.wornOnBody(canonWorld, [entry])) return refused(ARMOUR_WAITS);
    const why = far();
    if (why) return why;
    return {
      priced: { spend: 'object', what: 'putting that away' },
      mutations: [
        itemsSet(left.list),
        ...placed.leave(canonWorld, save, holder, left.thing).mutations,
      ],
      lines: [`You put ${placed.nameOf(canonWorld, left.thing)} in ${name}.`],
    };
  }

  if (person && !known) return refused('Search ' + name + ' first.');
  const got = placed.take(canonWorld, save, holder, action.item, action.qty);
  if (!got) return refused(NOT_THERE);
  const { owner, ...thing } = got.entry;
  const why = carried.pickUpRefusal(canonWorld, save, thing);
  if (why) return refused(why, { heavy: thing });
  const reach = far();
  if (reach) return reach;
  const said = placed.nameOf(canonWorld, thing);
  return {
    priced: takingPrice(1),
    took: { thing, name },
    mutations: [itemsSet(carried.add(canonWorld, mine, thing)), ...got.mutations],
    lines: [name ? `You take ${said} from ${name}.` : `You pick up ${said}.`],
    crime: owner && !isFoes(canonWorld, owner) ? { law: 'theft' } : robbing,
  };
}

// Several things at once (L-778): each taken as it would be alone, one after
// another, what is too heavy left where it is. What is no longer there is
// passed over; with nothing taken, why the first can't be.
function planAll(canonWorld, save, action) {
  const copyOf = (value) => JSON.parse(JSON.stringify(value || {}));
  const now = {
    ...save,
    character: { ...save.character, items: carried.itemsOf(save) },
    mapItems: copyOf(save.mapItems),
    carried: copyOf(save.carried),
  };
  const done = [];
  const heavy = [];
  const written = new Map(); // by path, each holding all that came before
  let why = null;
  for (const { item, from } of action.things) {
    const one = planWorld(canonWorld, now, { act: 'take', item, from });
    if (one.refused) {
      why = why || one;
      if (one.heavy) heavy.push(one.heavy);
      continue;
    }
    done.push(one);
    applyStateMutations(now, one.mutations);
    one.mutations.forEach((m) => written.set(m.path, m));
  }
  if (!done.length) return why;
  // A line for each place they came from.
  const names = [...new Set(done.map((d) => d.took.name))];
  const lines = names.map((name) => {
    const things = done.filter((d) => d.took.name === name).map((d) => d.took.thing);
    const said = placed.said(canonWorld, things);
    return name ? `You take ${said} from ${name}.` : `You pick up ${said}.`;
  });
  if (heavy.length) lines.push(`You can't carry ${placed.said(canonWorld, heavy)} as well.`);
  const crimes = done.map((d) => d.crime).filter(Boolean);
  return {
    priced: takingPrice(done.length),
    mutations: [...written.values()],
    lines,
    crime: crimes.find((c) => c.law === 'theft') || crimes[0] || null,
  };
}

// Dropping, wearing, wielding and stowing the player's own things.
function planOwn(canonWorld, save, action) {
  const { map, point } = maps.positionOf(canonWorld, save);
  const list = carried.itemsOf(save);
  const entry = moves.entryIn(list, action.item);
  if (!entry) return refused(moves.NOT_YOURS);
  const inFight = Boolean(play.fightOf(save));
  const was = moves.inSlot(canonWorld, entry);
  const thing = (e) => placed.nameOf(canonWorld, e);
  const changing = (what) => (inFight ? { spend: 'equip', what } : { spend: null });
  if (inFight && moves.wornOnBody(canonWorld, [entry])) return refused(ARMOUR_WAITS);

  if (action.act === 'drop') {
    const left = moves.leaving(canonWorld, list, action.item, action.qty);
    if (left.refused) return refused(left.refused);
    if (!map && !action.forGood) {
      return refused(`${cap(thing(left.thing))} would be left behind for good here.`);
    }
    const at = map && { map, at: [point.x, point.y] };
    return {
      priced: { spend: null },
      mutations: [
        itemsSet(left.list),
        ...(at ? placed.leave(canonWorld, save, at, left.thing).mutations : []),
      ],
      lines: [map ? `You drop ${thing(left.thing)}.` : `You leave ${thing(left.thing)} behind.`],
    };
  }

  if (action.act === 'equip') {
    const got = moves.equip(canonWorld, list, action.item, action.slot);
    if (got.refused) return refused(got.refused);
    if (inFight && (got.slot.id === moves.BODY || moves.wornOnBody(canonWorld, got.put))) {
      return refused(ARMOUR_WAITS);
    }
    const { hand } = got.slot;
    const put = placed.said(canonWorld, got.put);
    return {
      priced: changing(hand ? 'changing what you wield' : 'changing what you wear'),
      mutations: [itemsSet(got.list)],
      lines: [
        `You ${hand ? 'take' : 'put on'} ${thing(entry)}${hand ? ' in hand' : ''}` +
          (put ? `, and ${hand ? 'put away' : 'take off'} ${put}.` : '.'),
      ],
    };
  }

  if (action.act === 'unequip' && !was) return refused(`You aren't using ${thing(entry)}.`);
  const to = action.act === 'unequip' ? carried.PACK : action.to;
  const got = moves.stow(canonWorld, list, action.item, to, action.qty);
  if (got.refused) return refused(got.refused);
  const moved = thing({ ...entry, qty: action.qty || entry.qty });
  const from = moves.entryIn(list, entry.where);
  return {
    priced: was ? changing('putting that away') : { spend: null },
    mutations: [itemsSet(got.list)],
    lines: [
      got.into
        ? `You put ${moved} in ${thing(got.into)}.`
        : from
          ? `You take ${moved} out of ${thing(from)}.`
          : was && !was.hand
            ? `You take off ${moved}.`
            : `You put away ${moved}.`,
    ],
  };
}

// Using one of a consumable (L-777; RI4): what it restores, to the most they
// can have, the conditions it ends and the one it puts on them. One that would
// do nothing for them is kept.
function planUse(canonWorld, save, action, dice) {
  const system = systemOf(canonWorld);
  const list = carried.itemsOf(save);
  const entry = moves.entryIn(list, action.item);
  if (!entry) return refused(moves.NOT_YOURS);
  const thing = placed.nameOf(canonWorld, { ...entry, qty: 1 });
  const use = gear.useOf(canonWorld, entry);
  if (!use) return refused(`${cap(thing)} isn't something to use up.`);
  if (!gear.helps(canonWorld, save, use)) {
    return refused(`${cap(thing)} would do nothing for you now.`);
  }
  const sheet = sheets.sheetOf(save) || sheets.defaultSheet(system);
  // As a rest restores and clears (../loom-modules/combat/rests.js).
  const { sheet: better, lines } = rests.restored(
    system,
    sheet,
    { restore: use.restore || {}, clears: use.clears },
    dice
  );
  const { map } = maps.positionOf(canonWorld, save);
  const put = use.effect
    ? effects.apply(
        system,
        better,
        { ...use.effect, source: { kind: 'item', id: entry.itemId, name: thing } },
        { now: clock.timeOf(save), dice, turnSeconds: clock.turnSeconds(canonWorld, Boolean(map)) }
      )
    : null;
  return {
    priced: { spend: 'object', what: 'using that', own: use.ap },
    mutations: [
      itemsSet(moves.without(list, entry.id, 1)),
      set('character.sheet', put ? put.sheet : better),
    ],
    lines: [`You use ${thing}.`, ...lines, ...(put ? [put.line] : [])],
  };
}

const USING = /^(use|drink|eat|quaff|swallow|sip|chew|consume|apply|take)$/;

/**
 * A typed action read as using up one of the player's own things ("drink the
 * potion"), as the menu's `use`, so that it is the rules' and its numbers
 * count; or null, for it to go on as typed. Only at the thing alone: a potion
 * given to someone else, or thrown, is the story's.
 */
function typed(canonWorld, save, proposed) {
  const { verb, targets = [], params = {} } = proposed || {};
  if (!USING.test(String(verb || '').toLowerCase()) || targets.length !== 1) return null;
  if (params.plausibility && params.plausibility !== 'ordinary') return null;
  const named = String(targets[0]);
  const found = carried
    .itemsOf(save)
    .find(
      (e) =>
        gear.useOf(canonWorld, e) &&
        (e.id === named ||
          items.nameKey(carried.thingOf(canonWorld, e).name) === items.nameKey(named))
    );
  return found ? { verb: 'item', targets: [], params: { act: 'use', item: found.id } } : null;
}

/** What an action does, or why it can't be done; nothing is paid yet. */
function plan(canonWorld, save, action, { dice = () => 1 } = {}) {
  if (action.act === 'use') return planUse(canonWorld, save, action, dice);
  if (action.act === 'take-all') return planAll(canonWorld, save, action);
  return (isOwn(action.act) ? planOwn : planWorld)(canonWorld, save, action);
}

/**
 * An action's resolution, its cost in AP spent (or with AP off the turn's
 * action used): the rules' own words, unnarrated unless the law answers it.
 */
function resolve(canonWorld, save, action, { dice } = {}) {
  const no = (line) => ({ outcome: 'blocked', mutations: [], constraints: [line], plain: true });
  const done = plan(canonWorld, save, action, { dice });
  if (done.refused) return no(done.refused);
  const { map } = maps.positionOf(canonWorld, save);
  const paid = adjudicate().payFor(save, canonWorld, map, done.priced, 'item ' + action.act);
  if (paid.refused) return no(paid.refused);
  return {
    outcome: 'success',
    mutations: done.mutations.concat(paid.free ? [] : [set('turn', paid.turn)]),
    constraints: (paid.dropped ? ['You stop ' + paid.dropped.name + '.'] : []).concat(done.lines),
    ruled: true,
    item: { act: action.act, ...(done.crime ? { crime: done.crime } : {}) },
  };
}

module.exports = { read, isOwn, targetsOf, priceOf, takingPrice, saysOf, typed, plan, resolve };
