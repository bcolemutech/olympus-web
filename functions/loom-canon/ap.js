'use strict';

/**
 * Action points as data (planning/action-points.md §3 AP1, AP2, CT1, CT2,
 * KP2, MG1, §4.1, §4.2, §4.10; L-831 / #681): one pool pays for moving,
 * every action and every reaction. The game system sets it:
 *
 *   sheet.ap        a formula over the sheet: the pool a turn (in place of
 *                   speed; 20 when a system gives none), plus each held
 *                   trait's and each condition's `modifiers.ap`
 *   ap.costs        what each spend costs (COSTS below), any entry changed
 *   ap.tiers        { minor, standard, major }: typed actions by tier (L-835)
 *   ap.keepLimit    the most kept off your turn (L-833), or null for none
 *
 * and anything may change a price for itself:
 *
 *   an attack's `ap`                  its cost (a dagger 7, a greataxe 14)
 *   a door's or feature's `ap`        on a battle map (a rusted portcullis 10)
 *   a trait's or condition's `costs`  { [spend]: n | 'x2' }: a set cost, or
 *                                     a multiple (Light-footed makes
 *                                     difficult ground 1; Prone doubles
 *                                     movement)
 *
 * `ap: false` switches AP off (L-838; game systems MD9): no pool, steps on
 * a grid free, one action a turn, and combat on its own turn rule
 * (modules.combat.turn). A system with no `ap` plays on AP, by the defaults.
 *
 * Systems written before AP had `sheet.speed`, traits' and conditions'
 * `modifiers.speed` and combat's `economy`; `convert` turns them into AP,
 * saying what it did. Pure.
 */

const conditions = require('./conditions');

const DEFAULT_POOL = 20;
const MAX_POOL = 200;
const MAX_COST = 200;

// What each spend costs by default (CT1), the same in both built-ins.
const COSTS = Object.freeze({
  move: 1, // a square of movement, diagonals the same
  difficult: 2, // a square of difficult ground
  door: 2, // opening or closing a door
  climb: 4, // climbing over something low on the way: a counter, a table (L-758)
  speak: 2, // a few words, or starting a conversation
  standUp: 5, // standing up from prone
  lock: 5, // trying a lock
  object: 5, // handing over, putting away or using an object, or searching the fallen
  take: 1, // picking up or taking a thing, a stack as one; five at most are paid for (L-778)
  equip: 3, // drawing, swapping or putting away what you wield or wear, in a fight (L-774)
  withdraw: 5,
  defend: 5, // a defending reaction
  dodge: 8,
  attack: 10, // unless the attack has its own
});
const SPENDS = Object.keys(COSTS);

// Typed actions by tier (CT3; L-835).
const TIERS = Object.freeze({ minor: 3, standard: 10, major: 20 });
const TIER_NAMES = Object.keys(TIERS);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (n, max = MAX_COST) => Number.isInteger(n) && n >= 0 && n <= max;
const copyOf = (value) => JSON.parse(JSON.stringify(value));

/** Whether a system has switched AP off (`ap: false`; L-838). */
function isOff(system) {
  return Boolean(system) && system.ap === false;
}

// What each spend is, in the rules reference (L-837).
const SPEND_NAMES = Object.freeze({
  move: 'A square',
  difficult: 'A square of difficult ground',
  door: 'Opening or closing a door',
  climb: 'Climbing over something low',
  speak: 'A few words',
  standUp: 'Standing up',
  lock: 'Trying a lock',
  object: 'Handling or using an object',
  take: 'Picking up a thing (several at once: five at most are paid for)',
  equip: 'Changing what you wield or wear, in a fight',
  withdraw: 'Withdraw',
  defend: 'A defending reaction',
  dodge: 'Dodge',
  attack: 'An attack (unless it has its own cost)',
});

/**
 * A system's AP as the rules reference reads it (L-837; UI1): the pool's
 * formula, each cost named, the tiers of typed actions and the keep limit;
 * or `{ off: true }` with AP off (L-838).
 */
function rulesView(system) {
  if (isOff(system)) return { off: true };
  const { costs, tiers, keepLimit } = settingsOf(system);
  const pool = system && system.sheet && system.sheet.ap;
  return {
    pool: pool === undefined ? String(DEFAULT_POOL) : String(pool),
    costs: SPENDS.map((id) => ({ id, name: SPEND_NAMES[id], ap: costs[id] })),
    tiers: TIER_NAMES.map((id) => ({ id, ap: tiers[id] })),
    keepLimit,
  };
}

/** A system's AP settings, its own over the defaults. */
function settingsOf(system) {
  const ap = (system && isObject(system.ap) && system.ap) || {};
  return {
    costs: { ...COSTS, ...(isObject(ap.costs) ? ap.costs : {}) },
    tiers: { ...TIERS, ...(isObject(ap.tiers) ? ap.tiers : {}) },
    keepLimit: whole(ap.keepLimit, MAX_POOL) ? ap.keepLimit : null,
  };
}

// A cost override: a whole number (set), "x2" / "×2" / "*2" (a multiple),
// or 'never': it can't be paid for at all (L-834: Restrained's moving).
const MULTIPLE = /^\s*[x×*]\s*(\d+(?:\.\d+)?)\s*$/i;
const NEVER = 'never';
function overrideOk(value) {
  if (whole(value) || value === NEVER) return true;
  const m = typeof value === 'string' && MULTIPLE.exec(value);
  return Boolean(m) && Number(m[1]) > 0 && Number(m[1]) <= 10;
}
function applyOverride(cost, value) {
  if (value === NEVER) return Infinity;
  if (whole(value)) return value;
  const m = typeof value === 'string' && MULTIPLE.exec(value);
  return m ? Math.ceil(cost * Number(m[1])) : cost;
}

/**
 * Why a `costs` override (a trait's or a condition's) won't do: errors
 * pushed on `errors`, `at` naming where it is.
 */
function checkCosts(costs, at, errors) {
  if (!isObject(costs)) {
    errors.push(`${at} must map a spend to a cost or a multiple ({ move: 'x2' }).`);
    return;
  }
  for (const [spend, value] of Object.entries(costs)) {
    if (!SPENDS.includes(spend)) {
      errors.push(`${at}: "${spend}" isn't something AP pays for (${SPENDS.join(', ')}).`);
    } else if (!overrideOk(value)) {
      errors.push(
        `${at}.${spend} must be a cost (a whole number from 0 to ${MAX_COST}), a multiple ` +
          '("x2", up to x10), or "never".'
      );
    }
  }
}

/**
 * A system's `ap` block checked (on save, L-801): errors and warnings pushed.
 */
function check(system, { errors, warnings = [] }) {
  const ap = system.ap;
  if (ap === undefined) return;
  if (ap === false) {
    offWarnings(system).forEach((w) => warnings.push(w));
    return;
  }
  if (!isObject(ap)) {
    errors.push('ap must be { costs?, tiers?, keepLimit? }, or false to switch AP off.');
    return;
  }
  for (const key of Object.keys(ap)) {
    if (!['costs', 'tiers', 'keepLimit'].includes(key)) {
      errors.push(`ap: "${key}" isn't an AP setting (costs, tiers, keepLimit).`);
    }
  }
  if (ap.costs !== undefined) {
    if (!isObject(ap.costs)) errors.push('ap.costs must map each spend to its cost.');
    else {
      for (const [spend, value] of Object.entries(ap.costs)) {
        if (!SPENDS.includes(spend)) {
          errors.push(`ap.costs: "${spend}" isn't something AP pays for (${SPENDS.join(', ')}).`);
        } else if (spend === 'climb' && value === NEVER) {
          continue; // nothing low is climbed in this system (L-758)
        } else if (!whole(value)) {
          errors.push(
            `ap.costs.${spend} must be a whole number from 0 to ${MAX_COST}` +
              (spend === 'climb' ? ', or "never" to switch climbing off.' : '.')
          );
        }
      }
    }
  }
  if (ap.tiers !== undefined) {
    if (!isObject(ap.tiers)) errors.push('ap.tiers must be { minor, standard, major }.');
    else {
      for (const [tier, value] of Object.entries(ap.tiers)) {
        if (!TIER_NAMES.includes(tier)) {
          errors.push(`ap.tiers: "${tier}" isn't a tier (${TIER_NAMES.join(', ')}).`);
        } else if (!whole(value)) {
          errors.push(`ap.tiers.${tier} must be a whole number from 0 to ${MAX_COST}.`);
        }
      }
      const t = settingsOf(system).tiers;
      if (t.minor > t.standard || t.standard > t.major) {
        errors.push('ap.tiers must rise: minor, then standard, then major.');
      }
    }
  }
  if (ap.keepLimit !== undefined && ap.keepLimit !== null && !whole(ap.keepLimit, MAX_POOL)) {
    errors.push(`ap.keepLimit must be a whole number from 0 to ${MAX_POOL}, or null for none.`);
  }
}

// AP settings left on a system with AP off (L-838): kept, unused.
function offWarnings(system) {
  const out = [];
  const sheet = (isObject(system.sheet) && system.sheet) || {};
  const unused = ' is kept but unused: AP is off (ap: false).';
  if (sheet.ap !== undefined) out.push('sheet.ap' + unused);
  for (const part of ['traits', 'conditions']) {
    (Array.isArray(sheet[part]) ? sheet[part] : []).forEach((item, i) => {
      if (!isObject(item)) return;
      if (item.costs !== undefined) out.push(`sheet.${part}[${i}].costs` + unused);
      if (isObject(item.modifiers) && item.modifiers.ap !== undefined) {
        out.push(`sheet.${part}[${i}].modifiers.ap` + unused);
      }
    });
  }
  const combat = isObject(system.modules) && isObject(system.modules.combat);
  const attacks = combat && Array.isArray(system.modules.combat.attacks);
  (attacks ? system.modules.combat.attacks : []).forEach((a, i) => {
    if (isObject(a) && a.ap !== undefined) out.push(`modules.combat.attacks[${i}].ap` + unused);
  });
  return out;
}

/** Whether an attack's, a door's or a feature's own `ap` will do. */
function ownCostOk(value) {
  return value === undefined || (Number.isInteger(value) && value >= 1 && value <= MAX_COST);
}

/**
 * A system written before AP, turned into one on AP (MG1): `sheet.speed`
 * becomes `sheet.ap`, `modifiers.speed` becomes `modifiers.ap`, and combat's
 * `economy` goes (AP pays for actions and reactions). Returns `{ system,
 * warnings }`: a copy, and what was changed, or the same one untouched.
 */
function convert(input) {
  if (!isObject(input)) return { system: input, warnings: [] };
  const warnings = [];
  let s = input;
  const touch = () => {
    if (s === input) s = copyOf(input);
    return s;
  };
  const sheet = isObject(input.sheet) ? input.sheet : null;
  if (sheet && sheet.speed !== undefined) {
    touch();
    if (s.sheet.ap === undefined) {
      s.sheet.ap = s.sheet.speed;
      warnings.push(
        'sheet.speed is now sheet.ap, the pool of action points a turn (L-830): moved there, ' +
          'at the same number. A square of movement costs 1 AP, so movement is as it was.'
      );
    } else {
      warnings.push('sheet.speed is retired (L-830): sheet.ap is the pool; speed dropped.');
    }
    delete s.sheet.speed;
  }
  for (const part of ['traits', 'conditions']) {
    ((sheet && Array.isArray(sheet[part]) && sheet[part]) || []).forEach((item, i) => {
      if (!isObject(item) || !isObject(item.modifiers) || item.modifiers.speed === undefined) {
        return;
      }
      touch();
      const mods = s.sheet[part][i].modifiers;
      if (mods.ap === undefined) mods.ap = mods.speed;
      delete mods.speed;
      warnings.push(
        `sheet.${part}[${i}] (${item.id}): modifiers.speed is now modifiers.ap, the same number ` +
          'added to the pool (L-830).'
      );
    });
  }
  // Conditions' flags from before AP (L-834): noAction empties the pool,
  // noMove makes moving cost 'never'.
  ((sheet && Array.isArray(sheet.conditions) && sheet.conditions) || []).forEach((c, i) => {
    if (!isObject(c) || (c.noAction === undefined && c.noMove === undefined)) return;
    touch();
    const out = s.sheet.conditions[i];
    const said = [];
    if (out.noAction === true && out.ap === undefined) {
      out.ap = 0;
      said.push('noAction is now ap: 0 (no AP while it lasts)');
    }
    if (out.noMove === true && out.ap !== 0) {
      out.costs = { ...(isObject(out.costs) ? out.costs : {}), move: NEVER, difficult: NEVER };
      said.push("noMove is now costs { move: 'never', difficult: 'never' }");
    }
    delete out.noAction;
    delete out.noMove;
    warnings.push(
      `sheet.conditions[${i}] (${c.id}): ` +
        (said.length ? said.join('; ') : 'noAction and noMove are retired; dropped') +
        ' (L-834).'
    );
  });
  const combat = isObject(input.modules) && isObject(input.modules.combat) && input.modules.combat;
  if (combat && combat.economy !== undefined) {
    touch();
    const e = combat.economy;
    delete s.modules.combat.economy;
    const unusual =
      isObject(e) &&
      ((e.actions !== undefined && e.actions !== 1) ||
        (e.reactions !== undefined && e.reactions !== 1) ||
        (e.quick !== undefined && e.quick !== 0));
    warnings.push(
      'modules.combat.economy is retired (L-830): every action and reaction is paid in AP, ' +
        'from ap.costs.' +
        (unusual
          ? " Its actions, reactions or quick actions per turn weren't one each: set ap.costs " +
            'so a turn affords what it should.'
          : '')
    );
  }
  return { system: s, warnings };
}

// The modifiers and cost overrides a character's held traits and current
// conditions bring: [{ ap?, costs? }].
function bringsOf(system, sheet, conditionsHeld) {
  const out = [];
  const traits = new Set((sheet && Array.isArray(sheet.traits) && sheet.traits) || []);
  for (const trait of (system && system.sheet && system.sheet.traits) || []) {
    if (traits.has(trait.id) && isObject(trait.costs)) out.push(trait.costs);
  }
  for (const condition of conditionsHeld || []) {
    if (condition && isObject(condition.costs)) out.push(condition.costs);
  }
  return out;
}

/**
 * What a spend costs a character (CT2): the system's cost (or the attack's,
 * door's or feature's own), then each held trait's and condition's override
 * for it, set costs first, then multiples. `spend` is one of SPENDS; `own`
 * the thing's own `ap`, if any; `conditionsHeld` the system's conditions on
 * the character (./conditions.js activeOn).
 */
function costOf(system, sheet, spend, { own, conditionsHeld } = {}) {
  let cost = Number.isInteger(own) ? own : settingsOf(system).costs[spend];
  if (cost === undefined) return null;
  if (cost === NEVER) return Infinity; // the system's own word: no trait changes it
  const overrides = bringsOf(system, sheet, conditionsHeld)
    .map((costs) => costs[spend])
    .filter((v) => v !== undefined);
  overrides
    .filter((v) => whole(v))
    .forEach((v) => {
      cost = v;
    });
  overrides
    .filter((v) => !whole(v))
    .forEach((v) => {
      cost = applyOverride(cost, v);
    });
  return cost;
}

/**
 * A character's prices (L-832): `of(spend, own)` what a spend costs them,
 * with their traits and current conditions; `move`, `difficult`, `climb`
 * (something low on the way, L-758) and `door(door)` (its own `ap` first) for the paths on a battle map
 * (layers.pathOptions).
 */
function pricesOf(system, sheet) {
  const held = conditions.activeOn(system, sheet).map((a) => a.condition);
  const of = (spend, own) => costOf(system, sheet, spend, { own, conditionsHeld: held });
  return {
    of,
    move: of('move'),
    difficult: of('difficult'),
    climb: of('climb'),
    door: (door) => of('door', door && door.ap),
  };
}

/**
 * The line for an action AP can't pay for (CT4): "An attack costs 10 AP;
 * you have 6."
 */
function shortLine(what, cost, left) {
  const What = what.charAt(0).toUpperCase() + what.slice(1);
  // One its conditions forbid (L-834: 'never').
  if (!Number.isFinite(cost)) return `${What} isn't possible for you now.`;
  return `${What} costs ${cost} AP; you have ${left}.`;
}

/** What a typed action of a tier costs (CT3): standard for any other. */
function tierCost(system, tier) {
  const tiers = settingsOf(system).tiers;
  return tiers[TIER_NAMES.includes(tier) ? tier : 'standard'];
}

module.exports = {
  rulesView,
  COSTS,
  SPENDS,
  TIERS,
  TIER_NAMES,
  DEFAULT_POOL,
  MAX_POOL,
  MAX_COST,
  isOff,
  settingsOf,
  check,
  checkCosts,
  ownCostOk,
  convert,
  costOf,
  pricesOf,
  shortLine,
  tierCost,
};
