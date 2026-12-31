'use strict';

/**
 * The trade module's settings (planning/businesses.md §3.1, RB3, RB4, RB7,
 * RB15; L-781 / #1149): a system's `modules.trade`, checked when the system is
 * saved.
 *
 *   buyShare    what a trader pays for a thing, as a share of its value (0.5);
 *               a trader may have their own (../../loom-canon/business.js)
 *   haggle      the check that brings a trader's prices down, or null: prices
 *               are what they are. { check, dc, discounts? }:
 *                 check      { skill } or { attribute }: what is rolled
 *                 dc         the rung on the system's ladder it is rolled against
 *                 discounts  the share taken off by degree, from 0 to 0.9
 *                            (criticalSuccess 0.2, success and successAtCost
 *                            0.1, none on a failure)
 *   bedInTown   whether a long rest in a settlement needs a bed (true)
 *
 * Left out, a system trades by the defaults with no haggling; `false` leaves
 * the module off: nobody has a shop.
 *
 *   isOff(system)       whether it is off
 *   settingsOf(system)  the settings in play, defaults filled in, or null
 *   check               the settings, for ../../loom-canon/systems.js
 *
 * Pure.
 */

const KEYS = ['buyShare', 'haggle', 'bedInTown'];
const HAGGLE_KEYS = ['check', 'dc', 'discounts'];
const DEGREES = ['criticalSuccess', 'success', 'successAtCost', 'failure', 'criticalFailure'];
const MAX_DISCOUNT = 0.9;
const DEFAULTS = Object.freeze({
  buyShare: 0.5,
  bedInTown: true,
  discounts: Object.freeze({
    criticalSuccess: 0.2,
    success: 0.1,
    successAtCost: 0.1,
    failure: 0,
    criticalFailure: 0,
  }),
});

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isShare = (n, most = 1) => Number.isFinite(n) && n >= 0 && n <= most;
const givenBy = (system) => system && system.modules && system.modules.trade;

/** Whether the system leaves the module off. */
const isOff = (system) => givenBy(system) === false;

/** The settings in play, with the defaults filled in; null when the module is off. */
function settingsOf(system) {
  if (isOff(system)) return null;
  const own = isObject(givenBy(system)) ? givenBy(system) : {};
  return {
    buyShare: isShare(own.buyShare) ? own.buyShare : DEFAULTS.buyShare,
    haggle: isObject(own.haggle)
      ? { ...own.haggle, discounts: { ...DEFAULTS.discounts, ...own.haggle.discounts } }
      : null,
    bedInTown: typeof own.bedInTown === 'boolean' ? own.bedInTown : DEFAULTS.bedInTown,
  };
}

/** What's wrong with a system's `modules.trade`, each named into `errors`. */
function check(settings, { system, errors, at = 'modules.trade' }) {
  if (settings === false) return;
  if (!isObject(settings)) {
    errors.push(`${at} must be the trade module's settings, or false: nobody has a shop.`);
    return;
  }
  for (const key of Object.keys(settings)) {
    if (!KEYS.includes(key)) {
      errors.push(`${at}: "${key}" isn't a trade setting (${KEYS.join(', ')}).`);
    }
  }
  if (settings.buyShare !== undefined && !isShare(settings.buyShare)) {
    errors.push(`${at}.buyShare must be a share of a thing's value, from 0 to 1.`);
  }
  if (settings.bedInTown !== undefined && typeof settings.bedInTown !== 'boolean') {
    errors.push(`${at}.bedInTown must be true or false.`);
  }
  if (settings.haggle !== undefined && settings.haggle !== null) {
    checkHaggle(settings.haggle, { system, errors, at: `${at}.haggle` });
  }
}

function checkHaggle(haggle, { system, errors, at }) {
  if (!isObject(haggle)) {
    errors.push(`${at} must be { check, dc, discounts? }, or null: no haggling.`);
    return;
  }
  for (const key of Object.keys(haggle)) {
    if (!HAGGLE_KEYS.includes(key)) {
      errors.push(`${at}: "${key}" isn't part of haggling (${HAGGLE_KEYS.join(', ')}).`);
    }
  }
  const sheet = (system && system.sheet) || {};
  const ids = (list) => new Set((list || []).map((x) => x && x.id));
  const skills = (sheet.optional || []).includes('skills') ? ids(sheet.skills) : new Set();
  const { check: roll, dc, discounts } = haggle;
  if (!isObject(roll) || (!roll.skill && !roll.attribute)) {
    errors.push(`${at}.check must be { skill } or { attribute }.`);
  } else if (roll.skill !== undefined && !skills.has(roll.skill)) {
    errors.push(`${at}.check.skill "${roll.skill}" isn't one of the system's skills.`);
  } else if (roll.skill === undefined && !ids(sheet.attributes).has(roll.attribute)) {
    errors.push(`${at}.check.attribute "${roll.attribute}" isn't one of the system's attributes.`);
  }
  const rungs = (((system && system.checks) || {}).ladder || []).map((r) => r && r.name);
  if (!rungs.includes(dc)) {
    errors.push(`${at}.dc must be a rung on the ladder (${rungs.join(', ')}).`);
  }
  if (discounts === undefined) return;
  if (!isObject(discounts)) {
    errors.push(`${at}.discounts must map degrees to the share taken off.`);
    return;
  }
  for (const [degree, share] of Object.entries(discounts)) {
    if (!DEGREES.includes(degree)) {
      errors.push(`${at}.discounts: "${degree}" isn't a degree (${DEGREES.join(', ')}).`);
    } else if (!isShare(share, MAX_DISCOUNT)) {
      errors.push(`${at}.discounts.${degree} must be a share from 0 to ${MAX_DISCOUNT}.`);
    }
  }
}

module.exports = { KEYS, DEFAULTS, isOff, settingsOf, check };
