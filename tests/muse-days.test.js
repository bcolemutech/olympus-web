'use strict';

/**
 * Words a day and named bookmarks, as plain data (planning/the-muse.md §3 MS3,
 * MS4, "M-500 details": ST1, ST2; M-503 / #1006):
 *   - a day in the project's time zone, a write just after midnight on the new
 *     day, a day's start kept at its first write and its words never below 0;
 *   - the change a plan's writes make to the manuscripts' words (a connector
 *     write counted the same as the page's);
 *   - the last 30 days as bars;
 *   - a bookmark's first words, and a moved bookmark found again by them, one
 *     whose words are gone kept at its line.
 *
 * Run: cd tests && npx jest muse-days --verbose
 */

const days = require('../public/apps/muse/js/days.js');
const bookmarks = require('../public/apps/muse/js/bookmarks.js');
const M = require('../public/apps/muse/js/manuscripts.js');

describe('a day in the project’s time zone (ST1)', () => {
  // 2026-12-09 23:30 in London (UTC), already the 10th in Auckland (UTC+13).
  const late = Date.UTC(2026, 11, 9, 23, 30);

  test('is the date there, midnight to midnight', () => {
    expect(days.dayKey(late, 'Europe/London')).toBe('2026-12-09');
    expect(days.dayKey(late, 'Pacific/Auckland')).toBe('2026-12-10');
    expect(days.dayKey(late, 'America/Los_Angeles')).toBe('2026-12-09');
    // Just before and just after midnight, in London (winter: UTC).
    expect(days.dayKey(Date.UTC(2026, 11, 9, 23, 59, 59), 'Europe/London')).toBe('2026-12-09');
    expect(days.dayKey(Date.UTC(2026, 11, 10, 0, 0, 1), 'Europe/London')).toBe('2026-12-10');
  });

  test('moves with summer time', () => {
    // 2026-07-09 23:30 UTC is already the 10th in London (UTC+1).
    expect(days.dayKey(Date.UTC(2026, 6, 9, 23, 30), 'Europe/London')).toBe('2026-07-10');
  });

  test('is UTC when no zone is set, or the zone is none we know', () => {
    expect(days.dayKey(late)).toBe('2026-12-09');
    expect(days.dayKey(late, 'Not/AZone')).toBe('2026-12-09');
    expect(days.zoneOk('Europe/London')).toBe(true);
    expect(days.zoneOk('Not/AZone')).toBe(false);
    expect(days.zoneOk('')).toBe(false);
    expect(days.zoneOk(null)).toBe(false);
  });

  test('a writer’s evening and a connector write at the same moment fall on one day', () => {
    // Claude writes at 00:10 on the 10th in Auckland: the writer's 10th, though
    // it is still the 9th in UTC.
    const claudes = Date.UTC(2026, 11, 9, 11, 10);
    expect(days.dayKey(claudes, 'Pacific/Auckland')).toBe('2026-12-10');
    expect(days.dayKey(claudes, 'UTC')).toBe('2026-12-09');
  });
});

describe('a day’s words (ST1, ST2)', () => {
  const key = '2026-12-09';

  test('the first write of a day keeps the words before it as its start', () => {
    expect(days.planDay('p', key, null, 1000, 1312)).toEqual([
      { op: 'set', path: `muse_projects/p/days/${key}`, data: { start: 1000, words: 1312 } },
    ]);
  });

  test('a later write moves the latest only; the start stays', () => {
    const first = { start: 1000, words: 1312 };
    expect(days.planDay('p', key, first, 1312, 1400)).toEqual([
      { op: 'update', path: `muse_projects/p/days/${key}`, data: { words: 1400 } },
    ]);
  });

  test('nothing is written when the words didn’t change', () => {
    expect(days.planDay('p', key, null, 500, 500)).toEqual([]);
    expect(days.planDay('p', key, { start: 500, words: 520 }, 520, 520)).toEqual([]);
  });

  test('today’s words are net, and never below 0', () => {
    expect(days.wordsOf({ start: 1000, words: 1312 })).toBe(312);
    expect(days.wordsOf({ start: 1000, words: 900 })).toBe(0);
    expect(days.wordsOf(null)).toBe(0);
    expect(days.wordsOf({ start: 'x', words: -4 })).toBe(0);
  });

  test('an odd day key makes no write', () => {
    expect(days.planDay('p', '2026-12-9', null, 1, 2)).toEqual([]);
  });
});

describe('the change a plan makes to the manuscripts’ words', () => {
  const ms = (words) =>
    M.read('ms_a', {
      title: 'A',
      acts: [],
      contents: { ch_a: { act: null, place: 0, title: 'A', status: 'draft', words } },
    });
  const manuscript = ms(100);
  const chapter = M.readChapter('ch_a', {
    manuscript: 'ms_a',
    title: 'A',
    status: 'draft',
    text: Array.from({ length: 100 }, (_, i) => `w${i}`).join(' '),
    words: 100,
  });

  test('a chapter written longer or shorter', () => {
    const longer = M.planUpdateChapter('p', manuscript, chapter, {
      text: Array.from({ length: 130 }, (_, i) => `w${i}`).join(' '),
    });
    expect(days.wordsChange([manuscript], longer.value)).toBe(30);
    const shorter = M.planUpdateChapter('p', manuscript, chapter, {
      text: 'only five words in it',
    });
    expect(days.wordsChange([manuscript], shorter.value)).toBe(-95);
  });

  test('a chapter made, retired and brought back', () => {
    const made = M.planCreateChapter('p', manuscript, 'ch_new', {
      title: 'New',
      text: 'one two three',
    });
    expect(days.wordsChange([manuscript], made.value)).toBe(3);
    const retired = M.planRetireChapter('p', manuscript, chapter);
    expect(days.wordsChange([manuscript], retired.value)).toBe(-100);
    const gone = M.read('ms_a', { title: 'A', acts: [], contents: {} });
    const back = M.planRestoreChapter('p', gone, { ...chapter, retired: true });
    expect(days.wordsChange([gone], back.value)).toBe(100);
  });

  test('a rename or a move changes no words', () => {
    const renamed = M.planUpdateChapter('p', manuscript, chapter, { title: 'B' });
    expect(days.wordsChange([manuscript], renamed.value)).toBe(0);
  });

  test('a manuscript with nothing in it deleted changes none', () => {
    const empty = M.read('ms_b', { title: 'B', acts: [], contents: {} });
    expect(days.wordsChange([empty], M.planDelete('p', empty, 0).value)).toBe(0);
  });
});

describe('the last 30 days as bars', () => {
  test('oldest first, a quiet day 0, today last', () => {
    const list = days.recent(
      { '2026-12-09': { start: 1000, words: 1312 }, '2026-12-07': { start: 900, words: 1000 } },
      '2026-12-09',
      30
    );
    expect(list).toHaveLength(30);
    expect(list[0].key).toBe('2026-11-10');
    expect(list[29]).toEqual({ key: '2026-12-09', words: 312 });
    expect(list.find((d) => d.key === '2026-12-08').words).toBe(0);
    expect(list.find((d) => d.key === '2026-12-07').words).toBe(100);
  });

  test('over a year’s end', () => {
    expect(days.before('2027-01-02', 3)).toBe('2026-12-30');
    expect(days.recent([], '2027-01-02', 3).map((d) => d.key)).toEqual([
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
  });
});

describe('a bookmark', () => {
  test('keeps its line’s first words, as a reader reads them', () => {
    expect(
      bookmarks.firstWords('## The **Drowned** King [rose](muse:el/el_k) at dawn, slowly now')
    ).toBe('The Drowned King rose at dawn, slowly now');
    expect(bookmarks.firstWords('> One two three four five six seven eight nine ten')).toBe(
      'One two three four five six seven eight'
    );
    expect(bookmarks.firstWords('![a door](muse:im/img_1)')).toBe('');
    expect(bookmarks.firstWords('')).toBe('');
  });

  test('is checked and written whole', () => {
    const plan = bookmarks.planSet(
      'p',
      'b1',
      'ms_a',
      'ch_a',
      120,
      '"The ford," she said.',
      '  The   ford ',
      0
    );
    expect(plan.value).toEqual([
      {
        op: 'set',
        path: 'muse_projects/p/bookmarks/b1',
        data: {
          manuscript: 'ms_a',
          chapter: 'ch_a',
          line: 120,
          name: 'The ford',
          text: '"The ford," she said.',
        },
      },
    ]);
    expect(bookmarks.planSet('p', 'b1', 'ms_a', 'ch_a', 0, 'x', 'N', 0).error).toMatch(/line/);
    expect(bookmarks.planSet('p', 'b1', 'ms_a', 'ch_a', 2.5, 'x', 'N', 0).error).toMatch(/line/);
    expect(bookmarks.planSet('p', 'b1', 'ms_a', 'ch_a', 3, 'x', '  ', 0).error).toMatch(/Name/);
    expect(bookmarks.planSet('p', 'b1', 'ms_a', 'ch_a', 3, 'x', 'x'.repeat(101), 0).error).toMatch(
      /at most 100/
    );
    expect(bookmarks.planSet('p', 'b1', 'ms_a', 'ch_a', 3, 'x', 'N', 500).error).toMatch(
      /at most 500/
    );
    expect(bookmarks.planRename('p', 'b1', 'Home').value[0].data).toEqual({ name: 'Home' });
    expect(bookmarks.planRemove('p', 'b1').value).toEqual([
      { op: 'delete', path: 'muse_projects/p/bookmarks/b1' },
    ]);
  });

  describe('found again by its words', () => {
    const text = ['First line.', '', 'The ford was cold.', '', 'She crossed it.'].join('\n');
    const mark = { line: 3, text: 'The ford was cold.' };

    test('where it was, when its line is unchanged', () => {
      expect(bookmarks.locate(text, mark)).toEqual({ line: 3, found: true, moved: false });
    });

    test('where it went, when text was written above it', () => {
      const moved = `New opening.\n\nA second.\n\n${text}`;
      expect(bookmarks.locate(moved, mark)).toEqual({ line: 7, found: true, moved: true });
    });

    test('the nearest line, when its words begin several', () => {
      const twice = ['The ford was cold.', 'x', 'y', 'z', 'The ford was cold.', 'q', 'r', 's'].join(
        '\n'
      );
      expect(bookmarks.locate(twice, { line: 6, text: 'The ford was cold.' }).line).toBe(5);
      expect(bookmarks.locate(twice, { line: 2, text: 'The ford was cold.' }).line).toBe(1);
    });

    test('at its own line, when its words are gone', () => {
      const rewritten = 'Nothing like it.\n\nAt all.\n\nOr here.\n\nOr here.';
      expect(bookmarks.locate(rewritten, mark)).toEqual({ line: 3, found: false, moved: false });
    });

    test('held inside the text, when the chapter has become shorter', () => {
      expect(bookmarks.locate('One.\nTwo.', { line: 50, text: 'Gone words' })).toEqual({
        line: 2,
        found: false,
        moved: false,
      });
    });

    test('a bookmark with no words keeps its line', () => {
      expect(bookmarks.locate(text, { line: 5, text: '' })).toEqual({
        line: 5,
        found: true,
        moved: false,
      });
    });
  });
});
