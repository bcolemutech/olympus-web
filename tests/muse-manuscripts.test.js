'use strict';

/**
 * Manuscripts, acts and chapters as plain data (planning/the-muse.md §3
 * MS1–MS5, "M-500 details": MN1–MN4, MC3, VR5; M-501 / #1004): the order a
 * manuscript reads in across acts and moves; an act's delete refused while
 * it holds chapters; word counts; edit_chapter's plans and what they refuse;
 * the paragraph-first compare of a long chapter, in time; and reverting a
 * chapter and a manuscript.
 *
 * Run: cd tests && npx jest muse-manuscripts.test --verbose
 */

const M = require('../functions/muse/manuscripts');
const words = require('../functions/muse/words');
const revert = require('../functions/muse/revert');

// A plan's writes applied to plain documents, as Firestore would.
function apply(docs, writes) {
  const out = JSON.parse(JSON.stringify(docs));
  const plain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const merge = (into, data) => {
    const o = { ...(into || {}) };
    Object.keys(data).forEach((k) => {
      if (data[k] && data[k].__muse === 'delete') delete o[k];
      else if (plain(data[k]) && data[k].__muse !== 'now' && plain(o[k]))
        o[k] = merge(o[k], data[k]);
      else o[k] = data[k];
    });
    return o;
  };
  writes.forEach(({ op, path, data }) => {
    if (op === 'delete') delete out[path];
    else if (op === 'set') out[path] = JSON.parse(JSON.stringify(data));
    else if (op === 'merge') out[path] = merge(out[path], data);
    else out[path] = { ...out[path], ...data };
  });
  return out;
}

const MS = 'muse_projects/p1/manuscripts/ms';
let seq = 0;
const random = () => 'k' + ++seq;

// A manuscript made through the plans, and its documents.
function build() {
  let docs = apply({}, M.planCreate('p1', 'ms', { title: 'Road' }, []).value);
  const m = () => M.read('ms', docs[MS]);
  docs = apply(docs, M.planSetActs('p1', m(), [{ title: 'One' }, { title: 'Two' }], random).value);
  const [one, two] = m().acts;
  const add = (id, title, act, text = '') => {
    docs = apply(docs, M.planCreateChapter('p1', m(), id, { title, act, text }).value);
  };
  add('c1', 'First', one.id, 'One two three.');
  add('c2', 'Second', one.id, 'Four five.');
  add('c3', 'Third', two.id, 'Six.');
  add('c0', 'Prologue', null, 'Before.');
  return {
    get docs() {
      return docs;
    },
    m,
    one,
    two,
    move: (id, to) => {
      docs = apply(docs, M.planMoveChapter('p1', m(), id, to).value);
    },
    write: (writes) => {
      docs = apply(docs, writes);
    },
  };
}

const order = (m) => M.outline(m).order;

describe('the order a manuscript reads in (MN2)', () => {
  test('chapters with no act first, then each act’s, numbered through', () => {
    const b = build();
    const out = M.outline(b.m());
    expect(out.order).toEqual(['c0', 'c1', 'c2', 'c3']);
    expect(out.groups.map((g) => g.act && g.act.title)).toEqual([null, 'One', 'Two']);
    expect(out.groups[2].chapters[0]).toMatchObject({ id: 'c3', number: 4 });
    expect(out).toMatchObject({ count: 4, words: 7 });
    const at = M.neighbours(b.m(), 'c3');
    expect(at.previous.id).toBe('c2');
    expect(at.next).toBeNull();
    expect(at.act.title).toBe('Two');
  });

  test('moves within an act, across acts and by position', () => {
    const b = build();
    b.move('c2', { direction: -1 });
    expect(order(b.m())).toEqual(['c0', 'c2', 'c1', 'c3']);
    b.move('c1', { act: b.two.id, position: 1 });
    expect(order(b.m())).toEqual(['c0', 'c2', 'c1', 'c3']);
    expect(b.m().contents.c1).toMatchObject({ act: b.two.id, place: 0 });
    expect(b.m().contents.c3).toMatchObject({ place: 1 });
    b.move('c0', { act: b.one.id });
    expect(order(b.m())).toEqual(['c2', 'c0', 'c1', 'c3']);
    // A move writes only the lines whose act or place change.
    const plan = M.planMoveChapter('p1', b.m(), 'c3', { direction: 1 });
    expect(plan.value).toEqual([]);
  });

  test('an act is not deleted while it holds chapters; renamed, it keeps them', () => {
    const b = build();
    const refused = M.checkActs(b.m(), [{ id: b.two.id, title: 'Two' }]);
    expect(refused.error).toMatch(/“One” holds 2 chapters/);
    b.move('c1', { act: b.two.id });
    b.move('c2', { act: null });
    const done = M.planSetActs('p1', b.m(), [{ id: b.two.id, title: 'The Second' }]);
    expect(done.error).toBeUndefined();
    b.write(done.value);
    expect(b.m().acts).toEqual([{ id: b.two.id, title: 'The Second' }]);
    expect(order(b.m())).toEqual(['c0', 'c2', 'c3', 'c1']);
  });

  test('retiring takes a line out of the order and the count; restoring puts it at the end', () => {
    const b = build();
    const c1 = () => M.readChapter('c1', b.docs['muse_projects/p1/chapters/c1']);
    b.write(M.planRetireChapter('p1', b.m(), c1()).value);
    expect(order(b.m())).toEqual(['c0', 'c2', 'c3']);
    expect(M.outline(b.m()).words).toBe(4);
    expect(M.planDelete('p1', b.m(), 4).error).toMatch(/no chapters/);
    b.write(M.planRestoreChapter('p1', b.m(), c1()).value);
    expect(order(b.m())).toEqual(['c0', 'c2', 'c3', 'c1']);
  });
});

describe('word counts', () => {
  test.each([
    ['Plain words here.', 3],
    ['**Bold** and _italic_ and `code`.', 5],
    ['# A heading\n\n- a list\n- of things', 6],
    ['[Mara](muse:el/el_mara) walked to [the town](https://example.com/x).', 5],
    ['An image ![a caption here](muse:im/img_1) not counted.', 4],
    ['See https://example.com/a/b and <https://x.y>.', 2],
    ['Don’t stop; it’s a well-known, rock-and-roll thing.', 7],
    ["l'homme, O'Brien — x-ray", 3],
    ['Ελληνικά λόγια και русские слова', 5],
    ['', 0],
  ])('%j is %i', (text, n) => {
    expect(words.count(text)).toBe(n);
  });

  test('a count as read', () => {
    expect(words.text(1)).toBe('1 word');
    expect(words.text(12345)).toBe('12,345 words');
  });
});

describe('edits by lines and by passage (MC3)', () => {
  const TEXT = 'One.\n\nTwo.\n\nThree.\n\nTwo.';

  test('a range, with what it holds now', () => {
    const done = M.planEdit(TEXT, { from: 3, to: 3, expected: 'Two.', text: 'Deux.\nZwei.' });
    expect(done.value).toBe('One.\n\nDeux.\nZwei.\n\nThree.\n\nTwo.');
    expect(done.lines).toEqual({ from: 3, to: 4 });
  });

  test('a stale range is refused', () => {
    expect(M.planEdit(TEXT, { from: 3, to: 3, expected: 'One.', text: 'x' }).error).toMatch(
      /changed/
    );
    expect(M.planEdit(TEXT, { from: 3, to: 3, text: 'x' }).error).toMatch(/expected/);
    expect(M.planEdit(TEXT, { from: 9, to: 9, expected: '', text: 'x' }).error).toBeTruthy();
  });

  test('a passage found once; not found, or found twice, refused', () => {
    expect(M.planEdit(TEXT, { find: 'Three.', replace: 'Drei.' }).value).toBe(
      'One.\n\nTwo.\n\nDrei.\n\nTwo.'
    );
    expect(M.planEdit(TEXT, { find: 'Four.', replace: 'x' }).error).toMatch(/isn’t in/);
    expect(M.planEdit(TEXT, { find: 'Two.', replace: 'x' }).error).toMatch(/2 times/);
  });

  test('lines put after a line', () => {
    expect(M.planEdit('a\nb', { after: 0, text: 'start' }).value).toBe('start\na\nb');
    expect(M.planEdit('a\nb', { after: 2, text: 'end' })).toMatchObject({
      value: 'a\nb\nend',
      lines: { from: 3, to: 3 },
    });
  });

  test('lines read by range, as far as the text goes', () => {
    expect(M.readLines(TEXT, 6, 99)).toMatchObject({ from: 6, to: 7, total: 7 });
    expect(M.readLines(TEXT, 8).error).toMatch(/7 lines/);
  });
});

describe('versions of chapters and manuscripts (VR5)', () => {
  test('a long chapter is compared by paragraph, then by words, in time', () => {
    const para = (i) =>
      Array.from({ length: 50 }, (_, w) => `word${(i * 7 + w) % 97}`).join(' ') + '.';
    const before = Array.from({ length: 200 }, (_, i) => para(i)).join('\n\n');
    const lines = before.split('\n\n');
    lines[50] = lines[50].replace('word', 'CHANGED');
    lines.splice(120, 1);
    lines.push('A new last paragraph.');
    const after = lines.join('\n\n');
    expect(words.count(before)).toBe(10000);
    const started = Date.now();
    const changes = revert.compare(
      'chapter',
      { title: 'T', status: 'draft', text: before, notes: '' },
      { title: 'T', status: 'draft', text: after, notes: '' },
      {}
    );
    expect(Date.now() - started).toBeLessThan(1500);
    const text = changes.find((c) => c.key === 'text');
    const added = text.words
      .filter((r) => r.op === 'add')
      .map((r) => r.text)
      .join(' ');
    const removed = text.words
      .filter((r) => r.op === 'del')
      .map((r) => r.text)
      .join(' ');
    expect(added).toMatch(/CHANGED/);
    expect(added).toMatch(/A new last paragraph/);
    expect(removed.length).toBeGreaterThan(200);
  });

  test('a chapter reverted writes its line too; a manuscript keeps acts holding chapters', () => {
    const b = build();
    const path = 'muse_projects/p1/chapters/c1';
    const kept = { ...b.docs[path] };
    b.write(
      M.planUpdateChapter('p1', b.m(), M.readChapter('c1', b.docs[path]), {
        text: 'Changed entirely now.',
        title: 'Renamed',
      }).value
    );
    const plan = revert.planRevert({
      projectId: 'p1',
      version: { id: 'v1', of: path, snapshot: kept, at: 1 },
      current: { ...b.docs[path], id: 'c1' },
      keepId: 'v2',
      existing: [{ id: 'v1', at: 1 }],
      by: 'page',
      context: { manuscript: b.m() },
    });
    expect(plan.error).toBeUndefined();
    b.write(plan.writes.filter((w) => !w.path.includes('/versions/')));
    expect(b.docs[path]).toMatchObject({ title: 'First', text: 'One two three.', words: 3 });
    expect(b.m().contents.c1).toMatchObject({ title: 'First', words: 3 });

    // The manuscript as it was before its acts: the acts holding chapters stay.
    const before = { title: 'Road', peek: '', order: 0, acts: [], contents: {} };
    const back = revert.planRevert({
      projectId: 'p1',
      version: { id: 'v3', of: MS, snapshot: before, at: 1 },
      current: { ...b.docs[MS], id: 'ms' },
      keepId: 'v4',
      existing: [],
      by: 'page',
      context: {},
    });
    expect(back.error).toBeUndefined();
    b.write(back.writes.filter((w) => !w.path.includes('/versions/')));
    expect(b.m().acts.map((a) => a.title)).toEqual(['One', 'Two']);
    expect(order(b.m())).toEqual(['c0', 'c1', 'c2', 'c3']);
    expect(back.left.join(' ')).toMatch(/One|Two|act/);
  });
});
