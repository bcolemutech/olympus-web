'use strict';

const calendar = require('./calendar');
const timeline = require('./timeline');
const classes = require('./classes');
const links = require('./links');
const fields = require('./fields');
const manuscripts = require('./manuscripts');

/**
 * The Markdown export's pages (planning/the-muse.md §3 MU3, MU5, "M-400
 * details"; M-403 / #994), as pure functions of what was read: the file names,
 * the links between pages, each page's front matter and text. The exporter
 * (./exporter.js) reads the project and zips what these give; nothing here
 * touches Firestore or Storage.
 *
 *   README.md                     the cover, summary and contents
 *   Characters/Aria.md, …         a folder per group, a page per live element
 *   Retired/Old Tom.md            the retired, every type in one folder
 *   Classes/Weapons.md            a classification's tree
 *   Classes/Weapons/Sword.md      a page per class
 *   Schematics/The Keep - Ground floor.md
 *   Timeline.md                   everything on the timeline, by date
 *   Manuscripts/The Long Road/README.md             its sneak peek and contents
 *   Manuscripts/The Long Road/Act 1 - Leaving/01 The Gate.md
 *                                 a page per live chapter, numbered across the
 *                                 manuscript, in a folder per act when it has
 *                                 acts (M-504 / #1007; retired ones left out)
 *   images/<title>.<ext>          each photo's screen copy (≤ 2048 px)
 *
 * A link in a text, [Aria](muse:el/<id>) or [Swords](muse:cl/<id>), becomes an
 * ordinary relative link, [Aria](../Characters/Aria.md); to a retired element,
 * its page in Retired/; to something gone, its words alone.
 */

const GROUPS = {
  character: { folder: 'Characters', one: 'Character' },
  faction: { folder: 'Factions', one: 'Faction' },
  location: { folder: 'Locations', one: 'Location' },
  object: { folder: 'Objects', one: 'Object' },
  concept: { folder: 'Concepts', one: 'Concept' },
  event: { folder: 'Events', one: 'Event' },
  epoch: { folder: 'Epochs', one: 'Epoch' },
};
const TYPES = fields.TYPES;
const SIGNIFICANCE_WORDS = ['Minor', 'Small', 'Ordinary', 'Major', 'Defining'];
const NAME_MAX = 80;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const MUSE_LINK = /\[([^\]\n]+)\]\(muse:(el|cl)\/([A-Za-z0-9_-]{1,128})\)/g;
const MUSE_IMAGE = /!\[([^\]\n]*)\]\(muse:im\/([A-Za-z0-9_-]{1,128})\)/g;

const byName = (a, b) =>
  String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' }) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const significanceText = (n) => `${n} of 5 (${SIGNIFICANCE_WORDS[n - 1] || ''})`;

// ── Names ─────────────────────────────────────────

/**
 * A name as a file's: what file systems and note apps refuse (/ \ : * ? " < >
 * | # ^ [ ] and control characters) becomes a space, spaces run together, no
 * dot or space at either end, at most NAME_MAX characters; `fallback` when
 * nothing is left.
 */
function safeName(text, fallback = 'Untitled') {
  let out = String(text === undefined || text === null ? '' : text)
    .normalize('NFC')

    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  const chars = Array.from(out);
  if (chars.length > NAME_MAX)
    out = chars
      .slice(0, NAME_MAX)
      .join('')
      .replace(/[.\s]+$/, '');
  if (!out) out = fallback;
  if (RESERVED.test(out)) out += '_';
  return out;
}

/**
 * Names in one folder, none the same however they are cased: the first keeps
 * its name and the next get " 2", " 3"…. `taken` is shared by everything
 * written to the folder.
 */
function uniqueName(base, ext, taken) {
  let name = `${base}${ext}`;
  for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${base} ${n}${ext}`;
  taken.add(name.toLowerCase());
  return name;
}

/**
 * Every page's and image's path in the zip, by id:
 *   elements    [{ id, type, name, retired }]
 *   tree        the classifications and classes (./classes.js readTree)
 *   schematics  [{ id, name, element }]
 *   images      [{ id, title, ext }] the photos found in the studio
 * Gives { el, cl, cf, sc, img, pins }, each a Map of id → path. `pins` is,
 * for each schematic with points whose picture was found, its picture with
 * the numbered pins drawn on (a JPEG beside the photos, named as its page).
 */
function planPaths({ elements = [], tree, schematics = [], images = [], manuscripts: books = [] }) {
  const folders = new Map();
  const taken = (folder) => {
    if (!folders.has(folder)) folders.set(folder, new Set());
    return folders.get(folder);
  };
  const el = new Map();
  elements
    .slice()
    .sort(byName)
    .forEach((e) => {
      const folder = e.retired ? 'Retired' : (GROUPS[e.type] || GROUPS.concept).folder;
      el.set(e.id, `${folder}/${uniqueName(safeName(e.name), '.md', taken(folder))}`);
    });
  const cf = new Map();
  const cl = new Map();
  const t = tree || { classifications: {}, classes: {}, kids: {} };
  classes.classificationsOf(t).forEach((c) => {
    const base = uniqueName(safeName(c.name), '', taken('Classes'));
    taken('Classes').add(`${base}.md`.toLowerCase());
    cf.set(c.id, `Classes/${base}.md`);
    const folder = `Classes/${base}`;
    classes.flatten(t, c.id).forEach((k) => {
      cl.set(k.id, `${folder}/${uniqueName(safeName(k.name), '.md', taken(folder))}`);
    });
  });
  const sc = new Map();
  const pins = new Map();
  const known = new Set(images.map((i) => i.id));
  const owner = (id) => {
    const found = elements.find((e) => e.id === id);
    return found ? found.name : '';
  };
  schematics
    .slice()
    .sort(
      (a, b) =>
        byName(
          { name: owner(a.element), id: a.element },
          { name: owner(b.element), id: b.element }
        ) ||
        (a.order || 0) - (b.order || 0) ||
        byName(a, b)
    )
    .forEach((s) => {
      const base = safeName(`${owner(s.element) || 'Gone'} - ${s.name || 'Schematic'}`);
      sc.set(s.id, `Schematics/${uniqueName(base, '.md', taken('Schematics'))}`);
      if ((s.points || []).length && known.has(s.image)) {
        pins.set(s.id, `images/${uniqueName(base, '.jpg', taken('images'))}`);
      }
    });
  const img = new Map();
  images
    .slice()
    .sort((a, b) => byName({ name: a.title, id: a.id }, { name: b.title, id: b.id }))
    .forEach((i) => {
      img.set(
        i.id,
        `images/${uniqueName(safeName(i.title, 'Image'), `.${i.ext}`, taken('images'))}`
      );
    });
  const { ms, ch } = planBook(books, taken);
  return { el, cl, cf, sc, img, pins, ms, ch };
}

/**
 * The manuscripts' paths (M-504): for each manuscript (./manuscripts.js read),
 * its folder under Manuscripts/, its README, and a path for each live chapter,
 * `NN <title>.md` with NN the chapter's number across the whole manuscript, in
 * a folder per act ("Act 2 - Arriving") when the manuscript has acts; chapters
 * in no act sit in the manuscript's own folder. Retired chapters have no line
 * in the contents, so no page. Gives { ms: Map id → { folder, readme }, ch:
 * Map chapter id → path }.
 */
function planBook(books, taken) {
  const ms = new Map();
  const ch = new Map();
  books.forEach((m) => {
    const folder = `Manuscripts/${uniqueName(safeName(m.title, 'Manuscript'), '', taken('Manuscripts'))}`;
    ms.set(m.id, { folder, readme: `${folder}/README.md` });
    const out = manuscripts.outline(m);
    const width = Math.max(2, String(out.count).length);
    out.groups.forEach((group) => {
      const where =
        group.act && m.acts.length
          ? `${folder}/${uniqueName(
              safeName(`Act ${group.act.number} - ${group.act.title}`, `Act ${group.act.number}`),
              '',
              taken(folder)
            )}`
          : folder;
      group.chapters.forEach((row) => {
        const name = `${String(row.number).padStart(width, '0')} ${safeName(row.title, 'Untitled')}`;
        ch.set(row.id, `${where}/${uniqueName(name, '.md', taken(where))}`);
      });
    });
  });
  return { ms, ch };
}

// ── Links ─────────────────────────────────────────

// A path as a Markdown link's target: what would end it or be read as more
// (spaces, brackets, %, #, ?) written as %-codes, the rest as it is.
function encodePath(path) {
  return path
    .split('/')
    .map((part) =>
      part.replace(/[%\s()<>#?[\]]/g, (c) =>
        c.charCodeAt(0) < 128
          ? `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`
          : encodeURIComponent(c)
      )
    )
    .join('/');
}

/** The relative link from one file in the zip to another. */
function relPath(from, to) {
  const a = from.split('/').slice(0, -1);
  const b = to.split('/');
  let same = 0;
  while (same < a.length && same < b.length - 1 && a[same] === b[same]) same += 1;
  const up = a.length - same;
  return encodePath([].concat(Array(up).fill('..')).concat(b.slice(same)).join('/'));
}

/** A Markdown link from `from` to the page at `to`. */
const linkTo = (from, to, words) => `[${escapeText(words)}](${relPath(from, to)})`;

// Words put in a link's brackets or a list, kept from being read as Markdown.
function escapeText(text) {
  return String(text === undefined || text === null ? '' : text).replace(/([\\[\]*_`])/g, '\\$1');
}

/**
 * A text's links rewritten for the page at `from`: each muse: link as a
 * relative one to the page it names (`paths.el`, `paths.cl`), or its words
 * when there is none.
 */
function rewriteLinks(markdown, from, paths) {
  return String(markdown || '').replace(MUSE_LINK, (whole, words, kind, id) => {
    const to = kind === 'el' ? paths.el.get(id) : paths.cl.get(id);
    return to ? `[${words}](${relPath(from, to)})` : words;
  });
}

/**
 * A chapter's images, ![caption](muse:im/<id>), as ordinary ones to the photo
 * in images/ (M-504); one the studio no longer has, or whose file is gone,
 * keeps its caption alone, as the page leaves it out.
 */
function rewriteImages(markdown, from, paths) {
  return String(markdown || '').replace(MUSE_IMAGE, (whole, caption, id) => {
    const to = paths.img.get(id);
    return to ? `![${caption}](${relPath(from, to)})` : caption;
  });
}

// ── Front matter ──────────────────────────────────

const PLAIN_KEY = /^[A-Za-z][A-Za-z0-9_]*$/;
const YAML_WORDS = /^(y|yes|n|no|true|false|on|off|null)$/i;

function yamlKey(key) {
  return PLAIN_KEY.test(key) && !YAML_WORDS.test(key) ? key : JSON.stringify(key);
}

// A scalar: a number or a boolean as it is, any text double-quoted (JSON's
// escapes are YAML's).
function yamlScalar(value) {
  if (typeof value === 'number' && isFinite(value)) return String(value);
  if (typeof value === 'boolean') return String(value);
  return JSON.stringify(String(value));
}

const isEmpty = (v) =>
  v === undefined ||
  v === null ||
  v === '' ||
  (Array.isArray(v) && !v.length) ||
  (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);

function yamlLines(obj, indent) {
  const out = [];
  Object.keys(obj).forEach((key) => {
    const value = obj[key];
    if (isEmpty(value)) return;
    if (Array.isArray(value)) {
      out.push(`${indent}${yamlKey(key)}:`);
      value.forEach((v) => out.push(`${indent}  - ${yamlScalar(v)}`));
    } else if (typeof value === 'object') {
      out.push(`${indent}${yamlKey(key)}:`);
      out.push(...yamlLines(value, `${indent}  `));
    } else {
      out.push(`${indent}${yamlKey(key)}: ${yamlScalar(value)}`);
    }
  });
  return out;
}

/** YAML front matter, empty values left out. */
function frontMatter(obj) {
  return ['---', ...yamlLines(obj, ''), '---', ''].join('\n');
}

// ── Pages ─────────────────────────────────────────

/*
 * What every page is drawn from (`ctx`):
 *   project   the project's document, with its id
 *   cal       its calendar (./calendar.js of)
 *   entries   the live elements' index lines: { id: { type, name, aliases, classes, timeline } }
 *   named     every element's name and type, the retired too: Map id → { name, type, retired }
 *   tree      the classifications and classes
 *   paths     planPaths' result
 *   images    Map image id → { title } of the photos found
 *   relsOf    id → its relationships
 *   schematicsOf  element id → its schematics, in order
 */

const lines = (...parts) => parts.filter((p) => p !== null && p !== undefined && p !== '');

function section(title, body) {
  if (!body || (Array.isArray(body) && !body.length)) return '';
  return `## ${title}\n\n${Array.isArray(body) ? body.join('\n') : body}`;
}

function page(front, parts) {
  const body = parts.filter((p) => p && String(p).trim()).join('\n\n');
  return `${front ? frontMatter(front) + '\n' : ''}${body.trim()}\n`;
}

// An element named by id, linked from `from`: its page, or its name when it
// has none, or `gone` when it isn't there.
function elementRef(ctx, from, id, gone = 'Something no longer there') {
  const to = ctx.paths.el.get(id);
  const named = ctx.named.get(id);
  if (to && named) return linkTo(from, to, named.name);
  return named ? escapeText(named.name) : gone;
}

const elementName = (ctx, id) => (ctx.named.get(id) ? ctx.named.get(id).name : null);

// Photos, the primary first.
function photosOf(ctx, from, ids, primary) {
  const list = (ids || []).slice();
  if (primary && list.includes(primary)) {
    list.splice(list.indexOf(primary), 1);
    list.unshift(primary);
  }
  return list
    .filter((id) => ctx.paths.img.has(id))
    .map((id) => {
      const title = (ctx.images.get(id) || {}).title || '';
      return `![${escapeText(title)}](${relPath(from, ctx.paths.img.get(id))})`;
    })
    .join('\n\n');
}

// A field's value as a reader sees it: a date in the project's form, a link
// to the element it names.
function fieldText(ctx, from, def, value) {
  if (def.kind === 'element') return elementRef(ctx, from, value, 'A retired element');
  if (def.kind === 'date') return escapeText(fields.format(def, value, { calendar: ctx.cal }));
  return escapeText(fields.format(def, value, {}));
}

function fieldYaml(ctx, def, value) {
  if (def.kind === 'element') return elementName(ctx, value) || '';
  if (def.kind === 'number' && typeof value === 'number') return value;
  return fields.format(def, value, { calendar: ctx.cal });
}

const classPathOf = (ctx, id) => classes.pathText(ctx.tree, id);

// What lies on the timeline in a lane, as its name.
function laneName(ctx, id) {
  const lane = id ? timeline.laneIn(ctx.project.lanes || [], id) : null;
  return lane ? lane.name : null;
}

// The events and epochs related to an element or in a lane linked to it, by
// date (the element page's "Events", TV1).
function eventsOf(ctx, el, rels) {
  const related = new Set(rels.map((rel) => (rel.a === el.id ? rel.b : rel.a)));
  const lanes = (ctx.project.lanes || []).filter((lane) => lane.element === el.id);
  return Object.keys(ctx.entries)
    .filter((other) => other !== el.id)
    .map((other) => ({ other, own: timeline.ownOf(ctx.entries[other].timeline) }))
    .filter(
      ({ other, own }) => own && (related.has(other) || lanes.some((lane) => lane.id === own.lane))
    )
    .sort(
      (a, b) =>
        timeline.compareWhen(a.own.when, b.own.when) ||
        byName({ ...ctx.entries[a.other], id: a.other }, { ...ctx.entries[b.other], id: b.other })
    );
}

// An epoch's parts, by date.
function partsOf(ctx, id) {
  return Object.keys(ctx.entries)
    .map((other) => ({ other, own: timeline.ownOf(ctx.entries[other].timeline) }))
    .filter(({ own }) => own && own.partOf === id)
    .sort(
      (a, b) =>
        timeline.compareWhen(a.own.when, b.own.when) ||
        byName({ ...ctx.entries[a.other], id: a.other }, { ...ctx.entries[b.other], id: b.other })
    );
}

const datedRow = (ctx, from, { other, own }) =>
  `- ${linkTo(from, ctx.paths.el.get(other), ctx.entries[other].name)} — ${escapeText(
    timeline.whenText(ctx.cal, own.when)
  )}`;

// The front matter's own keys; a field labelled the same (in any case) is
// written as "<label> (field)", so neither hides the other.
const OWN_KEYS = [
  'type',
  'aliases',
  'classes',
  'residence',
  'when',
  'significance',
  'lane',
  'partOf',
  'retired',
  'tags',
];

// Each custom field as a property of its own, by its label, as it reads
// (note apps show a flat property; a nested map shows as one lump).
function fieldProperties(ctx, defs, values) {
  const taken = new Set(OWN_KEYS.map((k) => k.toLowerCase()));
  const out = {};
  defs.forEach((def) => {
    let key = taken.has(def.label.toLowerCase()) ? `${def.label} (field)` : def.label;
    for (let n = 2; taken.has(key.toLowerCase()); n += 1) key = `${def.label} (field ${n})`;
    taken.add(key.toLowerCase());
    out[key] = fieldYaml(ctx, def, values[def.key]);
  });
  return out;
}

/** An element's page: its front matter, then as it reads. */
function elementPage(el, ctx) {
  const from = ctx.paths.el.get(el.id);
  const group = GROUPS[el.type] || GROUPS.concept;
  const defs = (ctx.project.fields || {})[el.type] || [];
  const timed = el.type === 'event' || el.type === 'epoch';
  const values = el.fields || {};
  const set = defs.filter((def) => !isEmpty(values[def.key]));
  const rels = ctx.relsOf(el.id);
  const front = {
    type: el.type,
    aliases: el.aliases || [],
    classes: (el.classes || []).map((id) => classPathOf(ctx, id)).filter(Boolean),
    ...(el.type === 'character' && el.residence
      ? { residence: elementName(ctx, el.residence) || '' }
      : {}),
    ...(timed
      ? {
          when: el.when ? timeline.whenText(ctx.cal, el.when) : '',
          significance: el.significance || timeline.SIGNIFICANCE.normal,
          lane: laneName(ctx, el.lane) || '',
          partOf: el.partOf ? elementName(ctx, el.partOf) || '' : '',
        }
      : {}),
    ...(el.retired ? { retired: true } : {}),
    ...fieldProperties(ctx, set, values),
  };

  const facts = [];
  if (el.type === 'character' && el.residence) {
    facts.push(`- **Residence:** ${elementRef(ctx, from, el.residence)}`);
  }
  if (timed) {
    if (el.when) facts.push(`- **When:** ${escapeText(timeline.whenText(ctx.cal, el.when))}`);
    facts.push(
      `- **Significance:** ${significanceText(el.significance || timeline.SIGNIFICANCE.normal)}`
    );
    if (el.lane)
      facts.push(`- **Lane:** ${escapeText(laneName(ctx, el.lane) || 'A lane that is gone')}`);
    if (el.partOf) facts.push(`- **Part of:** ${elementRef(ctx, from, el.partOf)}`);
  }
  set.forEach((def) => {
    facts.push(`- **${escapeText(def.label)}:** ${fieldText(ctx, from, def, values[def.key])}`);
  });

  const classLine = (el.classes || [])
    .filter((id) => ctx.paths.cl.has(id))
    .map((id) => linkTo(from, ctx.paths.cl.get(id), classPathOf(ctx, id)))
    .join(' · ');

  const relRows = rels
    .map((rel) => links.sideOf(rel, el.id))
    .filter(Boolean)
    .map((side) => ({ side, name: elementName(ctx, side.other) || '' }))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.side.id < b.side.id ? -1 : 1))
    .map(({ side }) => {
      const when = side.when ? ` (${escapeText(timeline.whenText(ctx.cal, side.when))})` : '';
      const about = side.description ? `. ${escapeText(side.description)}` : '';
      return `- ${escapeText(side.kind)} ${elementRef(ctx, from, side.other)}${when}${about}`;
    });

  const schematicRows = (ctx.schematicsOf(el.id) || [])
    .filter((s) => ctx.paths.sc.has(s.id))
    .map((s) => `- ${linkTo(from, ctx.paths.sc.get(s.id), s.name || 'Schematic')}`);

  return page(front, [
    `# ${el.name}`,
    lines(
      `*${group.one}${el.retired ? ', retired' : ''}*`,
      (el.aliases || []).length ? `Also called ${escapeText(el.aliases.join(', '))}.` : '',
      classLine ? `Classes: ${classLine}` : ''
    ).join('  \n'),
    photosOf(ctx, from, el.images, el.primary),
    rewriteLinks(el.bio, from, ctx.paths),
    section('Details', facts),
    el.type === 'character'
      ? section('Appearance', rewriteLinks(el.appearance, from, ctx.paths))
      : '',
    section('Relationships', relRows),
    el.type === 'epoch'
      ? section(
          'Parts',
          partsOf(ctx, el.id).map((r) => datedRow(ctx, from, r))
        )
      : '',
    section(
      'Events',
      eventsOf(ctx, el, rels).map((r) => datedRow(ctx, from, r))
    ),
    section('Schematics', schematicRows),
  ]);
}

/** A class's page: its path, photos, description, subclasses and members. */
function classPage(id, ctx) {
  const c = ctx.tree.classes[id];
  const from = ctx.paths.cl.get(id);
  const kind = ctx.tree.classifications[c.classification] || {};
  const parents = classes.chain(ctx.tree, id).slice(0, -1);
  const members = classes.membersOf(ctx.tree, ctx.entries, id);
  const direct = members.filter((eid) => (ctx.entries[eid].classes || []).includes(id));
  const row = (eid) => `- ${linkTo(from, ctx.paths.el.get(eid), ctx.entries[eid].name)}`;
  const sorted = (ids) =>
    ids
      .filter((eid) => ctx.paths.el.has(eid))
      .sort((a, b) => byName({ ...ctx.entries[a], id: a }, { ...ctx.entries[b], id: b }));
  const trail = [linkTo(from, ctx.paths.cf.get(c.classification), kind.name || 'Classification')]
    .concat(parents.map((p) => linkTo(from, ctx.paths.cl.get(p.id), p.name)))
    .join(' › ');
  return page(
    {
      type: 'class',
      classification: kind.name || '',
      of: kind.type ? GROUPS[kind.type].folder.toLowerCase() : '',
      path: classPathOf(ctx, id),
      parent: parents.length ? parents[parents.length - 1].name : '',
    },
    [
      `# ${c.name}`,
      trail,
      photosOf(ctx, from, c.images, c.primary),
      rewriteLinks(c.description, from, ctx.paths),
      section(
        'Subclasses',
        classes
          .children(ctx.tree, c.classification, id)
          .map((k) => `- ${linkTo(from, ctx.paths.cl.get(k.id), k.name)}`)
      ),
      section('In it', sorted(direct).map(row)),
      section('Beneath it', sorted(members.filter((eid) => !direct.includes(eid))).map(row)),
    ]
  );
}

/** A classification's page: its classes as a tree. */
function classificationPage(id, ctx) {
  const kind = ctx.tree.classifications[id];
  const from = ctx.paths.cf.get(id);
  const rows = classes
    .flatten(ctx.tree, id)
    .map(
      (k) => `${'  '.repeat((k.depth || 1) - 1)}- ${linkTo(from, ctx.paths.cl.get(k.id), k.name)}`
    );
  return page(
    {
      type: 'classification',
      of: GROUPS[kind.type] ? GROUPS[kind.type].folder.toLowerCase() : '',
      multiple: kind.multiple === true,
    },
    [
      `# ${kind.name}`,
      `*Classes of ${GROUPS[kind.type] ? GROUPS[kind.type].folder.toLowerCase() : 'elements'}${
        kind.multiple ? ', more than one each' : ''
      }*`,
      rows.length ? rows.join('\n') : 'No classes yet.',
    ]
  );
}

/**
 * A schematic's page: whose it is, its picture, and its numbered points.
 * `pinned` (when its picture with the pins drawn on is in the zip, at
 * `paths.pins`) shows that, with a link to the plain picture; else the plain
 * picture alone.
 */
function schematicPage(s, ctx, { pinned = false } = {}) {
  const from = ctx.paths.sc.get(s.id);
  const points = (s.points || []).map((pt, i) => {
    const name = pt.name ? `**${escapeText(pt.name)}**` : `**Point ${i + 1}**`;
    const to = pt.link ? ` — ${elementRef(ctx, from, pt.link)}` : '';
    const about = pt.description ? `. ${escapeText(pt.description)}` : '';
    return `${i + 1}. ${name}${to}${about}`;
  });
  return page(
    {
      type: 'schematic',
      of: elementName(ctx, s.element) || '',
      points: (s.points || []).length,
    },
    [
      `# ${s.name || 'Schematic'}`,
      `*A schematic of ${elementRef(ctx, from, s.element)}*`,
      pinned && ctx.paths.pins.has(s.id) && ctx.paths.img.has(s.image)
        ? [
            `![${escapeText(s.name || 'Schematic')}, its points numbered](${relPath(from, ctx.paths.pins.get(s.id))})`,
            `[The picture without its pins](${relPath(from, ctx.paths.img.get(s.image))})`,
          ].join('\n\n')
        : s.image && ctx.paths.img.has(s.image)
          ? photosOf(ctx, from, [s.image], s.image)
          : '',
      section('Points', points),
    ]
  );
}

/**
 * Everything on the timeline, by date: each event and epoch, and each date
 * field put on it, under its era and year (the page's list, TV1).
 */
function timelinePage(ctx) {
  const from = 'Timeline.md';
  const marks = [];
  Object.keys(ctx.entries).forEach((id) => {
    const entry = ctx.entries[id];
    const defs = (ctx.project.fields || {})[entry.type] || [];
    (entry.timeline || []).forEach((mark) => marks.push({ id, entry, mark, defs }));
  });
  marks.sort(
    (a, b) =>
      timeline.compareWhen(a.mark.when, b.mark.when) ||
      byName({ ...a.entry, id: a.id }, { ...b.entry, id: b.id })
  );
  const out = [];
  let heading = null;
  marks.forEach(({ id, entry, mark, defs }) => {
    const start = timeline.spanOf(mark.when).from;
    const head = start ? calendar.write(ctx.cal, { year: start.year }) : '';
    if (head !== heading) {
      heading = head;
      if (out.length) out.push('');
      out.push(`## ${head}`, '');
    }
    const field =
      mark.key === null
        ? ''
        : `: ${escapeText((defs.find((d) => d.key === mark.key) || {}).label || mark.key)}`;
    const lane = laneName(ctx, mark.lane);
    out.push(
      `- **${escapeText(timeline.whenText(ctx.cal, mark.when))}** — ${linkTo(
        from,
        ctx.paths.el.get(id),
        entry.name
      )}${field} · ${significanceText(mark.significance)}${lane ? ` · ${escapeText(lane)}` : ''}`
    );
  });
  return page({ type: 'timeline', items: marks.length }, [
    '# Timeline',
    marks.length ? out.join('\n') : 'Nothing is on the timeline yet.',
  ]);
}

/**
 * A manuscript's README (M-504): its sneak peek and its contents, by act, each
 * chapter linked with its number, status and words. `m` is the manuscript
 * (./manuscripts.js read); its path is `ctx.paths.ms`.
 */
function manuscriptPage(m, ctx) {
  const from = ctx.paths.ms.get(m.id).readme;
  const out = manuscripts.outline(m);
  const rows = (group) =>
    group.chapters
      .filter((row) => ctx.paths.ch.has(row.id))
      .map(
        (row) =>
          `- ${linkTo(from, ctx.paths.ch.get(row.id), `${row.number}. ${row.title}`)} · ` +
          `${manuscripts.STATUS_NAME[row.status] || row.status} · ${wordsText(row.words)}`
      );
  const parts = out.groups
    .map((group) => {
      const list = rows(group);
      if (!list.length) return '';
      return group.act
        ? `### Act ${group.act.number} · ${escapeText(group.act.title)} · ${wordsText(group.words)}\n\n${list.join('\n')}`
        : list.join('\n');
    })
    .filter(Boolean);
  return page(
    {
      title: m.title,
      project: ctx.project.title,
      chapters: out.count,
      words: out.words,
    },
    [
      `# ${m.title}`,
      m.peek && m.peek.trim() ? rewriteLinks(m.peek, from, ctx.paths) : '',
      '## Contents',
      parts.length ? parts.join('\n\n') : '*No chapters yet.*',
    ]
  );
}

/**
 * A chapter's page (M-504): its front matter (the title, manuscript, act,
 * number, status and words, and the notes as `notes`) and then only its text,
 * its links and images as the other pages' are. `chapter` is ./manuscripts.js
 * readChapter's; the manuscript `m` says its act and number.
 */
function chapterPage(m, chapter, ctx) {
  const from = ctx.paths.ch.get(chapter.id);
  const at = manuscripts.neighbours(m, chapter.id);
  return page(
    {
      title: chapter.title,
      manuscript: m.title,
      act: at && at.act ? at.act.title : '',
      chapter: at ? at.number : '',
      status: chapter.status,
      words: chapter.words,
      notes: chapter.notes && chapter.notes.trim() ? chapter.notes : '',
    },
    [rewriteImages(rewriteLinks(chapter.text, from, ctx.paths), from, ctx.paths)]
  );
}

const wordsText = (n) => `${n} ${n === 1 ? 'word' : 'words'}`;

/** The project's front page: its cover, summary and contents. */
function readmePage(ctx, { exportedAt = '' } = {}) {
  const from = 'README.md';
  const p = ctx.project;
  const group = (title, rows) => (rows.length ? `### ${title}\n\n${rows.join('\n')}` : '');
  const byType = TYPES.map((type) => {
    const rows = Object.keys(ctx.entries)
      .filter((id) => ctx.entries[id].type === type && ctx.paths.el.has(id))
      .sort((a, b) => byName({ ...ctx.entries[a], id: a }, { ...ctx.entries[b], id: b }))
      .map((id) => `- ${linkTo(from, ctx.paths.el.get(id), ctx.entries[id].name)}`);
    return group(GROUPS[type].folder, rows);
  });
  const books = (ctx.manuscripts || [])
    .filter((m) => ctx.paths.ms.has(m.id))
    .map((m) => {
      const out = manuscripts.outline(m);
      return `- ${linkTo(from, ctx.paths.ms.get(m.id).readme, m.title)} · ${out.count} ${
        out.count === 1 ? 'chapter' : 'chapters'
      } · ${wordsText(out.words)}`;
    });
  const kinds = classes
    .classificationsOf(ctx.tree)
    .map((c) => `- ${linkTo(from, ctx.paths.cf.get(c.id), c.name)}`);
  const plans = [];
  ctx.paths.sc.forEach((path) => plans.push(path));
  const retired = [];
  ctx.named.forEach((n, id) => {
    if (n.retired && ctx.paths.el.has(id)) retired.push({ id, name: n.name });
  });
  return page(
    {
      title: p.title,
      short: p.short || '',
      calendar: p.calendar ? 'its own' : 'Gregorian',
      exported: exportedAt,
    },
    [
      `# ${p.title}`,
      p.cover && ctx.paths.img.has(p.cover) ? photosOf(ctx, from, [p.cover], p.cover) : '',
      p.short ? `*${escapeText(p.short)}*` : '',
      rewriteLinks(p.summary, from, ctx.paths),
      '## Contents',
      ...byType,
      group('Manuscripts', books),
      group('Classes', kinds),
      group(
        'Schematics',
        plans
          .sort((a, b) => a.localeCompare(b))
          .map((path) => `- ${linkTo(from, path, path.slice('Schematics/'.length, -3))}`)
      ),
      group('Timeline', [`- ${linkTo(from, 'Timeline.md', 'Timeline')}`]),
      group(
        'Retired',
        retired.sort(byName).map((r) => `- ${linkTo(from, ctx.paths.el.get(r.id), r.name)}`)
      ),
    ]
  );
}

module.exports = {
  GROUPS,
  safeName,
  uniqueName,
  planPaths,
  relPath,
  rewriteLinks,
  rewriteImages,
  frontMatter,
  manuscriptPage,
  chapterPage,
  elementPage,
  classPage,
  classificationPage,
  schematicPage,
  timelinePage,
  readmePage,
};
