'use strict';

/**
 * Chapters in the Markdown export (planning/the-muse.md §3 MU3, MU5, "M-500
 * details"; M-504 / #1007), as pure functions: each manuscript's folder, its
 * README (the sneak peek and the contents with acts and words), a page per
 * live chapter named `NN <title>.md` and numbered across the manuscript, in a
 * folder per act when it has acts, its front matter (the notes as `notes`),
 * its links and images rewritten as the other pages' are, and the project's
 * README listing the manuscripts. No emulator: ./muse-export.test.js zips a
 * real project.
 *
 * Run: cd tests && npx jest muse-export-book --verbose
 */

const yaml = require('js-yaml');
const pages = require('../functions/muse/export');
const M = require('../functions/muse/manuscripts');
const classes = require('../functions/muse/classes');
const calendar = require('../functions/muse/calendar');

function split(page) {
  const m = /^---\n([\s\S]*?)\n---\n\n?([\s\S]*)$/.exec(page);
  if (!m) throw new Error(`No front matter in:\n${page}`);
  return { front: yaml.load(m[1]), body: m[2] };
}

const line = (act, place, title, status, words) => ({ act, place, title, status, words });

// A novel in two acts, with one chapter in neither, and a second manuscript
// of the same name without acts.
function books() {
  const road = M.read('ms_road', {
    title: 'The Long Road',
    peek: 'A road, and [Mara](muse:el/el_mara) on it.',
    order: 0,
    acts: [
      { id: 'a1', title: 'Leaving' },
      { id: 'a2', title: 'Arriving' },
    ],
    contents: {
      ch_loose: line(null, 0, 'Before', 'idea', 0),
      ch_gate: line('a1', 0, 'The Gate', 'draft', 5),
      ch_river: line('a1', 1, 'The River: a/b?', 'revised', 1),
      ch_town: line('a2', 0, 'The Town', 'done', 12),
    },
  });
  const twin = M.read('ms_twin', {
    title: 'The Long Road',
    peek: '',
    order: 1,
    acts: [],
    contents: { ch_one: line(null, 0, 'One', 'draft', 3) },
  });
  return [road, twin];
}

function context(extra = {}) {
  const tree = classes.readTree([], []);
  const list = books();
  const paths = pages.planPaths({
    elements: [
      { id: 'el_mara', type: 'character', name: 'Mara', retired: false },
      { id: 'el_tom', type: 'character', name: 'Old Tom', retired: true },
    ],
    tree,
    schematics: [],
    images: [{ id: 'img_gate', title: 'The gate', ext: 'png' }],
    manuscripts: list,
  });
  return {
    project: { id: 'p1', title: 'Brass & Bells', lanes: [], summary: '', short: '', cover: null },
    cal: calendar.of({}),
    entries: {
      el_mara: { type: 'character', name: 'Mara', aliases: [], classes: [], timeline: [] },
    },
    named: new Map([
      ['el_mara', { name: 'Mara', type: 'character', retired: false }],
      ['el_tom', { name: 'Old Tom', type: 'character', retired: true }],
    ]),
    tree,
    paths,
    images: new Map([['img_gate', { title: 'The gate' }]]),
    manuscripts: list,
    relsOf: () => [],
    schematicsOf: () => [],
    ...extra,
  };
}

const chapter = (id, extra = {}) =>
  M.readChapter(id, {
    manuscript: 'ms_road',
    title: 'The Gate',
    status: 'draft',
    text: 'It was cold at the gate.',
    notes: '',
    words: 5,
    mentions: [],
    images: [],
    retired: false,
    ...extra,
  });

describe('where each page goes', () => {
  test('a folder per manuscript, a folder per act, chapters numbered across the manuscript', () => {
    const { paths } = context();
    expect(paths.ms.get('ms_road')).toEqual({
      folder: 'Manuscripts/The Long Road',
      readme: 'Manuscripts/The Long Road/README.md',
    });
    // A manuscript of the same name is a folder of its own.
    expect(paths.ms.get('ms_twin').folder).toBe('Manuscripts/The Long Road 2');
    // The chapter in no act sits in the manuscript's folder and is number 1;
    // the acts follow, the numbers running on; names a file system refuses are
    // cleaned.
    expect(paths.ch.get('ch_loose')).toBe('Manuscripts/The Long Road/01 Before.md');
    expect(paths.ch.get('ch_gate')).toBe(
      'Manuscripts/The Long Road/Act 1 - Leaving/02 The Gate.md'
    );
    expect(paths.ch.get('ch_river')).toBe(
      'Manuscripts/The Long Road/Act 1 - Leaving/03 The River a b.md'
    );
    expect(paths.ch.get('ch_town')).toBe(
      'Manuscripts/The Long Road/Act 2 - Arriving/04 The Town.md'
    );
    // Without acts, the chapters are in the manuscript's own folder.
    expect(paths.ch.get('ch_one')).toBe('Manuscripts/The Long Road 2/01 One.md');
  });

  test('numbers are as wide as the longest, and a retired chapter has no page', () => {
    const contents = {};
    for (let i = 0; i < 120; i += 1) contents[`c${i}`] = line(null, i, `Chapter ${i}`, 'draft', 1);
    const big = M.read('ms_big', { title: 'Big', acts: [], contents });
    const { ch } = pages.planPaths({ manuscripts: [big] });
    expect(ch.get('c0')).toBe('Manuscripts/Big/001 Chapter 0.md');
    expect(ch.get('c119')).toBe('Manuscripts/Big/120 Chapter 119.md');
    expect(ch.has('ch_retired')).toBe(false);
  });

  test('a project without manuscripts plans none', () => {
    const { ms, ch } = pages.planPaths({});
    expect(ms.size + ch.size).toBe(0);
  });
});

describe('a chapter’s page', () => {
  test('front matter, then only the text; the notes in the front matter', () => {
    const ctx = context();
    const out = pages.chapterPage(
      ctx.manuscripts[0],
      chapter('ch_gate', { notes: 'Check the *lamp*:\nit is "lit".' }),
      ctx
    );
    const { front, body } = split(out);
    expect(front).toEqual({
      title: 'The Gate',
      manuscript: 'The Long Road',
      act: 'Leaving',
      chapter: 2,
      status: 'draft',
      words: 5,
      notes: 'Check the *lamp*:\nit is "lit".',
    });
    expect(body).toBe('It was cold at the gate.\n');
  });

  test('a chapter in no act, and no notes, leaves those out', () => {
    const ctx = context();
    const { front } = split(
      pages.chapterPage(ctx.manuscripts[0], chapter('ch_loose', { title: 'Before' }), ctx)
    );
    expect(front.act).toBeUndefined();
    expect(front.notes).toBeUndefined();
    expect(front.chapter).toBe(1);
  });

  test('links are relative to the page, a retired element’s to its page, a gone one’s its words', () => {
    const ctx = context();
    const text = [
      '[Mara](muse:el/el_mara) walked.',
      '[Tom](muse:el/el_tom) waited.',
      '[Nobody](muse:el/el_gone) did.',
    ].join('\n\n');
    const { body } = split(
      pages.chapterPage(ctx.manuscripts[0], chapter('ch_gate', { text }), ctx)
    );
    expect(body).toContain('[Mara](../../../Characters/Mara.md) walked.');
    expect(body).toContain('[Tom](../../../Retired/Old%20Tom.md) waited.');
    expect(body).toContain('Nobody did.');
    expect(body).not.toContain('muse:');
  });

  test('images go to images/, and one the studio lost keeps its caption', () => {
    const ctx = context();
    const text =
      '![The gate](muse:im/img_gate)\n\n![Lost](muse:im/img_lost)\n\n![](muse:im/img_lost)';
    const { body } = split(
      pages.chapterPage(ctx.manuscripts[0], chapter('ch_gate', { text }), ctx)
    );
    expect(body).toContain('![The gate](../../../images/The%20gate.png)');
    expect(body).toContain('Lost');
    expect(body).not.toContain('muse:im');
  });
});

describe('a manuscript’s README and the project’s', () => {
  test('the sneak peek and the contents, by act, with words', () => {
    const ctx = context();
    const { front, body } = split(pages.manuscriptPage(ctx.manuscripts[0], ctx));
    expect(front).toEqual({
      title: 'The Long Road',
      project: 'Brass & Bells',
      chapters: 4,
      words: 18,
    });
    expect(body).toContain('A road, and [Mara](../../Characters/Mara.md) on it.');
    expect(body).toContain('## Contents');
    expect(body).toContain('- [1. Before](01%20Before.md) · Idea · 0 words');
    expect(body).toContain('### Act 1 · Leaving · 6 words');
    expect(body).toContain(
      '- [2. The Gate](Act%201%20-%20Leaving/02%20The%20Gate.md) · Draft · 5 words'
    );
    expect(body).toContain(
      '- [3. The River: a/b?](Act%201%20-%20Leaving/03%20The%20River%20a%20b.md) · Revised · 1 word\n'
    );
    expect(body).toContain('### Act 2 · Arriving · 12 words');
  });

  test('a manuscript without chapters says so', () => {
    const empty = M.read('ms_empty', { title: 'Empty', acts: [], contents: {} });
    const ctx = context({ manuscripts: [empty] });
    ctx.paths = pages.planPaths({ manuscripts: [empty] });
    expect(split(pages.manuscriptPage(empty, ctx)).body).toContain('*No chapters yet.*');
  });

  test('the project’s README lists the manuscripts, and has no group without any', () => {
    const ctx = context();
    const readme = pages.readmePage(ctx, { exportedAt: '2026-12-09' });
    expect(readme).toContain('### Manuscripts');
    expect(readme).toContain(
      '- [The Long Road](Manuscripts/The%20Long%20Road/README.md) · 4 chapters · 18 words'
    );
    expect(readme).toContain(
      '- [The Long Road](Manuscripts/The%20Long%20Road%202/README.md) · 1 chapter · 3 words'
    );
    const none = pages.readmePage(context({ manuscripts: [] }), { exportedAt: '2026-12-09' });
    expect(none).not.toContain('### Manuscripts');
  });
});
