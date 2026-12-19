'use strict';

/**
 * Asking someone things (planning/npc-types.md §4.5, IN1, IN3, IN4, RF1;
 * L-754 / #1073): what a type's interactions answer from.
 *
 * A type's interactions are custom actions (./custom.js) the people with it
 * offer beside their own: Ask for rumours, Ask the way, Ask for work, Ask for
 * a blessing or healing (../loom-canon/npc-types.js). Choosing one is one
 * narrated turn, and the character answers in their own voice from canon the
 * character would know, nothing from elsewhere and nothing invented (IN3):
 *
 *   lore     lore entries that name them, their place, their settlement, its
 *            factions and region, their own faction, or the people at their
 *            place (`knownLore`), the nearest first
 *   places   the places in their settlement and the roads out of it
 *            (`knownPlaces`), for the way
 *
 * Work and a blessing are told in narration only (IN4): no pay, quest or
 * healing is made. NARRATE is given the rule and what they know
 * (`knowledgeSection`); when nothing is known, it says so and they do too.
 *
 * Pure.
 */

const MAX_LORE = 8;
const MAX_LORE_TEXT = 500;
const MAX_PLACES = 12;

const live = (e) => Boolean(e) && !e.retired;
const clip = (s, n) =>
  String(s).length > n
    ? String(s)
        .slice(0, n - 1)
        .trimEnd() + '…'
    : String(s);

/**
 * The ids a person's own knowledge reaches, nearest first: `[[id, rank]]`.
 * Rank 0 is themselves, then their place, their settlement, the factions
 * there and their own, the region, and the people about them.
 */
function reachOf(world, person) {
  const locations = (world && world.locations) || {};
  const location = locations[person.locationId] || null;
  const reach = new Map();
  const add = (id, rank) => {
    if (typeof id === 'string' && id && !reach.has(id)) reach.set(id, rank);
  };
  add(person.id, 0);
  add(person.placeId, 1);
  add(person.locationId, 2);
  for (const id of (location && location.factionIds) || []) add(id, 3);
  add(person.factionId, 3);
  add(location && location.geo && location.geo.regionId, 4);
  // The people they know: those at their place, else in their settlement.
  for (const c of Object.values((world && world.characters) || {})) {
    if (c.id === person.id || !live(c) || c.locationId !== person.locationId) continue;
    if (!person.placeId || !c.placeId || c.placeId === person.placeId) add(c.id, 5);
  }
  return reach;
}

/**
 * The lore a person would know: entries whose `entityRefs` name anything in
 * their reach, nearest first then by title, at most MAX_LORE, each cut to
 * MAX_LORE_TEXT characters. `[{ title, text }]`.
 */
function knownLore(world, person) {
  const reach = reachOf(world, person);
  const found = [];
  for (const entry of Object.values((world && world.lore) || {})) {
    if (!live(entry) || !entry.text) continue;
    const ranks = (entry.entityRefs || [])
      .map((id) => reach.get(id))
      .filter((r) => r !== undefined);
    if (ranks.length) found.push({ rank: Math.min(...ranks), entry });
  }
  found.sort((a, b) => a.rank - b.rank || String(a.entry.title).localeCompare(b.entry.title));
  return found.slice(0, MAX_LORE).map(({ entry }) => ({
    title: String(entry.title || '').trim(),
    text: clip(entry.text, MAX_LORE_TEXT),
  }));
}

/**
 * The places a person can point the way to: the places of their settlement
 * (not their own, nor any closed) and the roads out of it to other
 * settlements. `{ here: [name], roads: [name] }`.
 */
function knownPlaces(world, person) {
  const locations = (world && world.locations) || {};
  const location = locations[person.locationId];
  if (!location) return { here: [], roads: [] };
  const here = Object.values((world && world.places) || {})
    .filter((p) => live(p) && p.locationId === location.id && p.id !== person.placeId)
    .map((p) => p.name)
    .filter(Boolean);
  const roads = (location.connections || [])
    .map((id) => locations[id])
    .filter(live)
    .map((l) => l.name)
    .filter(Boolean);
  return { here: here.slice(0, MAX_PLACES), roads: roads.slice(0, MAX_PLACES) };
}

/**
 * What NARRATE is told of an interaction chosen (`custom`, the resolution's:
 * `{ interaction, knows, target }`), or null when it is not one: what they
 * know of what the interaction draws on, and that nothing beyond it is
 * theirs to tell.
 */
function knowledgeSection(world, custom) {
  if (!custom || !custom.interaction) return null;
  const person = ((world && world.characters) || {})[custom.target];
  if (!person) return null;
  const knows = custom.knows || [];
  const lines = [];
  if (knows.includes('lore')) {
    for (const l of knownLore(world, person)) {
      lines.push('- ' + (l.title ? l.title + ': ' : '') + l.text);
    }
  }
  if (knows.includes('places')) {
    const { here, roads } = knownPlaces(world, person);
    if (here.length) lines.push('- Places here: ' + here.join(', ') + '.');
    if (roads.length) lines.push('- Roads lead to: ' + roads.join(', ') + '.');
  }
  return (
    'WHAT THEY KNOW (all the world holds that ' +
    (person.name || 'they') +
    ' would know; they can tell nothing beyond it, and you invent nothing to add):\n' +
    (knows.length
      ? lines.join('\n') ||
        '(nothing: the world holds nothing they would know of this. They say so, in their own way.)'
      : '(nothing needed: this is told in narration alone, and changes nothing in the rules.)')
  );
}

module.exports = {
  MAX_LORE,
  MAX_LORE_TEXT,
  MAX_PLACES,
  reachOf,
  knownLore,
  knownPlaces,
  knowledgeSection,
};
