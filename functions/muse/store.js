'use strict';

const fields = require('./fields');
const links = require('./links');
const model = require('./model');
const classes = require('./classes');
const schematics = require('./schematics');
const calendar = require('./calendar');
const timeline = require('./timeline');
const { createVersionStore } = require('./version-store');
const revert = require('./revert');
const versions = require('./versions');
const { searchText, plainText } = require('./search');
const { createManuscriptStore } = require('./manuscript-store');

/**
 * The Muse's projects as the server reads and writes them (planning/the-muse.md
 * §3 MC1, MC2, EL5, MS5; M-106 / #894): the Muse connector's store, and the
 * museSearch callable's. Every call is its caller's: a project that isn't
 * theirs is treated exactly as one that isn't there.
 *
 * The writes are the page's own plans (./model.js, ./links.js, ./fields.js,
 * the same files as public/apps/muse/js/, byte for byte), done through the
 * Admin SDK in one batch each, so an element and its index line, and its
 * `mentions`, are always written together. A change to a project or an element
 * keeps a version of it first, in the same batch (./version-store.js `prepare`,
 * by `mcp`; VR1, MS5). Making something new keeps none: there was nothing
 * before. Relationships and classifications aren't versioned things (§4);
 * classes are (D9; M-201 / #914), as are an element's classes, and
 * manuscripts and chapters (M-501 / #1004; ./manuscript-store.js).
 *
 *   const store = createMuseStore({ db, FieldValue, images });
 *     images.get(id) → { id, title, kind, link } of a studio image, or null
 */

class MuseError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MuseError';
    this.code = code;
  }
}

const invalid = (message) => new MuseError('invalid-argument', message);
const ID = links.ID;
const PROJECT_LIMITS = { title: 200, short: 300, summary: 200000, cover: 200 };
const MENTIONS_READ = 100;
const ELEMENTS_READ = 5000; // the most a search or an outline reads
const RELATIONSHIPS_READ = 1000;
const FIRST_LINE = 160;

const millis = (t) =>
  t && typeof t.toMillis === 'function' ? t.toMillis() : typeof t === 'number' ? t : null;
const iso = (t) => (millis(t) === null ? null : new Date(millis(t)).toISOString());
const byName = (a, b) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || (a.id < b.id ? -1 : 1);

// A text's first line as a reader sees it, clipped.
function firstLine(markdown) {
  const para = String(markdown || '')
    .split(/\n\s*\n/)
    .map(plainText)
    .find((p) => p);
  if (!para) return '';
  return para.length > FIRST_LINE ? `${para.slice(0, FIRST_LINE - 1).trimEnd()}…` : para;
}

function createMuseStore({ db, FieldValue, images = { get: async () => null } }) {
  const versionStore = createVersionStore({ db, FieldValue });
  const projectRef = (projectId) => db.collection('muse_projects').doc(projectId);

  // A plan's sentinels as Firestore's: NOW the server's time, DELETE a key taken away.
  function toFirestore(value) {
    if (value && typeof value === 'object' && value.__muse === 'now') {
      return FieldValue.serverTimestamp();
    }
    if (value && typeof value === 'object' && value.__muse === 'delete') return FieldValue.delete();
    if (Array.isArray(value)) return value.map(toFirestore);
    if (value && typeof value === 'object' && value.constructor === Object) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toFirestore(v)]));
    }
    return value;
  }

  // Does a plan's writes in one batch.
  async function commit(writes) {
    const batch = db.batch();
    writes.forEach((write) => {
      const ref = db.doc(write.path);
      if (write.op === 'delete') batch.delete(ref);
      else if (write.op === 'set') batch.set(ref, toFirestore(write.data));
      else if (write.op === 'merge') batch.set(ref, toFirestore(write.data), { merge: true });
      else batch.update(ref, toFirestore(write.data));
    });
    await batch.commit();
  }

  // Manuscripts, acts and chapters (M-501), in their own file.
  const ms = createManuscriptStore({
    db,
    projectRef,
    project: (...args) => project(...args),
    commit,
    versionStore,
    MuseError,
    iso,
    checkLinks: (...args) => checkLinks(...args),
  });

  // ── Reading ─────────────────────────────────────

  async function project(uid, projectId) {
    if (typeof projectId !== 'string' || !ID.test(projectId)) {
      throw new MuseError('not-found', 'Project not found.');
    }
    const snap = await projectRef(projectId).get();
    if (!snap.exists || snap.get('owner') !== uid) {
      throw new MuseError('not-found', 'Project not found.');
    }
    const data = snap.data();
    return { id: snap.id, ...data, fields: data.fields || {}, lanes: data.lanes || [] };
  }

  async function loadIndex(projectId) {
    const snap = await projectRef(projectId).collection('index').get();
    return model.readIndex(snap.docs.map((doc) => ({ id: doc.id, data: doc.data() })));
  }

  // A project's classifications and classes, as one tree (D4).
  async function loadTree(projectId) {
    const [kinds, all] = await Promise.all([
      projectRef(projectId).collection('classifications').get(),
      projectRef(projectId).collection('classes').get(),
    ]);
    const docs = (snap) => snap.docs.map((doc) => ({ id: doc.id, data: doc.data() }));
    return classes.readTree(docs(kinds), docs(all));
  }

  // A class's path, as the page shows it.
  const classRow = (tree, id) => ({
    id,
    path: classes.pathText(tree, id) || null,
    ...(tree.classes[id] ? {} : { missing: 'That class is no longer there.' }),
  });

  async function element(projectId, id) {
    if (typeof id !== 'string' || !ID.test(id)) {
      throw new MuseError('not-found', 'Element not found.');
    }
    const snap = await projectRef(projectId).collection('elements').doc(id).get();
    if (!snap.exists) throw new MuseError('not-found', 'Element not found.');
    return { id: snap.id, ...snap.data() };
  }

  // Every live element with its texts (for search and the outline).
  async function liveElements(projectId) {
    const snap = await projectRef(projectId)
      .collection('elements')
      .where('retired', '==', false)
      .limit(ELEMENTS_READ)
      .get();
    return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  }

  const typeIn = (index) => (id) => (index.entries[id] ? index.entries[id].type : null);
  const nameIn = (index) => (id) => (index.entries[id] ? index.entries[id].name : null);

  // An element named by its id, or by a name or alias only it has, as an id.
  function refIn(index, value) {
    if (value === undefined || value === null || value === '') return value;
    const text = String(value).trim();
    if (index.entries[text]) return text;
    const folded = links.fold(text.replace(/\s+/g, ' '));
    const matches = Object.keys(index.entries).filter((id) => {
      const entry = index.entries[id];
      return [entry.name].concat(entry.aliases || []).some((term) => links.fold(term) === folded);
    });
    return matches.length === 1 ? matches[0] : text;
  }

  // ── Projects ────────────────────────────────────

  function projectRow(p) {
    return {
      id: p.id,
      title: p.title,
      short: p.short || '',
      cover: p.cover || null,
      createdAt: iso(p.createdAt),
      updatedAt: iso(p.updatedAt),
    };
  }

  async function checkProject(input, { creating } = {}) {
    const out = {};
    const has = (key) => Object.prototype.hasOwnProperty.call(input, key);
    if (creating || has('title')) {
      out.title = String(input.title || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!out.title) throw invalid('A project needs a title.');
      if (out.title.length > PROJECT_LIMITS.title) {
        throw invalid(`A title is at most ${PROJECT_LIMITS.title} characters.`);
      }
    }
    if (has('short')) {
      out.short = String(input.short || '').trim();
      if (out.short.length > PROJECT_LIMITS.short) {
        throw invalid(`The short description is at most ${PROJECT_LIMITS.short} characters.`);
      }
    }
    if (has('summary')) {
      out.summary = String(input.summary || '');
      if (out.summary.length > PROJECT_LIMITS.summary) throw invalid('The summary is too long.');
    }
    if (has('cover')) {
      out.cover = String(input.cover || '').trim() || null;
      if (
        out.cover &&
        (out.cover.length > PROJECT_LIMITS.cover || !(await images.get(out.cover)))
      ) {
        throw invalid(`No image "${out.cover}" in the studio's library.`);
      }
    }
    return out;
  }

  async function listProjects(uid) {
    const snap = await db.collection('muse_projects').where('owner', '==', uid).get();
    return snap.docs
      .map((doc) => projectRow({ id: doc.id, ...doc.data() }))
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }

  async function getProject(uid, projectId) {
    const p = await project(uid, projectId);
    const index = await loadIndex(projectId);
    const counts = Object.fromEntries(fields.TYPES.map((t) => [t, 0]));
    Object.values(index.entries).forEach((entry) => {
      counts[entry.type] = (counts[entry.type] || 0) + 1;
    });
    return {
      ...projectRow(p),
      summary: p.summary || '',
      fields: Object.fromEntries(
        fields.TYPES.map((type) => [type, (p.fields[type] || []).map((def) => ({ ...def }))])
      ),
      counts,
      calendar: calendarSummary(p),
      lanes: p.lanes.map((lane) => laneView(index, lane)),
    };
  }

  // How the project writes a date, for get_project: its own calendar or the
  // Gregorian it uses until it has one.
  function calendarSummary(p) {
    const cal = calendar.of(p);
    return {
      own: !!p.calendar,
      example: calendar.write(cal, calendar.example(cal)),
      note: 'Dates are written in this form, and given as text like it or as numbers (get_calendar).',
    };
  }

  async function createProject(uid, input) {
    const checked = await checkProject(input, { creating: true });
    const early = links.linksOf(checked.summary);
    if (early.length) {
      // A new project has nothing to link to yet.
      throw invalid(
        brokenLinks(
          early.map(
            (link) =>
              `${links.linkMarkdown(link.label, link.id, link.kind === 'cl')}: ` +
              'the project has no elements or classes yet'
          )
        )
      );
    }
    const ref = db.collection('muse_projects').doc();
    await ref.set({
      owner: uid,
      title: checked.title,
      short: checked.short || '',
      summary: checked.summary || '',
      cover: checked.cover || null,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return getProject(uid, ref.id);
  }

  // A change to the project's document, with a version of it first.
  async function writeProject(projectId, data) {
    const version = await versionStore.prepare(projectId, null, null, { by: 'mcp' });
    await commit(
      version.writes.concat([
        {
          op: 'update',
          path: `muse_projects/${projectId}`,
          data: { ...data, updatedAt: model.NOW },
        },
      ])
    );
    return { id: version.id, dropped: version.dropped };
  }

  async function updateProject(uid, projectId, input) {
    const p = await project(uid, projectId);
    const checked = await checkProject(input);
    if (!Object.keys(checked).length) {
      throw invalid('Say what to change: title, short, summary or cover.');
    }
    if (checked.summary !== undefined) await checkLinks(projectId, [checked.summary], [p.summary]);
    const version = await writeProject(projectId, checked);
    return { project: await getProject(uid, projectId), version };
  }

  // Replaces one type's custom fields (EL2). A field given without a key is
  // new and gets one; a field left out is removed (its values stay on each
  // element until that element is next saved).
  async function setFields(uid, projectId, type, list) {
    const p = await project(uid, projectId);
    if (!fields.TYPES.includes(type)) throw invalid(`There is no element type "${type}".`);
    if (!Array.isArray(list)) throw invalid('Fields must be a list.');
    const before = p.fields[type] || [];
    const taken = before.map((def) => def.key).concat(list.map((def) => def && def.key));
    const keyed = list.map((def) => {
      if (!def || typeof def !== 'object') return def;
      if (def.key) {
        const had = before.find((old) => old.key === def.key);
        if (!had) throw invalid(`The ${type}s have no field with the key "${def.key}".`);
        if (had.kind !== def.kind) {
          throw invalid(`A field's kind can't change ("${had.label}" is ${had.kind}).`);
        }
        return def;
      }
      const key = fields.makeKey(def.label, taken);
      taken.push(key);
      return { ...def, key };
    });
    // A field that ends another may name it by its label (EV5).
    keyed.forEach((def) => {
      if (!def || !def.timeline || !def.timeline.ends) return;
      const target = String(def.timeline.ends);
      if (keyed.some((other) => other && other.key === target)) return;
      const named = keyed.filter(
        (other) => other && links.fold(String(other.label || '')) === links.fold(target)
      );
      if (named.length === 1) def.timeline = { ...def.timeline, ends: named[0].key };
    });
    const checked = fields.checkDefinitions(keyed);
    if (checked.error) throw invalid(checked.error);
    const all = { ...p.fields };
    if (checked.value.length) all[type] = checked.value;
    else delete all[type];
    const version = await writeProject(projectId, { fields: all });
    // Elements of a type with dates on the timeline are brought up to date.
    const marked = (defs) => defs.some((def) => def.timeline);
    const refreshed =
      marked(before) || marked(checked.value)
        ? await refreshTimelines({ ...p, fields: all }, type)
        : 0;
    return {
      type,
      fields: checked.value,
      ...(refreshed ? { timelinesUpdated: refreshed } : {}),
      version,
    };
  }

  // ── The calendar (M-301) ────────────────────────

  // The live elements of the types that have date fields, with their fields,
  // for the dates that don't fit (CA9).
  async function datedElements(p) {
    const types = fields.TYPES.filter(
      (type) =>
        model.TIMED.includes(type) || (p.fields[type] || []).some((def) => def.kind === 'date')
    );
    if (!types.length) return [];
    const snap = await projectRef(p.id)
      .collection('elements')
      .where('retired', '==', false)
      .where('type', 'in', types)
      .limit(ELEMENTS_READ)
      .get();
    return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  }

  async function calendarView(p) {
    const cal = calendar.of(p);
    const dated = await datedElements(p);
    return {
      own: !!p.calendar,
      ...(p.calendar ? {} : { note: 'It has no calendar of its own yet: the Gregorian is used.' }),
      calendar: cal,
      daysInYear: calendar.daysInYear(cal),
      example: calendar.write(cal, calendar.example(cal)),
      formats: calendar.FORMATS.map((format) => ({
        format,
        example: calendar.write(cal, calendar.example(cal), format),
      })),
      tokens: calendar.TOKENS.map((t) => `{${t.id}} ${t.name}`),
      misfits: calendar
        .misfits(cal, p.fields, dated)
        .concat(timeline.whenMisfits(cal, dated))
        .sort((a, b) => a.name.localeCompare(b.name) || a.label.localeCompare(b.label))
        .map((m) => ({
          element: { id: m.id, name: m.name, type: m.type },
          field: m.label,
          value: m.value,
          shown: m.text,
          why: m.why,
        })),
    };
  }

  async function getCalendar(uid, projectId) {
    return calendarView(await project(uid, projectId));
  }

  // Sets the calendar (CA7): from `start` ("gregorian" or "blank") or the one
  // it has now, with the parts given replacing those parts. Dates keep their
  // numbers (CA9). A version of the project is kept first.
  async function setCalendar(uid, projectId, { start, ...parts } = {}) {
    const p = await project(uid, projectId);
    let base;
    if (start === 'gregorian') base = calendar.gregorian();
    else if (start === 'blank') base = calendar.blank();
    else if (start === undefined || start === null) base = calendar.of(p);
    else throw invalid('start is "gregorian" or "blank".');
    const given = Object.fromEntries(Object.entries(parts).filter(([, v]) => v !== undefined));
    if (!start && !Object.keys(given).length) {
      throw invalid('Say what to set: start, months, weekdays, seasons, eras, format…');
    }
    const checked = calendar.check({ ...base, ...given });
    if (checked.error) throw invalid(checked.error);
    const version = await writeProject(projectId, { calendar: checked.value });
    return { ...(await calendarView({ ...p, calendar: checked.value })), version };
  }

  // ── Lanes and the timeline (M-302) ──────────────

  // The epoch a live element is part of, from the index.
  const parentIn = (index) => (id) => {
    const own = timeline.ownOf(index.entries[id] && index.entries[id].timeline);
    return own ? own.partOf : null;
  };

  const laneView = (index, lane) => ({
    id: lane.id,
    name: lane.name,
    element: lane.element
      ? {
          id: lane.element,
          name: index.entries[lane.element] ? index.entries[lane.element].name : null,
        }
      : null,
  });

  // A lane named by its id or by a name only it has, as an id. A blank clears.
  function laneRef(p, value) {
    if (value === undefined || value === null || value === '') return value;
    const text = String(value).trim();
    if (timeline.laneIn(p.lanes, text)) return text;
    const folded = links.fold(text.replace(/\s+/g, ' '));
    const named = p.lanes.filter((lane) => links.fold(lane.name) === folded);
    if (named.length === 1) return named[0].id;
    throw invalid(
      p.lanes.length
        ? `No lane "${text}": the project has ${p.lanes.map((l) => `${l.name} (${l.id})`).join(', ')}.`
        : `No lane "${text}": the project has none (set_lanes makes them).`
    );
  }

  // Does groups of writes in as few batches as will hold them (at most 400
  // writes each), a group never split, so an element and its index line stay
  // together.
  async function commitGroups(groups) {
    let batch = [];
    for (const group of groups) {
      if (batch.length && batch.length + group.length > 400) {
        await commit(batch);
        batch = [];
      }
      batch = batch.concat(group);
    }
    if (batch.length) await commit(batch);
  }

  // Brings the `timeline` of every live element of `type` up to date with the
  // project's field definitions (D13), without a new version or a new
  // updatedAt: it is worked out from what they hold.
  async function refreshTimelines(p, type) {
    const index = await loadIndex(p.id);
    const defs = p.fields[type] || [];
    const ids = Object.keys(index.entries).filter((id) => index.entries[id].type === type);
    const groups = [];
    for (let at = 0; at < ids.length; at += 100) {
      const refs = ids
        .slice(at, at + 100)
        .map((id) => projectRef(p.id).collection('elements').doc(id));
      const snaps = await db.getAll(...refs);
      snaps.forEach((snap) => {
        if (!snap.exists) return;
        const el = { id: snap.id, ...snap.data() };
        const next = timeline.itemsOf(el, defs);
        if (timeline.sameJson(next, el.timeline || [])) return;
        const writes = model.planUpdate(p.id, el, { timeline: next });
        delete writes[0].data.updatedAt;
        groups.push(writes);
      });
    }
    await commitGroups(groups);
    return groups.length;
  }

  // Leaves the events and epochs in lanes that are gone (`removed`) in none,
  // each with its index line; `p` is the project with its lanes now. Gives
  // how many were changed.
  async function leaveLanes(p, index, removed) {
    const inLanes = Object.keys(index.entries).filter((id) => {
      const own = timeline.ownOf(index.entries[id].timeline);
      return own && removed.includes(own.lane);
    });
    const groups = [];
    for (const id of inLanes) {
      const current = await element(p.id, id);
      const checkedEl = model.checkElement(
        current.type,
        { lane: null },
        {
          defs: p.fields[current.type] || [],
          elementType: typeIn(index),
          current,
          calendar: calendar.of(p),
          lanes: p.lanes,
          parentOf: parentIn(index),
        }
      );
      if (checkedEl.error) throw invalid(checkedEl.error);
      groups.push(model.planUpdate(p.id, current, checkedEl.value));
    }
    await commitGroups(groups);
    return groups.length;
  }

  // Replaces the project's lanes (EV4): rows named and ordered, each
  // optionally linked to an element. One given with an id, or with the name of
  // one there, keeps that lane; the others are new; a lane left out is
  // removed, and its events and epochs are left in none.
  async function setLanes(uid, projectId, list) {
    const p = await project(uid, projectId);
    if (!Array.isArray(list)) throw invalid('Lanes must be a list.');
    const index = await loadIndex(projectId);
    const given = list.map((lane) => {
      if (!lane || typeof lane !== 'object') return lane;
      const out = { ...lane };
      if (!out.id) {
        const same = p.lanes.find(
          (old) => links.fold(old.name) === links.fold(String(out.name || ''))
        );
        if (same) out.id = same.id;
      } else if (!timeline.laneIn(p.lanes, out.id)) {
        throw invalid(`The project has no lane with the id "${out.id}".`);
      }
      out.element = out.element ? refIn(index, out.element) : null;
      return out;
    });
    const checked = timeline.checkLanes(given, { elementType: typeIn(index), kept: p.lanes });
    if (checked.error) throw invalid(checked.error);
    const keptIds = new Set(checked.value.map((lane) => lane.id));
    const removed = p.lanes.filter((lane) => !keptIds.has(lane.id)).map((lane) => lane.id);
    const version = await writeProject(projectId, { lanes: checked.value });
    const cleared = removed.length
      ? await leaveLanes({ ...p, lanes: checked.value }, index, removed)
      : 0;
    return {
      lanes: checked.value.map((lane) => laneView(index, lane)),
      ...(removed.length ? { removed: removed.length, eventsLeftInNone: cleared } : {}),
      version,
    };
  }

  // The events and epochs on a day-by-day list, in date order (TV1): those
  // related to an element, or in a lane linked to it.
  function eventsOfElement(p, index, id, rels) {
    const cal = calendar.of(p);
    const related = new Set(rels.map((rel) => (rel.a === id ? rel.b : rel.a)));
    const lanes = p.lanes.filter((lane) => lane.element === id);
    return Object.keys(index.entries)
      .filter((other) => other !== id)
      .map((other) => ({ other, own: timeline.ownOf(index.entries[other].timeline) }))
      .filter(({ own }) => own)
      .map(({ other, own }) => {
        const via = [];
        if (related.has(other)) via.push('related');
        const lane = lanes.find((l) => l.id === own.lane);
        if (lane) via.push(`in its lane “${lane.name}”`);
        return { other, own, via };
      })
      .filter(({ via }) => via.length)
      .sort(
        (a, b) =>
          timeline.compareWhen(a.own.when, b.own.when) ||
          byName(index.entries[a.other], index.entries[b.other])
      )
      .map(({ other, own, via }) => ({
        id: other,
        name: index.entries[other].name,
        type: index.entries[other].type,
        when: timeline.whenText(cal, own.when),
        significance: own.significance,
        via,
      }));
  }

  // An epoch's parts, in date order (EV3).
  function partsOfEpoch(p, index, id) {
    const cal = calendar.of(p);
    return Object.keys(index.entries)
      .map((other) => ({ other, own: timeline.ownOf(index.entries[other].timeline) }))
      .filter(({ own }) => own && own.partOf === id)
      .sort(
        (a, b) =>
          timeline.compareWhen(a.own.when, b.own.when) ||
          byName(index.entries[a.other], index.entries[b.other])
      )
      .map(({ other, own }) => ({
        id: other,
        name: index.entries[other].name,
        type: index.entries[other].type,
        when: timeline.whenText(cal, own.when),
        significance: own.significance,
      }));
  }

  // What falls in a range of dates at or above a significance, by lane, each
  // date in the project's form (the connector's `timeline`).
  async function timelineView(uid, projectId, input = {}) {
    const p = await project(uid, projectId);
    const index = await loadIndex(projectId);
    const cal = calendar.of(p);
    const bound = (name) => {
      const raw = input[name];
      if (raw === undefined || raw === null || raw === '') return null;
      const read = calendar.parse(cal, raw);
      if (read.error) throw invalid(`${name}: ${read.error}`);
      return read.value;
    };
    const range = { from: bound('from'), to: bound('to') };
    if (range.from && range.to && calendar.compare(range.from, range.to) > 0) {
      throw invalid('from can’t be after to.');
    }
    const least = timeline.checkSignificance(input.significance, 1);
    if (least.error) throw invalid(least.error);
    const lane = input.lane ? laneRef(p, input.lane) : null;
    const limit = Math.min(Math.max(Number(input.limit) || 200, 1), 1000);
    const marks = [];
    Object.keys(index.entries).forEach((id) => {
      const entry = index.entries[id];
      (entry.timeline || []).forEach((mark) => {
        if (mark.significance < least.value) return;
        if (lane && mark.lane !== lane) return;
        if (!timeline.overlaps(mark.when, range)) return;
        marks.push({ id, entry, mark });
      });
    });
    marks.sort(
      (a, b) => timeline.compareWhen(a.mark.when, b.mark.when) || byName(a.entry, b.entry)
    );
    const label = (entry, mark) => {
      if (mark.key === null) return null;
      const def = (p.fields[entry.type] || []).find((d) => d.key === mark.key);
      return def ? def.label : mark.key;
    };
    const row = ({ id, entry, mark }) => ({
      element: { id, name: entry.name, type: entry.type },
      ...(mark.key === null ? {} : { field: label(entry, mark) }),
      when: timeline.whenText(cal, mark.when),
      significance: mark.significance,
      ...(mark.partOf
        ? {
            partOf: {
              id: mark.partOf,
              name: index.entries[mark.partOf] ? index.entries[mark.partOf].name : null,
            },
          }
        : {}),
    });
    const shown = marks.slice(0, limit);
    const order = p.lanes.map((l) => l.id);
    const groups = new Map();
    shown.forEach((m) => {
      const key = m.mark.lane && order.includes(m.mark.lane) ? m.mark.lane : null;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row(m));
    });
    const lanes = order
      .filter((id) => groups.has(id))
      .map((id) => ({
        lane: laneView(index, timeline.laneIn(p.lanes, id)),
        items: groups.get(id),
      }));
    if (groups.has(null)) lanes.push({ lane: null, items: groups.get(null) });
    return {
      range: {
        from: range.from ? calendar.write(cal, range.from) : null,
        to: range.to ? calendar.write(cal, range.to) : null,
      },
      significance: least.value,
      count: shown.length,
      ...(marks.length > shown.length ? { more: marks.length - shown.length } : {}),
      lanes,
    };
  }

  // ── Elements ────────────────────────────────────

  function entryRow(id, entry, tree, cal) {
    const own = cal ? timeline.ownOf(entry.timeline) : null;
    return {
      id,
      type: entry.type,
      name: entry.name,
      aliases: entry.aliases || [],
      primary: entry.primary === undefined ? null : entry.primary,
      ...(own ? { when: timeline.whenText(cal, own.when), significance: own.significance } : {}),
      ...(tree && (entry.classes || []).length
        ? { classes: entry.classes.map((c) => classes.pathText(tree, c) || c) }
        : {}),
    };
  }

  // A class named by its id or path, as an id; refused when it isn't one.
  function classIn(tree, ref, type) {
    const found = classes.findClass(tree, ref, type);
    if (found.error) throw invalid(found.error);
    return found.value;
  }

  // The ids of the live elements in a class or beneath it (CL5).
  function inClass(tree, index, ref) {
    const id = classIn(tree, ref);
    return new Set(classes.membersOf(tree, index.entries, id));
  }

  async function listElements(uid, projectId, { type, retired, class: cls } = {}) {
    const p = await project(uid, projectId);
    const cal = calendar.of(p);
    if (type && !fields.TYPES.includes(type)) throw invalid(`There is no element type "${type}".`);
    if (cls) {
      if (retired) throw invalid('A class lists live elements only.');
      const [index, tree] = await Promise.all([loadIndex(projectId), loadTree(projectId)]);
      const members = inClass(tree, index, cls);
      return [...members]
        .map((id) => entryRow(id, index.entries[id], tree, cal))
        .filter((row) => !type || row.type === type)
        .sort(byName);
    }
    if (retired) {
      let query = projectRef(projectId).collection('elements').where('retired', '==', true);
      if (type) query = query.where('type', '==', type);
      const snap = await query.limit(ELEMENTS_READ).get();
      return snap.docs
        .map((doc) => ({ ...entryRow(doc.id, doc.data()), retired: true }))
        .sort(byName);
    }
    const [index, tree] = await Promise.all([loadIndex(projectId), loadTree(projectId)]);
    return Object.keys(index.entries)
      .map((id) => entryRow(id, index.entries[id], tree, cal))
      .filter((row) => !type || row.type === type)
      .sort(byName);
  }

  // Names and aliases, as the page's box finds them; with `class`, only the
  // elements in it or beneath it (and with no query, all of them by name).
  async function findElements(uid, projectId, query, { types, limit, class: cls } = {}) {
    await project(uid, projectId);
    const [index, tree] = await Promise.all([loadIndex(projectId), loadTree(projectId)]);
    let entries = index.entries;
    if (cls) {
      const members = inClass(tree, index, cls);
      entries = Object.fromEntries([...members].map((id) => [id, index.entries[id]]));
    }
    return links
      .search(entries, query || '', { limit: limit || 10, types })
      .map(({ score, ...row }) => {
        void score;
        const classed = index.entries[row.id].classes || [];
        return classed.length
          ? { ...row, classes: classed.map((c) => classes.pathText(tree, c) || c) }
          : row;
      });
  }

  async function photosOf(el) {
    const out = [];
    for (const id of el.images || []) {
      const image = await images.get(id);
      out.push({
        id,
        title: image ? image.title : null,
        link: image ? image.link : null,
        primary: id === el.primary,
        ...(image ? {} : { missing: 'It is no longer in the studio.' }),
      });
    }
    return out;
  }

  async function relationshipsOf(projectId, id) {
    const snap = await projectRef(projectId)
      .collection('relationships')
      .where('ends', 'array-contains', id)
      .limit(RELATIONSHIPS_READ)
      .get();
    return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  }

  function sideRow(index, rel, id, cal) {
    const side = links.sideOf(rel, id);
    const other = index.entries[side.other];
    return {
      id: rel.id,
      kind: side.kind,
      ...(side.when ? { when: timeline.whenText(cal, side.when), at: side.when } : {}),
      other: other
        ? { id: side.other, name: other.name, type: other.type }
        : { id: side.other, retired: true },
      back: side.back,
      description: side.description,
    };
  }

  // The live elements, the classes (D5) and the live chapters (M-501, ME1)
  // whose texts link to `id`.
  async function mentionedIn(projectId, index, id) {
    const [els, cls] = await Promise.all(
      ['elements', 'classes'].map((collection) =>
        projectRef(projectId)
          .collection(collection)
          .where('mentions', 'array-contains', id)
          .limit(MENTIONS_READ)
          .get()
      )
    );
    const chapters = await ms.chaptersMentioning(projectId, id, MENTIONS_READ);
    return els.docs
      .filter((doc) => doc.id !== id && index.entries[doc.id])
      .map((doc) => ({ id: doc.id, name: doc.get('name'), type: doc.get('type') }))
      .concat(
        cls.docs
          .filter((doc) => doc.id !== id)
          .map((doc) => ({ id: doc.id, name: doc.get('name'), type: 'class' }))
      )
      .sort(byName)
      .concat(chapters);
  }

  // What a text's links name: an element's or a class's name.
  const linkedName = (index, tree) => (id) =>
    index.entries[id] ? index.entries[id].name : tree.classes[id] ? tree.classes[id].name : null;

  // What is wrong with one link, or null when it leads somewhere: an element
  // link to an element (live, or retired and so out of the index), a class
  // link to a class.
  async function linkProblem(projectId, index, tree, link) {
    const shown = links.linkMarkdown(link.label, link.id, link.kind === 'cl');
    if (link.kind === 'el') {
      if (index.entries[link.id]) return null;
      if (tree.classes[link.id]) {
        return `${shown}: "${link.id}" is a class, so link it as muse:cl/${link.id}`;
      }
      const snap = await projectRef(projectId).collection('elements').doc(link.id).get();
      return snap.exists ? null : `${shown}: no element has the id "${link.id}"`;
    }
    if (tree.classes[link.id]) return null;
    if (index.entries[link.id]) {
      return `${shown}: "${link.id}" is an element, so link it as muse:el/${link.id}`;
    }
    return `${shown}: no class has the id "${link.id}"`;
  }

  function brokenLinks(problems) {
    const shown = problems.slice(0, 10).join('; ');
    const more = problems.length > 10 ? `; and ${problems.length - 10} more` : '';
    return (
      `Nothing was saved: ${problems.length === 1 ? 'a link goes' : `${problems.length} links go`} ` +
      `nowhere. ${shown}${more}. Find an element's id with find_elements or lookup and a ` +
      "class's with list_classifications, or make it first (#1024)."
    );
  }

  // Refuses a write whose texts add links that lead nowhere (#1024), naming
  // each. Only links new to `texts` are checked, against those in `before`
  // (what the texts were), so a link already there (to a class since
  // deleted) doesn't block an unrelated change. `loaded` may carry the
  // index and tree already read.
  async function checkLinks(projectId, texts, before = [], loaded = {}) {
    const had = new Set(links.linksOf(...before).map((link) => `${link.kind}/${link.id}`));
    const added = links.linksOf(...texts).filter((link) => !had.has(`${link.kind}/${link.id}`));
    if (!added.length) return;
    const [index, tree] = await Promise.all([
      loaded.index || loadIndex(projectId),
      loaded.tree || loadTree(projectId),
    ]);
    const problems = [];
    for (const link of added) {
      const problem = await linkProblem(projectId, index, tree, link);
      if (problem) problems.push(problem);
    }
    if (problems.length) throw invalid(brokenLinks(problems));
  }

  // An element in full: its texts, its fields by label, its photos, its
  // relationships from its side, what it links to and what links to it.
  async function detail(p, index, el, tree) {
    const name = nameIn(index);
    const cal = calendar.of(p);
    const defs = p.fields[el.type] || [];
    const rels = await relationshipsOf(p.id, el.id);
    return {
      id: el.id,
      type: el.type,
      name: el.name,
      aliases: el.aliases || [],
      retired: !!el.retired,
      bio: el.bio || '',
      fields: defs.map((def) => {
        const value = el.fields && el.fields[def.key] !== undefined ? el.fields[def.key] : null;
        return {
          key: def.key,
          label: def.label,
          kind: def.kind,
          value,
          ...(value !== null && (def.kind === 'element' || def.kind === 'date')
            ? { shown: fields.format(def, value, { elementName: name, calendar: cal }) }
            : {}),
          ...(value !== null && def.kind === 'date' && calendar.misfit(cal, value)
            ? { misfit: calendar.misfit(cal, value) }
            : {}),
        };
      }),
      ...(el.type === 'character'
        ? {
            appearance: el.appearance || '',
            residence: el.residence ? { id: el.residence, name: name(el.residence) || null } : null,
          }
        : {}),
      ...(model.TIMED.includes(el.type) ? timedView(p, index, el, cal) : {}),
      ...(el.type === 'epoch' ? { parts: partsOfEpoch(p, index, el.id) } : {}),
      events: eventsOfElement(p, index, el.id, rels),
      ...(timeline.itemsOf(el, defs).length
        ? {
            onTheTimeline: timeline.itemsOf(el, defs).map((mark) => ({
              ...(mark.key === null
                ? {}
                : { field: (defs.find((d) => d.key === mark.key) || {}).label || mark.key }),
              when: timeline.whenText(cal, mark.when),
              significance: mark.significance,
            })),
          }
        : {}),
      classes: (el.classes || []).map((id) => classRow(tree, id)),
      photos: await photosOf(el),
      primary: el.primary || null,
      relationships: rels
        .map((rel) => sideRow(index, rel, el.id, cal))
        .sort((a, b) => (a.other.name || '').localeCompare(b.other.name || '')),
      mentions: (el.mentions || []).map((id) => ({ id, name: linkedName(index, tree)(id) })),
      mentionedIn: await mentionedIn(p.id, index, el.id),
      markedOn: await markedOn(p.id, index, el.id),
      createdAt: iso(el.createdAt),
      updatedAt: iso(el.updatedAt),
    };
  }

  // An event's or epoch's own date, significance, lane and epoch, as read.
  function timedView(p, index, el, cal) {
    const lane = el.lane ? timeline.laneIn(p.lanes, el.lane) : null;
    const misfit = timeline.whenMisfit(cal, el.when);
    return {
      when: el.when ? { value: el.when, shown: timeline.whenText(cal, el.when) } : null,
      ...(misfit ? { misfit } : {}),
      significance: el.significance || timeline.SIGNIFICANCE.normal,
      lane: el.lane
        ? lane
          ? { id: lane.id, name: lane.name }
          : { id: el.lane, missing: 'That lane is no longer there.' }
        : null,
      partOf: el.partOf
        ? { id: el.partOf, name: index.entries[el.partOf] ? index.entries[el.partOf].name : null }
        : null,
    };
  }

  async function getElement(uid, projectId, id) {
    const p = await project(uid, projectId);
    const [index, el, tree] = await Promise.all([
      loadIndex(projectId),
      element(projectId, id),
      loadTree(projectId),
    ]);
    return detail(p, index, el, tree);
  }

  // Raw field values for a type, named by key or by label, as one map by key.
  function fieldsByKey(defs, given, index) {
    const out = {};
    Object.keys(given || {}).forEach((name) => {
      const folded = links.fold(name.trim());
      const def =
        defs.find((d) => d.key === name) || defs.find((d) => links.fold(d.label) === folded);
      if (!def) {
        throw invalid(
          defs.length
            ? `No field "${name}" here: it has ${defs.map((d) => `${d.label} (${d.key})`).join(', ')}.`
            : `No field "${name}": this type has no fields (set_fields adds them).`
        );
      }
      out[def.key] = def.kind === 'element' ? refIn(index, given[name]) : given[name];
    });
    return out;
  }

  // What a tool call gives, in the form model.checkElement takes.
  function elementInput(type, input, defs, index, current, p) {
    const out = {};
    ['name', 'aliases', 'bio', 'appearance', 'when', 'significance'].forEach((key) => {
      if (input[key] !== undefined) out[key] = input[key];
    });
    if (input.residence !== undefined) out.residence = refIn(index, input.residence);
    if (input.lane !== undefined) out.lane = laneRef(p, input.lane);
    if (input.partOf !== undefined) out.partOf = refIn(index, input.partOf);
    if (input.fields !== undefined) {
      out.fields = {
        ...((current && current.fields) || {}),
        ...fieldsByKey(defs, input.fields, index),
      };
    }
    return out;
  }

  async function checkImages(ids) {
    for (const id of ids) {
      if (!(await images.get(id))) throw invalid(`No image "${id}" in the studio's library.`);
    }
  }

  async function createElement(uid, projectId, input) {
    const p = await project(uid, projectId);
    const index = await loadIndex(projectId);
    const type = input.type;
    if (!fields.TYPES.includes(type)) throw invalid(`There is no element type "${type}".`);
    const defs = p.fields[type] || [];
    const checked = model.checkElement(type, elementInput(type, input, defs, index, null, p), {
      defs,
      elementType: typeIn(index),
      calendar: calendar.of(p),
      lanes: p.lanes,
      parentOf: parentIn(index),
    });
    if (checked.error) throw invalid(checked.error);
    await checkLinks(projectId, [input.bio, input.appearance], [], { index });
    let value = checked.value;
    if (input.photos && input.photos.length) {
      const photos = model.checkPhotos({ images: input.photos, primary: input.primary || null });
      if (photos.error) throw invalid(photos.error);
      await checkImages(photos.value.images);
      value = { ...value, ...photos.value };
    }
    const id = projectRef(projectId).collection('elements').doc().id;
    const writes = model.planCreate(projectId, id, type, checked.value, index);
    if (input.classes && input.classes.length) {
      // Its classes go in the same document and index line as it is made.
      const tree = await loadTree(projectId);
      const held = classes.classify(
        tree,
        [],
        input.classes.map((ref) => classIn(tree, ref, type)),
        []
      );
      const ok = classes.checkClasses(tree, type, held);
      if (ok.error) throw invalid(ok.error);
      writes[0].data = { ...writes[0].data, classes: ok.value };
      writes[1].data.entries[id] = model.entryOf(writes[0].data);
    }
    if (value !== checked.value) {
      // The photos go in the same document and index line as it is made.
      writes[0].data = { ...writes[0].data, images: value.images, primary: value.primary };
      writes[1].data.entries[id] = model.entryOf(writes[0].data);
    }
    await commit(writes);
    return getElement(uid, projectId, id);
  }

  // A change to an element, as `plan(current, index)` makes it, with a
  // version of it first.
  async function changeElement(uid, projectId, id, plan) {
    const p = await project(uid, projectId);
    const [index, current] = await Promise.all([loadIndex(projectId), element(projectId, id)]);
    const writes = await plan(current, index, p);
    const version = await versionStore.prepare(projectId, 'elements', id, { by: 'mcp' });
    await commit(version.writes.concat(writes));
    return {
      element: await getElement(uid, projectId, id),
      version: { id: version.id, dropped: version.dropped },
    };
  }

  function updateElement(uid, projectId, id, input) {
    const keys = [
      'name',
      'aliases',
      'bio',
      'fields',
      'appearance',
      'residence',
      'when',
      'significance',
      'lane',
      'partOf',
    ];
    if (!keys.some((key) => input[key] !== undefined)) {
      throw invalid(`Say what to change: ${keys.join(', ')}.`);
    }
    return changeElement(uid, projectId, id, async (current, index, p) => {
      const defs = p.fields[current.type] || [];
      const checked = model.checkElement(
        current.type,
        elementInput(current.type, input, defs, index, current, p),
        {
          defs,
          elementType: typeIn(index),
          current,
          calendar: calendar.of(p),
          lanes: p.lanes,
          parentOf: parentIn(index),
        }
      );
      if (checked.error) throw invalid(checked.error);
      await checkLinks(
        projectId,
        [input.bio, input.appearance],
        [current.bio, current.appearance],
        { index }
      );
      return model.planUpdate(projectId, current, checked.value);
    });
  }

  function retireElement(uid, projectId, id, { restore } = {}) {
    return changeElement(uid, projectId, id, async (current) => {
      if (restore) {
        if (!current.retired) throw invalid('It isn’t retired.');
        return model.planRestore(projectId, current);
      }
      if (current.retired) throw invalid('It is already retired.');
      return model.planRetire(projectId, current);
    });
  }

  // Adds an element's classes and takes some off (CL2, D6): `add` and
  // `remove` name classes by id or path. A class added replaces one in its
  // line, and the other of a single classification.
  function classify(uid, projectId, id, { add = [], remove = [] } = {}) {
    if (!add.length && !remove.length) throw invalid('Say which classes to add or remove.');
    return changeElement(uid, projectId, id, async (current) => {
      const tree = await loadTree(projectId);
      const held = current.classes || [];
      const adding = add.map((ref) => classIn(tree, ref, current.type));
      const removing = remove.map((ref) => {
        const found = held.includes(String(ref)) ? String(ref) : classIn(tree, ref, current.type);
        if (!held.includes(found)) {
          throw invalid(`It isn’t in ${classes.pathText(tree, found) || found}.`);
        }
        return found;
      });
      const next = classes.classify(tree, held, adding, removing);
      const checked = classes.checkClasses(tree, current.type, next, held);
      if (checked.error) throw invalid(checked.error);
      return model.planUpdate(projectId, current, { classes: checked.value });
    });
  }

  // Changes the photo library of an element (`id`) or a class (`{ classId }`):
  // `change(photos)` gives the new one.
  function changePhotos(uid, projectId, id, change) {
    if (id && typeof id === 'object') {
      return changeClass(uid, projectId, id.classId, async (current, tree) => {
        const next = await change({ images: current.images, primary: current.primary });
        const checked = model.checkPhotos(next);
        if (checked.error) throw invalid(checked.error);
        return classes.planUpdateClass(projectId, tree, current.id, {}, checked.value);
      });
    }
    return changeElement(uid, projectId, id, async (current) => {
      const next = await change({ images: current.images || [], primary: current.primary || null });
      const checked = model.checkPhotos(next);
      if (checked.error) throw invalid(checked.error);
      return model.planUpdate(projectId, current, checked.value);
    });
  }

  function addPhotos(uid, projectId, id, imageIds, { primary } = {}) {
    if (!Array.isArray(imageIds) || !imageIds.length) throw invalid('Give the images to add.');
    return changePhotos(uid, projectId, id, async (photos) => {
      await checkImages(imageIds);
      const added = model.addPhotos(photos, imageIds);
      return primary ? model.primaryPhoto(added, imageIds[0]) : added;
    });
  }

  function removePhoto(uid, projectId, id, imageId) {
    return changePhotos(uid, projectId, id, async (photos) => {
      if (!photos.images.includes(imageId)) throw invalid('That image isn’t one of its photos.');
      return model.removePhoto(photos, imageId);
    });
  }

  function setPrimary(uid, projectId, id, imageId) {
    return changePhotos(uid, projectId, id, async (photos) => {
      if (!photos.images.includes(imageId)) {
        throw invalid('The primary must be one of its photos: add it first (add_photos).');
      }
      return model.primaryPhoto(photos, imageId);
    });
  }

  // ── Classifications and classes (M-201) ─────────

  // The elements of a type, live and retired, with their classes: those
  // making a classification single must leave none holding two (D6).
  async function holdersOf(projectId, index, type) {
    const retired = await projectRef(projectId)
      .collection('elements')
      .where('retired', '==', true)
      .where('type', '==', type)
      .limit(ELEMENTS_READ)
      .get();
    return Object.keys(index.entries)
      .filter((id) => index.entries[id].type === type)
      .map((id) => ({ id, name: index.entries[id].name, classes: index.entries[id].classes }))
      .concat(retired.docs.map((doc) => ({ id: doc.id, ...doc.data() })));
  }

  // Whether any element, live or retired, is in a class (CL7).
  async function classHeld(projectId, id) {
    const snap = await projectRef(projectId)
      .collection('elements')
      .where('classes', 'array-contains', id)
      .limit(1)
      .get();
    return !snap.empty;
  }

  // A classification named by its id, or by a name only one has (of `type`).
  function classificationIn(tree, ref, type) {
    const text = String(ref || '').trim();
    if (tree.classifications[text]) return text;
    const found = classes
      .classificationsOf(tree, type)
      .filter((c) => links.fold(c.name) === links.fold(text));
    if (found.length === 1) return found[0].id;
    throw invalid(
      found.length
        ? `More than one classification is called "${text}": give its id.`
        : `No classification "${text}".`
    );
  }

  // A classification's classes, nested, each with how many live elements are
  // in it (`in`) and in it or beneath it (`all`).
  function nested(tree, index, classificationId) {
    const holders = Object.values(index.entries);
    const direct = (id) => holders.filter((e) => (e.classes || []).includes(id)).length;
    const walk = (key) =>
      (tree.kids[key] || []).map((id) => {
        const c = tree.classes[id];
        return {
          id,
          name: c.name,
          in: direct(id),
          all: classes.membersOf(tree, index.entries, id).length,
          ...(tree.kids[id] ? { classes: walk(id) } : {}),
        };
      });
    return walk(classificationId);
  }

  function classificationRow(tree, index, c) {
    return {
      id: c.id,
      type: c.type,
      name: c.name,
      multiple: c.multiple,
      classes: nested(tree, index, c.id),
    };
  }

  async function listClassifications(uid, projectId, { type } = {}) {
    await project(uid, projectId);
    if (type && !fields.TYPES.includes(type)) throw invalid(`There is no element type "${type}".`);
    const [index, tree] = await Promise.all([loadIndex(projectId), loadTree(projectId)]);
    const out = {};
    fields.TYPES.filter((t) => !type || t === type).forEach((t) => {
      out[t] = classes.classificationsOf(tree, t).map((c) => classificationRow(tree, index, c));
    });
    return { types: out, classes: Object.keys(tree.classes).length };
  }

  async function createClassification(uid, projectId, input) {
    await project(uid, projectId);
    const tree = await loadTree(projectId);
    const id = projectRef(projectId).collection('classifications').doc().id;
    const plan = classes.planCreateClassification(projectId, id, input, tree);
    if (plan.error) throw invalid(plan.error);
    await commit(plan.value);
    classes.applyToTree(tree, plan.value);
    return classificationRow(tree, { entries: {} }, tree.classifications[id]);
  }

  async function updateClassification(uid, projectId, ref, input) {
    await project(uid, projectId);
    const [index, tree] = await Promise.all([loadIndex(projectId), loadTree(projectId)]);
    const id = classificationIn(tree, ref);
    const c = tree.classifications[id];
    const holders =
      input.multiple === false && c.multiple ? await holdersOf(projectId, index, c.type) : [];
    const plan = classes.planUpdateClassification(projectId, tree, id, input, holders);
    if (plan.error) throw invalid(plan.error);
    await commit(plan.value);
    classes.applyToTree(tree, plan.value);
    return classificationRow(tree, index, tree.classifications[id]);
  }

  async function deleteClassification(uid, projectId, ref) {
    await project(uid, projectId);
    const tree = await loadTree(projectId);
    const id = classificationIn(tree, ref);
    const plan = classes.planDeleteClassification(projectId, tree, id);
    if (plan.error) throw invalid(plan.error);
    await commit(plan.value);
    return { deleted: id };
  }

  // A class in full: its path, description, photos, subclasses, the live
  // elements in it and beneath it, and what links to it.
  async function classDetail(p, index, tree, id) {
    const c = tree.classes[id];
    const classification = tree.classifications[c.classification];
    const row = (eid) => ({
      id: eid,
      type: index.entries[eid].type,
      name: index.entries[eid].name,
      classes: (index.entries[eid].classes || []).map((x) => classes.pathText(tree, x) || x),
    });
    const all = classes.membersOf(tree, index.entries, id);
    const direct = all.filter((eid) => (index.entries[eid].classes || []).includes(id));
    const snap = await projectRef(p.id).collection('classes').doc(id).get();
    const stored = snap.exists ? snap.data() : {};
    return {
      id,
      name: c.name,
      classification: {
        id: classification.id,
        name: classification.name,
        type: classification.type,
        multiple: classification.multiple,
      },
      path: classes.pathText(tree, id),
      parents: classes
        .chain(tree, id)
        .slice(0, -1)
        .map((a) => ({ id: a.id, name: a.name })),
      depth: c.depth,
      description: c.description,
      photos: await photosOf(c),
      primary: c.primary,
      subclasses: classes.children(tree, c.classification, id).map((k) => ({
        id: k.id,
        name: k.name,
        all: classes.membersOf(tree, index.entries, k.id).length,
      })),
      elements: direct.map(row).sort(byName),
      beneath: all
        .filter((eid) => !direct.includes(eid))
        .map(row)
        .sort(byName),
      mentions: c.mentions.map((m) => ({ id: m, name: linkedName(index, tree)(m) })),
      mentionedIn: await mentionedIn(p.id, index, id),
      createdAt: iso(stored.createdAt),
      updatedAt: iso(stored.updatedAt),
    };
  }

  async function getClass(uid, projectId, ref) {
    const p = await project(uid, projectId);
    const [index, tree] = await Promise.all([loadIndex(projectId), loadTree(projectId)]);
    return classDetail(p, index, tree, classIn(tree, ref));
  }

  // Makes a class at the top of a classification, or beneath a class
  // (`parent`, by id or path).
  async function createClass(uid, projectId, input) {
    const p = await project(uid, projectId);
    const [index, tree] = await Promise.all([loadIndex(projectId), loadTree(projectId)]);
    const parent = input.parent ? classIn(tree, input.parent) : null;
    let classification = null;
    if (input.classification) {
      classification = classificationIn(tree, input.classification);
    } else if (!parent) {
      throw invalid('Say which classification it is in, or its parent class.');
    }
    await checkLinks(projectId, [input.description], [], { index, tree });
    const id = projectRef(projectId).collection('classes').doc().id;
    const plan = classes.planCreateClass(
      projectId,
      id,
      {
        classification: classification || undefined,
        parent,
        name: input.name,
        description: input.description,
      },
      tree
    );
    if (plan.error) throw invalid(plan.error);
    await commit(plan.value);
    classes.applyToTree(tree, plan.value);
    return classDetail(p, index, tree, id);
  }

  // A change to a class, as `plan(current, tree)` makes it, with a version
  // of it first (D9).
  async function changeClass(uid, projectId, ref, plan) {
    const p = await project(uid, projectId);
    const [index, tree] = await Promise.all([loadIndex(projectId), loadTree(projectId)]);
    const id = classIn(tree, ref);
    const made = await plan(tree.classes[id], tree);
    if (made.error) throw invalid(made.error);
    const version = await versionStore.prepare(projectId, 'classes', id, { by: 'mcp' });
    await commit(version.writes.concat(made.value));
    classes.applyToTree(tree, made.value);
    return {
      class: await classDetail(p, index, tree, id),
      version: { id: version.id, dropped: version.dropped },
    };
  }

  function updateClass(uid, projectId, ref, input) {
    const changes = {};
    ['name', 'description'].forEach((key) => {
      if (input[key] !== undefined) changes[key] = input[key];
    });
    if (!Object.keys(changes).length) throw invalid('Say what to change: name or description.');
    return changeClass(uid, projectId, ref, async (current, tree) => {
      await checkLinks(projectId, [changes.description], [current.description], { tree });
      return classes.planUpdateClass(projectId, tree, current.id, changes);
    });
  }

  async function deleteClass(uid, projectId, ref) {
    await project(uid, projectId);
    const tree = await loadTree(projectId);
    const id = classIn(tree, ref);
    const path = classes.pathText(tree, id);
    const plan = classes.planDeleteClass(projectId, tree, id, await classHeld(projectId, id));
    if (plan.error) throw invalid(plan.error);
    await commit(plan.value);
    return { deleted: id, path };
  }

  // ── Schematics (M-202) ──────────────────────────

  async function schematicsOfElement(projectId, elementId) {
    const snap = await projectRef(projectId)
      .collection('schematics')
      .where('element', '==', elementId)
      .limit(schematics.LIMITS.perElement + 5)
      .get();
    return schematics.inOrder(snap.docs.map((doc) => schematics.read(doc.id, doc.data())));
  }

  async function schematic(projectId, id) {
    if (typeof id !== 'string' || !ID.test(id)) {
      throw new MuseError('not-found', 'Schematic not found.');
    }
    const snap = await projectRef(projectId).collection('schematics').doc(id).get();
    if (!snap.exists) throw new MuseError('not-found', 'Schematic not found.');
    return schematics.read(snap.id, snap.data());
  }

  // A schematic named by its id, or by a name only one of `elementId`'s has.
  async function schematicIn(projectId, ref, elementId) {
    const text = String(ref === undefined || ref === null ? '' : ref).trim();
    if (!text) throw invalid('Name a schematic.');
    if (ID.test(text)) {
      try {
        return await schematic(projectId, text);
      } catch (err) {
        if (!elementId || !(err instanceof MuseError) || err.code !== 'not-found') throw err;
      }
    }
    if (!elementId) throw new MuseError('not-found', 'Schematic not found.');
    const found = (await schematicsOfElement(projectId, elementId)).filter(
      (s) => links.fold(s.name) === links.fold(text)
    );
    if (found.length === 1) return found[0];
    if (found.length > 1) throw invalid(`More than one schematic is called "${text}": use its id.`);
    throw new MuseError('not-found', 'Schematic not found.');
  }

  // The schematics with a point linking to an element, and which points (SC9).
  async function markedOn(projectId, index, id) {
    const snap = await projectRef(projectId)
      .collection('schematics')
      .where('links', 'array-contains', id)
      .limit(MENTIONS_READ)
      .get();
    return schematics
      .markedOn(
        snap.docs.map((doc) => schematics.read(doc.id, doc.data())),
        id
      )
      .map(({ schematic: s, points }) => ({
        schematic: {
          id: s.id,
          name: s.name,
          element: {
            id: s.element,
            name: nameIn(index)(s.element) || null,
            ...(index.entries[s.element] ? {} : { retired: true }),
          },
        },
        points,
      }));
  }

  function schematicRow(index, s) {
    return {
      id: s.id,
      name: s.name,
      order: s.order + 1,
      element: { id: s.element, name: nameIn(index)(s.element) || null },
      image: s.image,
      points: s.points.length,
      updatedAt: iso(s.updatedAt),
    };
  }

  // A schematic in full: its picture (the studio's link) and its points,
  // numbered, with what each links to.
  async function schematicDetail(index, s) {
    const image = await images.get(s.image);
    return {
      ...schematicRow(index, s),
      picture: {
        id: s.image,
        title: image ? image.title : null,
        link: image ? image.link : null,
        ...(image ? {} : { missing: 'It is no longer in the studio.' }),
      },
      points: s.points.map((p, i) => ({
        number: i + 1,
        id: p.id,
        name: p.name,
        description: p.description,
        x: p.x,
        y: p.y,
        link: p.link
          ? {
              id: p.link,
              name: nameIn(index)(p.link) || null,
              ...(index.entries[p.link] ? {} : { retired: true }),
            }
          : null,
      })),
    };
  }

  // The element a schematic is on: a live location or object.
  async function schematicElement(projectId, index, ref) {
    const id = refIn(index, ref);
    const entry = index.entries[id];
    if (!entry) throw new MuseError('not-found', 'Element not found.');
    if (!schematics.TYPES.includes(entry.type)) {
      throw invalid('Only locations and objects have schematics.');
    }
    return id;
  }

  async function listSchematics(uid, projectId, elementRef) {
    await project(uid, projectId);
    const index = await loadIndex(projectId);
    const id = await schematicElement(projectId, index, elementRef);
    return (await schematicsOfElement(projectId, id)).map((s) => schematicRow(index, s));
  }

  async function getSchematic(uid, projectId, ref, elementRef) {
    await project(uid, projectId);
    const index = await loadIndex(projectId);
    const at = elementRef ? await schematicElement(projectId, index, elementRef) : null;
    return schematicDetail(index, await schematicIn(projectId, ref, at));
  }

  // The schematic itself, as stored (for drawing its picture with pins).
  async function schematicForView(uid, projectId, ref, elementRef) {
    await project(uid, projectId);
    const index = await loadIndex(projectId);
    const at = elementRef ? await schematicElement(projectId, index, elementRef) : null;
    const s = await schematicIn(projectId, ref, at);
    return { schematic: await schematicDetail(index, s), image: await images.get(s.image) };
  }

  async function addSchematic(uid, projectId, input) {
    await project(uid, projectId);
    const index = await loadIndex(projectId);
    const element = await schematicElement(projectId, index, input.element);
    await checkImages([input.image]);
    const siblings = await schematicsOfElement(projectId, element);
    const id = projectRef(projectId).collection('schematics').doc().id;
    const plan = schematics.planCreate(
      projectId,
      id,
      { element, name: input.name, image: input.image },
      { elementType: index.entries[element].type, siblings }
    );
    if (plan.error) throw invalid(plan.error);
    await commit(plan.value);
    return { schematic: await schematicDetail(index, await schematic(projectId, id)) };
  }

  // A change to a schematic, as `plan(current, index)` makes it, with a
  // version of it first (D9) in the same batch.
  async function changeSchematic(uid, projectId, ref, elementRef, plan, { removing } = {}) {
    await project(uid, projectId);
    const index = await loadIndex(projectId);
    const at = elementRef ? await schematicElement(projectId, index, elementRef) : null;
    const current = await schematicIn(projectId, ref, at);
    const made = await plan(current, index);
    if (made.error) throw invalid(made.error);
    const version = await versionStore.prepare(projectId, 'schematics', current.id, {
      by: 'mcp',
    });
    await commit(version.writes.concat(made.value));
    return {
      // What is left, or for one removed, what it was.
      schematic: await schematicDetail(
        index,
        removing ? current : await schematic(projectId, current.id)
      ),
      version: { id: version.id, dropped: version.dropped },
    };
  }

  async function updateSchematic(uid, projectId, ref, input, elementRef) {
    const keys = ['name', 'image', 'position'];
    if (!keys.some((key) => input[key] !== undefined)) {
      throw invalid(`Say what to change: ${keys.join(', ')}.`);
    }
    if (input.image !== undefined) await checkImages([input.image]);
    return changeSchematic(uid, projectId, ref, elementRef, async (current) => {
      const writes = [];
      const changes = {};
      if (input.name !== undefined) changes.name = input.name;
      if (input.image !== undefined) changes.image = input.image;
      if (Object.keys(changes).length) {
        const plan = schematics.planUpdate(projectId, current, changes);
        if (plan.error) return plan;
        writes.push(...plan.value);
      }
      if (input.position !== undefined) {
        const siblings = await schematicsOfElement(projectId, current.element);
        const plan = schematics.planPlace(projectId, siblings, current.id, input.position);
        if (plan.error) return plan;
        writes.push(...plan.value);
      }
      return { value: writes };
    });
  }

  async function removeSchematic(uid, projectId, ref, elementRef) {
    const done = await changeSchematic(
      uid,
      projectId,
      ref,
      elementRef,
      async (current) => schematics.planDelete(projectId, current.id),
      { removing: true }
    );
    return { removed: done.schematic.id, name: done.schematic.name, version: done.version };
  }

  // Adds a point (no `point`), or changes one (by id, number or name): its
  // name, description, x and y (fractions of the picture), and the element
  // it links to (by id or a name only it has; null takes the link off).
  function setPoint(uid, projectId, ref, input, elementRef) {
    return changeSchematic(uid, projectId, ref, elementRef, async (current, index) => {
      const fields = {};
      ['name', 'description', 'x', 'y'].forEach((key) => {
        if (input[key] !== undefined) fields[key] = input[key];
      });
      if (input.link !== undefined) {
        fields.link = input.link === null ? null : refIn(index, input.link);
      }
      const options = { elementType: typeIn(index) };
      if (input.point === undefined || input.point === null || input.point === '') {
        await checkLinks(projectId, [fields.description], [], { index });
        return schematics.planAddPoint(projectId, current, fields, options);
      }
      const found = schematics.findPoint(current.points, input.point);
      if (found.error) return found;
      await checkLinks(projectId, [fields.description], [found.value.description], { index });
      if (!Object.keys(fields).length) {
        return { error: 'Say what to change: name, description, x, y or link.' };
      }
      return schematics.planChangePoint(projectId, current, found.value.id, fields, options);
    });
  }

  function removePoint(uid, projectId, ref, pointRef, elementRef) {
    return changeSchematic(uid, projectId, ref, elementRef, async (current) => {
      const found = schematics.findPoint(current.points, pointRef);
      if (found.error) return found;
      return schematics.planRemovePoint(projectId, current, found.value.id);
    });
  }

  // ── Relationships ───────────────────────────────

  async function listRelationships(uid, projectId, elementId) {
    const p = await project(uid, projectId);
    const cal = calendar.of(p);
    const index = await loadIndex(projectId);
    if (elementId) {
      await element(projectId, elementId);
      return (await relationshipsOf(projectId, elementId)).map((rel) =>
        sideRow(index, rel, elementId, cal)
      );
    }
    const snap = await projectRef(projectId)
      .collection('relationships')
      .limit(RELATIONSHIPS_READ)
      .get();
    return snap.docs.map((doc) => relationshipRow(index, doc.id, doc.data(), cal));
  }

  function relationshipRow(index, id, rel, cal) {
    const name = nameIn(index);
    return {
      id,
      a: { id: rel.a, name: name(rel.a) },
      b: { id: rel.b, name: name(rel.b) },
      aToB: rel.aToB,
      bToA: rel.bToA,
      description: rel.description || '',
      ...(rel.when ? { when: timeline.whenText(cal, rel.when), at: rel.when } : {}),
    };
  }

  // Makes a relationship (no id) or changes one's words (its id; the ends are fixed).
  async function setRelationship(uid, projectId, input) {
    const p = await project(uid, projectId);
    const index = await loadIndex(projectId);
    const a = refIn(index, input.a);
    const b = refIn(index, input.b);
    if (input.relationshipId) {
      const ref = projectRef(projectId)
        .collection('relationships')
        .doc(String(input.relationshipId));
      const snap = ID.test(String(input.relationshipId)) ? await ref.get() : { exists: false };
      if (!snap.exists) throw new MuseError('not-found', 'Relationship not found.');
      const rel = snap.data();
      if ((a && a !== rel.a) || (b && b !== rel.b)) {
        throw invalid('A relationship’s two elements are fixed: remove it and make another.');
      }
      const kinds = links.checkKinds(
        {
          aToB: input.aToB === undefined ? rel.aToB : input.aToB,
          bToA: input.bToA === undefined ? rel.bToA : input.bToA,
          description: input.description === undefined ? rel.description : input.description,
          ...(input.when === undefined ? {} : { when: input.when }),
        },
        { calendar: calendar.of(p), kept: rel.when }
      );
      if (kinds.error) throw invalid(kinds.error);
      await commit(links.planRelationshipUpdate(projectId, snap.id, kinds.value));
      return relationshipRow(index, snap.id, { ...rel, ...kinds.value }, calendar.of(p));
    }
    const checked = links.checkRelationship(
      { ...input, a, b },
      { elementType: typeIn(index), calendar: calendar.of(p) }
    );
    if (checked.error) throw invalid(checked.error);
    const id = projectRef(projectId).collection('relationships').doc().id;
    await commit(links.planRelate(projectId, id, checked.value));
    return relationshipRow(index, id, checked.value, calendar.of(p));
  }

  async function removeRelationship(uid, projectId, relationshipId) {
    await project(uid, projectId);
    const ok = typeof relationshipId === 'string' && ID.test(relationshipId);
    const snap = ok
      ? await projectRef(projectId).collection('relationships').doc(relationshipId).get()
      : { exists: false };
    if (!snap.exists) throw new MuseError('not-found', 'Relationship not found.');
    await commit(links.planUnrelate(projectId, relationshipId));
    return { removed: relationshipId };
  }

  // ── Reading the bible ───────────────────────────

  // The project's elements by type, each with the first line of its bio.
  async function outline(uid, projectId, { type } = {}) {
    const p = await project(uid, projectId);
    if (type && !fields.TYPES.includes(type)) throw invalid(`There is no element type "${type}".`);
    const [live, tree] = await Promise.all([liveElements(projectId), loadTree(projectId)]);
    const types = {};
    fields.TYPES.filter((t) => !type || t === type).forEach((t) => {
      types[t] = live
        .filter((el) => el.type === t)
        .map((el) => ({
          id: el.id,
          name: el.name,
          aliases: el.aliases || [],
          ...((el.classes || []).length
            ? { classes: el.classes.map((c) => classes.pathText(tree, c) || c) }
            : {}),
          line: firstLine(el.bio),
        }))
        .sort(byName);
    });
    const classifications = {};
    fields.TYPES.filter((t) => !type || t === type).forEach((t) => {
      const list = classes.classificationsOf(tree, t).map((c) => ({
        id: c.id,
        name: c.name,
        multiple: c.multiple,
        classes: classes.flatten(tree, c.id).map((k) => classes.pathText(tree, k.id, true)),
      }));
      if (list.length) classifications[t] = list;
    });
    const written = type ? [] : await ms.manuscriptsSummary(projectId);
    return {
      project: { id: p.id, title: p.title, short: p.short || '', summary: firstLine(p.summary) },
      types,
      ...(Object.keys(classifications).length ? { classifications } : {}),
      ...(written.length ? { manuscripts: written } : {}),
      ...(live.length >= ELEMENTS_READ ? { more: true } : {}),
    };
  }

  async function search(uid, projectId, query, { types, limit } = {}) {
    const p = await project(uid, projectId);
    const only = types && types.length;
    const [live, tree, chapters] = await Promise.all([
      liveElements(projectId),
      loadTree(projectId),
      only ? [] : ms.liveChapters(projectId, ELEMENTS_READ),
    ]);
    // Classes are searched too, by name and description (M-201), and
    // chapters by title, text and notes (M-501), unless only some element
    // types are asked for.
    const things = only
      ? live
      : live
          .concat(
            chapters.map((c) => ({
              id: c.id,
              type: 'chapter',
              name: c.title,
              aliases: [],
              text: c.text,
              notes: c.notes,
              primary: null,
              manuscript: { id: c.manuscript, title: c.manuscriptTitle },
            }))
          )
          .concat(
            Object.values(tree.classes).map((c) => ({
              id: c.id,
              type: 'class',
              name: c.name,
              aliases: [],
              bio: c.description,
              primary: c.primary,
            }))
          );
    const found = searchText(things, query, { fields: p.fields, types, limit });
    const chapterOf = Object.fromEntries(chapters.map((c) => [c.id, c]));
    found.results = found.results.map((row) =>
      row.type === 'class'
        ? { ...row, path: classes.pathText(tree, row.id) }
        : row.type === 'chapter' && chapterOf[row.id]
          ? {
              ...row,
              manuscript: {
                id: chapterOf[row.id].manuscript,
                title: chapterOf[row.id].manuscriptTitle,
              },
            }
          : row
    );
    return { ...found, ...(live.length >= ELEMENTS_READ ? { more: true } : {}) };
  }

  // What the bible says about a name: the element it best names, in full.
  async function lookup(uid, projectId, name) {
    const p = await project(uid, projectId);
    const [index, tree] = await Promise.all([loadIndex(projectId), loadTree(projectId)]);
    const found = links.search({ ...classes.entriesOf(tree), ...index.entries }, name, {
      limit: 6,
    });
    if (!found.length || !String(name || '').trim()) {
      throw new MuseError('not-found', `Nothing is called "${name}".`);
    }
    const [best, ...rest] = found;
    const about =
      best.type === 'class'
        ? { class: await classDetail(p, index, tree, best.id) }
        : { element: await detail(p, index, await element(projectId, best.id), tree) };
    return {
      ...(best.matched ? { matched: best.matched } : {}),
      ...about,
      ...(rest.length
        ? {
            others: rest.map((row) => ({
              id: row.id,
              type: row.type,
              name: row.name,
              matched: row.matched,
            })),
          }
        : {}),
    };
  }

  // The thing a version tool names: a manuscript (`{ manuscriptId }`) or one
  // of its chapters (`{ manuscriptId, chapter }`), a schematic (`{ schematicId,
  // element }`), a class (`{ classId }`), an element (its id) or, with none,
  // the project.
  // Gives { collection, id } (both null for the project).
  async function versionThing(projectId, ref) {
    if (ref && typeof ref === 'object' && ref.manuscriptId) {
      return ms.versionThing(projectId, ref.manuscriptId, ref.chapter);
    }
    if (ref && typeof ref === 'object' && ref.schematicId) {
      const found = await schematicIn(projectId, ref.schematicId, ref.element);
      return { collection: 'schematics', id: found.id };
    }
    if (ref && typeof ref === 'object' && ref.classId) {
      const tree = await loadTree(projectId);
      return { collection: 'classes', id: classIn(tree, ref.classId) };
    }
    if (ref && typeof ref === 'object') ref = ref.element;
    if (ref) {
      await element(projectId, ref);
      return { collection: 'elements', id: ref };
    }
    return { collection: null, id: null };
  }

  // A version of an element, a class (`{ classId }`), a schematic
  // (`{ schematicId, element }`) or the project.
  async function saveVersion(uid, projectId, ref, name) {
    await project(uid, projectId);
    const thing = await versionThing(projectId, ref);
    return versionStore.save(projectId, thing.collection, thing.id, { by: 'mcp', name });
  }

  function versionRow(id, data) {
    return {
      id,
      name: data.name || null,
      label: revert.labelOf(data),
      by: data.by === 'mcp' ? 'Claude (kept before a change over the connector)' : 'the page',
      at: iso(data.at),
    };
  }

  // A thing's versions, the newest first (M-401): without their copies.
  async function listVersions(uid, projectId, ref) {
    await project(uid, projectId);
    const thing = await versionThing(projectId, ref);
    const of = versions.ofPath(projectId, thing.collection, thing.id);
    const snap = await projectRef(projectId)
      .collection('versions')
      .where('of', '==', of)
      .select('name', 'by', 'at')
      .get();
    const rows = snap.docs
      .map((doc) => ({
        ms: doc.get('at') ? doc.get('at').toMillis() : 0,
        row: versionRow(doc.id, doc.data()),
      }))
      .sort((a, b) => b.ms - a.ms)
      .map((x) => x.row);
    return {
      thing: { kind: revert.thingOf(of).kind, id: thing.id },
      versions: rows,
      kept: versions.KEEP,
    };
  }

  async function versionDoc(projectId, versionId) {
    if (typeof versionId !== 'string' || !ID.test(versionId)) {
      throw new MuseError('not-found', 'Version not found.');
    }
    const snap = await projectRef(projectId).collection('versions').doc(versionId).get();
    if (!snap.exists) throw new MuseError('not-found', 'Version not found.');
    const data = { id: snap.id, ...snap.data() };
    const thing = revert.thingOf(data.of);
    if (!thing) throw new MuseError('not-found', 'Version not found.');
    return { version: data, thing };
  }

  // The thing a version is of, as stored now (with its id), or null.
  async function thingNow(of) {
    const snap = await db.doc(of).get();
    return snap.exists ? { ...snap.data(), id: snap.id } : null;
  }

  // What comparing and reverting need of the project (./revert.js).
  async function versionContext(p, now) {
    const [index, tree, manuscript] = await Promise.all([
      loadIndex(p.id),
      loadTree(p.id),
      // A chapter's manuscript, for its line in the contents (M-501).
      now && typeof now.manuscript === 'string' ? ms.manuscriptOf(p.id, now.manuscript) : null,
    ]);
    return {
      index,
      context: {
        manuscript,
        calendar: calendar.of(p),
        lanes: p.lanes,
        tree,
        defs: now && now.type ? p.fields[now.type] || [] : [],
        elementType: typeIn(index),
        elementName: nameIn(index),
        className: (id) =>
          tree.classes[id] ? classes.pathText(tree, id) || tree.classes[id].name : null,
        parentOf: parentIn(index),
      },
    };
  }

  // An unchanged run past this length is shown by its ends only.
  const CONTEXT = 200;
  function trimRuns(runs) {
    return runs.map((run, i) => {
      if (run.op !== 'same' || run.text.length <= CONTEXT * 2 + 20) return run;
      const first = i === 0;
      const last = i === runs.length - 1;
      const text = first
        ? `… ${run.text.slice(-CONTEXT)}`
        : last
          ? `${run.text.slice(0, CONTEXT)} …`
          : `${run.text.slice(0, CONTEXT)} … ${run.text.slice(-CONTEXT)}`;
      return { op: 'same', text };
    });
  }

  // One version, with what changed from now (VR3): a text's words added and
  // removed (`words`), any other part then and now. `full` adds the copy.
  async function getVersion(uid, projectId, versionId, { full } = {}) {
    const p = await project(uid, projectId);
    const { version, thing } = await versionDoc(projectId, versionId);
    const now = await thingNow(version.of);
    const out = {
      version: { ...versionRow(version.id, version), thing: { kind: thing.kind, id: thing.id } },
    };
    if (!now) {
      out.gone = 'The thing this version is of is no longer there.';
    } else {
      const { context } = await versionContext(p, now);
      out.changes = revert.compare(thing.kind, version.snapshot, now, context).map((item) =>
        item.words
          ? { key: item.key, label: item.label, words: trimRuns(item.words) }
          : item.photos
            ? {
                key: item.key,
                label: item.label,
                then: item.photos.before,
                now: item.photos.after,
              }
            : { key: item.key, label: item.label, then: item.before, now: item.after }
      );
      if (!out.changes.length) out.unchanged = 'Nothing has changed since this version.';
    }
    if (full) out.snapshot = version.snapshot;
    return out;
  }

  // Reverts a thing to one of its versions (VR4): the present kept first (by
  // mcp), then the whole document as kept, what was deleted since left out.
  async function revertVersion(uid, projectId, versionId) {
    const p = await project(uid, projectId);
    const { version, thing } = await versionDoc(projectId, versionId);
    const now = await thingNow(version.of);
    if (!now) throw new MuseError('not-found', 'The thing this version is of is no longer there.');
    const { index, context } = await versionContext(p, now);
    const snapshot = version.snapshot || {};
    const ids = []
      .concat(Array.isArray(snapshot.images) ? snapshot.images : [])
      .concat(snapshot.cover ? [snapshot.cover] : [])
      .concat(snapshot.image ? [snapshot.image] : []);
    const there = new Set();
    await Promise.all(
      ids.map(async (id) => {
        if (await images.get(id)) there.add(id);
      })
    );
    const existing = await projectRef(projectId)
      .collection('versions')
      .where('of', '==', version.of)
      .select('at')
      .get();
    const plan = revert.planRevert({
      projectId,
      version,
      current: now,
      keepId: projectRef(projectId).collection('versions').doc().id,
      existing: existing.docs.map((doc) => ({ id: doc.id, at: doc.get('at') })),
      by: 'mcp',
      context: { ...context, photoExists: (id) => there.has(id) },
    });
    if (plan.error) throw invalid(plan.error);
    await commit(plan.writes);
    const left = plan.left.slice();
    if (plan.followUp) {
      const after = await project(uid, projectId);
      if (plan.followUp.removedLanes.length) {
        const cleared = await leaveLanes(after, index, plan.followUp.removedLanes);
        if (cleared) {
          left.push(
            `${cleared === 1 ? 'An event' : `${cleared} events and epochs`} in a lane it didn’t have then ${cleared === 1 ? 'is' : 'are'} now in none.`
          );
        }
      }
      for (const type of plan.followUp.fieldTypes) await refreshTimelines(after, type);
    }
    return {
      reverted: { ...versionRow(version.id, version), thing: { kind: thing.kind, id: thing.id } },
      kept: { id: plan.kept, name: revert.keepName(revert.labelOf(version)) },
      ...(left.length ? { left } : {}),
      ...(plan.dropped.length ? { dropped: plan.dropped.length } : {}),
    };
  }

  return {
    listProjects,
    getProject,
    createProject,
    updateProject,
    setFields,
    setLanes,
    timelineView,
    getCalendar,
    setCalendar,
    listElements,
    findElements,
    getElement,
    createElement,
    updateElement,
    retireElement,
    addPhotos,
    removePhoto,
    setPrimary,
    classify,
    listClassifications,
    createClassification,
    updateClassification,
    deleteClassification,
    getClass,
    createClass,
    updateClass,
    deleteClass,
    listSchematics,
    getSchematic,
    schematicForView,
    addSchematic,
    updateSchematic,
    removeSchematic,
    setPoint,
    removePoint,
    listRelationships,
    setRelationship,
    removeRelationship,
    outline,
    search,
    lookup,
    saveVersion,
    listVersions,
    getVersion,
    revertVersion,
    listManuscripts: ms.listManuscripts,
    getManuscript: ms.getManuscript,
    createManuscript: ms.createManuscript,
    updateManuscript: ms.updateManuscript,
    deleteManuscript: ms.deleteManuscript,
    addChapter: ms.addChapter,
    updateChapter: ms.updateChapter,
    retireChapter: ms.retireChapter,
    readChapter: ms.readChapter,
    writeChapter: ms.writeChapter,
    editChapter: ms.editChapter,
    wordCounts: ms.wordCounts,
    listBookmarks: ms.listBookmarks,
    setBookmark: ms.setBookmark,
    removeBookmark: ms.removeBookmark,
  };
}

// The studio's record of an image as the store needs it, from studio_images.
function studioImages(db) {
  return {
    get: async (id) => {
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(id)) return null;
      const snap = await db.collection('studio_images').doc(id).get();
      if (!snap.exists) return null;
      const data = snap.data();
      return { id, title: data.title || '', kind: data.kind || null, link: data.link || null };
    },
  };
}

module.exports = { createMuseStore, studioImages, MuseError };
