'use strict';

/**
 * A guard sees a crime (planning/npc-types.md §4.4, RU2, RU4, RF2, RF5;
 * L-753 / #1072): the one rule of people's types kept in code.
 *
 * INTERPRET is given the laws where the player stands (lawsNow) and marks an
 * action that breaks them, `params.crime: { law, kind }` (cleanCrime).
 * ADJUDICATE reads the crime (crimeOf: an attack on someone who isn't
 * hostile is violence, whatever INTERPRET said; a custom action an author
 * marked with a crime is that crime, L-756; so is taking what is someone's,
 * or robbing the fallen, L-774), and everyone with an active
 * type that enforces the law (a guard's) who has the player in sight
 * responds (respond), through wary figures (../loom-modules/combat/wary.js):
 *
 *   violence   they turn hostile at once (`sides.{id}`), and a fight starts
 *              where there is a battle map
 *   any other  they turn wary, with their type's challenge (RF5): the
 *              player can answer it, give in, pay or run; attacking them, or
 *              failing its check, turns them hostile, as for any wary figure
 *
 * The outcome gains `lawResponse: { by: [ids], law, kind: 'violence' |
 * 'challenge' }`, and NARRATE must narrate it (lawSection), by the guards'
 * rules and their own (a fine, an arrest, a corrupt guard's bribe).
 *
 * In sight: on a battle map, those standing on it whose square the player
 * sees (a group of figures acts as one: if one of it sees, all respond);
 * elsewhere, those at the same place in town, or at the location when the
 * player is at none. A type set aside in the save (L-752) gives nothing, so
 * a guard whose guard type is set aside doesn't respond; nor does anyone of
 * the player's party, or anyone down.
 *
 * Pure.
 */

const maps = require('../loom-canon/maps');
const sight = require('../loom-canon/sight');
const town = require('../loom-canon/town');
const npcTypes = require('../loom-canon/npc-types');
const checks = require('../loom-canon/checks');
const wary = require('../loom-modules/combat/wary');
const play = require('../loom-modules/combat/play');
const people = require('./people');

const KINDS = ['violence', 'other'];
const MAX_LAW = 160;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The laws where a save stands now: people.lawsHere at its position. */
function lawsNow(world, save) {
  const s = save || {};
  return people.lawsHere(world, {
    location: s.location || null,
    wild: !s.location && s.wild ? s.wild : null,
  });
}

/** INTERPRET's lines on the laws: what they are, and how to mark a crime. */
function interpretSection(world, save) {
  const laws = lawsNow(world, save);
  return (
    'LAWS HERE: ' +
    laws.text +
    '\nIf the action breaks these laws (taking what is not theirs, breaking in, harming ' +
    'someone, and the like), add params.crime: { "law": the law it breaks, in a few words, ' +
    '"kind": "violence" for attacking or harming someone, else "other" }. Attacking someone ' +
    'who is not hostile is violence. Leave params.crime out when no law is broken.\n\n'
  );
}

/** A crime as INTERPRET marked it, cleaned: `{ law, kind }`, or null. */
function cleanCrime(crime) {
  if (!isObject(crime)) return null;
  const law = typeof crime.law === 'string' ? crime.law.trim().slice(0, MAX_LAW) : '';
  const kind = KINDS.includes(crime.kind) ? crime.kind : 'other';
  return { law: law || (kind === 'violence' ? 'violence' : 'the law'), kind };
}

/**
 * The crime an action is, as ADJUDICATE rules it, or null: none for an
 * action turned down; an attack is violence when its target isn't hostile
 * (in `world`, as the save saw them before the turn), and no crime when they
 * are; a custom action carrying a crime (L-756) is that crime, and so is what
 * the rules say of taking something (L-774; ./item-actions.js); anything else
 * is what INTERPRET marked.
 */
function crimeOf(proposedAction, resolution, world) {
  if (!resolution || ['blocked', 'invalid_target', 'no_op'].includes(resolution.outcome)) {
    return null;
  }
  if (resolution.plain) return null;
  const params = (proposedAction && proposedAction.params) || {};
  const marked = cleanCrime(params.crime);
  if (play.isAttack(proposedAction.verb)) {
    const id =
      params.target ||
      (proposedAction.targets || []).find((t) => ((world && world.characters) || {})[t]);
    const target = id && ((world && world.characters) || {})[id];
    if (!target || target.side === 'hostile') return null;
    return {
      law: marked && marked.kind === 'violence' ? marked.law : 'violence',
      kind: 'violence',
    };
  }
  if (resolution.custom && isObject(resolution.custom.crime)) {
    return cleanCrime(resolution.custom.crime);
  }
  if (resolution.item) return cleanCrime(resolution.item.crime);
  return marked;
}

/**
 * Those who see the player (in `world` as withFigures gives it for `save`),
 * live and not down: see the module's note on sight.
 */
function witnesses(world, save) {
  const states = (save && save.figures) || {};
  const live = (c) => c && !c.retired && !(states[c.id] && states[c.id].down);
  const { map, cell } = maps.positionOf(world || {}, save);
  if (map && cell) {
    const host = maps.hostOf(world, save);
    const here = maps.standingAt(world, host);
    const seen = sight.inSight(
      map,
      maps.viewerOf(world, save),
      ((save && save.doors) || {})[map.id] || {}
    );
    // A group sees what any of it saw, even one felled by the blow.
    const sees = here.filter((c) => seen[c.cell.x + ',' + c.cell.y]);
    const groups = new Set(sees.filter((c) => c.figure).map((c) => c.figure));
    return here.filter((c) => live(c) && (sees.includes(c) || (c.figure && groups.has(c.figure))));
  }
  if (!save || !save.location || !(world.locations || {})[save.location]) return [];
  const { place } = town.positionOf(world, save);
  return Object.values(world.characters || {}).filter(
    (c) =>
      live(c) && c.locationId === save.location && (place ? c.placeId === place.id : !c.placeId)
  );
}

/** Whether someone enforces the law in this save: an active type that does, not set aside. */
function enforces(world, save, person) {
  return people.typesIn(world, save, person).active.some((t) => t.enforcesLaw);
}

/** Those who respond to a crime: the law's enforcers who see the player, not of the party. */
function respondersOf(world, save) {
  return witnesses(world, save).filter(
    (c) => (c.side || 'neutral') !== 'party' && enforces(world, save, c)
  );
}

/**
 * How the law responds to `crime` (in `world` as withFigures gives it for
 * `save`, the turn's own changes applied): `{ turned, lawResponse }`, where
 * `turned` is as wary.react's (`[{ id, name, side, was }]`), or null when
 * nobody responds. In a system without wary figures, a challenge turns them
 * hostile, as wary reads there.
 */
function respond(world, save, crime) {
  if (!crime) return null;
  const by = respondersOf(world, save);
  if (!by.length) return null;
  const kind = crime.kind === 'violence' ? 'violence' : 'challenge';
  const to = kind === 'violence' || !wary.isOn(checks.systemOf(world)) ? 'hostile' : wary.WARY;
  const turned = by
    .filter((c) => {
      const side = c.side || 'neutral';
      return side !== 'hostile' && side !== to;
    })
    .map((c) => ({ id: c.id, name: c.name, side: to, was: c.side || 'neutral' }));
  return { turned, lawResponse: { by: by.map((c) => c.id), law: crime.law, kind } };
}

/**
 * What NARRATE is told of the law's response (L-753), or null: what was
 * broken, who saw it and what they do, and each one's own rules, which win
 * (a corrupt guard's bribe). Figures of one group are told once.
 */
function lawSection(world, save, lawResponse, nameOfCheck = (c) => c.skill || c.attribute) {
  if (!lawResponse || !(lawResponse.by || []).length) return null;
  const characters = (world && world.characters) || {};
  const lines = [];
  const groups = new Set();
  for (const id of lawResponse.by) {
    const c = characters[id];
    if (!c) continue;
    if (c.figure && groups.has(c.figure)) continue;
    const ids = c.figure
      ? lawResponse.by.filter((o) => characters[o] && characters[o].figure === c.figure)
      : [id];
    if (c.figure) groups.add(c.figure);
    const name = c.figure ? String(c.name || id).replace(/\s+\d+$/, '') : c.name || id;
    const types = people.typesIn(world, save, c).active.filter((t) => t.enforcesLaw);
    const parts = [types.map((t) => t.label).join(', ') || 'Of the law'];
    if (lawResponse.kind === 'challenge') {
      const ch = c.challenge || npcTypes.lawChallengeOf(world, c);
      if (ch) {
        parts.push(
          'challenges: "' +
            ch.says +
            '"' +
            (ch.check
              ? ` (a failed ${nameOfCheck(ch.check)} check against them starts a fight)`
              : '')
        );
      }
    }
    const own = typeof c.rules === 'string' ? c.rules.trim() : '';
    if (own) parts.push(`their own rules, which win: ${own}`);
    lines.push('- ' + ids.join(', ') + ': ' + name + '. ' + parts.join('; ') + '.');
  }
  if (!lines.length) return null;
  const what =
    lawResponse.kind === 'violence'
      ? 'It was violence: they turn on the player at once and fight.'
      : 'They challenge the player: the player may answer, give in, pay or run; attacking ' +
        'them, or failing the challenge, starts a fight.';
  return (
    'THE LAW RESPONDS (decided: narrate it this turn): the player broke the law here (' +
    lawResponse.law +
    '), in sight of those below. ' +
    what +
    ' Play each by their types’ rules and their own (a fine, an arrest, or, where their own ' +
    'rules say so, a bribe):\n' +
    lines.join('\n')
  );
}

module.exports = {
  KINDS,
  lawsNow,
  interpretSection,
  cleanCrime,
  crimeOf,
  witnesses,
  enforces,
  respondersOf,
  respond,
  lawSection,
};
