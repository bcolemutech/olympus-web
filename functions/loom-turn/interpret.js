'use strict';

const { callGemini } = require('../gemini');
const maps = require('../loom-canon/maps');
const mapAreas = require('../loom-canon/map-areas');
const { doorSides } = require('./steps');
const mapDoors = require('../loom-canon/doors');
const mapObjects = require('../loom-canon/objects');
const { peopleInSight } = require('./seen');
const clock = require('../loom-canon/clock');
const checks = require('../loom-canon/checks');
const sheets = require('../loom-canon/sheets');
const apRules = require('../loom-canon/ap');
const { attacksOf } = require('../loom-modules/combat/attacks');
const law = require('./law');
const itemChanges = require('./item-changes');
const moneyChanges = require('./money-changes');
const trading = require('./trading');

/**
 * Stage 2 — INTERPRET (design doc §5).
 *
 * The LLM (Gemini 2.5 Flash, structured output) converts player free-text
 * into a proposed action — fuzzy intent only, no authority over state or
 * legality. See ADJUDICATE (./adjudicate.js) for where legality is decided.
 *
 * Target strings the model returns are resolved against the world's known
 * canon entities (fuzzy match on id/name); anything that doesn't resolve is
 * passed through as raw text for ADJUDICATE to treat as unresolved rather
 * than crashing the turn.
 *
 * Any Gemini failure or malformed response falls back to a safe passthrough
 * proposedAction — INTERPRET never blocks a turn from reaching ADJUDICATE.
 */

const MODEL_NAME = 'gemini-2.5-flash';
const MAX_OUTPUT_TOKENS = 512;

function buildSystemInstruction(knownEntities, save, canonWorld, asked = null) {
  const entityList = knownEntities
    .map((e) => '- ' + e.id + ' (' + e.kind + '): ' + e.name)
    .join('\n');

  return (
    'You are the INTERPRET stage of a text adventure turn pipeline. Your ONLY job is to ' +
    "parse the player's free-text action into a structured intent. You do NOT decide " +
    'whether the action succeeds, fails, or is legal — a separate deterministic system ' +
    'decides that. Never invent outcomes, dice rolls, or state changes.\n\n' +
    'Known entities in this world:\n' +
    entityList +
    '\n\n' +
    // The time now (L-375; game time T14), to read the player by ("wait
    // until dusk"); it is not for deciding anything.
    'TIME: ' +
    clock.timeLine(clock.timeOf(save)) +
    '\n\n' +
    'Extract from the player action:\n' +
    '- verb: a short lowercase snake_case verb summarizing the intent (e.g. "look", ' +
    '"move", "attack", "talk", "take", "use")\n' +
    '- targets: an array of strings naming entities the action refers to. Use the exact ' +
    'id from the known-entities list when the player clearly means one of them; ' +
    'otherwise include the raw text mentioned. To travel to a town by one of its ways in ' +
    '("to Daldockley by the King\'s Causeway"), target that way in.\n' +
    '- params: an object of any other relevant details (e.g. {"item": "sword"}). Use an ' +
    'empty object if there are none.\n\n' +
    checksSection(canonWorld) +
    plausibilitySection(canonWorld, save) +
    tierSection(canonWorld) +
    attacksSection(canonWorld, save) +
    // What they have and what lies in sight (L-776; ./item-changes.js).
    itemChanges.interpretSection(canonWorld, save) +
    // Their money, and marking an action that pays (L-763; ./money-changes.js).
    moneyChanges.interpretSection(canonWorld, save) +
    // Who trades here, and marking a deal with them (L-784; ./trading.js).
    trading.interpretSection(canonWorld, save) +
    // The laws where the player stands, and marking a crime (L-753; ./law.js).
    law.interpretSection(canonWorld, save) +
    // Letting time pass (L-374; game time T12).
    'To let time pass ("wait an hour", "rest until evening", "sleep until dawn"), use the ' +
    'verb "wait" with params {"minutes": number} for a length of time, or {"until": part} ' +
    'for a time of day, where part is one of dawn, morning, midday, afternoon, evening or ' +
    'night; add {"how": "sleep"} or {"how": "rest"} when the player sleeps or rests. For a ' +
    'short rest or a long rest (to recover), use the verb "rest" with params {"rest": ' +
    '"short"} or {"rest": "long"}.\n\n' +
    travelSection(canonWorld, save) +
    askedSection(asked) +
    'Respond with ONLY a JSON object: { "verb": string, "targets": string[], "params": object }'
  );
}

// Travelling across country (L-363; off-road travel §4.4): setting out off
// the roads for a place, and going on with or stopping a journey under way.
function travelSection(canonWorld, save) {
  const journey = save && save.journey;
  const to = journey && journey.to;
  const name = to && (to.name || (to.placeId && (canonWorld.locations[to.placeId] || {}).name));
  return (
    'To travel across country, off the roads, toward a place ("cut through the forest to ' +
    'Carrow"), use the verb "travel" with params {"offRoad": true}, targeting the place.\n' +
    (journey
      ? 'The player is on a journey across country' +
        (name ? ' to ' + name : '') +
        '. To go on with it ("keep going", "press on"), use the verb "travel" with params ' +
        '{"go": "on"}; to stop it where they are, params {"go": "stop"}.\n'
      : '') +
    '\n'
  );
}

// The world's game system's lists, to propose a check from (L-803; game
// systems DC3, DC4): its skills (or attributes) and its difficulty rungs, by
// name. The model picks a rung, never a number, and decides nothing.
function checksSection(canonWorld) {
  const system = checks.systemOf(canonWorld);
  const sheet = system.sheet || {};
  const skills = (sheet.optional || []).includes('skills') ? sheet.skills || [] : [];
  const names = (list, show) => list.map(show).join(', ');
  return (
    'When the action’s outcome is uncertain and needs a roll (sneaking, climbing, ' +
    'persuading, searching), add params.check: { "skill": id, "rung": name }, or ' +
    '{ "attribute": id, "rung": name } when no skill fits, and "opposedBy": a character id ' +
    'when someone resists it. Pick the rung for how hard it is; never give a number. ' +
    'Leave check out for actions that need no roll.\n' +
    (skills.length ? 'Skills: ' + names(skills, (k) => `${k.id} (${k.attribute})`) + '.\n' : '') +
    'Attributes: ' +
    names(sheet.attributes || [], (a) => `${a.id} (${a.name})`) +
    '.\n' +
    'Difficulty, easiest first: ' +
    names(system.checks.ladder, (r) => r.name) +
    '.\n\n'
  );
}

// Plausibility (L-826; combat CB1): never make the improbable seem easy.
// The model sorts each action into one of four kinds; ADJUDICATE holds it
// to the kind: the hardest rung for the improbable, a refusal for the
// extraordinary, a question for the complicated. It judges by the
// character's sheet, so it's given what they are good at.
const PLAUSIBILITY = ['ordinary', 'improbable', 'extraordinary', 'complicated'];
function plausibilitySection(canonWorld, save) {
  const system = checks.systemOf(canonWorld);
  const sheet = sheets.sheetOf(save) || sheets.defaultSheet(system);
  const attributes = Object.entries(sheet.attributes || {})
    .map(([id, v]) => `${id} ${v}`)
    .join(', ');
  const trained = Object.entries(sheet.skills || {})
    .filter(([, v]) => v > 0)
    .map(([id, v]) => `${id} ${v}`)
    .join(', ');
  const traits = (sheet.traits || []).join(', ');
  const top = system.checks.ladder[system.checks.ladder.length - 1].name;
  return (
    'PLAUSIBILITY: never make the improbable seem easy. Add params.plausibility to every ' +
    'action, judged by what this character and this world allow:\n' +
    '- "ordinary": something a capable person could do; pick the rung it deserves.\n' +
    '- "improbable": possible but very unlikely (leaping a wide chasm, talking a sworn ' +
    `enemy into surrender); the rules roll it at ${top}, whatever rung you pick.\n` +
    '- "extraordinary": beyond what this character or this world allows (flying unaided, ' +
    'lifting a ship, powers they lack); add params.why, one short sentence the player ' +
    'reads. It is refused.\n' +
    '- "complicated": a scheme of many steps, or a method left unclear ("I rig the ' +
    'chandelier to fall on them"); add params.question, asking the player exactly how. ' +
    'The rules ask it and try nothing yet.\n' +
    'STAKES: add params.stakes, true when failing would cost something real (danger, harm, ' +
    'being caught, a chance lost for good), false when it could simply be tried again in ' +
    'safety.\n' +
    'THE CHARACTER: ' +
    [
      attributes && 'attributes ' + attributes,
      trained && 'trained in ' + trained,
      traits && 'traits ' + traits,
    ]
      .filter(Boolean)
      .join('; ') +
    '.\n\n'
  );
}

// How long an action takes, by tier (L-835; action points CT3): the model
// names one, never a number; the rules charge the system's cost for it.
// With AP off (L-838) there are no tiers to name.
function tierSection(canonWorld) {
  const system = checks.systemOf(canonWorld);
  if (apRules.isOff(system)) return '';
  const t = apRules.settingsOf(system).tiers;
  return (
    'TIER: add params.tier to every action that is not a move, a look, an attack or ' +
    'a wait: how much of a turn it takes, as a word, never a number.\n' +
    `- "minor" (${t.minor} AP): a moment's work: drawing or sheathing a blade, ` +
    'calling out a warning, pulling a lever already in hand, a quick glance at a note.\n' +
    `- "standard" (${t.standard} AP): most things: searching a chest, persuading ` +
    'someone, climbing onto a table, forcing a stuck window.\n' +
    `- "major" (${t.major} AP): a whole turn's effort: barricading a door, binding a ` +
    'wound properly, hauling someone up a wall, setting a snare.\n' +
    'When unsure, "standard".\n\n'
  );
}

// The question a complicated action was answered with (L-826), when the
// player was asked one last turn: what they type now is read as the answer.
function askedSection(asked) {
  if (!asked) return '';
  return (
    'EARLIER: the player tried "' +
    asked.action +
    '" and was asked: "' +
    asked.question +
    '". If this text answers that question, interpret the earlier action with this ' +
    'explanation: its verb, targets and the check it now deserves, judged again for ' +
    'plausibility; it can\'t be "complicated" again: if the answer still doesn\'t say ' +
    'how, mark it "extraordinary" with params.why. If this text is something else ' +
    'entirely, interpret it on its own.\n\n'
  );
}

// Attacking (L-822): the verb, the target, and which of the character's
// attacks; the rules roll it, so no check.
function attacksSection(canonWorld, save) {
  const system = checks.systemOf(canonWorld);
  const sheet = sheets.sheetOf(save) || sheets.defaultSheet(system);
  const list = attacksOf(system, sheet);
  return (
    'To attack someone, use the verb "attack", target their id, and add params.attack: ' +
    'the id of the attack they use (' +
    list.map((a) => `${a.id} (${a.name})`).join(', ') +
    '; leave it out if they name none), and params.subdue: true when they mean to knock ' +
    'out rather than kill. Never add a check to an attack.\n' +
    // A fight's other actions (L-823): the rules', no check either.
    // Dash went with action points (L-832): running further is moving.
    'In a fight: to run further, it is a move like any other; to make themselves hard to ' +
    'hit, "dodge"; to back away without drawing blows, "withdraw"; to wait with an attack ' +
    'for a foe to come close, "ready" with params.attack and, if they name one, target ' +
    'that foe; to work something beside them (a lever, a winch), "use" with targets ' +
    '["feature:<id>"]. Never add a check to these.\n' +
    // Objects (L-926): the rules open, search, unlock and work them.
    'An object in the known-entities list ("object:<id>") is opened ("open"), searched ' +
    '("search"), unlocked or its lock picked or forced ("unlock"), or worked ("use", or its ' +
    'own verb) with that id as the target; the rules roll any lock, so never add a check. ' +
    // Hidden things (L-927): the rules roll the noticing check and price it.
    'Searching the room or the area for what is hidden (a secret door, a trap) with no ' +
    'object named is "search" with no targets; the rules roll the check and price it, so ' +
    'never add a check or a tier to it.\n\n'
  );
}

// A proposed check as ADJUDICATE reads it (L-803): its known keys as text,
// the person it is against resolved to an id; anything else dropped.
function cleanCheck(check, resolve) {
  if (!check || typeof check !== 'object') return undefined;
  const out = {};
  for (const key of ['skill', 'attribute', 'rung']) {
    if (typeof check[key] === 'string' && check[key].trim()) out[key] = check[key].trim();
  }
  if (typeof check.opposedBy === 'string' && check.opposedBy.trim()) {
    out.opposedBy = resolve(check.opposedBy.trim());
  }
  return Object.keys(out).length ? out : undefined;
}

// The things on the battle map a save stands on (L-351), targeted as
// "feature:<id>", "exit:<id>", "door:<id>" (L-626), "object:<id>" (L-926)
// and "area:<id>" (#670):
// `seen` says whether
// the save has seen each (`known`, keyed "x,y", L-635; a door, from either
// side; without it, all have been).
function mapEntities(canonWorld, save, known) {
  const onMap = save ? maps.positionOf(canonWorld, save).map : null;
  if (!onMap) return [];
  const at = (square) => !known || Boolean(known[square.x + ',' + square.y]);
  return [].concat(
    (onMap.features || []).map((f) => ({
      id: 'feature:' + f.id,
      name: f.name,
      kind: 'feature here',
      seen: at(f),
    })),
    (onMap.exits || []).map((e) => ({
      id: 'exit:' + e.id,
      name: e.name,
      kind: 'way out of here',
      seen: at(e),
    })),
    mapDoors.doorsOf(onMap).map((d) => ({
      id: 'door:' + d.id,
      name: d.name || 'a door',
      kind: 'door here',
      seen: doorSides(d).some(at),
    })),
    // Objects there is something to do with (L-926): "open the chest", "pull
    // the lever", "search the shelf".
    mapObjects.usableOf(onMap).map((o) => ({
      id: 'object:' + o.id,
      name: mapObjects.nameOf(o),
      kind: 'object here (open, search, unlock or use it)',
      seen: mapObjects.squaresOf(onMap, o).some(at),
    })),
    // Its areas (#670), seen once any square of them is: "go to the back
    // room" walks into one.
    mapAreas.areasOf(onMap).map(({ area, squares }) => ({
      id: 'area:' + area.id,
      name: area.name,
      kind: 'area of this map',
      seen: squares.some((k) => {
        const [x, y] = k.split(',').map(Number);
        return at({ x, y });
      }),
    }))
  );
}

// The world's places, realms and characters, plus the places of the town the
// player is in (L-342), so "go to the market" resolves to that town's market.
// On a battle map, first the things there the save has seen (L-636 / #459):
// only those are named to the model.
function buildKnownEntities(canonWorld, save, known) {
  const entities = mapEntities(canonWorld, save, known)
    .filter((e) => e.seen)
    .map(({ id, name, kind }) => ({ id, name, kind }));
  // Retired entities (soft-removed from a published world) can't be targeted.
  const live = (entity) => !entity.retired;
  Object.values(canonWorld.locations)
    .filter(live)
    .forEach((location) => {
      entities.push({ id: location.id, name: location.name, kind: 'location' });
    });
  Object.values(canonWorld.factions)
    .filter(live)
    .forEach((faction) => {
      entities.push({ id: faction.id, name: faction.name, kind: 'faction' });
    });
  Object.values(canonWorld.characters)
    .filter(live)
    .forEach((character) => {
      entities.push({ id: character.id, name: character.name, kind: 'character' });
    });
  const here = save && save.location;
  Object.values(canonWorld.places || {})
    .filter((place) => live(place) && place.locationId === here)
    .forEach((place) => {
      entities.push({ id: place.id, name: place.name, kind: 'place' });
    });
  // The ways into the towns next to here (L-346), so "to Daldockley by the
  // King's Causeway" can name where to arrive. After the town's own places,
  // so a name both share ("The Harbour") means the one here.
  const neighbours = new Set((here && (canonWorld.locations[here] || {}).connections) || []);
  Object.values(canonWorld.places || {})
    .filter((place) => live(place) && place.entrance && neighbours.has(place.locationId))
    .forEach((place) => {
      const town = canonWorld.locations[place.locationId];
      entities.push({ id: place.id, name: place.name, kind: 'way into ' + town.name });
    });
  return entities;
}

// On a battle map, the people in sight (L-643 / #462) come first, marked so,
// and whether they are beside the player: "talk to her" and "grab the old
// woman" find them. Everyone else stays a plain character, never placed.
function withPeopleInSight(entities, canonWorld, save) {
  const people = save ? peopleInSight(canonWorld, save) : [];
  if (!people.length) return entities;
  const ids = new Set(people.map((p) => p.character.id));
  return people
    .map(({ character, cell, beside }) => ({
      id: character.id,
      name: character.name,
      kind:
        'person in sight here, at (' +
        cell.x +
        ', ' +
        cell.y +
        ')' +
        (beside ? ', beside the player' : ''),
    }))
    .concat(entities.filter((e) => !ids.has(e.id)));
}

function normalize(text) {
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Resolves a raw target string to a known entity id, or returns it unchanged if no match. */
function resolveTarget(rawTarget, knownEntities) {
  // An exact id first: Cartographer ids (loc_1, plc_1_tavern) contain
  // underscores, which normalizing would turn into dashes — and the fuzzy
  // match below would then find any place whose name appears in the id
  // ("plc-1-tavern" contains "ver").
  const exact = knownEntities.find((e) => e.id === String(rawTarget).trim());
  if (exact) return exact.id;

  const normalized = normalize(rawTarget);

  const byId = knownEntities.find((e) => e.id === normalized);
  if (byId) return byId.id;

  const byName = knownEntities.find((e) => normalize(e.name) === normalized);
  if (byName) return byName.id;

  const fuzzy = knownEntities.find((e) => {
    const normalizedName = normalize(e.name);
    return normalizedName.includes(normalized) || normalized.includes(normalizedName);
  });
  if (fuzzy) return fuzzy.id;

  return rawTarget;
}

function isValidRawProposedAction(raw) {
  return (
    !!raw && typeof raw === 'object' && typeof raw.verb === 'string' && Array.isArray(raw.targets)
  );
}

/** Safe passthrough used whenever the model call fails or returns something malformed. */
function fallbackProposedAction(actionText) {
  return { verb: 'unknown', targets: [], params: { raw: actionText } };
}

/**
 * On a battle map, the model is told only what the save has seen there
 * (`known`, L-636). A target it can't match to those is still matched to the
 * map's unseen things, here and never in the prompt, so ADJUDICATE can turn
 * it down as out of sight rather than treat it as made up.
 *
 * @param {{ actionText: string, canonWorld: object, save: object, worldState: object,
 *           known?: object }} params
 * @returns {Promise<{ verb: string, targets: string[], params: object }>}
 */
async function interpretAction(params) {
  const { actionText, canonWorld, save, known } = params;
  // A question asked of a complicated action last turn (L-826).
  const asked = params.asked || null;
  // Last, what lies on the ground in sight (L-776): "pick up the lantern".
  const knownEntities = withPeopleInSight(
    buildKnownEntities(canonWorld, save, known),
    canonWorld,
    save
  ).concat(itemChanges.lyingEntities(canonWorld, save));
  const unseen = mapEntities(canonWorld, save, known).filter((e) => !e.seen);
  const resolve = (target) => {
    const resolved = resolveTarget(target, knownEntities);
    const matched = knownEntities.some((e) => e.id === resolved);
    return matched || !unseen.length ? resolved : resolveTarget(target, unseen);
  };

  let raw;
  try {
    raw = await callGemini({
      modelName: MODEL_NAME,
      systemInstruction: buildSystemInstruction(knownEntities, save, canonWorld, asked),
      userMessage: actionText,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      jsonMode: true,
      thinkingBudget: 0,
    });
  } catch (err) {
    console.error('interpretAction: callGemini failed, falling back to passthrough', err);
    return fallbackProposedAction(actionText);
  }

  if (!isValidRawProposedAction(raw)) {
    console.error('interpretAction: malformed model output, falling back to passthrough', raw);
    return fallbackProposedAction(actionText);
  }

  const cleaned = withPays(
    withCrime(
      withTier(
        withPlausibility(
          withCheck(raw.params && typeof raw.params === 'object' ? raw.params : {}, resolve)
        )
      )
    )
  );
  return {
    verb: raw.verb.toLowerCase().slice(0, 50),
    targets: raw.targets.map(resolve),
    // Read as the answer to last turn's question (L-826): ADJUDICATE then
    // won't ask again.
    params: asked ? { ...cleaned, answering: true } : cleaned,
  };
}

// The plausibility the model judged (L-826), one of the four kinds, with its
// reason or question as short text; anything else dropped.
function withPlausibility(params) {
  const { plausibility, why, question, answering, stakes, ...kept } = params;
  void answering; // only the pipeline says an action answers a question
  // Whether failing would cost something (L-844; advancement US2).
  const rest = typeof stakes === 'boolean' ? { ...kept, stakes } : kept;
  const kind = typeof plausibility === 'string' ? plausibility.trim().toLowerCase() : '';
  if (!PLAUSIBILITY.includes(kind)) return rest;
  const text = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 300) : null);
  return {
    ...rest,
    plausibility: kind,
    ...(kind === 'extraordinary' && text(why) ? { why: text(why) } : {}),
    ...(kind === 'complicated' && text(question) ? { question: text(question) } : {}),
  };
}

// The tier the model named (L-835), one of the three; anything else dropped
// (the rules then charge a standard action).
function withTier(params) {
  const { tier, ...rest } = params;
  const named = typeof tier === 'string' ? tier.trim().toLowerCase() : '';
  return apRules.TIER_NAMES.includes(named) ? { ...rest, tier: named } : rest;
}

// A crime the model marked (L-753; ./law.js): `{ law, kind }`, cleaned, or dropped.
function withCrime(params) {
  if (!('crime' in params)) return params;
  const { crime, ...rest } = params;
  const clean = law.cleanCrime(crime);
  return clean ? { ...rest, crime: clean } : rest;
}

// That the action pays, or agrees to (L-763; ./money-changes.js): true, or dropped.
function withPays(params) {
  if (!('pays' in params)) return params;
  const { pays, ...rest } = params;
  return pays === true ? { ...rest, pays } : rest;
}

function withCheck(params, resolve) {
  if (!('check' in params)) return params;
  const { check, ...rest } = params;
  const clean = cleanCheck(check, resolve);
  return clean ? { ...rest, check: clean } : rest;
}

module.exports = {
  interpretAction,
  resolveTarget,
  buildKnownEntities,
  normalizeName: normalize,
  PLAUSIBILITY,
};
