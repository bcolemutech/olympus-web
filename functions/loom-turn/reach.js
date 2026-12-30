'use strict';

/**
 * Reaching what an action is aimed at (#673): examining or using something
 * needs the player beside it, and talking with someone needs them in sight
 * and within TALK_RANGE squares (L-757) (ADJUDICATE's reach rule,
 * `needsBeside` and `needsTalkRange`). When it's out of reach, the rules work
 * out the walk there, for the player to confirm before anything is spent:
 *
 *   reachPlan(canonWorld, save, proposedAction, known)
 *     → null                      nothing to reach (no target, in reach, a
 *                                 sight-only action, or nothing the rules
 *                                 know to walk to)
 *     | { refused }               the target can't be reached: unseen, or
 *                                 no way to a square it can be done from
 *     | { kind: 'map', name, cell, squares, feet, thisTurn, toward?, climbs? }
 *                                 on the battle map: the square to walk to
 *                                 (beside it; for talk, `toward` it: the
 *                                 cheapest to reach that is in range and
 *                                 sees it), how far (as movement counts) and
 *                                 whether it's reached this turn
 *     | { kind: 'town', name, placeId, placeName }
 *                                 in town, someone at another place: go there
 *
 * `known` is the squares the save knows, keyed "x,y" (./seen.js).
 *
 * Pure.
 */

const maps = require('../loom-canon/maps');
const sight = require('../loom-canon/sight');
const combat = require('../loom-modules/combat');
const mapPaths = require('../loom-canon/map-paths');
const { planStep, moverFor, doorStatesOf } = require('./steps');
const { needsBeside, needsTalkRange, TALK_RANGE, mapTarget } = require('./adjudicate');

const TRIES = 24;
// Moves walk there themselves; attacks have their own reach and range (the
// combat module); a fight's other actions are the rules' own.
const OWN_WAY =
  /^(move|go|walk|run|head|travel|approach|enter|leave|exit|step|return|follow|flee|attack|strike|shoot|hit|fight|dash|dodge|withdraw|ready|end-turn|continue|door|hazard|rest|wait)/;
const key = (c) => c.x + ',' + c.y;
const chebyshev = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

// The squares beside some target squares (and on them, for a feature or an
// exit), nearest the player first.
function besideSquares(map, squares, from, standOn) {
  const out = new Map();
  for (const sq of squares) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (!standOn && !dx && !dy) continue;
        const c = { x: sq.x + dx, y: sq.y + dy };
        if (!maps.inBounds(map, c)) continue;
        out.set(key(c), c);
      }
    }
  }
  return [...out.values()].sort(
    (a, b) =>
      chebyshev(a, from) - chebyshev(b, from) ||
      (a.x - from.x) ** 2 + (a.y - from.y) ** 2 - ((b.x - from.x) ** 2 + (b.y - from.y) ** 2) ||
      a.y - b.y ||
      a.x - b.x
  );
}

// The squares someone can be talked to from (L-757), the cheapest to walk to
// first: known, free, within TALK_RANGE and seeing them. Those only a closed
// door leads to come last, the nearest first.
function* talkSquares(canonWorld, save, map, squares, known) {
  const { cell: from, point } = maps.positionOf(canonWorld, save);
  const costTo = mapPaths.costsFrom(moverFor(canonWorld, save, map, { known }), point);
  const taken = new Set(
    maps.standingAt(canonWorld, maps.hostOf(canonWorld, save)).map((p) => key(p.cell))
  );
  const out = [];
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const c = { x, y };
      if (!squares.some((s) => chebyshev(s, c) <= TALK_RANGE)) continue;
      if (taken.has(key(c)) || (known && !known[key(c)])) continue;
      const cost = costTo(c);
      out.push({ c, weight: cost ? cost.weight : Infinity, spot: cost ? cost.spot : null });
    }
  }
  out.sort(
    (a, b) =>
      (a.weight === b.weight ? 0 : a.weight - b.weight) ||
      chebyshev(a.c, from) - chebyshev(b.c, from) ||
      a.c.y - b.c.y ||
      a.c.x - b.c.x
  );
  const doors = doorStatesOf(save, map.id);
  const eyes = maps.viewerOf(canonWorld, save);
  for (const { c, spot } of out) {
    const viewer = { ...eyes, cell: c, point: spot || undefined };
    if (squares.some((s) => sight.sees(map, viewer, s, doors))) yield c;
  }
}

function mapPlan(canonWorld, save, proposedAction, known) {
  const { map, cell: from } = maps.positionOf(canonWorld, save);
  if (!map) return null;
  const inFight = Boolean(combat.play.fightOf(save));
  const talking = needsTalkRange(proposedAction.verb, inFight);
  if (!talking && !needsBeside(proposedAction.verb, inFight)) return null;
  const range = talking ? TALK_RANGE : 1;
  const inSight = sight.inSight(map, maps.viewerOf(canonWorld, save), doorStatesOf(save, map.id));
  for (const target of proposedAction.targets || []) {
    const thing = mapTarget(canonWorld, save, map, target);
    if (!thing || thing.door) continue;
    if (!thing.squares.some((s) => inSight[key(s)])) return null; // ADJUDICATE says so
    if (thing.squares.some((s) => chebyshev(s, from) <= range)) return null; // in reach
    const squares = talking
      ? talkSquares(canonWorld, save, map, thing.squares, known)
      : besideSquares(map, thing.squares, from, !thing.person).filter(
          (c) => !known || known[key(c)]
        );
    let tries = 0;
    for (const c of squares) {
      if (tries++ >= TRIES) break;
      if (c.x === from.x && c.y === from.y) return null;
      const step = planStep(canonWorld, save, { cell: c }, known);
      if (step.refused || step.exit) continue;
      const rest = (step.turn.plan && step.turn.plan.path) || [];
      return {
        kind: 'map',
        name: thing.name,
        cell: c,
        squares: (step.walked || []).length + rest.length,
        // How far, in feet (L-922).
        feet: step.feet,
        thisTurn: !step.turn.plan,
        // What the way climbs over (L-758).
        ...(step.climbs ? { climbs: step.climbs } : {}),
        ...(talking ? { toward: true } : {}),
      };
    }
    return { refused: "There's no way to " + thing.name + ' from here.' };
  }
  return null;
}

// In town: someone at another place in it (a character's `placeId`).
function townPlan(canonWorld, save, proposedAction) {
  const { verb } = proposedAction;
  if (save.mapId || !(needsBeside(verb, false) || needsTalkRange(verb, false))) return null;
  for (const target of proposedAction.targets || []) {
    const person = (canonWorld.characters || {})[target];
    if (!person || person.retired || !person.placeId) continue;
    const place = (canonWorld.places || {})[person.placeId];
    if (!place || place.locationId !== save.location) continue;
    if (save.placeId === place.id) return null;
    return { kind: 'town', name: person.name, placeId: place.id, placeName: place.name };
  }
  return null;
}

function reachPlan(canonWorld, save, proposedAction, known) {
  if (OWN_WAY.test(String(proposedAction.verb || ''))) return null;
  return (
    mapPlan(canonWorld, save, proposedAction, known) || townPlan(canonWorld, save, proposedAction)
  );
}

module.exports = { reachPlan };
