'use strict';

/**
 * NPC types (planning/npc-types.md §4.1, TY1–TY5, RU1, RU3, RU4, AS2, AS3,
 * RF3, RF5, RF6; L-751 / #1070): innkeeper, guard, merchant… A type says what
 * someone offers (their interactions, L-754) and how the GM plays them (its
 * rules, L-752); a guard's type enforces the law (L-753).
 *
 * Built-in types live here (BUILT_IN). A world's own, `world.npcTypes`, sit
 * over them, by type id:
 *
 *   label?         what it is called there: a guard becomes a "Constable"
 *   icon?          the badge on a token (RF6), one of ICONS
 *   rules?         text for the GM, in place of the built-in's
 *   hidden?        true: not used in this world (a priest in a godless one)
 *   interactions?  what it offers, from INTERACTIONS, in place of the built-in's
 *   interactionPrices? { interaction: amount }: what one it offers costs, in
 *                      the world's smallest coin, paid to the person (L-762)
 *   interactionRules?  { interaction: rule }: the GM's rule for one it offers,
 *                  in place of the default (L-754)
 *   enforcesLaw?   whether its people respond to crimes (a guard's does)
 *   challenge?     what they say to a lawbreaker, and the check that answers
 *                  it ({ says, check? }, checked against the world's system;
 *                  RF5): a wary figure's challenge (L-392)
 *   custom?        true: a type of the world's own, beside the built-ins;
 *                  it needs a label
 *
 * People: a character, or a group of figures on a battle map (RF3), carries
 * `types: [typeId]`, primary first, and `rules`, their own lines for the GM,
 * which win over their types' (a corrupt guard).
 *
 * Laws (RU4): `world.laws` and a realm's `laws`, short text; with neither,
 * theft and violence are crimes (DEFAULT_LAWS).
 *
 *   typesOf(world)               every type, resolved, hidden ones marked
 *   typeOf(world, id)            one resolved, or null
 *   activeTypes(world, person)   the types a person has that the world uses
 *   lawChallengeOf(world, person)  what they say to a lawbreaker (L-753), or null
 *   interactionActions(types)    the custom actions their types give (L-754)
 *   checkPerson(world, given)    the problems with { types?, rules? }
 *   personFields(given)          those as stored
 *   checkEntry(id, entry, system, current)  the problems with one world entry
 *   merge(current, set, remove)  the world's npcTypes after a patch, or problems
 *   inUse(world, id)             who has a type: [{ kind, id, name }]
 *   lawsOf(world, factionId?)    the laws that apply on a realm's land
 *   hintFor(kind)                the type a kind of place suggests (AS2)
 *   SPREAD, spreadFor(world, tierName)  what a settlement's people should span (AS3)
 *
 * Pure.
 */

const { MAX_VALUE } = require('./items');

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_LABEL = 40;
const MAX_RULES = 600;
const MAX_LAWS = 1000;
const MAX_WORLD_TYPES = 40;
const MAX_PER_PERSON = 4;
const MAX_SAYS = 300;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v) => (typeof v === 'string' ? v.trim() : '');

// The badges a token can carry (RF6): the client draws each in code.
const ICONS = Object.freeze([
  'person',
  'coin',
  'tankard',
  'shield',
  'sun',
  'hammer',
  'compass',
  'swords',
  'target',
  'lute',
  'book',
  'leaf',
  'crown',
  'anchor',
  'skull',
  'star',
]);

// What a type can offer (IN1), played as custom actions (RF1; L-754): each
// has its label in the menu, the rule it gives the GM (a world may override it
// per type, `interactionRules`), and what the answer may draw on, from canon
// alone (IN3): `lore` (lore about their place, settlement, region, faction and
// people) and `places` (the places and roads about). Work and a blessing are
// told in narration only (IN4); money and items come with the trade epics.
const INTERACTIONS = Object.freeze({
  rumours: {
    label: 'Ask for rumours',
    lore: true,
    rule:
      'The player asks for rumours. Answer in the character’s own voice with one or two ' +
      'rumours or bits of local news, drawn only from WHAT THEY KNOW below and told as ' +
      'hearsay, not fact. Invent nothing the world does not hold. If nothing there fits, ' +
      'they say they have heard nothing worth the telling.',
  },
  way: {
    label: 'Ask the way',
    places: true,
    rule:
      'The player asks the way. Answer in the character’s own voice, pointing to the places ' +
      'and roads listed in WHAT THEY KNOW below, which are all they can direct anyone to. ' +
      'If the place asked after is not listed, they do not know it.',
  },
  work: {
    label: 'Ask for work',
    lore: true,
    rule:
      'The player asks for work. Answer in the character’s own voice: say whether there is ' +
      'anything to be done for them, and what it might be, in keeping with their place and ' +
      'what is listed in WHAT THEY KNOW below. This is told in narration only: no pay or ' +
      'quest is made, and nothing changes in the rules.',
  },
  blessing: {
    label: 'Ask for a blessing or healing',
    rule:
      'The player asks for a blessing or healing. Answer in the character’s own voice, in ' +
      'keeping with their faith and manner: a blessing is words and a gesture. This is ' +
      'told in narration only: it heals nothing and gives no bonus, and no coin or gift is ' +
      'taken.',
    // One with a price (L-762).
    paidRule:
      'The player pays for a blessing or healing. Give it in the character’s own voice, in ' +
      'keeping with their faith and manner: a blessing is words and a gesture. This is told ' +
      'in narration only: it heals nothing and gives no bonus.',
  },
});

const DEFAULT_LAWS =
  'Theft and violence are crimes: taking what is not yours, and attacking anyone who has not ' +
  'attacked first.';

// The built-in types (TY1), in the order they are listed.
const BUILT_IN = Object.freeze(
  [
    {
      id: 'commoner',
      label: 'Commoner',
      icon: 'person',
      interactions: ['rumours', 'way'],
      rules:
        'An ordinary person going about their life. Knows local gossip, their neighbours and ' +
        'their own trade, and little beyond. Wary of armed strangers; flees or calls for help ' +
        'rather than fight.',
    },
    {
      id: 'merchant',
      label: 'Merchant',
      icon: 'coin',
      interactions: ['rumours', 'work'],
      rules:
        'Trades for profit and haggles over everything. Knows prices, roads and who buys ' +
        'what. Guards their stock closely and calls the guard on a thief.',
    },
    {
      id: 'innkeeper',
      label: 'Innkeeper',
      icon: 'tankard',
      interactions: ['rumours', 'work'],
      rules:
        'Keeps the peace in their own house and hears every rumour told there. Offers food, ' +
        'drink and a bed. Throws out troublemakers, and sends for the guard if that fails.',
    },
    {
      id: 'guard',
      label: 'Guard',
      icon: 'shield',
      interactions: ['way'],
      enforcesLaw: true,
      challenge: { says: 'Stop! In the name of the law.' },
      rules:
        'Upholds the laws where they stand and answers to their captain, not to the player. ' +
        'Challenges anyone breaking the law, and arrests, fines or fights them as the crime ' +
        'deserves. Takes no bribe unless their own rules say so.',
    },
    {
      id: 'priest',
      label: 'Priest',
      icon: 'sun',
      interactions: ['blessing'],
      rules:
        'Serves their faith and its people. Offers blessings, counsel and healing to those ' +
        'who ask with respect, and refuses anyone who mocks or desecrates it.',
    },
    {
      id: 'crafter',
      label: 'Crafter',
      icon: 'hammer',
      interactions: ['work'],
      rules:
        'Makes and mends things in their trade, and is proud of the work. Talks readily about ' +
        'materials, tools and who buys what; takes commissions.',
    },
    {
      id: 'guide',
      label: 'Guide',
      icon: 'compass',
      interactions: ['way'],
      rules:
        'Knows the roads, trails and wilds around here, and their dangers. Gives directions ' +
        'freely, and leads travellers for pay.',
    },
    {
      id: 'mercenary',
      label: 'Mercenary',
      icon: 'swords',
      interactions: [],
      rules:
        'Fights for coin and sizes everyone up as a threat or a client. Loyal while paid, and ' +
        'not a moment longer.',
    },
    {
      id: 'trainer',
      label: 'Trainer',
      icon: 'target',
      interactions: [],
      rules:
        'Teaches a skill or a way of fighting, and tests a would-be student before agreeing ' +
        'to teach them.',
    },
    {
      id: 'entertainer',
      label: 'Entertainer',
      icon: 'lute',
      interactions: ['rumours'],
      rules:
        'Performs for coin and attention. Collects stories and spreads them, true or not, ' +
        'and loves an audience.',
    },
  ].map((t) => Object.freeze(t))
);
const BUILT_IN_BY_ID = Object.freeze(Object.fromEntries(BUILT_IN.map((t) => [t.id, t])));

// A kind of place, and the type its people would be (AS2): the work list's hints.
const HINTS = Object.freeze({
  tavern: 'innkeeper',
  inn: 'innkeeper',
  alehouse: 'innkeeper',
  market: 'merchant',
  shop: 'merchant',
  'market hall': 'merchant',
  temple: 'priest',
  shrine: 'priest',
  chapel: 'priest',
  church: 'priest',
  smithy: 'crafter',
  forge: 'crafter',
  workshop: 'crafter',
  gate: 'guard',
  barracks: 'guard',
  watchtower: 'guard',
  harbour: 'guide',
  harbor: 'guide',
  port: 'guide',
  docks: 'guide',
});

// What a settlement's people should span for its size (AS3): how many types,
// and which must be among them. Hidden built-in types aren't asked for.
const SPREAD = Object.freeze({
  village: { count: 2, needs: [] },
  town: { count: 4, needs: ['guard', 'merchant'] },
  city: { count: 6, needs: ['guard', 'merchant', 'priest', 'crafter'] },
  'great city': { count: 8, needs: ['guard', 'merchant', 'priest', 'crafter'] },
});

const copy = (v) => JSON.parse(JSON.stringify(v));

// A world's rule per interaction for a type (L-754): the valid ones, as text.
function ruleOverrides(given) {
  const out = {};
  if (!isObject(given)) return out;
  for (const [id, rule] of Object.entries(given)) {
    if (INTERACTIONS[id] && text(rule)) out[id] = text(rule);
  }
  return out;
}

// A world's prices per interaction for a type (L-762): the valid ones.
const goodPrice = (n) => Number.isInteger(n) && n >= 1 && n <= MAX_VALUE;
function pricesFor(given) {
  if (!isObject(given)) return {};
  return Object.fromEntries(
    Object.entries(given).filter(([id, amount]) => INTERACTIONS[id] && goodPrice(amount))
  );
}

/** A type resolved: the built-in with the world's entry over it, or a world's own. */
function resolve(id, builtIn, own) {
  const entry = isObject(own) ? own : {};
  const base = builtIn || {};
  const type = {
    id,
    label: text(entry.label) || base.label || id,
    icon: ICONS.includes(entry.icon) ? entry.icon : base.icon || 'person',
    rules: text(entry.rules) || base.rules || '',
    interactions: Array.isArray(entry.interactions)
      ? entry.interactions.filter((i) => INTERACTIONS[i])
      : copy(base.interactions || []),
    interactionRules: ruleOverrides(entry.interactionRules),
    interactionPrices: pricesFor(entry.interactionPrices),
    enforcesLaw:
      typeof entry.enforcesLaw === 'boolean' ? entry.enforcesLaw : Boolean(base.enforcesLaw),
    builtIn: Boolean(builtIn),
  };
  const challenge = isObject(entry.challenge) ? entry.challenge : base.challenge;
  if (type.enforcesLaw && challenge) type.challenge = copy(challenge);
  if (entry.hidden === true) type.hidden = true;
  return type;
}

/** Every type in a world, built-ins first in their order, then its own by id; hidden ones marked. */
function typesOf(world) {
  const own = (world && world.npcTypes) || {};
  const list = BUILT_IN.map((t) => resolve(t.id, t, own[t.id]));
  for (const id of Object.keys(own).sort()) {
    if (BUILT_IN_BY_ID[id] || !isObject(own[id]) || own[id].custom !== true) continue;
    list.push(resolve(id, null, own[id]));
  }
  return list;
}

/** One type in a world, resolved (hidden or not), or null. */
function typeOf(world, id) {
  const own = ((world && world.npcTypes) || {})[id];
  if (BUILT_IN_BY_ID[id]) return resolve(id, BUILT_IN_BY_ID[id], own);
  return isObject(own) && own.custom === true ? resolve(id, null, own) : null;
}

/** The types a person (a character or a group of figures) has that the world uses, primary first. */
function activeTypes(world, person) {
  const ids = (person && Array.isArray(person.types) ? person.types : []).filter(
    (id, i, all) => all.indexOf(id) === i
  );
  return ids.map((id) => typeOf(world, id)).filter((t) => t && !t.hidden);
}

/**
 * What someone says to a lawbreaker (L-753; RF5): the challenge of the first
 * type they have that enforces the law and has one, or null.
 */
function lawChallengeOf(world, person) {
  const type = activeTypes(world, person).find((t) => t.enforcesLaw && t.challenge);
  return type ? copy(type.challenge) : null;
}

/**
 * The interactions a person's types give them (RF1; L-754), as custom actions
 * (../loom-canon/custom-actions.js) to go beside their own: `{ id: 'ask-<name>',
 * label, category: 'talk', rule, interaction, knows: ['lore'|'places'] }`,
 * each once, from `types` (their active types, primary first, less any set
 * aside in the save) in order, a type's own rule for it in place of the
 * default, and with its `price` when the type sets one (L-762).
 */
function interactionActions(types) {
  const out = [];
  const seen = new Set();
  for (const type of types || []) {
    for (const name of type.interactions || []) {
      const base = INTERACTIONS[name];
      if (!base || seen.has(name)) continue;
      seen.add(name);
      const amount = (type.interactionPrices || {})[name];
      out.push({
        id: 'ask-' + name,
        label: base.label,
        category: 'talk',
        rule: (type.interactionRules || {})[name] || (amount && base.paidRule) || base.rule,
        ...(amount ? { price: { amount } } : {}),
        interaction: name,
        knows: ['lore', 'places'].filter((k) => base[k]),
      });
    }
  }
  return out;
}

/** The world's types a person may be given, for messages. */
function choices(world) {
  return typesOf(world)
    .filter((t) => !t.hidden)
    .map((t) => t.id);
}

/**
 * The problems with a person's `types` and `rules` as given (`null` or an
 * empty list clears types; `null` or "" clears rules). `where` prefixes each.
 */
function checkPerson(world, given, where = '') {
  const at = (k) => (where ? where + '.' : '') + k;
  const problems = [];
  const types = given.types;
  if (types !== undefined && types !== null) {
    if (!Array.isArray(types)) problems.push(`${at('types')} must be a list of type ids.`);
    else {
      if (types.length > MAX_PER_PERSON) {
        problems.push(`${at('types')}: at most ${MAX_PER_PERSON} types each.`);
      }
      const seen = new Set();
      for (const id of types) {
        if (typeof id !== 'string' || !ID.test(id)) {
          problems.push(`${at('types')}: "${id}" isn't a type id.`);
          continue;
        }
        if (seen.has(id)) problems.push(`${at('types')}: "${id}" is listed twice.`);
        seen.add(id);
        const type = typeOf(world, id);
        if (!type) {
          problems.push(
            `${at('types')}: the world has no type "${id}" (${choices(world).join(', ')}; ` +
              'set_npc_types adds one).'
          );
        } else if (type.hidden) {
          problems.push(`${at('types')}: "${id}" is hidden in this world (set_npc_types).`);
        }
      }
    }
  }
  const rules = given.rules;
  if (rules !== undefined && rules !== null) {
    if (typeof rules !== 'string') problems.push(`${at('rules')} must be text.`);
    else if (rules.length > MAX_RULES) {
      problems.push(`${at('rules')} must be ${MAX_RULES} characters or fewer.`);
    }
  }
  return problems;
}

/**
 * A person's `types` and `rules` as stored: `{ types?, rules? }`, with null
 * for one cleared. Only what was given.
 */
function personFields(given) {
  const out = {};
  if (given.types !== undefined) {
    out.types =
      Array.isArray(given.types) && given.types.length
        ? given.types.filter((id, i, all) => all.indexOf(id) === i)
        : null;
  }
  if (given.rules !== undefined) out.rules = text(given.rules) || null;
  return out;
}

const ENTRY_FIELDS = [
  'label',
  'icon',
  'rules',
  'hidden',
  'interactions',
  'interactionRules',
  'interactionPrices',
  'enforcesLaw',
  'challenge',
  'custom',
];

/**
 * The problems with one world entry for type `id` (as set_npc_types gives
 * it), against the world's system for a challenge's check (RF5).
 */
function checkEntry(id, entry, system) {
  const problems = [];
  const at = `${id}`;
  if (typeof id !== 'string' || !ID.test(id)) {
    return [`"${id}" isn't a type id: lowercase letters, digits and dashes.`];
  }
  if (!isObject(entry)) return [`${at} must be an object.`];
  for (const k of Object.keys(entry)) {
    if (!ENTRY_FIELDS.includes(k)) problems.push(`${at}: unknown "${k}".`);
  }
  const builtIn = Boolean(BUILT_IN_BY_ID[id]);
  if (builtIn && entry.custom) {
    problems.push(`${at} is a built-in type: rename, hide or change it instead of custom.`);
  }
  if (!builtIn && entry.custom !== true) {
    problems.push(
      `${at} isn't a built-in type (${BUILT_IN.map((t) => t.id).join(', ')}): ` +
        'mark it custom: true to add it.'
    );
  }
  if (!builtIn && entry.custom === true && !text(entry.label)) {
    problems.push(`${at}: a type of the world's own needs a label.`);
  }
  if (!builtIn && entry.hidden) {
    problems.push(`${at}: only built-in types are hidden; remove a world's own instead.`);
  }
  if (entry.label !== undefined && (typeof entry.label !== 'string' || !text(entry.label))) {
    problems.push(`${at}.label must be text.`);
  } else if (typeof entry.label === 'string' && entry.label.length > MAX_LABEL) {
    problems.push(`${at}.label must be ${MAX_LABEL} characters or fewer.`);
  }
  if (entry.icon !== undefined && !ICONS.includes(entry.icon)) {
    problems.push(`${at}.icon must be one of ${ICONS.join(', ')}.`);
  }
  if (entry.rules !== undefined) {
    if (typeof entry.rules !== 'string') problems.push(`${at}.rules must be text.`);
    else if (entry.rules.length > MAX_RULES) {
      problems.push(`${at}.rules must be ${MAX_RULES} characters or fewer.`);
    }
  }
  if (entry.hidden !== undefined && typeof entry.hidden !== 'boolean') {
    problems.push(`${at}.hidden must be true or false.`);
  }
  if (entry.enforcesLaw !== undefined && typeof entry.enforcesLaw !== 'boolean') {
    problems.push(`${at}.enforcesLaw must be true or false.`);
  }
  if (entry.interactions !== undefined) {
    if (!Array.isArray(entry.interactions)) {
      problems.push(`${at}.interactions must be a list.`);
    } else {
      for (const i of entry.interactions) {
        if (!INTERACTIONS[i]) {
          problems.push(
            `${at}.interactions: no interaction "${i}" (${Object.keys(INTERACTIONS).join(', ')}).`
          );
        }
      }
    }
  }
  const offered = Array.isArray(entry.interactions)
    ? entry.interactions
    : (BUILT_IN_BY_ID[id] || {}).interactions || [];
  if (entry.interactionPrices !== undefined) {
    if (!isObject(entry.interactionPrices)) {
      problems.push(`${at}.interactionPrices must be { interaction: amount }.`);
    } else {
      for (const [i, amount] of Object.entries(entry.interactionPrices)) {
        if (!INTERACTIONS[i]) {
          problems.push(
            `${at}.interactionPrices: no interaction "${i}" (${Object.keys(INTERACTIONS).join(', ')}).`
          );
        } else if (!offered.includes(i)) {
          problems.push(
            `${at}.interactionPrices: ${at} doesn't offer "${i}": add it to interactions first.`
          );
        }
        if (!goodPrice(amount)) {
          problems.push(
            `${at}.interactionPrices.${i} must be a whole number of the smallest coin, from 1 ` +
              `to ${MAX_VALUE}.`
          );
        }
      }
    }
  }
  if (entry.interactionRules !== undefined) {
    if (!isObject(entry.interactionRules)) {
      problems.push(`${at}.interactionRules must be { interaction: rule }.`);
    } else {
      for (const [i, rule] of Object.entries(entry.interactionRules)) {
        if (!INTERACTIONS[i]) {
          problems.push(
            `${at}.interactionRules: no interaction "${i}" (${Object.keys(INTERACTIONS).join(', ')}).`
          );
        } else if (!offered.includes(i)) {
          problems.push(
            `${at}.interactionRules: ${at} doesn't offer "${i}": add it to interactions first.`
          );
        }
        if (typeof rule !== 'string' || !text(rule)) {
          problems.push(`${at}.interactionRules.${i} must be text: what happens, for the GM.`);
        } else if (rule.length > MAX_RULES) {
          problems.push(`${at}.interactionRules.${i} must be ${MAX_RULES} characters or fewer.`);
        }
      }
    }
  }
  if (entry.challenge !== undefined) {
    if (!isObject(entry.challenge)) {
      problems.push(`${at}.challenge must be { says, check? }.`);
    } else {
      const says = text(entry.challenge.says);
      if (!says) problems.push(`${at}.challenge.says is required: what they say.`);
      else if (says.length > MAX_SAYS) {
        problems.push(`${at}.challenge.says must be ${MAX_SAYS} characters or fewer.`);
      }
      // The check against the world's system, as a wary figure's is (L-392).
      const wary = require('../loom-modules/combat/wary');
      problems.push(
        ...wary
          .validateAgainst(system || {}, null, { challenge: entry.challenge }, at)
          .filter((p) => !/challenge\.says/.test(p))
      );
    }
  }
  return problems;
}

/**
 * The world's `npcTypes` after a patch: `set` an entry per type id (whole:
 * it replaces what the world had for it), `remove` type ids (a built-in goes
 * back to its defaults; a world's own goes). Returns `{ npcTypes }` or
 * `{ problems }`.
 */
function merge(current, set = {}, remove = [], system = null) {
  const problems = [];
  const next = copy(isObject(current) ? current : {});
  for (const id of remove || []) {
    if (!next[id] && !BUILT_IN_BY_ID[id]) problems.push(`The world has no type "${id}".`);
    delete next[id];
  }
  for (const [id, entry] of Object.entries(set || {})) {
    if ((remove || []).includes(id)) {
      problems.push(`"${id}" is both set and removed.`);
      continue;
    }
    const found = checkEntry(id, entry, system);
    if (found.length) {
      problems.push(...found);
      continue;
    }
    const kept = {};
    for (const k of ENTRY_FIELDS) {
      if (entry[k] === undefined) continue;
      kept[k] = typeof entry[k] === 'string' ? entry[k].trim() : copy(entry[k]);
    }
    if (kept.hidden === false) delete kept.hidden;
    next[id] = kept;
  }
  if (Object.keys(next).length > MAX_WORLD_TYPES) {
    problems.push(`A world keeps at most ${MAX_WORLD_TYPES} types of its own and changed ones.`);
  }
  return problems.length ? { problems } : { npcTypes: next };
}

/** Who has a type, live: characters, and groups of figures by "<mapId>/<groupId>". */
function inUse(world, id) {
  const out = [];
  for (const c of Object.values((world && world.characters) || {})) {
    if (!c.retired && Array.isArray(c.types) && c.types.includes(id)) {
      out.push({ kind: 'character', id: c.id, name: c.name });
    }
  }
  for (const map of Object.values((world && world.battleMaps) || {})) {
    if (map.retired) continue;
    for (const g of map.figures || []) {
      if (Array.isArray(g.types) && g.types.includes(id)) {
        out.push({ kind: 'figure', id: `${map.id}/${g.id}`, name: g.name });
      }
    }
  }
  return out;
}

/** The problems with laws text as given ("" or null clears it). */
function checkLaws(laws) {
  if (laws === undefined || laws === null) return [];
  if (typeof laws !== 'string') return ['laws must be text.'];
  return laws.length > MAX_LAWS ? [`laws must be ${MAX_LAWS} characters or fewer.`] : [];
}

/**
 * The laws on a realm's land (RU4): the realm's, else the world's, else
 * theft and violence. `{ text, from: 'realm' | 'world' | 'default', factionId? }`.
 */
function lawsOf(world, factionId = null) {
  const faction = factionId && ((world && world.factions) || {})[factionId];
  if (faction && !faction.retired && text(faction.laws)) {
    return { text: text(faction.laws), from: 'realm', factionId: faction.id };
  }
  if (world && text(world.laws)) return { text: text(world.laws), from: 'world' };
  return { text: DEFAULT_LAWS, from: 'default' };
}

/** The type a kind of place suggests for its people (AS2), or null. */
function hintFor(kind) {
  return HINTS[text(kind).toLowerCase()] || null;
}

/**
 * What a settlement of a size (a grading tier's name) wants its people to
 * span (AS3) in this world: `{ count, needs }`, with hidden types not asked
 * for and the count no more than the types it uses.
 */
function spreadFor(world, tierName) {
  const tier = SPREAD[tierName] || SPREAD.village;
  const usable = typesOf(world).filter((t) => !t.hidden);
  const ids = new Set(usable.map((t) => t.id));
  return {
    count: Math.min(tier.count, usable.length),
    needs: tier.needs.filter((id) => ids.has(id)),
  };
}

module.exports = {
  BUILT_IN,
  ICONS,
  INTERACTIONS,
  DEFAULT_LAWS,
  HINTS,
  SPREAD,
  MAX_PER_PERSON,
  MAX_RULES,
  MAX_LAWS,
  MAX_WORLD_TYPES,
  typesOf,
  typeOf,
  activeTypes,
  lawChallengeOf,
  interactionActions,
  checkPerson,
  personFields,
  checkEntry,
  merge,
  inUse,
  checkLaws,
  lawsOf,
  hintFor,
  spreadFor,
};
