// The chapter editor (planning/the-muse.md §3 MS1, MS2, "M-500 details":
// ED1–ED6, MN4; M-502 / #1005): CodeMirror 6, an ES module loaded only when a
// chapter's Edit is opened (./chapter-page.js), never for reading. Its
// packages come from the CDN at pinned versions through the page's import
// map (index.html), so there is one copy of @codemirror/state.
//
// Markdown is styled as it is typed (./editor-marks.js says where): headings,
// emphasis, quotes, lists and scene breaks; an @-link shows as its name,
// styled as a link, its Markdown appearing only while the cursor is in it
// (ED4); a studio image shows under its line (ED5). Typing @ offers elements
// and classes, as ./suggest.js does in a plain box.
//
//   Muse.editor.create(parent, options) → an editor:
//     options: text, onChange(text), label, placeholder
//     text()            the text now
//     setText(text)     takes in a change made elsewhere, keeping the cursor
//                       where it was in the text around it (not undoable)
//     line()            the line the cursor is on (from 1)
//     goToLine(n, margin)  puts the cursor at a line's start, scrolled to margin
//                       pixels under the top
//     wrap(mark)        bold (**) or italic (*) around the selection, or off
//     heading()         makes the line a heading, or a plain line again
//     sceneBreak()      a *** line after the cursor's
//     mention()         types an @, which offers elements
//     insertBlock(md)   Markdown on a line of its own (an image)
//     undo(), redo(), focus(), destroy()
//     suggesting()      whether the @ list is open

import {
  EditorState,
  StateField,
  EditorSelection,
  Prec,
  Annotation,
  Transaction,
} from '@codemirror/state';
import {
  EditorView,
  Decoration,
  WidgetType,
  keymap,
  drawSelection,
  placeholder as placeholderText,
} from '@codemirror/view';
import { history, historyKeymap, defaultKeymap, undo, redo } from '@codemirror/commands';

const Muse = window.Muse;

// A change taken in from elsewhere, not the writer's typing.
const fromElsewhere = Annotation.define();

// ── Decorations ───────────────────────────────────

// A studio image under its line, with its caption.
class ImageWidget extends WidgetType {
  constructor(id, caption) {
    super();
    this.id = id;
    this.caption = caption;
  }

  eq(other) {
    return other.id === this.id && other.caption === this.caption;
  }

  toDOM() {
    const box = document.createElement('figure');
    box.className = 'muse-ed-figure';
    box.dataset.im = this.id;
    const img = document.createElement('img');
    img.alt = this.caption;
    img.decoding = 'async';
    box.appendChild(img);
    if (this.caption) {
      const caption = document.createElement('figcaption');
      caption.textContent = this.caption;
      box.appendChild(caption);
    }
    Muse.photos.info(this.id).then((found) => {
      if (found) {
        Muse.photos.thumb(img, found);
      } else {
        img.remove();
        box.classList.add('muse-figure-missing');
        box.insertBefore(
          Muse.el('span', 'muse-photo-missing', 'Not in the studio'),
          box.firstChild
        );
      }
    });
    return box;
  }

  get estimatedHeight() {
    return 240;
  }
}

const line = (className) => Decoration.line({ class: className });
const mark = (className, attributes) =>
  Decoration.mark(attributes ? { class: className, attributes } : { class: className });
const hidden = Decoration.replace({});
const SYNTAX = mark('muse-ed-syntax');

function decorate(state, marks) {
  const out = [];
  const add = (deco, from, to) => {
    if (to > from || (to === from && deco.spec.widget)) out.push(deco.range(from, to));
  };
  const lineAdd = (deco, from) => out.push(deco.range(from));
  // Whether the selection touches [from, to]: then a link's Markdown shows.
  const touches = (from, to) => state.selection.ranges.some((r) => r.from <= to && r.to >= from);
  marks.forEach((m) => {
    switch (m.kind) {
      case 'heading':
        lineAdd(line('muse-ed-h muse-ed-h' + m.level), m.from);
        add(SYNTAX, m.from, m.markTo);
        break;
      case 'quote':
        lineAdd(line('muse-ed-quote'), m.from);
        add(SYNTAX, m.from, m.markTo);
        break;
      case 'list':
        add(mark('muse-ed-list'), m.from, m.markTo);
        break;
      case 'break':
        lineAdd(line('muse-ed-break'), m.from);
        break;
      case 'fence':
        lineAdd(line('muse-ed-fence'), m.from);
        break;
      case 'code':
        add(mark('muse-ed-code'), m.from, m.to);
        break;
      case 'strong':
      case 'em':
      case 'strike':
        add(mark('muse-ed-' + m.kind), m.from, m.to);
        add(SYNTAX, m.from, m.inner.from);
        add(SYNTAX, m.inner.to, m.to);
        break;
      case 'weblink':
        add(mark('muse-ed-weblink'), m.labelFrom, m.labelTo);
        add(SYNTAX, m.from, m.labelFrom);
        add(SYNTAX, m.labelTo, m.to);
        break;
      case 'link':
        if (touches(m.from, m.to)) {
          add(mark('muse-ed-link-source'), m.from, m.to);
        } else {
          add(hidden, m.from, m.labelFrom);
          add(mark('muse-ed-link', { ['data-' + m.type]: m.id }), m.labelFrom, m.labelTo);
          add(hidden, m.labelTo, m.to);
        }
        break;
      case 'image': {
        add(mark('muse-ed-image-source'), m.from, m.to);
        const end = state.doc.lineAt(m.to).to;
        out.push(
          Decoration.widget({
            widget: new ImageWidget(m.id, m.caption),
            block: true,
            side: 1,
          }).range(end)
        );
        break;
      }
    }
  });
  return Decoration.set(out, true);
}

// The text's marks, scanned again when it changes, and its decorations,
// drawn again when it or the selection does. Block widgets (images) must
// come from a field, not a view plugin.
const styled = StateField.define({
  create(state) {
    const marks = Muse.editorMarks.scan(state.doc.toString());
    return { marks, decorations: decorate(state, marks) };
  },
  update(value, tr) {
    if (!tr.docChanged && !tr.selection) return value;
    const marks = tr.docChanged ? Muse.editorMarks.scan(tr.state.doc.toString()) : value.marks;
    return { marks, decorations: decorate(tr.state, marks) };
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

// ── Commands ──────────────────────────────────────

// Bold or italic: around each selection, taken off when it is there already;
// with nothing selected, a pair with the cursor between.
function wrapWith(view, markText) {
  const n = markText.length;
  const { state } = view;
  view.dispatch(
    state.changeByRange((range) => {
      const before = state.sliceDoc(range.from - n, range.from);
      const after = state.sliceDoc(range.to, range.to + n);
      if (!range.empty && before === markText && after === markText) {
        return {
          changes: [
            { from: range.from - n, to: range.from },
            { from: range.to, to: range.to + n },
          ],
          range: EditorSelection.range(range.from - n, range.to - n),
        };
      }
      return {
        changes: [
          { from: range.from, insert: markText },
          { from: range.to, insert: markText },
        ],
        range: EditorSelection.range(range.from + n, range.to + n),
      };
    }),
    { userEvent: 'input.format' }
  );
}

function toggleHeading(view) {
  const { state } = view;
  const at = state.doc.lineAt(state.selection.main.head);
  const found = /^\s{0,3}#{1,6}\s+/.exec(at.text);
  const insert = found && found[0].trim() === '##' ? '' : '## ';
  view.dispatch({
    changes: { from: at.from, to: at.from + (found ? found[0].length : 0), insert },
    userEvent: 'input.format',
  });
}

// Markdown on a line of its own, after the cursor's line when that has text,
// with a blank line around it; the cursor goes after it.
function insertBlock(view, markdown) {
  const { state } = view;
  const at = state.doc.lineAt(state.selection.main.head);
  let from = at.from;
  let to = at.to;
  let insert = markdown;
  if (at.text.trim()) {
    from = to = at.to;
    insert = '\n\n' + markdown;
  }
  const next = at.number < state.doc.lines ? state.doc.line(at.number + 1) : null;
  if (next && next.text.trim()) insert += '\n';
  if (!next) insert += '\n';
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    scrollIntoView: true,
    userEvent: 'input',
  });
}

// ── @-links ───────────────────────────────────────

function mentions(host) {
  let open = null; // { from, to } of the @ and what follows it
  let list = null;
  let view = null;

  function choose(result) {
    const t = open;
    list.hide();
    open = null;
    if (!t || !view) return;
    const link = Muse.links.linkMarkdown(result.name, result.id, result.type === 'class');
    view.dispatch({
      changes: { from: t.from, to: t.to, insert: link },
      selection: { anchor: t.from + link.length },
      userEvent: 'input.complete',
    });
    view.focus();
  }

  function update(v) {
    view = v;
    const { state } = v;
    const range = state.selection.main;
    const t = range.empty
      ? Muse.editorMarks.mentionToken(state.sliceDoc(state.doc.lineAt(range.head).from, range.head))
      : null;
    if (!t) {
      open = null;
      list.hide();
      return;
    }
    const from = state.doc.lineAt(range.head).from + t.start;
    open = { from, to: range.head };
    const found = Muse.elements.search(t.query, { limit: 8, classes: true });
    if (!found.length) {
      list.hide();
      return;
    }
    // Under the @, kept inside the editor's width.
    const at = v.coordsAtPos(from);
    const box = host.getBoundingClientRect();
    const left = at ? Math.max(0, Math.min(at.left - box.left, host.clientWidth - 288)) : 0;
    const top = at ? at.bottom - box.top : 0;
    list.show(found, { left, top });
  }

  return {
    mount(v) {
      view = v;
      list = Muse.suggest.popup(host, v.contentDOM, choose);
    },
    update,
    keydown: (event) => (list ? Muse.suggest.listKey(event, list) : false),
    visible: () => !!list && list.visible(),
    hide: () => list && list.hide(),
  };
}

// ── The editor ────────────────────────────────────

function create(parent, options = {}) {
  parent.classList.add('muse-suggest-wrap');
  const at = mentions(parent);

  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: options.text || '',
      extensions: [
        history(),
        drawSelection(),
        EditorView.lineWrapping,
        Prec.highest(
          EditorView.domEventHandlers({
            keydown: (event) => at.keydown(event),
            blur: () => {
              // After a tap on a row has had its click.
              setTimeout(at.hide, 150);
            },
          })
        ),
        keymap.of([
          { key: 'Mod-b', run: (v) => (wrapWith(v, '**'), true) },
          { key: 'Mod-i', run: (v) => (wrapWith(v, '*'), true) },
          ...historyKeymap,
          ...defaultKeymap,
        ]),
        styled,
        placeholderText(options.placeholder || ''),
        EditorView.contentAttributes.of({
          'aria-label': options.label || 'Text',
          'aria-multiline': 'true',
          spellcheck: 'true',
          autocapitalize: 'sentences',
          autocorrect: 'on',
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged || update.selectionSet) at.update(update.view);
          if (!update.docChanged) return;
          const elsewhere = update.transactions.some((tr) => tr.annotation(fromElsewhere));
          if (!elsewhere && options.onChange) options.onChange(update.state.doc.toString());
        }),
      ],
    }),
  });
  at.mount(view);

  const done = (fn) => () => {
    fn();
    view.focus();
  };

  return {
    view,
    text: () => view.state.doc.toString(),

    setText(text) {
      const now = view.state.doc.toString();
      const next = String(text || '');
      if (now === next) return;
      // Only what differs is replaced, so the cursor keeps its place in the
      // text around it.
      let start = 0;
      while (start < now.length && start < next.length && now[start] === next[start]) start++;
      let endNow = now.length;
      let endNext = next.length;
      while (endNow > start && endNext > start && now[endNow - 1] === next[endNext - 1]) {
        endNow--;
        endNext--;
      }
      view.dispatch({
        changes: { from: start, to: endNow, insert: next.slice(start, endNext) },
        annotations: [fromElsewhere.of(true), Transaction.addToHistory.of(false)],
      });
    },

    line: () => view.state.doc.lineAt(view.state.selection.main.head).number,

    goToLine(n, margin = 96) {
      const doc = view.state.doc;
      const target = doc.line(Math.max(1, Math.min(doc.lines, Number(n) || 1)));
      view.dispatch({
        selection: { anchor: target.from },
        effects: EditorView.scrollIntoView(target.from, { y: 'start', yMargin: margin }),
      });
    },

    wrap: (markText) => done(() => wrapWith(view, markText))(),
    heading: done(() => toggleHeading(view)),
    sceneBreak: done(() => insertBlock(view, '***')),
    insertBlock: (markdown) => done(() => insertBlock(view, markdown))(),
    mention: done(() => {
      const range = view.state.selection.main;
      const before = view.state.sliceDoc(Math.max(0, range.from - 1), range.from);
      const insert = before && !/[\s(["']/.test(before) ? ' @' : '@';
      view.dispatch({
        changes: { from: range.from, to: range.to, insert },
        selection: { anchor: range.from + insert.length },
        userEvent: 'input',
      });
    }),
    undo: done(() => undo(view)),
    redo: done(() => redo(view)),
    focus: () => view.focus(),
    suggesting: () => at.visible(),

    destroy() {
      at.hide();
      view.destroy();
    },
  };
}

Muse.editor = { create };

export { create };
