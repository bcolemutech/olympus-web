'use strict';

/**
 * The chapter editor's marks and images in reading (planning/the-muse.md §3
 * MS1, "M-500 details": ED4, ED5, MN4; M-502 / #1005), as plain data:
 *   - where the editor's link and image decorations fall in a text, and the
 *     headings, quotes, lists, scene breaks and emphasis around them
 *     (public/apps/muse/js/editor-marks.js);
 *   - the @ being typed;
 *   - `muse:im` drawn by markdown.js with its caption, and an unknown or
 *     unsafe image target shown as text.
 *
 * Run: cd tests && npx jest muse-editor-marks --verbose
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { scan, mentionToken } = require('../public/apps/muse/js/editor-marks.js');

// The text a mark covers.
const cut = (text, m) => text.slice(m.from, m.to);
const kinds = (text, kind) => scan(text).filter((m) => m.kind === kind);

describe('where the editor’s marks fall', () => {
  test('an @-link: the whole link, and its name inside it', () => {
    const text = 'She met [Mara](muse:el/el_mara) at the ford.';
    const [link] = kinds(text, 'link');
    expect(link).toMatchObject({ type: 'el', id: 'el_mara', name: 'Mara' });
    expect(cut(text, link)).toBe('[Mara](muse:el/el_mara)');
    expect(text.slice(link.labelFrom, link.labelTo)).toBe('Mara');
  });

  test('a class link, on a later line, counts from the text’s start', () => {
    const text = 'One.\n\nA [Longsword](muse:cl/cl_sword) hung there.';
    const [link] = kinds(text, 'link');
    expect(link).toMatchObject({ type: 'cl', id: 'cl_sword' });
    expect(cut(text, link)).toBe('[Longsword](muse:cl/cl_sword)');
    expect(text.slice(link.labelFrom, link.labelTo)).toBe('Longsword');
  });

  test('a studio image: the whole of it, with its id and caption', () => {
    const text = 'Before.\n![The ford at dawn](muse:im/img_0123abcd)\nAfter.';
    const [image] = kinds(text, 'image');
    expect(image).toMatchObject({ id: 'img_0123abcd', caption: 'The ford at dawn' });
    expect(cut(text, image)).toBe('![The ford at dawn](muse:im/img_0123abcd)');
    // An image is no link as well.
    expect(kinds(text, 'link')).toEqual([]);
  });

  test('an image with another target, or none safe, is not marked', () => {
    for (const text of [
      '![x](https://example.com/a.png)',
      '![x](javascript:alert(1))',
      '![x](muse:im/../../etc)',
      '![x](muse:el/el_mara)',
    ]) {
      expect(kinds(text, 'image')).toEqual([]);
      expect(kinds(text, 'link')).toEqual([]);
    }
  });

  test('a web link is marked apart from an @-link; an unsafe one not at all', () => {
    const text = '[site](https://example.com) and [bad](javascript:x)';
    const marks = scan(text);
    expect(marks.filter((m) => m.kind === 'weblink').map((m) => cut(text, m))).toEqual([
      '[site](https://example.com)',
    ]);
    expect(marks.filter((m) => m.kind === 'link')).toEqual([]);
  });

  test('nothing is marked inside code', () => {
    const text = 'Use `[Mara](muse:el/el_mara)` here.\n```\n[Mara](muse:el/el_mara) **no**\n```';
    expect(kinds(text, 'link')).toEqual([]);
    expect(kinds(text, 'strong')).toEqual([]);
    expect(kinds(text, 'code').map((m) => cut(text, m))).toEqual(['`[Mara](muse:el/el_mara)`']);
    expect(kinds(text, 'fence')).toHaveLength(3);
  });

  test('headings, quotes, lists and scene breaks, with where their marks end', () => {
    const text = '## The Gate\n> cold\n- one\n2. two\n***\nplain';
    const marks = scan(text);
    const heading = marks.find((m) => m.kind === 'heading');
    expect(heading.level).toBe(2);
    expect(text.slice(heading.from, heading.markTo)).toBe('## ');
    const quote = marks.find((m) => m.kind === 'quote');
    expect(text.slice(quote.from, quote.markTo)).toBe('> ');
    expect(marks.filter((m) => m.kind === 'list').map((m) => text.slice(m.from, m.markTo))).toEqual(
      ['- ', '2. ']
    );
    expect(marks.filter((m) => m.kind === 'break').map((m) => cut(text, m))).toEqual(['***']);
  });

  test('emphasis: strong, em and struck, with their inner text', () => {
    const text = 'A **bold** and *soft* and _also_ and ~~gone~~ word.';
    const marks = scan(text);
    const runs = marks
      .filter((m) => ['strong', 'em', 'strike'].includes(m.kind))
      .map((m) => [m.kind, cut(text, m), text.slice(m.inner.from, m.inner.to)]);
    expect(runs).toEqual([
      ['strong', '**bold**', 'bold'],
      ['em', '*soft*', 'soft'],
      ['em', '_also_', 'also'],
      ['strike', '~~gone~~', 'gone'],
    ]);
  });

  test('a link’s name may be emphasised; its target never is', () => {
    const text = '[*Mara*](muse:el/el_a_b_c)';
    const marks = scan(text);
    expect(marks.filter((m) => m.kind === 'em').map((m) => cut(text, m))).toEqual(['*Mara*']);
    expect(marks.filter((m) => m.kind === 'link')).toHaveLength(1);
  });

  test('marks come in order of where they start', () => {
    const text = '# **A** [B](muse:el/el_b)\n![c](muse:im/img_c)';
    const froms = scan(text).map((m) => m.from);
    expect(froms).toEqual([...froms].sort((a, b) => a - b));
  });

  test('an empty text has no marks', () => {
    expect(scan('')).toEqual([]);
    expect(scan(undefined)).toEqual([]);
  });
});

describe('the @ being typed', () => {
  test.each([
    ['I met @Ma', { start: 6, query: 'Ma' }],
    ['@', { start: 0, query: '' }],
    ['("@Mar', { start: 2, query: 'Mar' }],
  ])('%s', (before, expected) => {
    expect(mentionToken(before)).toEqual(expected);
  });

  test.each([['mail me@home'], ['@ space'], ['no at'], ['@' + 'x'.repeat(41)]])(
    'none in %s',
    (before) => {
      expect(mentionToken(before)).toBeNull();
    }
  );
});

// markdown.js in a bare page: a window with Muse, and photos that know one image.
function loadMarkdown() {
  const window = { Muse: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '../public/apps/muse/js/markdown.js'), 'utf8'),
    { window }
  );
  return window.Muse.markdown;
}

describe('images in reading (markdown.js)', () => {
  const markdown = loadMarkdown();

  test('a studio image is drawn with its caption, for the studio to fill in', () => {
    const html = markdown.render('![The ford at dawn](muse:im/img_0123abcd)');
    expect(html).toBe(
      '<p><span class="muse-figure" data-im="img_0123abcd">' +
        '<img class="muse-figure-img" alt="The ford at dawn" decoding="async">' +
        '<span class="muse-figcaption">The ford at dawn</span></span></p>'
    );
  });

  test('a caption is escaped, and keeps its words as written', () => {
    const html = markdown.render('![A "quote" <b>& _it_](muse:im/img_1)');
    expect(html).toContain('alt="A &quot;quote&quot; &lt;b&gt;&amp; _it_"');
    expect(html).not.toContain('<b>');
    expect(html).not.toContain('<em>');
  });

  test('an unknown or unsafe image target is shown as its text', () => {
    for (const source of [
      '![x](https://example.com/a.png)',
      '![x](javascript:alert(1))',
      '![x](muse:el/el_mara)',
      '![x](muse:im/bad/../id)',
    ]) {
      const html = markdown.render(source);
      expect(html).not.toMatch(/<img|<a |data-im/);
      expect(html).toContain('![x](');
    }
  });

  test('a link next to an image is still a link', () => {
    const html = markdown.render('![c](muse:im/img_1) by [Mara](muse:el/el_mara)');
    expect(html).toContain('data-im="img_1"');
    expect(html).toContain('data-el="el_mara"');
  });
});
