'use strict';

const tokens = require('../loom-canon/tokens');

/**
 * Speaking portraits (planning/portraits-and-tokens.md §4.5, PT3; L-731 /
 * #937): who speaks which lines of a turn's narration.
 *
 * NARRATE's model lists each line a character speaks as `speech: [{
 * characterId, words }]`, the words as written in its narration. Counting
 * characters is not something a model does reliably, so the rules find the
 * words in the narration and make the spans themselves:
 *
 *   speakers: [{ characterId, from, to }]   from and to are offsets into the
 *                                           turn's narration (to exclusive),
 *                                           taking in the line's quote marks;
 *                                           in order, never overlapping
 *
 * Only characters present in the scene may speak (`present`): a line given
 * to anyone else, words that aren't in the narration, or a span that
 * overlaps one already kept is dropped. The spans are kept with the turn
 * (`loom_turns`), and its answer to the page adds each speaker's name and
 * token picture (`forPage`, the picture as L-930 resolves it: the figure's,
 * the character's or the stat block's).
 *
 * The narration the player reads can have the rules' own lines put before
 * it ("You step onto the bridge. …"): `withNarration` moves the spans with
 * the words (`relocate`), whatever was added around them.
 *
 * A turn that answers the player talking to someone (`talkingTo`: a speech
 * verb aimed at a character present) shows that character's full portrait at
 * its top. Pure.
 */

const MAX_SPANS = 12;
const MIN_WORDS = 2; // characters: a line shorter than this is no line
const QUOTES = '"“”„«»\'‘’';
const TRAILING = /[,.!?…;:—–-]/;

// Verbs INTERPRET gives speaking to someone (its verbs are free words: "talk",
// "ask_about"); the first part of a snake_case verb is enough.
const SPEECH_VERBS = new Set([
  'talk',
  'speak',
  'ask',
  'say',
  'tell',
  'report',
  'inform',
  'announce',
  'greet',
  'chat',
  'converse',
  'question',
  'persuade',
  'convince',
  'negotiate',
  'bargain',
  'haggle',
  'barter',
  'intimidate',
  'threaten',
  'deceive',
  'lie',
  'bluff',
  'flatter',
  'charm',
  'plead',
  'beg',
  'bribe',
  'insult',
  'taunt',
  'thank',
  'apologize',
  'apologise',
  'hail',
  'call',
  'inquire',
  'enquire',
  'reply',
  'answer',
  'introduce',
  'parley',
  'interrogate',
]);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Words as the model gave them, without the quote marks round them. */
function bareWords(value) {
  if (typeof value !== 'string') return '';
  let s = value.trim();
  while (s && QUOTES.includes(s[0])) s = s.slice(1).trimStart();
  while (s && QUOTES.includes(s[s.length - 1])) s = s.slice(0, -1).trimEnd();
  return s;
}

/**
 * Where `words` are in `text`, from `cursor` on, else anywhere: exactly,
 * else ignoring case. -1 when they aren't there.
 */
function find(text, words, cursor) {
  let at = text.indexOf(words, cursor);
  if (at === -1) at = text.indexOf(words);
  if (at !== -1) return at;
  const lower = text.toLowerCase();
  // Lowering case must not change the length, or the offsets would be off.
  if (lower.length !== text.length) return -1;
  const wanted = words.toLowerCase();
  at = lower.indexOf(wanted, cursor);
  return at === -1 ? lower.indexOf(wanted) : at;
}

/**
 * The span widened to the line's quote marks: an opening one just before
 * it, and a closing one just after it (past a little punctuation the model
 * left off: "Welcome, traveller" in `"Welcome, traveller," she says`).
 */
function widen(text, from, to) {
  let f = from;
  let t = to;
  let past = to;
  while (past < text.length && past - to < 3 && TRAILING.test(text[past])) past++;
  if (past < text.length && QUOTES.includes(text[past])) t = past + 1;
  if (f > 0 && QUOTES.includes(text[f - 1])) f--;
  return { from: f, to: t };
}

const overlaps = (spans, span) => spans.some((s) => span.from < s.to && s.from < span.to);
const byStart = (a, b) => a.from - b.from;

/**
 * The model's `speech` as spans of its `narration` (above): lines for
 * characters in `present` (ids) only, at most 12, in order.
 */
function spansOf(narration, speech, present) {
  if (typeof narration !== 'string' || !narration || !Array.isArray(speech)) return [];
  const allowed = new Set(present || []);
  const out = [];
  let cursor = 0;
  for (const item of speech) {
    if (out.length >= MAX_SPANS) break;
    if (!isObject(item) || typeof item.characterId !== 'string') continue;
    if (!allowed.has(item.characterId)) continue;
    const words = bareWords(item.words);
    if (words.length < MIN_WORDS) continue;
    const at = find(narration, words, cursor);
    if (at === -1) continue;
    const span = widen(narration, at, at + words.length);
    if (overlaps(out, span)) continue;
    out.push({ characterId: item.characterId, ...span });
    cursor = span.to;
  }
  return out.sort(byStart);
}

/**
 * Spans checked against the narration they mark, before they are kept: each
 * `{ characterId, from, to }` with whole offsets inside it, from before to;
 * any that overlaps one before it is dropped. Only those three fields stay.
 */
function checkedSpans(narration, spans) {
  if (typeof narration !== 'string' || !Array.isArray(spans)) return [];
  const out = [];
  const good = spans
    .filter(
      (s) =>
        isObject(s) &&
        typeof s.characterId === 'string' &&
        s.characterId.length > 0 &&
        Number.isInteger(s.from) &&
        Number.isInteger(s.to) &&
        s.from >= 0 &&
        s.from < s.to &&
        s.to <= narration.length
    )
    .sort(byStart);
  for (const s of good) {
    if (out.length >= MAX_SPANS) break;
    if (overlaps(out, s)) continue;
    out.push({ characterId: s.characterId, from: s.from, to: s.to });
  }
  return out;
}

/**
 * Spans of `fromText` moved to where the same words are in `toText`, in
 * order; any whose words aren't there are dropped. Other fields (a page
 * span's name and token) come along.
 */
function relocate(spans, fromText, toText) {
  if (!Array.isArray(spans) || !spans.length) return [];
  if (typeof fromText !== 'string' || typeof toText !== 'string') return [];
  if (fromText === toText) return spans.slice();
  const out = [];
  let cursor = 0;
  for (const s of spans) {
    if (!isObject(s) || !Number.isInteger(s.from) || !Number.isInteger(s.to)) continue;
    const words = fromText.slice(s.from, s.to);
    if (!words) continue;
    const at = toText.indexOf(words, cursor);
    if (at === -1) continue;
    out.push({ ...s, from: at, to: at + words.length });
    cursor = at + words.length;
  }
  return out;
}

/**
 * An answer with its narration replaced by `narration` (the rules' lines
 * added round it), its speakers moved with their words.
 */
function withNarration(answer, narration) {
  const out = { ...answer, narration };
  if (Array.isArray(answer.speakers) && answer.speakers.length) {
    const moved = relocate(answer.speakers, answer.narration || '', narration);
    if (moved.length) out.speakers = moved;
    else delete out.speakers;
  }
  return out;
}

/**
 * The character the player talks to this turn: the first target of a speech
 * verb (above), when they are present; or the one they asked something of by
 * a type's interaction (L-754), or dealt with (L-783); else null.
 */
function talkingTo(proposedAction, present, resolution = null) {
  const asked = resolution && resolution.custom && resolution.custom.interaction;
  if (asked && (present || []).includes(resolution.custom.target)) return resolution.custom.target;
  const dealt = resolution && resolution.trade && resolution.trade.with;
  if (dealt && (present || []).includes(dealt)) return dealt;
  const verb = String((proposedAction && proposedAction.verb) || '')
    .toLowerCase()
    .split(/[_\s-]/)[0];
  if (!SPEECH_VERBS.has(verb)) return null;
  const allowed = new Set(present || []);
  const target = ((proposedAction && proposedAction.targets) || []).find((t) => allowed.has(t));
  return target || null;
}

/**
 * What NARRATE is told of the one the player speaks to (`talkingTo`, #1146):
 * that they answer, this turn, what was said. Plain talk leaves no hard fact
 * for it to tell, and without this a turn could end on their expression. ''
 * for nobody, when what the player tried didn't happen, or for a deal, which is
 * told briefly (L-783; ./trading.js).
 */
function answerSection(world, id, resolution = null) {
  const person = id && ((world && world.characters) || {})[id];
  if (!person || (resolution && (resolution.outcome === 'blocked' || resolution.trade))) return '';
  const name = person.name || id;
  return (
    `THE PLAYER IS SPEAKING TO ${name} (${id}). ${name} answers in this narration, out loud, ` +
    'in their own voice, and to the point: a question gets its answer, news gets what they ' +
    'make of it, a request gets a yes, a no, or what they want for it. They may refuse, lie, ' +
    'dodge or not know, but in words. Never end on a look, a nod or a silence in place of an ' +
    'answer, and never leave it for a later turn. Only someone who cannot speak answers by ' +
    'what they plainly do. The hard facts and any roll still stand.'
  );
}

/** A character as the page shows a speaker: their name and token picture. */
function personOf(world, id) {
  const character = ((world && world.characters) || {})[id];
  if (!character) return null;
  const token = tokens.forPlayer(tokens.tokenOf(character, world));
  return { characterId: id, name: character.name || id, ...(token ? { token } : {}) };
}

/** Spans as the page is sent them: each with the speaker's name and token. */
function forPage(world, spans) {
  return (spans || [])
    .map((s) => {
      const who = personOf(world, s.characterId);
      return who ? { ...who, from: s.from, to: s.to } : null;
    })
    .filter(Boolean);
}

module.exports = {
  SPEECH_VERBS,
  MAX_SPANS,
  spansOf,
  checkedSpans,
  relocate,
  withNarration,
  talkingTo,
  answerSection,
  personOf,
  forPage,
};
