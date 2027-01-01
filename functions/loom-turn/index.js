'use strict';

const loomCanon = require('../loom-canon');
const { makeWorldState, turnStateOf } = require('../loom-models');
const { interpretAction } = require('./interpret');
const {
  adjudicateAction,
  setOutWalk,
  passageAsked,
  cantAct,
  needsNoRoll,
  ACTED,
  rollDie,
  priceOf,
} = require('./adjudicate');
const { reachPlan } = require('./reach');
const { narrateResolution } = require('./narrate');
const { commitTurn } = require('./commit');
const { newlyDiscovered } = require('./discovery');
const { planStep, planDoor, doorStatesOf, OUT_OF_MOVEMENT, OUT_OF_AP } = require('./steps');
const seen = require('./seen');
const { recordOf, knownTo, added } = seen;
const { lookAt, lookTargetOf } = require('./looking');
const { lookAround, isAround } = require('./look-around');
const { enterCheck } = require('./entering');
const { planTownStep, walksTown, townPlanOf } = require('./town-steps');
const { lookInTown, townRecordOf, squaresOf: townSquaresOf } = require('./town-seen');
const { foundIn, knownWorld, UNKNOWN } = require('./town-found');
// Spoken lines kept with their words when rules' lines go before them (L-731).
const { relocate, withNarration } = require('./speakers');
const clock = require('../loom-canon/clock');
const maps = require('../loom-canon/maps');
const mapDoors = require('../loom-canon/doors');
const mapObjects = require('../loom-canon/objects');
const customs = require('./custom');
const moneyChanges = require('./money-changes');
const itemActions = require('./item-actions');
const trading = require('./trading');
const services = require('./services');
const storyItems = require('./item-changes');
const mapPaths = require('../loom-canon/map-paths');
const { systemOf } = require('../loom-canon/checks');
const { withAp } = require('../loom-canon/sheets');
const apRules = require('../loom-canon/ap');
const combat = require('../loom-modules/combat');
const frames = require('../loom-canon/frames');
const levelRules = require('../loom-modules/advancement/level-up');
const levelUps = require('./level-up');
const carried = require('../loom-modules/items/carried');
const { tokenTurn } = require('./player-token');
const { FieldValue } = require('firebase-admin/firestore');
const noticing = require('./noticing');

/**
 * Thrown by pipeline stages to signal a specific HttpsError code the
 * loomPlayTurn callable (functions/index.js) should surface to the client.
 */
const ENDED =
  'Your story has ended. Start a new character in this world: what this one changed stays.';

class LoomTurnError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'LoomTurnError';
    this.code = code;
  }
}

/**
 * Stage 1 — INTAKE (design doc §5).
 *
 * Loads the save and world state and validates ownership/world consistency.
 * Real from day one (not stubbed) — this is where "server owns truth" starts.
 *
 * @param {{ db: FirebaseFirestore.Firestore, uid: string, worldId: string, saveId: string }} params
 */
async function intake(params) {
  const { db, uid, worldId, saveId } = params;

  const saveRef = db.collection('loom_saves').doc(saveId);
  const saveSnap = await saveRef.get();
  if (!saveSnap.exists) {
    throw new LoomTurnError('not-found', 'Save not found.');
  }

  let stored = saveSnap.data();
  if (stored.ownerUid !== uid) {
    throw new LoomTurnError('permission-denied', 'This is not your save.');
  }
  if (stored.worldId !== worldId) {
    throw new LoomTurnError('failed-precondition', 'worldId does not match this save.');
  }

  // Static or Firestore-backed; only published worlds are playable. Re-checked
  // every turn so canon edits (canonVersion) reach the game on its next turn.
  const loaded = await loomCanon.loadWorld(worldId, { db });
  if (!loaded) {
    // A world taken back to draft (L-957): no turn is played, and the save
    // stays as it is until the world is published again.
    if (await loomCanon.isReworked(worldId, { db })) {
      throw new LoomTurnError('failed-precondition', loomCanon.REWORKED_MESSAGE);
    }
    throw new LoomTurnError('not-found', 'Unknown world.');
  }
  // Its items as they are from now on (L-772), written before anything reads them.
  stored = await settleItems(saveRef, stored, loaded);
  // The world from where the save stands (L-903; ../loom-canon/frames.js):
  // the lowest region map on its path as the world map, the save's fields
  // read from `at`.
  const framed = frames.frameOf(frames.playWorld(loaded), stored);
  // The world as this save sees it (L-824): its map's figures among the
  // characters, and everyone where the save has them.
  const canonWorld = combat.figures.withFigures(framed.view, framed.save);
  // The character's pool of action points, worked out for the world's system (L-811; L-832).
  const save = withAp(framed.save, systemOf(canonWorld), canonWorld);

  const worldStateRef = db.collection('loom_world_state').doc(worldId);
  const worldStateSnap = await worldStateRef.get();
  const worldState = worldStateSnap.exists ? worldStateSnap.data() : makeWorldState({ worldId });

  // On a battle map, the ground the save knows (./seen.js; L-635): typed
  // moves go only there, and the GM is told only what's on it (L-636).
  const known = save.mapId
    ? knownTo(canonWorld, save, (await recordOf(null, saveRef, save.mapId)).record)
    : null;

  // In a town with ground, the places the save has found there (L-673):
  // the GM knows only those, and moves go only to them.
  const found = save.location
    ? foundIn(canonWorld, save, (await townRecordOf(null, saveRef, save.location)).record)
    : null;

  return { save, saveRef, worldState, worldStateRef, canonWorld, known, found };
}

// A save from before items (L-772) has its list of names turned into them, and
// one begun before its world set any starting gear or money is given it, once: on
// its next turn, whatever that is, in a transaction of their own so that two
// turns at once can't give it twice. Returns the save as it now is.
async function settleItems(saveRef, stored, world) {
  if (stored.ended || !carried.settle(world, stored)) return stored;
  return saveRef.firestore.runTransaction(async (transaction) => {
    const fresh = (await transaction.get(saveRef)).data();
    const settled = carried.settle(world, fresh);
    if (!settled) return fresh;
    const { inventory, ...character } = fresh.character;
    transaction.update(saveRef, {
      ...Object.fromEntries(Object.entries(settled).map(([k, v]) => ['character.' + k, v])),
      ...(inventory !== undefined ? { 'character.inventory': FieldValue.delete() } : {}),
    });
    return { ...fresh, character: { ...character, ...settled } };
  });
}

/**
 * Runs the full §5 pipeline — INTAKE → INTERPRET → ADJUDICATE → NARRATE →
 * COMMIT — and returns the client-facing contract. The client never sees raw
 * state authority; only { narration, stateSummary, suggestedActions }.
 *
 * A turn is either typed text, or a structured action from the world map
 * (`action: { verb: 'move', target }`; L-331 / #393) or a battle map
 * (`action: { verb: 'move', cell: { x, y } }`; L-351). A structured move needs
 * no model to interpret it, so it skips INTERPRET's Gemini call, but it is
 * adjudicated, gated and narrated exactly like a typed one.
 *
 * Ending the turn (`action: { verb: 'end-turn' }`; L-611 / #441) needs no
 * model at all: it is adjudicated (movement and the action refilled) and
 * recorded with a plain line in place of narration.
 *
 * A step on a battle map (`action: { verb: 'move', cell }`, or `{ verb:
 * 'continue' }` to walk the plan; L-613 / #443) needs no model either: it is
 * worked out by the rules (./steps.js) inside a transaction, spends movement,
 * keeps the rest of the path as the plan, and answers with plain lines and
 * `step: { cell, ap, plan, lines }` (`ap` the AP left, L-832). Only a step that reaches an
 * exit goes on through the pipeline, to leave by it, narrated, and so does
 * one that walks into a hazard (L-815): stopped there, it is triggered and
 * narrated (`action: { verb: 'hazard', hazard }`), the step's lines first.
 * An attack chosen on the map (`action: { verb: 'attack', target, attack?,
 * subdue? }`; L-822) needs no model to read it; an attack in a fight that
 * neither starts nor ends it is the rules' lines and roll card, unnarrated.
 * What is done with items (`action: { verb: 'item', act, … }`; L-774) needs no
 * model either: the player's own things are moved as a step is, and picking
 * up, putting in a chest and searching the fallen are the rules' lines, told
 * by the GM only when the law answers a theft (./item-actions.js); out of
 * reach, the walk there is offered first, as for a typed action.
 * A step that ends in sight of a hostile, out of a fight, starts one, narrated
 * (`action: { verb: 'fight' }`; L-821), the step's lines first; an End turn
 * that ends a fight is narrated too. Opening or
 * closing a door beside the player (`{ verb: 'door', door, open }`; L-625 /
 * #450) is answered the same way. A step goes only to and over ground the
 * save knows (L-635 / #458). What it sees on the way, and from where it
 * stops, is added to what it has seen on the map (./seen.js; L-632 / #455),
 * in the same transaction.
 *
 * @param {{ db: FirebaseFirestore.Firestore, uid: string, worldId: string, saveId: string,
 *           actionText?: string, action?: { verb: 'move', target: string } }} params
 * @returns {Promise<{ narration: string, stateSummary: string, suggestedActions: string[] }>}
 */
// A structured `travel` action as the turn's words and proposed action (L-363).
function travelOf(action, canonWorld) {
  if (action.go === 'on' || action.go === 'stop') {
    return {
      actionText: action.go === 'on' ? 'go on with the journey' : 'stop the journey here',
      proposedAction: { verb: 'travel', targets: [], params: { go: action.go } },
    };
  }
  const id = typeof action.to === 'string' ? action.to : null;
  const point =
    action.to && typeof action.to === 'object' && action.to.point
      ? {
          mapId: action.to.mapId ? String(action.to.mapId) : undefined,
          point: { x: Number(action.to.point.x), y: Number(action.to.point.y) },
        }
      : null;
  const target = id && canonWorld.locations[id];
  return {
    actionText: 'travel across country to ' + (target ? target.name : id || 'a point on the map'),
    proposedAction: {
      verb: 'travel',
      targets: id ? [id] : [],
      params: { offRoad: true, ...(point ? { to: point } : {}) },
    },
  };
}

async function runTurnPipeline(params) {
  const { db, uid, worldId, saveId, action } = params;

  const { save, saveRef, worldState, worldStateRef, canonWorld, known, found } = await intake({
    db,
    uid,
    worldId,
    saveId,
  });
  // The player's token chosen in play (L-933): no AP, no time, and nothing
  // waiting dropped.
  if (action && action.verb === 'token') {
    return tokenTurn({ saveRef, canonWorld }, action.token);
  }

  // A question asked of a complicated action last turn (L-826; CB1): what the
  // player types next is read as the answer; anything they do drops it.
  const asked = save.asked || null;
  if (asked) await saveRef.update({ asked: FieldValue.delete() });
  // An action waiting on the player's say-so (#673): Do it plays it, and
  // anything else drops it.
  const pending = save.pending || null;
  const confirming = Boolean(action && action.verb === 'confirm');
  if (pending && !confirming) await saveRef.update({ pending: FieldValue.delete() });

  // A story that has ended (L-827: the character died) takes no more turns.
  if (save.ended) {
    return {
      narration: ENDED,
      stateSummary: save.recentSummary || '',
      suggestedActions: [],
      time: clock.timeView(clock.timeOf(save)),
      refused: true,
      ended: true,
    };
  }

  if (confirming) return confirmTurn(params, { save, saveRef, canonWorld }, pending);

  // Taking a level offered at a long rest (L-843): no model, no time.
  if (action && action.verb === 'levelUp') {
    return takeLevel({ saveRef, canonWorld }, action.choices);
  }

  // Dropping, wearing, wielding and stowing the player's own things (L-774):
  // the rules alone, at once.
  if (action && action.verb === 'item' && itemActions.isOwn(action.act)) {
    return moveOwnThings({ db, saveRef, canonWorld }, action);
  }

  // "What's here?" on a battle map (#672), and Look at anything on any map
  // (L-742): free, unrecorded.
  if (action && action.verb === 'look') {
    return lookTurn(
      params,
      { save, saveRef, canonWorld, known, found, worldState },
      lookTargetFrom(action)
    );
  }

  // Enter (L-742): onto a place's map from where the save stands, checked
  // first (./entering.js), then moved as moving there is.
  const entering =
    action && action.verb === 'enter'
      ? enterCheck(canonWorld, save, String(action.place || action.target || ''), found)
      : null;
  if (entering && entering.refused) return { ...refusal(save, entering.refused), refused: true };

  if (action && action.verb === 'end-turn') {
    const proposedAction = { verb: 'end-turn', targets: [], params: {} };
    const resolution = await adjudicateAction({ proposedAction, canonWorld, save, worldState });
    // A fight that ends with this turn is narrated (L-821; EN5); any other
    // End turn, rounds of a fight included, is plain lines.
    let resolution2 = resolution;
    // So is a round in which a named character acted (L-825; EN5): one
    // passage for it.
    const told =
      (resolution.fight && resolution.fight.ended) || (resolution.named || []).length
        ? await narrateResolution({
            actionText: 'end turn',
            proposedAction,
            resolution,
            canonWorld: knownWorld(canonWorld, save, found),
            save,
            worldState,
            saveRef,
            known,
          })
        : null;
    resolution2 = withFate(canonWorld, save, resolution, told);
    const endNarration = [resolution2.constraints.join(' '), told && told.narration]
      .filter(Boolean)
      .join(' ');
    return commitTurn({
      db,
      saveRef,
      worldStateRef,
      worldId,
      canonWorld,
      actionText: 'end turn',
      proposedAction,
      resolution: resolution2,
      narration: endNarration,
      // Its spoken lines (L-731), moved past the rules' lines before them.
      speakers: told ? relocate(told.speakers, told.narration, endNarration) : [],
      entityRefs: told ? told.entityRefs : [],
      inventedEntities: told ? told.inventedEntities : [],
      suggestedActions: told ? told.suggestedActions : [],
      moment: told ? told.moment : null,
      // Types set aside or restored (L-752), for those present.
      typeChanges: told ? told.typeChanges : [],
      // Things given and taken in the story (L-776).
      itemChanges: told ? told.itemChanges : [],
      // Money moved in it (L-763).
      moneyChanges: told ? told.moneyChanges : [],
      bed: told ? told.bed : null,
      present: told ? told.present : [],
    });
  }

  // Walking in a town with ground (L-662): to a point on the street, to a
  // place's door, or on along the plan, by the rules alone; reaching a door
  // goes in, narrated. "Walk there" plays out turns until it arrives.
  if (action && !action.enter && !entering && walksTown(canonWorld, save)) {
    const target = townTargetOf(action, canonWorld, save);
    if (target && target.placeId && found && !found.has(target.placeId)) {
      return refusal(save, UNKNOWN);
    }
    if (target && action.verb === 'walk-there') return walkThere(params, target);
    if (target) return townStep(params, target);
  }
  if (action && action.verb === 'walk-there') {
    return refusal(save, 'There are no streets to walk here.');
  }

  // A move on a battle map: to a square, to a point in feet (L-922), or on
  // along the plan.
  const gridPoint = action && action.point && save.mapId ? action.point : null;
  if (
    action &&
    (action.cell || gridPoint || action.verb === 'continue' || action.verb === 'door')
  ) {
    const target = action.cell
      ? { cell: action.cell }
      : gridPoint
        ? { point: gridPoint }
        : { plan: true };
    const step = await db.runTransaction(async (transaction) => {
      const fresh = withAp(
        (await transaction.get(saveRef)).data(),
        systemOf(canonWorld),
        canonWorld
      );
      // What the save has seen on its map: the ground it may walk (L-635),
      // and the record its new sight is added to (L-632).
      const found = fresh.mapId ? await recordOf(transaction, saveRef, fresh.mapId) : null;
      let planned =
        action.verb === 'door'
          ? planDoor(canonWorld, fresh, action.door, action.open)
          : planStep(canonWorld, fresh, target, found && knownTo(canonWorld, fresh, found.record));
      // In a fight, stepping out of a foe's reach draws its attack (L-823;
      // PS4); struck down, the walk stops there.
      const walk = planned.stations || planned.walked;
      const reacted =
        walk && (planned.cell || planned.exit)
          ? combat.play.walkReactions(canonWorld, fresh, walk, { dice: rollDie })
          : null;
      const struck = reacted
        ? {
            fight: reacted.fight,
            figures: reacted.figures,
            'character.sheet': reacted.sheet,
            ...(reacted.down ? { down: reacted.down } : {}),
          }
        : {};
      if (reacted) {
        if (reacted.reached < walk.length) {
          // Struck down on the way: it stops at the station it was struck
          // at, in feet (L-922).
          const went = walk.slice(0, reacted.reached);
          const last = went.length ? went[went.length - 1] : null;
          const from = fresh.cell;
          const walked = planned.stations
            ? mapPaths
                .squaresOf(went)
                .filter((sq, i) => i > 0 || sq.x !== from.x || sq.y !== from.y)
            : went;
          planned = {
            cell: last ? last.square || last : fresh.cell,
            point: last ? (last.square ? { x: last.x, y: last.y } : null) : fresh.gridPoint || null,
            turn: { ...planned.turn, plan: null },
            lines: reacted.lines,
            walked,
          };
        } else if (planned.cell) {
          planned = { ...planned, lines: reacted.lines.concat(planned.lines) };
        } else {
          // On to the way out: the blows written now, the leaving after.
          transaction.update(saveRef, struck);
          planned = { ...planned, reactionLines: reacted.lines };
        }
      }
      // A door opened on the way (L-624), or opened or closed by a tap
      // (L-625), stays so for this save.
      const door = planned.door || (planned.opened && { ...planned.opened, state: 'open' });
      if (planned.cell) {
        const doors = door
          ? {
              ...fresh.doors,
              [door.mapId]: { ...doorStatesOf(fresh, door.mapId), [door.doorId]: door.state },
            }
          : fresh.doors;
        const seen = added(
          found,
          canonWorld,
          { ...fresh, cell: planned.cell, doors },
          planned.walked,
          doorStatesOf(fresh, fresh.mapId)
        );
        // Wary figures turned by the areas walked into or the door opened
        // (L-392); those turned hostile in a fight join it.
        const here = maps.positionOf(canonWorld, fresh).map;
        const doorOf = door && here && mapDoors.doorOf(here, door.doorId);
        const turned = combat.wary.react(canonWorld, { ...fresh, cell: planned.cell, doors }, [
          ...combat.wary.walkEvents(here, fresh.cell, planned.walked),
          ...(doorOf
            ? combat.wary.doorEvents(
                door.doorId,
                mapDoors.stateOf(doorOf, doorStatesOf(fresh, door.mapId)),
                door.state,
                { keyed: true }
              )
            : []),
        ]);
        const sides = Object.fromEntries(turned.map((t) => ['sides.' + t.id, t.side]));
        // Hidden things now in sight get their passive check, once (L-927).
        const noticed = noticing.passive(
          canonWorld,
          {
            ...fresh,
            cell: planned.cell,
            gridPoint: planned.door ? fresh.gridPoint || null : planned.point || null,
            doors,
          },
          rollDie
        );
        const secrets = Object.fromEntries(noticed.mutations.map((m) => [m.path, m.value]));
        if (noticed.lines.length) {
          planned = { ...planned, lines: (planned.lines || []).concat(noticed.lines) };
        }
        const sided = combat.wary.withTurned({ ...fresh, cell: planned.cell, doors }, turned);
        const joined = turned.length
          ? combat.play.joinFight(
              combat.figures.withFigures(canonWorld, sided),
              { ...sided, ...(struck.fight ? { fight: struck.fight } : {}) },
              turned.filter((t) => t.side === 'hostile').map((t) => t.id),
              { dice: rollDie }
            )
          : null;
        if (turned.length) {
          planned = {
            ...planned,
            lines: (planned.lines || [])
              .concat(combat.wary.linesOf(turned))
              .concat(joined ? joined.lines : []),
            sides: sided.sides,
          };
        }
        transaction.update(
          saveRef,
          frames.withAt(canonWorld, fresh, {
            ...struck,
            ...(joined ? { fight: joined.mutations[0].value } : {}),
            ...sides,
            ...secrets,
            cell: planned.cell,
            // Where in it, in feet (L-922): a door opened or shut keeps it.
            gridPoint: planned.door ? fresh.gridPoint || null : planned.point || null,
            turn: planned.turn,
            ...(door ? { [`doors.${door.mapId}.${door.doorId}`]: door.state } : {}),
            updatedAt: FieldValue.serverTimestamp(),
          })
        );
        if (seen) transaction.set(seen.ref, seen.value);
      }
      // Where it now stands, for a fight it walked into sight of (L-821).
      const after = planned.cell
        ? {
            ...fresh,
            cell: planned.cell,
            gridPoint: planned.door ? fresh.gridPoint || null : planned.point || null,
            turn: planned.turn,
            ...(planned.sides ? { sides: planned.sides } : {}),
            ...(door
              ? {
                  doors: {
                    ...fresh.doors,
                    [door.mapId]: { ...doorStatesOf(fresh, door.mapId), [door.doorId]: door.state },
                  },
                }
              : {}),
          }
        : fresh;
      return { ...planned, summary: fresh.recentSummary || '', after };
    });
    if (step.fall) {
      // Walked off a drop (L-923): a fall, narrated.
      const fell = await runTurnPipeline({
        ...params,
        action: { verb: 'fall', feet: step.fall.feet },
      });
      const lines = step.lines || [];
      return {
        ...withNarration(fell, [lines.join(' '), fell.narration].filter(Boolean).join(' ')),
        step: {
          cell: step.cell,
          point: step.point || null,
          ap: step.turn.ap,
          plan: step.turn.plan,
          lines,
          fall: step.fall.feet,
        },
      };
    }
    if (step.hazard) {
      // Walked into a hazard (L-815): it triggers, narrated.
      const struck = await runTurnPipeline({
        ...params,
        action: { verb: 'hazard', hazard: step.hazard.id, name: step.hazard.name },
      });
      const lines = step.lines || [];
      return {
        ...withNarration(struck, [lines.join(' '), struck.narration].filter(Boolean).join(' ')),
        step: {
          cell: step.cell,
          point: step.point || null,
          ap: step.turn.ap,
          plan: step.turn.plan,
          lines,
          hazard: step.hazard.id,
        },
      };
    }
    const spotted =
      !step.exit && !step.refused && !combat.play.fightOf(step.after)
        ? combat.play.hostilesInSight(
            combat.figures.withFigures(canonWorld, step.after),
            step.after
          )
        : [];
    if (spotted.length) {
      // In sight of a hostile (L-821; SE1): a fight starts, narrated.
      const fought = await runTurnPipeline({
        ...params,
        action: { verb: 'fight', names: spotted.map((c) => c.name) },
      });
      const lines = step.lines || [];
      return {
        ...withNarration(fought, [lines.join(' '), fought.narration].filter(Boolean).join(' ')),
        step: {
          cell: step.cell,
          point: step.point || null,
          ap: step.turn.ap,
          plan: step.turn.plan,
          lines,
          fight: true,
        },
      };
    }
    if (!step.exit) {
      const lines = step.refused ? [step.refused] : step.lines;
      return {
        narration: lines.join(' '),
        stateSummary: step.summary,
        suggestedActions: [],
        // A step takes no time of its own: End turn charges it (L-371).
        time: clock.timeView(clock.timeOf(save)),
        step: {
          cell: step.cell || save.cell || null,
          point: step.cell ? step.point || null : save.gridPoint || null,
          ap: (step.turn || turnStateOf(save)).ap,
          plan: step.turn ? step.turn.plan : turnStateOf(save).plan,
          lines,
        },
      };
    }
    // The way out: walked there this turn, then left by, narrated (ADJUDICATE
    // spends the walk, L-614); the blows it drew on the way first (L-823).
    const left = await runTurnPipeline({
      ...params,
      action: { verb: 'leave', exit: step.exit.id, name: step.exit.name },
    });
    if (!step.reactionLines) return left;
    return withNarration(
      left,
      [step.reactionLines.join(' '), left.narration].filter(Boolean).join(' ')
    );
  }

  let actionText = params.actionText;
  let proposedAction;
  if (entering) {
    ({ actionText, proposedAction } = entering);
  } else if (action && action.verb === 'leave') {
    actionText = 'go out by ' + action.name;
    proposedAction = { verb: 'move', targets: ['exit:' + action.exit], params: { from: 'map' } };
  } else if (action && action.verb === 'rest') {
    // A short or long rest chosen in the Loom (L-827): no model reads it.
    actionText = 'take a ' + action.rest + ' rest';
    proposedAction = { verb: 'rest', targets: [], params: { rest: action.rest } };
  } else if (
    action &&
    ['dash', 'dodge', 'withdraw', 'stand', 'ready', 'use'].includes(action.verb)
  ) {
    // A fight's other actions chosen in the Loom (L-823): no model reads them.
    const target = action.target && (canonWorld.characters || {})[action.target];
    const thing = action.feature && maps.positionOf(canonWorld, save).map;
    const feature = thing && (thing.features || []).find((f) => f.id === action.feature);
    actionText =
      action.verb === 'use'
        ? 'use ' + (feature ? feature.name : action.feature)
        : action.verb === 'stand'
          ? 'stand up'
          : action.verb + (target ? ' for ' + target.name : '');
    proposedAction = {
      verb: action.verb,
      targets: action.feature
        ? ['feature:' + action.feature]
        : action.target
          ? [String(action.target)]
          : [],
      params: action.attack ? { attack: String(action.attack) } : {},
    };
  } else if (action && action.verb === 'search') {
    // Search the area for what is hidden (L-927): no model reads it. Pricing
    // and the check are the rules' (../loom-turn/adjudicate.js evaluateSearch).
    actionText = 'search the area';
    proposedAction = { verb: 'search', targets: [], params: {} };
  } else if (action && action.verb === 'custom') {
    // A custom action chosen from a character's, a place's or a feature's
    // menu (L-743): no model reads it; ADJUDICATE checks it and NARRATE is
    // given its rule (./custom.js).
    const located = customs.locate(canonWorld, save, String(action.target || ''));
    const chosen =
      located && customs.findAction(canonWorld, save, located, String(action.actionId || ''));
    actionText = chosen ? chosen.label : 'do something';
    proposedAction = {
      verb: 'custom',
      targets: [String(action.target || '')],
      params: { actionId: String(action.actionId || '') },
    };
  } else if (action && action.verb === 'item') {
    // Picking up, putting in a chest, or searching the fallen (L-774), from
    // the menu: no model reads it (./item-actions.js).
    const { verb, ...params } = action;
    actionText = itemActions.saysOf(canonWorld, save, params);
    proposedAction = { verb, targets: itemActions.targetsOf(params), params };
  } else if (action && action.verb === 'service') {
    // A service chosen in the trade window or a trader's menu (L-785;
    // ./services.js).
    const { verb, ...params } = action;
    actionText = services.saysOf(canonWorld, save, params);
    actionText = actionText.charAt(0).toLowerCase() + actionText.slice(1);
    proposedAction = { verb, targets: [action.with], params };
  } else if (action && (action.verb === 'trade' || action.verb === 'haggle')) {
    // A deal from the trade window (L-783), or haggling there (L-784): no model
    // reads it (./trading.js).
    const { verb, ...params } = action;
    const trader = (canonWorld.characters || {})[action.with];
    actionText = verb + ' with ' + (trader ? trader.name : 'them');
    proposedAction = { verb, targets: [action.with], params };
  } else if (action && action.verb === 'object') {
    // An object's action chosen from its menu (L-926): no model reads it.
    const here = maps.positionOf(canonWorld, save).map;
    const thing = here && mapObjects.objectOf(here, String(action.object || ''));
    const act = String(action.act || '');
    actionText = act + ' ' + (thing ? mapObjects.nameOf(thing) : action.object);
    proposedAction = {
      verb: act || 'use',
      targets: ['object:' + String(action.object || '')],
      params: { act },
    };
  } else if (action && action.verb === 'attack') {
    // An attack chosen on the map (L-822): no model reads it.
    const target = (canonWorld.characters || {})[action.target];
    actionText = 'attack ' + (target ? target.name : action.target);
    proposedAction = {
      verb: 'attack',
      targets: [String(action.target || '')],
      params: {
        ...(action.attack ? { attack: String(action.attack) } : {}),
        ...(action.subdue ? { subdue: true } : {}),
      },
    };
  } else if (action && action.verb === 'fight') {
    actionText = 'come into sight of ' + (action.names || []).join(' and ');
    proposedAction = { verb: 'fight', targets: [], params: { by: 'seen' } };
  } else if (action && action.verb === 'hazard') {
    actionText = 'walk into ' + action.name;
    proposedAction = { verb: 'hazard', targets: ['hazard:' + action.hazard], params: {} };
  } else if (action && action.verb === 'fall') {
    actionText = 'walk off a drop of ' + action.feet + ' ft';
    proposedAction = { verb: 'fall', targets: [], params: { feet: Number(action.feet) } };
  } else if (action && action.verb === 'suggested') {
    // One of the GM's suggestions (#673): read from its verb and target when
    // it names them and needs no roll worked out, else by INTERPRET as typed;
    // by INTERPRET too when it might pay, for only it can say so (L-763).
    actionText = action.text;
    const act = action.act || {};
    proposedAction =
      act.verb && DIRECT.test(act.verb) && !moneyChanges.mayPay(canonWorld, actionText)
        ? { verb: act.verb, targets: act.target ? [act.target] : [], params: {} }
        : await interpretAction({
            actionText,
            canonWorld: knownWorld(canonWorld, save, found),
            save,
            worldState,
            known,
            asked,
          });
  } else if (action && action.verb === 'travel') {
    // Across country (L-363; ./wild-journeys.js): setting out for a place or
    // a point on the map, going on with the journey, or stopping it. No
    // model reads it.
    ({ actionText, proposedAction } = travelOf(action, canonWorld));
  } else if (action) {
    const target = canonWorld.locations[action.target] || (canonWorld.places || {})[action.target];
    actionText = 'travel to ' + (target ? target.name : action.target);
    proposedAction = {
      verb: 'move',
      targets: [action.target],
      // A passage agreed to (L-786), on the way out of town to take it.
      params: { from: 'map', ...(params.fare ? { fare: params.fare } : {}) },
    };
  } else if (params.proposed) {
    // Confirmed (#673): read when it was asked.
    proposedAction = params.proposed;
  } else {
    proposedAction = await interpretAction({
      actionText,
      canonWorld: knownWorld(canonWorld, save, found),
      save,
      worldState,
      known,
      asked,
    });
  }
  // A typed "drink the potion" is the menu's Use (L-777): the rules', whose
  // numbers count.
  if (!action || action.verb === 'suggested') {
    proposedAction = itemActions.typed(canonWorld, save, proposedAction) || proposedAction;
    // And "I'll take the shortbow", said to a trader, is a deal as the window makes
    // it (L-784); once read, it stays as it was when they said yes to it.
    if (!params.proposed) {
      proposedAction =
        services.typed(canonWorld, save, proposedAction) ||
        trading.typed(canonWorld, save, proposedAction) ||
        proposedAction;
    }
  }
  // A typed look at something on the battle map (#672) is "What's here?";
  // at something not seen, it goes on as before ("You don't see that here.").
  const looked = lookTargetOf(canonWorld, save, proposedAction);
  const lookable =
    looked &&
    !lookAt(canonWorld, save, looked, {
      known,
      inSight: seen.inSightNow(canonWorld, save).squares,
    }).refused;
  if (lookable) {
    return lookTurn(
      params,
      { save, saveRef, canonWorld, known, found, worldState },
      looked,
      actionText
    );
  }

  // Sailing from where passage is sold (L-786; ./sailing.js): its price is asked
  // first, from the map or in words, and nobody has gone anywhere yet. Only a card
  // the player said yes to agrees to one: never the words a model read.
  if (!params.proposed && !params.fare && (proposedAction.params || {}).fare !== undefined) {
    const { fare, ...rest } = proposedAction.params;
    void fare;
    proposedAction = { ...proposedAction, params: rest };
  }
  if (!(proposedAction.params || {}).fare) {
    const owed = passageAsked(canonWorld, save, proposedAction, found);
    if (owed && !owed.fare) return { ...refusal(save, owed.refused), refused: true };
    if (owed) {
      return previewTurn({ save, saveRef, canonWorld }, actionText, proposedAction, null, {
        fare: owed.fare,
      });
    }
  }

  // Out of reach, or one of the GM's suggestions (#673): what it would do
  // is shown first, for the player to confirm, and nothing is spent yet.
  const suggested = Boolean(action && action.verb === 'suggested');
  // An item chosen on the map that only wants walking to (L-774).
  const farItem =
    Boolean(action && action.verb === 'item') &&
    !cantAct(canonWorld, save) &&
    Boolean(itemActions.plan(canonWorld, save, proposedAction.params).outOfReach);
  if (!params.confirmed && (suggested || farItem || !action)) {
    const plan = reachPlan(canonWorld, save, proposedAction, known);
    if (plan && plan.refused && (suggested || farItem)) {
      return { ...refusal(save, plan.refused), refused: true };
    }
    if (suggested || (plan && !plan.refused)) {
      return previewTurn(
        { save, saveRef, canonWorld },
        actionText,
        proposedAction,
        plan && !plan.refused ? plan : null
      );
    }
  }

  // A deal in words that the till can't make change for (L-784): what they could
  // settle at is asked first, as in the window. So is a voyage (L-786), which is
  // no small thing to have misread.
  const deal =
    ['trade', 'service'].includes(proposedAction.verb) && (proposedAction.params || {}).words;
  if (deal && !params.confirmed) {
    const given = { ...proposedAction.params, verb: proposedAction.verb };
    const service = services.read(given);
    const bargain = trading.read(given);
    const { offer, sails } = service
      ? services.plan(canonWorld, save, service, () => 1)
      : bargain
        ? trading.plan(canonWorld, save, bargain)
        : {};
    if (offer !== undefined) {
      const at = { ...proposedAction, params: { ...proposedAction.params, pay: offer } };
      return previewTurn({ save, saveRef, canonWorld }, actionText, at, null);
    }
    if (sails) return previewTurn({ save, saveRef, canonWorld }, actionText, proposedAction, null);
  }

  // Setting out from a town with ground, from anywhere on its streets
  // (#669): the way out is walked turn after turn, as Walk there is, and the
  // journey begins there.
  const out =
    action && (action.enter || entering)
      ? null
      : setOutWalk(canonWorld, save, proposedAction, found);
  if (out && out.refused) return refusal(save, out.refused);
  if (out) {
    const { fare } = proposedAction.params || {};
    const walked = await walkThere({ ...params, ...(fare ? { fare } : {}) }, out.target);
    if (!walked.step || !walked.step.left) return walked;
    return withNarration(
      walked,
      ['You make your way to ' + out.way.name + '.', walked.step.setOut].filter(Boolean).join(' ')
    );
  }

  const resolution = await adjudicateAction({
    proposedAction,
    canonWorld,
    save,
    worldState,
    known,
    found,
    // Seeds the roll for something on the way across country (L-364).
    seed: saveRef.id,
  });
  // An action the AP left won't pay for is turned down plainly: not
  // narrated, not recorded (L-614 / #444; L-832); so is one a condition
  // stops (L-815: Stunned).
  if (
    resolution.outcome === 'blocked' &&
    (resolution.constraints[0] === ACTED || resolution.plain)
  ) {
    // The passage came to more by the time they set out (L-786): asked again.
    if (resolution.fare) {
      const { fare } = resolution;
      return previewTurn({ save, saveRef, canonWorld }, actionText, proposedAction, null, { fare });
    }
    // A complicated action (L-826): its question, kept for the answer. Like
    // a refusal, it spends nothing: no action, no time.
    if (resolution.ask) {
      await saveRef.update({ asked: { action: actionText, question: resolution.ask } });
    }
    return {
      ...(resolution.ask ? { asked: resolution.ask } : {}),
      // A deal that wants a new yes (L-783): what it comes to now, or the offer.
      ...(resolution.trade ? { trade: resolution.trade } : {}),
      narration: resolution.constraints[0],
      stateSummary: save.recentSummary || '',
      suggestedActions: [],
      time: clock.timeView(clock.timeOf(save)),
      refused: true,
    };
  }
  // A turn the rules wrote whole (L-822: an attack in a fight that neither
  // starts nor ends it; EN5): its lines and roll card, not narrated.
  if (resolution.ruled) {
    const answer = await commitTurn({
      db,
      saveRef,
      worldStateRef,
      worldId,
      canonWorld,
      actionText,
      proposedAction,
      resolution,
      narration: resolution.constraints.join(' '),
      entityRefs: [],
      inventedEntities: [],
      suggestedActions: [],
    });
    // The page's panels tell the rules' words from the story's (L-775).
    return { ...answer, ruled: true };
  }
  const told = await narrateResolution({
    actionText,
    proposedAction,
    resolution,
    canonWorld: knownWorld(canonWorld, save, found),
    save,
    worldState,
    saveRef,
    known,
  });
  const { narration, entityRefs, inventedEntities, suggestedActions } = told;

  const answer = await commitTurn({
    db,
    saveRef,
    worldStateRef,
    worldId,
    canonWorld,
    actionText,
    proposedAction,
    resolution: withFate(canonWorld, save, resolution, told),
    narration,
    entityRefs,
    inventedEntities,
    suggestedActions,
    discovered: newlyDiscovered(canonWorld, save, resolution),
    // A story moment NARRATE named (L-842), paid once by the rules.
    moment: told.moment || null,
    // Who speaks which lines, and whom the player talks to (L-731).
    speakers: told.speakers,
    talkingTo: told.talkingTo || null,
    // Types set aside or restored (L-752), for those present.
    typeChanges: told.typeChanges || [],
    // Things given and taken in the story (L-776).
    itemChanges: told.itemChanges || [],
    // Money moved in the story (L-763).
    moneyChanges: told.moneyChanges || [],
    // A bed someone offered for the night (L-785).
    bed: told.bed || null,
    present: told.present || [],
  });
  return withSuggestion(answer, { saveRef, canonWorld });
}

// A level offered at a long rest (L-843), with the GM's suggestion: read
// from the save as the rest left it.
async function withSuggestion(answer, { saveRef, canonWorld }) {
  if (!answer || !answer.levelUp) return answer;
  const fresh = withAp((await saveRef.get()).data(), systemOf(canonWorld), canonWorld);
  const offer = await levelUps.offerWithSuggestion(systemOf(canonWorld), canonWorld, fresh);
  return { ...answer, levelUp: offer || answer.levelUp };
}

const LEVEL_NOT_OFFERED = 'A level is taken at a long rest: rest long with one ready to take it.';

/**
 * The player's levelUp (L-843; advancement LV3, LV4): the choices checked
 * like creation's and the level taken, its grants applied; never in a fight,
 * and only as offered at the last long rest. A second level ready is offered
 * straight after. `{ narration, levelUp?, refused?, errors? }`.
 */
async function takeLevel({ saveRef, canonWorld }, choices) {
  const system = systemOf(canonWorld);
  const result = await saveRef.firestore.runTransaction(async (transaction) => {
    const snap = await transaction.get(saveRef);
    const save = withAp(snap.data(), system, canonWorld);
    if (save.fight) return { refused: "You can't take a level in a fight." };
    if (!save.levelOffer) return { refused: LEVEL_NOT_OFFERED };
    const sheet = save.character && save.character.sheet;
    const taken = levelRules.take(system, sheet, choices, canonWorld);
    if (taken.errors.length) return { refused: taken.errors.join(' '), errors: taken.errors };
    const next = levelRules.offerOf(system, taken.sheet, canonWorld);
    transaction.update(saveRef, {
      'character.sheet': taken.sheet,
      levelOffer: next ? true : FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return {
      level: taken.sheet.level,
      save: { ...save, character: { ...save.character, sheet: taken.sheet } },
      next,
    };
  });
  const time = clock.timeView(clock.timeOf((await saveRef.get()).data()));
  if (result.refused) {
    return {
      narration: result.refused,
      suggestedActions: [],
      time,
      refused: true,
      ...(result.errors ? { errors: result.errors } : {}),
    };
  }
  const word = (system.words && system.words.level) || 'level';
  const levelUp = result.next
    ? await levelUps.offerWithSuggestion(system, canonWorld, result.save)
    : null;
  return {
    narration: `You are now ${word} ${result.level}.`,
    suggestedActions: [],
    time,
    level: result.level,
    ...(levelUp ? { levelUp } : {}),
  };
}

/**
 * The player's fate, when they fell with no one to help and death is off
 * (L-827; DF2): NARRATE chose captured, robbed or rescued (decided
 * 2026-10-22), and the rules apply it (../loom-modules/combat/down.js). Any
 * other resolution comes back as it is; the record keeps the fate, not the
 * sheet it was worked from.
 *
 * Whatever became of them, `fallen` gets where they fell (L-778): `place`, its
 * name, and `at` { mapId, point }, where what the story has them leave behind
 * lies; and with a fate that carried them off, `to`, the place they woke.
 */
function withFate(canonWorld, save, resolution, told) {
  const fallen = resolution && resolution.fallen;
  if (!fallen) return resolution;
  const lay = fallen.outcome === 'fate' ? storyItems.after(save, resolution) : save;
  const { map, point } = maps.positionOf(canonWorld, lay);
  const host = maps.hostOf(canonWorld, lay) || map;
  const where = {
    ...(host && host.name ? { place: host.name } : {}),
    ...(map ? { at: { mapId: map.id, point: [point.x, point.y] } } : {}),
  };
  if (fallen.outcome !== 'fate') return { ...resolution, fallen: { ...fallen, ...where } };
  const fate = combat.down.fateMutations(canonWorld, save, told && told.fate, {
    sheet: fallen.sheet,
    hours: fallen.hours,
  });
  return {
    ...resolution,
    mutations: resolution.mutations.concat(fate.mutations),
    constraints: resolution.constraints.concat([fate.line]),
    fallen: { outcome: 'fate', fate: fate.fate, ...where, ...(fate.to ? { to: fate.to } : {}) },
  };
}

// What a town move heads for (L-662): a point, a place in this town, or the
// plan; null when the action isn't a walk in town.
function townTargetOf(action, canonWorld, save) {
  if (action.point) return { point: action.point };
  if (action.verb === 'continue') return townPlanOf(save) ? { plan: true } : null;
  // A custom action names its place without walking to it (L-743).
  if (action.verb === 'custom') return null;
  const place = action.target && (canonWorld.places || {})[action.target];
  if (place && place.locationId === save.location) return { placeId: place.id };
  return null;
}

/**
 * Moves the player's own things (L-774; ./item-actions.js): worn, wielded,
 * stowed or dropped, by the rules alone. Like a step it is worked out from the
 * save as it is now, in a transaction, so that two at once can't move the
 * same thing twice, answers with plain lines and isn't a turn of the record.
 */
async function moveOwnThings({ db, saveRef, canonWorld }, action) {
  return db.runTransaction(async (transaction) => {
    const fresh = withAp((await transaction.get(saveRef)).data(), systemOf(canonWorld), canonWorld);
    const stopped = cantAct(canonWorld, fresh);
    if (stopped) return { ...stay(fresh, stopped), refused: true };
    const done = itemActions.resolve(canonWorld, fresh, action);
    if (done.outcome === 'blocked') return { ...stay(fresh, done.constraints[0]), refused: true };
    transaction.update(saveRef, {
      ...Object.fromEntries(done.mutations.map((m) => [m.path, m.value])),
      updatedAt: FieldValue.serverTimestamp(),
    });
    const spent = done.mutations.find((m) => m.path === 'turn');
    return stay(spent ? { ...fresh, turn: spent.value } : fresh, done.constraints.join(' '));
  });
}

// A plain answer from where the save stands on its map, if on one.
function stay(save, line) {
  const { ap, plan } = turnStateOf(save);
  return {
    narration: line,
    stateSummary: save.recentSummary || '',
    suggestedActions: [],
    time: clock.timeView(clock.timeOf(save)),
    step: { cell: save.cell || null, point: save.gridPoint || null, ap, plan, lines: [line] },
  };
}

// A plain answer that changes nothing.
function refusal(save, line) {
  return {
    narration: line,
    stateSummary: save.recentSummary || '',
    suggestedActions: [],
    time: clock.timeView(clock.timeOf(save)),
    step: {
      townPoint: save.townPoint || null,
      ap: turnStateOf(save).ap,
      plan: turnStateOf(save).plan,
      lines: [line],
    },
  };
}

// One walk in town (./town-steps.js), written in a transaction so two moves
// can't spend the same movement. Reaching a place's door goes in, narrated.
async function townStep(params, target) {
  const { db, uid, worldId, saveId } = params;
  const { saveRef, canonWorld } = await intake({ db, uid, worldId, saveId });
  const step = await db.runTransaction(async (transaction) => {
    const fresh = withAp((await transaction.get(saveRef)).data(), systemOf(canonWorld), canonWorld);
    const planned = planTownStep(canonWorld, fresh, target);
    // What it sees along the way, added to what it has seen of the town
    // (L-671), read before the transaction's writes.
    const seen = planned.point
      ? await lookInTown(
          transaction,
          saveRef,
          canonWorld,
          { ...fresh, townPoint: planned.point, placeId: null },
          planned.walked
        )
      : null;
    if (planned.point) {
      if (seen) transaction.set(seen.ref, seen.value);
      transaction.update(
        saveRef,
        frames.withAt(canonWorld, fresh, {
          townPoint: planned.point,
          placeId: null,
          turn: planned.turn,
          updatedAt: FieldValue.serverTimestamp(),
        })
      );
    }
    return { ...planned, before: fresh };
  });
  const lines = step.refused ? [step.refused] : step.lines;
  const answer = {
    narration: lines.join(' '),
    stateSummary: step.before.recentSummary || '',
    suggestedActions: [],
    time: clock.timeView(clock.timeOf(step.before)),
    step: {
      townPoint: step.point || step.before.townPoint || null,
      ap: (step.turn || turnStateOf(step.before)).ap,
      plan: step.turn ? step.turn.plan : turnStateOf(step.before).plan,
      lines,
    },
    ...(step.refused ? { refused: true } : {}),
  };
  if (step.leave) {
    // At the way out of a walk to leave town (L-663): set out.
    const left = await runTurnPipeline({
      ...params,
      action: { verb: 'move', target: step.leave, enter: true },
    });
    return {
      ...withNarration(left, [lines.join(' '), left.narration].filter(Boolean).join(' ')),
      // The setting out's own account, for a walk out told whole (#669). Turned
      // down there, or its passage still to be agreed to (L-786), they stay.
      step: left.refused
        ? answer.step
        : { ...answer.step, townPoint: null, left: step.leave, setOut: left.narration },
    };
  }
  if (!step.enter) return answer;
  // At the door: in you go, onto its battle map if it has one.
  const entered = await runTurnPipeline({
    ...params,
    action: { verb: 'move', target: step.enter.id, enter: true },
  });
  return {
    ...withNarration(entered, [lines.join(' '), entered.narration].filter(Boolean).join(' ')),
    step: { ...answer.step, townPoint: null, entered: step.enter.id },
  };
}

// The verbs a suggestion is taken at its word for (#673): no roll to work
// out, so no INTERPRET.
const DIRECT =
  /^(talk|speak|ask|greet|chat|examine|inspect|study|read|look|watch|move|go|travel|use)$/;
const MOVING = /^(move|go|travel|walk)$/;

// What a check would be, in the system's words, for the confirm card (#673):
// "A roll: Wisdom, Medium", "No roll", or null (a move).
function rollWords(canonWorld, proposedAction) {
  const verb = proposedAction.verb;
  if (MOVING.test(verb) || /^(look|item)/.test(verb)) return null;
  const check = (proposedAction.params || {}).check || null;
  if (needsNoRoll(verb) && (proposedAction.params || {}).plausibility !== 'improbable') {
    return 'No roll';
  }
  const system = systemOf(canonWorld);
  const sheet = system.sheet || {};
  const find = (list, id) => (list || []).find((x) => x.id === id);
  const skill = check && check.skill && find(sheet.skills, check.skill);
  const attribute = check && check.attribute && find(sheet.attributes, check.attribute);
  const named = skill ? skill.name || skill.id : attribute ? attribute.name || attribute.id : null;
  const ladder = system.checks.ladder;
  const top = ladder[ladder.length - 1].name;
  const rung =
    (proposedAction.params || {}).plausibility === 'improbable'
      ? top
      : (check && check.rung) || ladder[0].name;
  const against = check && check.opposedBy && (canonWorld.characters || {})[check.opposedBy];
  return (
    'A roll' +
    (named ? ': ' + named + ', ' : ', ') +
    rung +
    (against ? ' against ' + against.name : '')
  );
}

/**
 * The confirm card for an action (#673): the walk there, if it needs one,
 * the action, any roll and what it spends; kept on the save as `pending` for
 * Do it (`{ verb: 'confirm' }`). Nothing is spent or recorded yet.
 */
async function previewTurn(
  { save, saveRef, canonWorld },
  actionText,
  proposedAction,
  walk,
  { fare = null } = {}
) {
  const inFight = Boolean(combat.play.fightOf(save));
  const moving = MOVING.test(proposedAction.verb);
  // How far, in feet since L-922; in squares for a walk worked out before.
  const far = (w) =>
    Number.isFinite(w.feet)
      ? w.feet + ' ft'
      : w.squares === 1
        ? '1 square'
        : w.squares + ' squares';
  const lines = [];
  if (walk && walk.kind === 'map') {
    lines.push(
      'Walk ' +
        far(walk) +
        // Into range to talk (L-757), else beside it.
        (walk.toward ? ' toward ' : ' to ') +
        walk.name +
        (walk.climbs ? ', climbing over ' + walk.climbs : '') + // (L-758)
        (walk.thisTurn
          ? '.'
          : inFight
            ? ': more than this turn, so you stop partway and act next turn.'
            : ': more than this turn, so the walk goes on into the next.')
    );
  } else if (walk && walk.kind === 'town') {
    lines.push('Go to ' + walk.placeName + ', where ' + walk.name + ' is.');
  }
  // A deal says what it comes to; it has no roll and costs no AP (L-784).
  const given = { ...proposedAction.params, verb: proposedAction.verb };
  const service = services.read(given);
  const bargain = service || (given.verb === 'trade' && trading.read(given));
  const dealing = Boolean(bargain) || (proposedAction.params || {}).words === true;
  const roll = dealing ? null : rollWords(canonWorld, proposedAction);
  lines.push(
    (walk ? 'Then: ' : '') +
      (bargain
        ? (service ? services : trading).saysOf(canonWorld, save, bargain)
        : actionText.charAt(0).toUpperCase() + actionText.slice(1)) +
      '.'
  );
  if (bargain && bargain.pay !== undefined) lines.push('The till has no change for less.');
  // What it costs to sail there (L-786), agreed to by doing it.
  if (fare) lines.push(...fare.lines);
  if (roll) lines.push(roll + '.');
  // What it costs in AP where it's done (L-832): on this battle map, when
  // there's no walk to somewhere else first.
  const price =
    moving || dealing || (walk && walk.kind === 'town')
      ? null
      : priceOf(proposedAction, save, canonWorld);
  // With AP off (L-838) it is the turn's action, as before AP.
  if (!moving && !dealing && apRules.isOff(systemOf(canonWorld))) lines.push('Uses your action.');
  else if (price && price.long)
    lines.push('Takes ' + price.long + ' AP, over more than one turn if need be.');
  else if (price) lines.push('Costs ' + price.cost + ' AP.');
  await saveRef.update({
    pending: {
      actionText,
      proposedAction: JSON.parse(
        JSON.stringify(
          fare
            ? {
                ...proposedAction,
                params: { ...proposedAction.params, fare: { total: fare.total } },
              }
            : proposedAction
        )
      ),
      walk: walk || null,
    },
  });
  return {
    narration: lines.join(' '),
    stateSummary: save.recentSummary || '',
    suggestedActions: [],
    time: clock.timeView(clock.timeOf(save)),
    refused: true,
    confirm: { action: actionText, lines },
  };
}

// Whether a turn played on the way to something else (L-778) must be answered
// itself, whole: a fight broke out or others struck, a hazard or a fall. Its
// roll and the others' turns are lost if only its lines are kept.
function toldWhole(answer) {
  const step = answer.step || {};
  return Boolean(
    step.fight || step.hazard || Number.isFinite(step.fall) || (answer.turns || []).length
  );
}

// Ends a turn on the way to something else: `{ answer, lines, stop }`, its
// lines only when it changed the player's health or the like (L-778: a poison
// at work is never silent), `stop` when it did more than that.
async function endTurnOnTheWay(params, saveRef) {
  const held = (save) => JSON.stringify(((save.character || {}).sheet || {}).resources || {});
  const before = (await saveRef.get()).data();
  const answer = await runTurnPipeline({ ...params, action: { verb: 'end-turn' } });
  const after = (await saveRef.get()).data();
  return {
    answer,
    lines: held(before) !== held(after) && answer.narration ? [answer.narration] : [],
    stop: toldWhole(answer) || Boolean(after.fight || after.down || after.ended),
  };
}

// The most walks Do it takes to get there (#673): a town place, then its map.
const CONFIRM_HOPS = 3;
// And the most turns a walk on a map goes on into, out of a fight.
const CONFIRM_TURNS = 10;

/**
 * Do it (#673): the action kept by its confirm card, walked to and then
 * played. The walk is a move like any other (in a fight it stops at this
 * turn's movement; out of one it goes on turn after turn); if it's stopped
 * short (someone comes into view, a fight starts, a hazard, a refusal), the
 * action isn't played and the journal says why. What stopped it is answered
 * whole (L-778): a fight that broke out with its roll and every blow struck
 * before the player's turn, never only that they stopped.
 */
async function confirmTurn(params, { save, saveRef, canonWorld }, pending) {
  if (!pending) return { ...refusal(save, 'There is nothing waiting to be done.'), refused: true };
  await saveRef.update({ pending: FieldValue.delete() });
  const lines = [];
  let walk = pending.walk;
  const stoppedShort = (why) => ({
    narration: lines.concat(why ? [why] : []).join(' '),
    stateSummary: save.recentSummary || '',
    suggestedActions: [],
    time: clock.timeView(clock.timeOf(save)),
  });
  // Cut short by a turn told whole: its answer, after the walk so far; short
  // of `name`, or there with the action not done.
  const cutShort = (answer, name) =>
    withNarration(
      answer,
      lines
        .concat([
          name
            ? 'You stop short of ' + name + '.'
            : "You don't get to " + pending.actionText.replace(/[.!?\s]+$/, '') + '.',
          answer.narration,
        ])
        .filter(Boolean)
        .join(' ')
    );
  for (let hop = 0; walk && hop < CONFIRM_HOPS; hop++) {
    if (walk.kind === 'map') {
      let next = { verb: 'move', cell: walk.cell };
      for (let t = 0; t < CONFIRM_TURNS; t++) {
        const step = await runTurnPipeline({ ...params, action: next });
        const there = (c) => Boolean(c) && c.x === walk.cell.x && c.y === walk.cell.y;
        if (toldWhole(step)) return cutShort(step, !there((step.step || {}).cell) && walk.name);
        lines.push(
          ...((step.step && step.step.lines) || [step.narration]).filter(
            (l) => l && l !== OUT_OF_MOVEMENT && l !== OUT_OF_AP
          )
        );
        const now = (await saveRef.get()).data();
        if (there(now.cell)) break;
        const plan = turnStateOf(now).plan;
        const onIt = plan && plan.layer === 'battleMap';
        if (step.refused || !onIt || now.mapId !== save.mapId) {
          return stoppedShort('You stop short of ' + walk.name + '.');
        }
        if (combat.play.fightOf(save)) {
          return stoppedShort('The rest of the way to ' + walk.name + ' is kept for next turn.');
        }
        const ended = await endTurnOnTheWay(params, saveRef);
        if (ended.stop) return cutShort(ended.answer, walk.name);
        lines.push(...ended.lines);
        next = { verb: 'continue' };
      }
    } else {
      const fresh = (await saveRef.get()).data();
      const answer =
        canonWorld && walksTown(canonWorld, fresh)
          ? await walkThere(params, { placeId: walk.placeId })
          : await runTurnPipeline({ ...params, action: { verb: 'move', target: walk.placeId } });
      if (toldWhole(answer)) return cutShort(answer, null);
      if (answer.narration) lines.push(answer.narration);
      const now = (await saveRef.get()).data();
      if (now.placeId !== walk.placeId) return stoppedShort('You stop short of ' + walk.name + '.');
    }
    // Once there, there may be a map to cross too (a place's own).
    const {
      save: now,
      canonWorld: world,
      known,
    } = await intake({
      db: params.db,
      uid: params.uid,
      worldId: params.worldId,
      saveId: params.saveId,
    });
    const after = reachPlan(world, now, pending.proposedAction, known);
    if (after && after.refused) return stoppedShort(after.refused);
    walk = after;
  }
  const acted = await runTurnPipeline({
    ...params,
    action: undefined,
    actionText: pending.actionText,
    proposed: pending.proposedAction,
    confirmed: true,
  });
  return withNarration(acted, lines.concat([acted.narration]).filter(Boolean).join(' '));
}

// What a structured look is at (L-742), its fields checked: on a battle map a
// square, a door, an object or someone; elsewhere a place, a route, or a spot
// of ground (`street` in town, else open country).
function lookTargetFrom(action) {
  const id = (v) => (typeof v === 'string' && v ? v : null);
  const xy = (p) =>
    p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))
      ? { x: Number(p.x), y: Number(p.y) }
      : null;
  if (id(action.place)) return { place: action.place };
  if (id(action.person)) return { person: action.person };
  if (action.route && id(action.route.from) && id(action.route.to)) {
    return { route: { from: action.route.from, to: action.route.to } };
  }
  if (xy(action.point)) return { point: xy(action.point), street: Boolean(action.street) };
  if (id(action.door)) return { door: action.door };
  if (id(action.object)) return { object: action.object };
  return { cell: xy(action.cell) || { x: NaN, y: NaN } };
}

/**
 * "What's here?" (#672) and Look (L-742): the facts of a square, a door, an
 * object or someone as the save knows them (./looking.js), or off the
 * battle map of a place, a route or a spot of ground (./look-around.js),
 * described by NARRATE from those alone, or, for an
 * empty square, the rules' plain line with no model. It spends nothing (no
 * action, movement or time, in a fight or out) and isn't recorded as a turn.
 */
async function lookTurn(params, context, target, typed) {
  const { save, saveRef, canonWorld, known, found } = context;
  const around = isAround(target);
  const look = around
    ? lookAround(canonWorld, save, target, {
        found,
        // A spot in the street: whether it has been seen (L-671).
        townSeen:
          target.street && save.location
            ? townSquaresOf((await townRecordOf(null, saveRef, save.location)).record)
            : null,
      })
    : lookAt(canonWorld, save, target, {
        known,
        inSight: seen.inSightNow(canonWorld, save).squares,
      });
  if (look.refused) return { ...refusal(save, look.refused), refused: true };
  const plain = (narration) => ({
    narration,
    stateSummary: save.recentSummary || '',
    suggestedActions: [],
    time: clock.timeView(clock.timeOf(save)),
    looked: true,
  });
  if (look.empty) return plain(look.line);
  const actionText = typed || (around || target.person ? 'look at ' : "what's here at ") + look.at;
  const told = await narrateResolution({
    actionText,
    proposedAction: { verb: 'look', targets: [], params: {} },
    resolution: {
      outcome: 'success',
      mutations: [],
      // Without the model: the facts themselves, plainly (#672).
      fallback:
        (look.inSight ? '' : 'When you last saw it: ') +
        look.facts.join(' ').replace(/the player/g, 'you'),
      constraints: [
        look.inSight
          ? 'The player looks at ' + look.at + ', in sight now. What is there:'
          : 'The player thinks back to ' +
            look.at +
            ', out of sight now: describe it as remembered ("When you last saw it, …"). ' +
            'What was there:',
      ]
        .concat(look.facts)
        .concat([
          'Describe only ' +
            (around || target.person ? 'this' : 'this spot') +
            ', in two or three sentences, from these facts alone: ' +
            'invent nothing there, and nothing happens. Taking a look costs no time.',
        ]),
    },
    canonWorld: knownWorld(canonWorld, save, found),
    save,
    saveRef,
    known,
    looking: true,
  });
  return plain(told.narration);
}

// The most turns "Walk there" plays out in one request: far more than the
// widest great city needs (2.5 km across is about 7 turns at 400 m).
const WALK_THERE_TURNS = 20;

/**
 * "Walk there" (L-662): walks, ends the turn, and walks on, until it
 * arrives (going in at a door), or something stops it: a refusal, or a
 * walk that ends with movement left but no arrival. With no movement left
 * this turn, it starts from the next (#671).
 */
async function walkThere(params, target) {
  const saveRef = params.db.collection('loom_saves').doc(params.saveId);
  const lines = [];
  // What the turns ended on the way did to the player (L-778).
  const hurt = [];
  let turns = 0;
  let answer = null;
  let next = target;
  for (; turns < WALK_THERE_TURNS; turns++) {
    answer = await townStep(params, next);
    if (answer.refused && turns === 0 && answer.step.lines[0] === OUT_OF_MOVEMENT) {
      hurt.push(...(await endTurnOnTheWay(params, saveRef)).lines);
      continue;
    }
    lines.push(...answer.step.lines.filter((line) => line !== OUT_OF_MOVEMENT));
    const { plan, ap } = answer.step;
    const walking = plan && plan.layer === 'town';
    if (answer.refused || answer.step.entered || answer.step.left || !walking || ap > 0) {
      break;
    }
    hurt.push(...(await endTurnOnTheWay(params, saveRef)).lines);
    next = { plan: true };
  }
  return {
    ...withNarration(
      answer,
      hurt
        .concat(
          answer.step.entered || answer.step.left
            ? answer.narration
            : lines.join(' ') || answer.narration
        )
        .filter(Boolean)
        .join(' ')
    ),
    step: { ...answer.step, turns: turns + 1 },
  };
}

module.exports = { LoomTurnError, intake, runTurnPipeline };
