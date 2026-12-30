'use strict';

/**
 * "What's here?" on a battle map (#672): the facts of one square, or one
 * door, as the save knows them, for the GM to describe and for nothing else.
 * Only what the save may know is gathered: a square it has seen, the things
 * on it, its door's state for this save, a hazard there only while in sight,
 * someone standing there only while in sight, the area it lies in, how far
 * it is and the cover it gives from where the player stands; and whether it
 * is in sight now or only remembered.
 *
 *   lookAt(canonWorld, save, { cell } | { door } | { object } | { person },
 *          { known, inSight })
 *     → { refused }                         nothing to look at
 *     | { at, inSight, facts, empty, line } the square's facts as lines;
 *                                          `empty` when nothing is there,
 *                                          `line` the rules' plain line for it
 *
 * `known` and `inSight` are squares keyed "x,y" (./seen.js). Someone
 * (`person`, L-742) is looked at on their square, only while in sight. Perception
 * (finding what is hidden there) can add to the facts later, here.
 *
 * Pure.
 */

const maps = require('../loom-canon/maps');
const mapDoors = require('../loom-canon/doors');
const mapObjects = require('../loom-canon/objects');
const hazards = require('../loom-canon/hazards');
const mapAreas = require('../loom-canon/map-areas');
const combat = require('../loom-modules/combat');
const placed = require('../loom-modules/items/placed');
const mapPaths = require('../loom-canon/map-paths');
const materials = require('../loom-canon/materials');
const { doorStatesOf, objectStatesOf, doorSides } = require('./steps');

const key = (c) => c.x + ',' + c.y;
const coords = (c) => '(' + c.x + ', ' + c.y + ')';

// What covers a square, if anything (L-928: from the map's geometry).
const obstacleAt = maps.blockerAt;

const KIND = {
  solid: 'blocks the way and the view',
  low: 'low: it blocks the way',
  difficult: 'hard going',
};

// What an object is, as the save knows it (L-926): its name and kind, what it
// looks like, its state, what it holds only once opened, what can be done
// with it. Never what unlocks it or how hard its lock is.
function objectFacts(world, map, object, save) {
  const name = mapObjects.nameOf(object);
  const state = mapObjects.stateOf(object, objectStatesOf(save, map.id));
  const facts = [
    'An object: ' + name + (object.description ? ', ' + object.description : '') + '.',
  ];
  if (object.container) {
    if (state === 'locked') facts.push('It is locked.');
    else if (state === 'closed') facts.push('It is closed.');
    else {
      const holds = placed.tells(world, save, map, object, mapObjects.contentsOf(object));
      facts.push(
        'It is ' +
          (mapObjects.searches(object) ? 'searched' : 'open') +
          ': ' +
          (holds ? 'it holds ' + holds + '.' : 'it is empty.')
      );
    }
  }
  const doing = (object.actions || []).map((a) => (a.name || a.id).toLowerCase());
  if (doing.length) facts.push('It can be used: ' + doing.join(', ') + '.');
  return facts;
}

function lookAt(canonWorld, save, target, { known, inSight } = {}) {
  const { map, cell: here, point: herePoint } = maps.positionOf(canonWorld, save);
  if (!map) return { refused: "There's no map here to look at." };
  const states = doorStatesOf(save, map.id);
  const sees = (c) => !inSight || Boolean(inSight[key(c)]);
  const knows = (c) => !known || Boolean(known[key(c)]);

  if (target.door) {
    const door = mapDoors.doorOf(map, target.door);
    if (!door || !doorSides(door).some(knows)) return { refused: "You haven't seen that door." };
    const now = doorSides(door).some(sees);
    const name = door.name || 'a door';
    return {
      at: name,
      inSight: now,
      facts: ['A door: ' + name + ', ' + mapDoors.stateOf(door, states) + '.'],
      empty: false,
    };
  }

  // Someone standing on the map (L-742): their square's facts, only while
  // they are in sight; never someone unseen.
  if (target.person) {
    const person = maps
      .standingAt(canonWorld, maps.hostOf(canonWorld, save))
      .find((c) => c.id === target.person);
    if (!person || !knows(person.cell) || !sees(person.cell)) {
      return { refused: "You don't see them from here." };
    }
    return {
      ...lookAt(canonWorld, save, { cell: person.cell }, { known, inSight }),
      at: person.name,
    };
  }

  if (target.object) {
    const object = mapObjects.objectOf(map, target.object);
    const squares = object ? mapObjects.squaresOf(map, object) : [];
    if (!object || !squares.some(knows)) return { refused: "You haven't seen that." };
    return {
      at: mapObjects.nameOf(object),
      inSight: squares.some(sees),
      facts: objectFacts(canonWorld, map, object, save),
      empty: false,
    };
  }

  const cell = target.cell;
  if (!maps.inBounds(map, cell)) return { refused: "That's off the map." };
  if (!knows(cell)) return { refused: "You haven't seen that spot." };
  const now = sees(cell);
  const facts = [];
  const there = maps.at(map, cell);
  if (there.feature) facts.push('A feature: ' + there.feature.name + '.');
  if (there.exit) facts.push('A way out: ' + there.exit.name + '.');
  if ((map.entries || []).some((e) => e.x === cell.x && e.y === cell.y) && !there.exit) {
    facts.push('Where people come in.');
  }
  // Objects on it (L-926): what they are; one that blocks isn't said twice.
  const objectsHere = mapObjects
    .allOf(map)
    .filter((o) => mapObjects.squaresOf(map, o).some((s) => s.x === cell.x && s.y === cell.y));
  // Decor only dresses the room (L-945): said when it's all there is.
  const decorHere = objectsHere.filter((o) => materials.isDecor(o));
  objectsHere
    .filter((o) => !materials.isDecor(o))
    .forEach((o) => facts.push(...objectFacts(canonWorld, map, o, save)));
  const obstacle = obstacleAt(map, cell);
  if (obstacle && !objectsHere.some((o) => o.id === obstacle.id)) {
    facts.push(
      'An obstacle: ' +
        (obstacle.name || 'something') +
        ' (' +
        (KIND[obstacle.kind] || obstacle.kind) +
        ').'
    );
  }
  // What lies there to pick up (L-773), on a map as far as it has been found.
  const lying = placed
    .lyingOn(map, save)
    .filter((entry) => maps.sameCell(placed.squareOf(map, entry), cell));
  if (lying.length) facts.push('Lying there: ' + placed.said(canonWorld, lying) + '.');
  // Doors along its sides, as this save left them.
  mapDoors
    .doorsOf(map)
    .filter((d) => doorSides(d).some((s) => s.x === cell.x && s.y === cell.y))
    .forEach((d) =>
      facts.push(
        'A door beside it: ' + (d.name || 'a door') + ', ' + mapDoors.stateOf(d, states) + '.'
      )
    );
  // A hazard, only while it is in sight (L-815).
  if (now && inSight) {
    hazards
      .seenOn(map, inSight, states)
      .filter(({ squares: sq }) => sq.includes(key(cell)))
      .forEach(({ hazard }) =>
        facts.push(
          'A hazard: ' + hazard.name + (hazard.description ? ', ' + hazard.description : '') + '.'
        )
      );
  }
  // Someone standing there, only while in sight (L-642).
  if (now) {
    const host = maps.hostOf(canonWorld, save);
    maps
      .standingAt(canonWorld, host)
      .filter((c) => c.cell.x === cell.x && c.cell.y === cell.y)
      .forEach((c) => {
        const down = combat.play.downOf(save, c.id);
        facts.push(
          'Someone there: ' +
            c.name +
            (c.description ? ', ' + c.description : '') +
            (down ? ' (' + down + ')' : '') +
            '.'
        );
      });
  }
  if (!facts.length && decorHere.length) {
    const named = decorHere.map((o) => mapObjects.nameOf(o));
    facts.push('Dressing: ' + named.join(', ') + '.');
  }
  const empty = !facts.length;
  const area = mapAreas.areaAt(map, cell);
  if (area) facts.push('It is in ' + area.name + '.');
  const steps = Math.max(Math.abs(cell.x - here.x), Math.abs(cell.y - here.y));
  facts.push(
    steps === 0
      ? 'It is where the player stands.'
      : steps === 1
        ? 'It is beside the player.'
        : // How far, in feet, from where the player stands (L-922).
          'It is ' +
          Math.round(mapPaths.feetBetween(herePoint ? { point: herePoint } : here, cell)) +
          ' ft from the player.'
  );
  if (steps > 0) {
    const cover = combat.position.coverOf(
      map,
      states,
      maps.viewerOf(canonWorld, save) || here,
      cell
    );
    if (cover) facts.push('From where the player stands, it is behind ' + cover + ' cover.');
  }
  return {
    at: coords(cell),
    inSight: now,
    facts,
    empty,
    line: empty
      ? (now ? '' : 'When you last saw it: ') +
        (now ? 'Bare floor' : 'bare floor') +
        (area ? ', in ' + area.name : '') +
        '.'
      : null,
  };
}

// What a typed look names on the battle map (#672): a feature's, an exit's
// or someone's square, or a door; null when it names nothing there (an
// area, a place, nothing at all), for the turn to go on as before.
// Searching is a check (perception, later), not a look.
const LOOKING = ['look', 'examine', 'inspect'];
function lookTargetOf(canonWorld, save, proposedAction) {
  if (!LOOKING.includes(proposedAction.verb)) return null;
  const { map } = maps.positionOf(canonWorld, save);
  const target = (proposedAction.targets || [])[0];
  if (!map || typeof target !== 'string') return null;
  const named = (prefix, list) =>
    target.indexOf(prefix) === 0
      ? (list || []).find((item) => item.id === target.slice(prefix.length)) || null
      : null;
  const thing = named('feature:', map.features) || named('exit:', map.exits);
  if (thing) return { cell: { x: thing.x, y: thing.y } };
  const door = named('door:', mapDoors.doorsOf(map));
  if (door) return { door: door.id };
  const object = named('object:', mapObjects.allOf(map));
  if (object) return { object: object.id };
  const person = maps
    .standingAt(canonWorld, maps.hostOf(canonWorld, save))
    .find((c) => c.id === target);
  return person ? { cell: { x: person.cell.x, y: person.cell.y } } : null;
}

module.exports = { lookAt, lookTargetOf };
