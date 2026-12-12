'use strict';

const manuscripts = require('./manuscripts');
const links = require('./links');
const days = require('./days');
const bookmarks = require('./bookmarks');

/**
 * Manuscripts, acts and chapters as the server reads and writes them
 * (planning/the-muse.md §3 MS1–MS5, "M-500 details": MN1–MN4, MC3; M-501 /
 * #1004), for the Muse connector. The writes are the page's own plans
 * (./manuscripts.js, the same file as public/apps/muse/js/manuscripts.js), done
 * through the Admin SDK in one batch each, so a chapter and its line in its
 * manuscript's contents are always written together. Every change to a
 * manuscript or a chapter keeps a version of it first, in the same batch (by
 * `mcp`; VR5, MS5). Making something new keeps none.
 *
 * A write that changes the manuscripts' words also writes the day's words in
 * the same batch (M-503 / #1006, ./days.js), on the project's day in its time
 * zone: Claude's words count on the writer's day. Bookmarks (./bookmarks.js)
 * are listed and set here too.
 *
 * Made by ./store.js, which hands it what it shares: reading a caller's
 * project, committing a plan, keeping versions.
 */

const CHAPTERS_READ = 2000; // the most of one manuscript's chapters read at once

function createManuscriptStore({
  projectRef,
  project,
  commit,
  versionStore,
  MuseError,
  iso,
  checkLinks,
}) {
  const invalid = (message) => new MuseError('invalid-argument', message);
  const collection = (projectId, name) => projectRef(projectId).collection(name);

  // ── Reading ─────────────────────────────────────

  async function allManuscripts(projectId) {
    const snap = await collection(projectId, 'manuscripts').get();
    return manuscripts.inOrder(snap.docs.map((doc) => manuscripts.read(doc.id, doc.data())));
  }

  // A manuscript named by its id, or a title only one has.
  async function manuscriptIn(projectId, ref) {
    const text = String(ref === undefined || ref === null ? '' : ref).trim();
    if (!text) throw invalid('Name a manuscript: its id (list_manuscripts) or its title.');
    if (manuscripts.ID.test(text)) {
      const snap = await collection(projectId, 'manuscripts').doc(text).get();
      if (snap.exists) return manuscripts.read(snap.id, snap.data());
    }
    const folded = links.fold(text.replace(/\s+/g, ' '));
    const named = (await allManuscripts(projectId)).filter((m) => links.fold(m.title) === folded);
    if (named.length === 1) return named[0];
    if (named.length > 1) {
      throw invalid(`"${text}" names ${named.length} manuscripts: give its id.`);
    }
    throw new MuseError('not-found', 'Manuscript not found.');
  }

  async function chapterDoc(projectId, id) {
    if (typeof id !== 'string' || !manuscripts.ID.test(id)) return null;
    const snap = await collection(projectId, 'chapters').doc(id).get();
    return snap.exists ? manuscripts.readChapter(snap.id, snap.data()) : null;
  }

  async function retiredOf(projectId, manuscriptId) {
    const snap = await collection(projectId, 'chapters')
      .where('manuscript', '==', manuscriptId)
      .where('retired', '==', true)
      .select('title', 'words', 'updatedAt')
      .limit(CHAPTERS_READ)
      .get();
    return snap.docs.map((doc) => ({
      id: doc.id,
      title: doc.get('title') || '',
      words: doc.get('words') || 0,
      updatedAt: iso(doc.get('updatedAt')),
    }));
  }

  // A chapter of `manuscript` named by its id, its number or a title only one
  // live chapter has; a retired one by its id, or by a title when `retired`.
  async function chapterIn(projectId, manuscript, ref, { retired } = {}) {
    const text = String(ref === undefined || ref === null ? '' : ref).trim();
    if (!text) throw invalid('Name a chapter: its id, its number or its title.');
    const direct = await chapterDoc(projectId, text);
    if (direct && direct.manuscript === manuscript.id) return direct;
    const found = manuscripts.findChapter(manuscript, text);
    if (!found.error) {
      const chapter = await chapterDoc(projectId, found.value.id);
      if (chapter) return chapter;
    }
    if (retired) {
      const folded = links.fold(text);
      const named = (await retiredOf(projectId, manuscript.id)).filter(
        (c) => links.fold(c.title) === folded
      );
      if (named.length === 1) return chapterDoc(projectId, named[0].id);
    }
    throw new MuseError('not-found', found.error || 'Chapter not found.');
  }

  function chapterRow(manuscript, row) {
    return {
      number: row.number,
      id: row.id,
      title: row.title,
      status: row.status,
      words: row.words,
    };
  }

  function manuscriptRow(m) {
    const out = manuscripts.outline(m);
    return {
      id: m.id,
      title: m.title,
      peek: m.peek,
      order: m.order + 1,
      acts: m.acts.length,
      chapters: out.count,
      words: out.words,
      updatedAt: iso(m.updatedAt),
    };
  }

  // A manuscript in full: its contents by act, each chapter with its number,
  // status and words, and its retired chapters.
  async function manuscriptDetail(projectId, m) {
    const out = manuscripts.outline(m);
    return {
      ...manuscriptRow(m),
      contents: out.groups.map((g) => ({
        act: g.act ? { id: g.act.id, number: g.act.number, title: g.act.title } : null,
        words: g.words,
        chapters: g.chapters.map((row) => chapterRow(m, row)),
      })),
      retired: await retiredOf(projectId, m.id),
    };
  }

  // Where a chapter is, as a reader finds it.
  function chapterHead(m, chapter) {
    const at = manuscripts.neighbours(m, chapter.id);
    return {
      id: chapter.id,
      manuscript: { id: m.id, title: m.title },
      ...(at ? { number: at.number } : {}),
      ...(at && at.act ? { act: { id: at.act.id, title: at.act.title } } : {}),
      title: chapter.title,
      status: chapter.status,
      words: chapter.words,
      ...(chapter.retired ? { retired: true } : {}),
      updatedAt: iso(chapter.updatedAt),
    };
  }

  async function listManuscripts(uid, projectId) {
    await project(uid, projectId);
    return (await allManuscripts(projectId)).map(manuscriptRow);
  }

  async function getManuscript(uid, projectId, ref) {
    await project(uid, projectId);
    return manuscriptDetail(projectId, await manuscriptIn(projectId, ref));
  }

  // A chapter's text by lines (MC3), numbered, with its notes.
  async function readChapter(uid, projectId, manuscriptRef, chapterRef, { from, to } = {}) {
    await project(uid, projectId);
    const m = await manuscriptIn(projectId, manuscriptRef);
    const chapter = await chapterIn(projectId, m, chapterRef, { retired: true });
    const lines = manuscripts.readLines(chapter.text, from, to);
    if (lines.error) throw invalid(lines.error);
    return {
      chapter: chapterHead(m, chapter),
      from: lines.from,
      to: lines.to,
      total: lines.total,
      ...(lines.to < lines.total ? { more: `Lines ${lines.to + 1}–${lines.total} follow.` } : {}),
      lines: lines.lines,
      notes: chapter.notes,
    };
  }

  // ── Writing ─────────────────────────────────────

  // Keeps a version of a manuscript or a chapter, then does `writes`, in one batch.
  async function withVersion(projectId, collectionName, id, writes, proj) {
    const version = await versionStore.prepare(projectId, collectionName, id, { by: 'mcp' });
    const day = await dayWrites(projectId, proj, writes);
    await commit((version ? version.writes : []).concat(writes, day));
    return version ? { id: version.id, dropped: version.dropped } : null;
  }

  // The manuscripts' words, all of them.
  function totalWords(all) {
    return all.reduce(
      (sum, m) =>
        sum +
        Object.keys(m.contents || {}).reduce(
          (n, key) => n + ((m.contents[key] && m.contents[key].words) || 0),
          0
        ),
      0
    );
  }

  // The day's write for `writes`, if they change the manuscripts' words: the
  // project's day, in its time zone, with the words before and after.
  async function dayWrites(projectId, proj, writes, all) {
    if (!writes.some((w) => /\/manuscripts\/[^/]+$/.test(w.path))) return [];
    const before = all || (await allManuscripts(projectId));
    const delta = days.wordsChange(before, writes);
    if (!delta) return [];
    const key = days.dayKey(Date.now(), proj && proj.timeZone);
    const snap = await collection(projectId, 'days').doc(key).get();
    const existing = snap.exists ? days.read(key, snap.data()) : null;
    const from = totalWords(before);
    return days.planDay(projectId, key, existing, from, Math.max(0, from + delta));
  }

  function planned(plan) {
    if (plan.error) throw invalid(plan.error);
    return plan.value;
  }

  async function createManuscript(uid, projectId, input = {}) {
    await project(uid, projectId);
    await checkLinks(projectId, [input.peek]);
    const siblings = await allManuscripts(projectId);
    const id = collection(projectId, 'manuscripts').doc().id;
    const writes = planned(
      manuscripts.planCreate(projectId, id, { title: input.title, peek: input.peek }, siblings)
    );
    if (Array.isArray(input.acts) && input.acts.length) {
      const blank = manuscripts.read(id, { title: input.title, acts: [], contents: {} });
      const acts = manuscripts.checkActs(
        blank,
        input.acts.map((title) => ({ title }))
      );
      if (acts.error) throw invalid(acts.error);
      writes[0].data.acts = acts.value;
    }
    await commit(writes);
    return { manuscript: await manuscriptDetail(projectId, await manuscriptIn(projectId, id)) };
  }

  // Acts as given over the connector: [{ id?, title }] or titles, an act
  // named by its id, or new.
  function actsInput(m, list) {
    return list.map((item) => {
      if (typeof item === 'string') {
        const found = manuscripts.findAct(m, item);
        return found.error ? { title: item } : { id: found.value.id, title: found.value.title };
      }
      return { ...(item.id ? { id: item.id } : {}), title: item.title };
    });
  }

  async function updateManuscript(uid, projectId, ref, input = {}) {
    // (its changes never touch the words, so it writes no day)
    const keys = ['title', 'peek', 'acts', 'position'];
    if (!keys.some((key) => input[key] !== undefined)) {
      throw invalid(`Say what to change: ${keys.join(', ')}.`);
    }
    await project(uid, projectId);
    const m = await manuscriptIn(projectId, ref);
    const writes = [];
    const changes = {};
    if (input.title !== undefined) changes.title = input.title;
    if (input.peek !== undefined) {
      await checkLinks(projectId, [input.peek], [m.peek]);
      changes.peek = input.peek;
    }
    if (Object.keys(changes).length) {
      writes.push(...planned(manuscripts.planUpdate(projectId, m, changes)));
    }
    if (input.acts !== undefined) {
      writes.push(...planned(manuscripts.planSetActs(projectId, m, actsInput(m, input.acts))));
    }
    if (input.position !== undefined) {
      const siblings = await allManuscripts(projectId);
      writes.push(...planned(manuscripts.planPlace(projectId, siblings, m.id, input.position)));
    }
    const version = await withVersion(projectId, 'manuscripts', m.id, writes);
    return {
      manuscript: await manuscriptDetail(projectId, await manuscriptIn(projectId, m.id)),
      ...(version ? { version } : {}),
    };
  }

  async function deleteManuscript(uid, projectId, ref) {
    await project(uid, projectId);
    const m = await manuscriptIn(projectId, ref);
    const held = await collection(projectId, 'chapters')
      .where('manuscript', '==', m.id)
      .limit(1)
      .get();
    await commit(planned(manuscripts.planDelete(projectId, m, held.size)));
    return { deleted: m.id, title: m.title };
  }

  // The act a chapter tool names: its id, number or title; null or '' for none.
  function actRef(m, value) {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    const found = manuscripts.findAct(m, value);
    if (found.error) throw invalid(found.error);
    return found.value.id;
  }

  async function addChapter(uid, projectId, manuscriptRef, input = {}) {
    const proj = await project(uid, projectId);
    const m = await manuscriptIn(projectId, manuscriptRef);
    const id = collection(projectId, 'chapters').doc().id;
    const act = actRef(m, input.act);
    await checkLinks(projectId, [input.text, input.notes]);
    const writes = planned(
      manuscripts.planCreateChapter(projectId, m, id, {
        title: input.title,
        status: input.status,
        text: input.text,
        notes: input.notes,
        act: act === undefined ? (m.acts.length ? m.acts[m.acts.length - 1].id : null) : act,
      })
    );
    await commit(writes.concat(await dayWrites(projectId, proj, writes)));
    if (input.position !== undefined) {
      const after = await manuscriptIn(projectId, m.id);
      await commit(
        planned(manuscripts.planMoveChapter(projectId, after, id, { position: input.position }))
      );
    }
    const now = await manuscriptIn(projectId, m.id);
    return { chapter: chapterHead(now, await chapterDoc(projectId, id)) };
  }

  // A change to a chapter, as `plan(m, chapter)` makes it, with a version of
  // the chapter first in the same batch.
  async function changeChapter(uid, projectId, manuscriptRef, chapterRef, plan, options = {}) {
    const proj = await project(uid, projectId);
    const m = await manuscriptIn(projectId, manuscriptRef);
    const chapter = await chapterIn(projectId, m, chapterRef, options);
    const made = await plan(m, chapter);
    const writes = planned(made);
    const version = await withVersion(projectId, 'chapters', chapter.id, writes, proj);
    const now = await manuscriptIn(projectId, m.id);
    return {
      chapter: chapterHead(now, await chapterDoc(projectId, chapter.id)),
      ...(version ? { version } : {}),
      ...(made.lines ? { lines: made.lines } : {}),
    };
  }

  async function updateChapter(uid, projectId, manuscriptRef, chapterRef, input = {}) {
    const keys = ['title', 'status', 'notes', 'act', 'position'];
    if (!keys.some((key) => input[key] !== undefined)) {
      throw invalid(`Say what to change: ${keys.join(', ')}. Its text is write_chapter's.`);
    }
    return changeChapter(uid, projectId, manuscriptRef, chapterRef, async (m, chapter) => {
      const writes = [];
      const changes = {};
      ['title', 'status', 'notes'].forEach((key) => {
        if (input[key] !== undefined) changes[key] = input[key];
      });
      if (changes.notes !== undefined)
        await checkLinks(projectId, [changes.notes], [chapter.notes]);
      if (Object.keys(changes).length) {
        const plan = manuscripts.planUpdateChapter(projectId, m, chapter, changes);
        if (plan.error) return plan;
        writes.push(...plan.value);
      }
      if (input.act !== undefined || input.position !== undefined) {
        if (chapter.retired) return { error: 'A retired chapter isn’t in the contents to move.' };
        const to = {};
        if (input.act !== undefined) to.act = actRef(m, input.act);
        if (input.position !== undefined) to.position = input.position;
        const plan = manuscripts.planMoveChapter(projectId, m, chapter.id, to);
        if (plan.error) return plan;
        writes.push(...plan.value);
      }
      return { value: writes };
    });
  }

  async function retireChapter(uid, projectId, manuscriptRef, chapterRef, { restore } = {}) {
    return changeChapter(
      uid,
      projectId,
      manuscriptRef,
      chapterRef,
      async (m, chapter) =>
        restore
          ? manuscripts.planRestoreChapter(projectId, m, chapter)
          : manuscripts.planRetireChapter(projectId, m, chapter),
      { retired: !!restore }
    );
  }

  // The whole text, replaced (MS5).
  async function writeChapter(uid, projectId, manuscriptRef, chapterRef, text) {
    if (typeof text !== 'string') throw invalid('Give the chapter’s whole text.');
    return changeChapter(uid, projectId, manuscriptRef, chapterRef, async (m, chapter) => {
      await checkLinks(projectId, [text], [chapter.text]);
      return manuscripts.planUpdateChapter(projectId, m, chapter, { text });
    });
  }

  // An edit by lines or by an exact passage (MC3), refused when the chapter
  // isn't what the edit expects.
  async function editChapter(uid, projectId, manuscriptRef, chapterRef, edit) {
    return changeChapter(uid, projectId, manuscriptRef, chapterRef, async (m, chapter) => {
      const done = manuscripts.planEdit(chapter.text, edit);
      if (done.error) return done;
      await checkLinks(projectId, [done.value], [chapter.text]);
      const plan = manuscripts.planUpdateChapter(projectId, m, chapter, { text: done.value });
      if (plan.error) return plan;
      const shown = manuscripts.readLines(
        done.value,
        Math.max(1, done.lines.from - 1),
        Math.max(done.lines.from, done.lines.to + 1)
      );
      return {
        value: plan.value,
        lines: {
          from: done.lines.from,
          to: done.lines.to,
          total: shown.error ? manuscripts.linesOf(done.value).length : shown.total,
          around: shown.error ? [] : shown.lines,
        },
      };
    });
  }

  // ── Words and bookmarks (M-503) ─────────────────

  // How many words, in all and by manuscript, and the days: today's words
  // (the words now less the day's start, never below 0), and the last `span`
  // days oldest first. A manuscript may be named to narrow the manuscripts.
  async function wordCounts(uid, projectId, { manuscript, span } = {}) {
    const proj = await project(uid, projectId);
    const all = await allManuscripts(projectId);
    const shown = manuscript === undefined ? all : [await manuscriptIn(projectId, manuscript)];
    const today = days.dayKey(Date.now(), proj.timeZone);
    const count = Math.max(1, Math.min(366, Number.isInteger(span) ? span : days.LIMITS.bars));
    const snap = await collection(projectId, 'days').get();
    const stored = snap.docs.map((doc) => days.read(doc.id, doc.data()));
    const todays = stored.find((d) => d.key === today);
    return {
      words: totalWords(all),
      manuscripts: shown.map((m) => {
        const row = manuscriptRow(m);
        return {
          id: row.id,
          title: row.title,
          acts: row.acts,
          chapters: row.chapters,
          words: row.words,
        };
      }),
      timeZone: days.zoneOk(proj.timeZone) ? proj.timeZone : 'UTC',
      today: {
        date: today,
        words: days.wordsOf(todays),
        start: todays ? todays.start : totalWords(all),
      },
      days: days.recent(stored, today, count),
    };
  }

  // A project's bookmarks, as the page lists them: each in a live chapter,
  // at the line its words are on now.
  async function listBookmarks(uid, projectId, manuscriptRef) {
    await project(uid, projectId);
    const m = manuscriptRef === undefined ? null : await manuscriptIn(projectId, manuscriptRef);
    const snap = await collection(projectId, 'bookmarks').get();
    const marks = snap.docs
      .map((doc) => bookmarks.read(doc.id, doc.data()))
      .filter((b) => !m || b.manuscript === m.id);
    const all = await allManuscripts(projectId);
    const byId = Object.fromEntries(all.map((x) => [x.id, x]));
    const chapters = {};
    await Promise.all(
      [...new Set(marks.map((b) => b.chapter))].map(async (id) => {
        chapters[id] = await chapterDoc(projectId, id);
      })
    );
    const out = [];
    marks.forEach((b) => {
      const chapter = chapters[b.chapter];
      const owner = byId[b.manuscript];
      if (!chapter || chapter.retired || !owner) return;
      const at = manuscripts.neighbours(owner, chapter.id);
      const where = bookmarks.locate(chapter.text, b);
      out.push({
        id: b.id,
        name: b.name,
        manuscript: { id: owner.id, title: owner.title },
        chapter: { id: chapter.id, title: chapter.title, ...(at ? { number: at.number } : {}) },
        line: where.line,
        text: b.text,
        ...(where.moved ? { moved: true } : {}),
        ...(where.found ? {} : { lost: true }),
      });
    });
    return out.sort(
      (a, b) =>
        a.manuscript.title.localeCompare(b.manuscript.title) ||
        (a.chapter.number || 0) - (b.chapter.number || 0) ||
        a.line - b.line
    );
  }

  // A new bookmark at a chapter's line, or `id`'s moved there (and renamed,
  // when a name is given).
  async function setBookmark(uid, projectId, manuscriptRef, chapterRef, input = {}) {
    await project(uid, projectId);
    const m = await manuscriptIn(projectId, manuscriptRef);
    const chapter = await chapterIn(projectId, m, chapterRef);
    const lines = manuscripts.linesOf(chapter.text);
    const line = input.line === undefined ? 1 : input.line;
    if (!Number.isInteger(line) || line < 1 || line > lines.length) {
      throw invalid(`The chapter has ${lines.length} lines: give one from 1 to ${lines.length}.`);
    }
    const snap = await collection(projectId, 'bookmarks').get();
    let id = input.id;
    let name = input.name;
    if (id !== undefined) {
      const was = snap.docs.find((doc) => doc.id === id);
      if (!was) throw new MuseError('not-found', 'Bookmark not found.');
      if (name === undefined) name = was.get('name');
    } else {
      id = collection(projectId, 'bookmarks').doc().id;
      if (name === undefined) name = `${chapter.title} · line ${line}`;
    }
    const writes = planned(
      bookmarks.planSet(
        projectId,
        id,
        m.id,
        chapter.id,
        line,
        lines[line - 1],
        name,
        snap.docs.some((doc) => doc.id === id) ? snap.size - 1 : snap.size
      )
    );
    await commit(writes);
    const made = (await listBookmarks(uid, projectId)).find((b) => b.id === id);
    return { bookmark: made };
  }

  async function removeBookmark(uid, projectId, id) {
    await project(uid, projectId);
    if (typeof id !== 'string' || !bookmarks.ID.test(id)) {
      throw new MuseError('not-found', 'Bookmark not found.');
    }
    const ref = collection(projectId, 'bookmarks').doc(id);
    const snap = await ref.get();
    if (!snap.exists) throw new MuseError('not-found', 'Bookmark not found.');
    await commit(planned(bookmarks.planRemove(projectId, id)));
    return { removed: id, name: snap.get('name') || '' };
  }

  // ── For the rest of the store ───────────────────

  // The live chapters whose text links to `id`, by manuscript and number.
  async function chaptersMentioning(projectId, id, limit) {
    const snap = await collection(projectId, 'chapters')
      .where('mentions', 'array-contains', id)
      .select('manuscript', 'title', 'retired')
      .limit(limit)
      .get();
    const live = snap.docs.filter((doc) => doc.get('retired') !== true);
    if (!live.length) return [];
    const all = await allManuscripts(projectId);
    const byId = Object.fromEntries(all.map((m) => [m.id, m]));
    return live
      .map((doc) => {
        const m = byId[doc.get('manuscript')];
        const at = m ? manuscripts.neighbours(m, doc.id) : null;
        return {
          id: doc.id,
          type: 'chapter',
          name: doc.get('title') || '',
          manuscript: m ? { id: m.id, title: m.title } : null,
          ...(at ? { number: at.number } : {}),
        };
      })
      .sort(
        (a, b) =>
          ((a.manuscript && a.manuscript.title) || '').localeCompare(
            (b.manuscript && b.manuscript.title) || ''
          ) || (a.number || 0) - (b.number || 0)
      );
  }

  // Every live chapter with its texts (for search), each with its manuscript.
  async function liveChapters(projectId, limit) {
    const [snap, all] = await Promise.all([
      collection(projectId, 'chapters').where('retired', '==', false).limit(limit).get(),
      allManuscripts(projectId),
    ]);
    const byId = Object.fromEntries(all.map((m) => [m.id, m]));
    return snap.docs.map((doc) => {
      const c = manuscripts.readChapter(doc.id, doc.data());
      const m = byId[c.manuscript];
      return { ...c, manuscriptTitle: m ? m.title : null };
    });
  }

  // A project's manuscripts at a glance, for the outline.
  async function manuscriptsSummary(projectId) {
    return (await allManuscripts(projectId)).map((m) => {
      const row = manuscriptRow(m);
      return { id: row.id, title: row.title, chapters: row.chapters, words: row.words };
    });
  }

  // The thing a version tool names, for ./store.js versionThing.
  async function versionThing(projectId, manuscriptRef, chapterRef) {
    const m = await manuscriptIn(projectId, manuscriptRef);
    if (chapterRef === undefined || chapterRef === null || chapterRef === '') {
      return { collection: 'manuscripts', id: m.id };
    }
    const chapter = await chapterIn(projectId, m, chapterRef, { retired: true });
    return { collection: 'chapters', id: chapter.id };
  }

  async function manuscriptOf(projectId, id) {
    const snap = await collection(projectId, 'manuscripts').doc(id).get();
    return snap.exists ? manuscripts.read(snap.id, snap.data()) : null;
  }

  return {
    listManuscripts,
    getManuscript,
    createManuscript,
    updateManuscript,
    deleteManuscript,
    addChapter,
    updateChapter,
    retireChapter,
    readChapter,
    writeChapter,
    editChapter,
    wordCounts,
    listBookmarks,
    setBookmark,
    removeBookmark,
    // For ./store.js:
    chaptersMentioning,
    liveChapters,
    manuscriptsSummary,
    versionThing,
    manuscriptOf,
  };
}

module.exports = { createManuscriptStore, CHAPTERS_READ };
