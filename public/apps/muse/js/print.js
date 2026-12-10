(function () {
  'use strict';

  // Printing (planning/the-muse.md §3 EX1, EX3, EX4; M-402 / #993). A PDF is
  // saved from the browser's print dialog, so this makes no file: it sets what
  // the page prints and calls window.print(). ./print.css (linked for print
  // only) does the rest. `data-muse-print` on <html> says what prints:
  //   none        the page as it reads (an element, a class, a schematic's
  //               page): the stylesheet leaves out the controls
  //   schematic   only the open schematic
  //   sheet       only #muse-print-sheet, which this fills: the project's PDF
  //               (EX3: the cover, a contents page, the groups ticked, each
  //               element on its own page) or the timeline's list by date (EX4)
  // The mode is taken off again when the print dialog closes (afterprint) or
  // the page changes.

  var Muse = window.Muse;
  var state = Muse.state;
  var root = document.documentElement;
  var WAIT = 8000; // the longest the pictures are waited for, in ms

  function sheet() {
    return Muse.$('muse-print-sheet');
  }

  function mode(name) {
    if (name) root.setAttribute('data-muse-print', name);
    else root.removeAttribute('data-muse-print');
  }

  function clear() {
    mode(null);
    sheet().textContent = '';
    var rule = document.getElementById('muse-book-page');
    if (rule) rule.remove();
  }

  // Resolves when every picture in `node` has loaded or failed, or after WAIT.
  function loaded(node) {
    var pending = Array.prototype.filter.call(node.querySelectorAll('img'), function (img) {
      return !img.complete;
    });
    if (!pending.length) return Promise.resolve();
    return Promise.race([
      Promise.all(
        pending.map(function (img) {
          return new Promise(function (resolve) {
            img.addEventListener('load', resolve, { once: true });
            img.addEventListener('error', resolve, { once: true });
          });
        })
      ),
      new Promise(function (resolve) {
        window.setTimeout(resolve, WAIT);
      }),
    ]);
  }

  // Prints in `name` mode, once the pictures are in.
  function go(name, node) {
    mode(name);
    return (node ? loaded(node) : Promise.resolve()).then(function () {
      window.print();
    });
  }

  // ── The project's PDF (EX3) ─────────────────────
  // A picture, as the page shows it: its screen-sized copy, loaded at once
  // (a lazy picture in a sheet nobody sees would never load).
  function picture(box, id, className) {
    if (!id) return;
    Muse.photos.info(id).then(function (found) {
      if (!found) return;
      var img = Muse.el('img', className || '');
      img.alt = found.title || '';
      img.loading = 'eager';
      Muse.photos.thumb(img, found);
      box.appendChild(img);
    });
  }

  function heading(tag, className, text) {
    return Muse.el(tag, className, text);
  }

  function relationshipsOf(e, rels) {
    var out = [];
    rels.forEach(function (rel) {
      var side = Muse.links.sideOf(rel, e.id);
      if (!side || !Muse.elements.nameOf(side.other)) return;
      out.push(side);
    });
    return out.sort(function (x, y) {
      var nx = Muse.elements.nameOf(x.other);
      var ny = Muse.elements.nameOf(y.other);
      return (
        nx.localeCompare(ny, undefined, { sensitivity: 'base' }) || x.kind.localeCompare(y.kind)
      );
    });
  }

  // An element as its page reads: type, name, aliases, classes, its main
  // photo, the bio, details, appearance and relationships.
  function elementSheet(e, rels) {
    var art = Muse.el('article', 'muse-ps-el');
    art.id = 'muse-ps-' + e.id;
    art.dataset.id = e.id;
    art.appendChild(Muse.el('p', 'muse-e-type', (Muse.TYPE[e.type] || {}).one || e.type));
    art.appendChild(heading('h2', 'muse-ps-el-name', e.name));
    if (e.aliases.length) {
      art.appendChild(Muse.el('p', 'muse-e-aliases', 'Also known as ' + e.aliases.join(' · ')));
    }
    if (e.classes.length) {
      var classes = Muse.el('p', 'muse-e-classes');
      e.classes.forEach(function (id) {
        classes.appendChild(Muse.element.classPath(id));
      });
      art.appendChild(classes);
    }
    if (e.primary) {
      var photo = Muse.el('div', 'muse-ps-photo');
      picture(photo, e.primary, 'muse-photo-main-img');
      art.appendChild(photo);
    }
    if (e.bio.trim()) {
      var bio = Muse.el('div', 'muse-reading');
      Muse.markdown.into(bio, e.bio, { except: e.id });
      art.appendChild(bio);
    }
    var facts = Muse.el('dl', 'muse-facts');
    Muse.element.factsInto(facts, e);
    if (facts.children.length) {
      art.appendChild(heading('h3', 'muse-ps-sub', 'Details'));
      art.appendChild(facts);
    }
    if (e.type === 'character' && e.appearance.trim()) {
      art.appendChild(heading('h3', 'muse-ps-sub', 'Appearance'));
      var looks = Muse.el('div', 'muse-reading');
      Muse.markdown.into(looks, e.appearance, { except: e.id });
      art.appendChild(looks);
    }
    var sides = relationshipsOf(e, rels);
    if (sides.length) {
      art.appendChild(heading('h3', 'muse-ps-sub', 'Relationships'));
      var list = Muse.el('ul', 'muse-rel-list');
      sides.forEach(function (side) {
        var row = Muse.el('li', 'muse-rel');
        var line = Muse.el('div', 'muse-rel-line');
        line.appendChild(Muse.el('span', 'muse-rel-kind', side.kind + ' '));
        line.appendChild(Muse.el('span', '', Muse.elements.nameOf(side.other)));
        row.appendChild(line);
        if (side.when) {
          var time = Muse.el('p', 'muse-rel-when');
          time.appendChild(Muse.datePicker.shownWhen(Muse.calendar.of(state.project), side.when));
          row.appendChild(time);
        }
        if (side.description) row.appendChild(Muse.el('p', 'muse-rel-desc', side.description));
        list.appendChild(row);
      });
      art.appendChild(list);
    }
    return art;
  }

  // The classes, by classification, as nested lists with their descriptions.
  function classesSheet() {
    var C = Muse.classes;
    var section = Muse.el('section', 'muse-ps-group muse-ps-classes');
    section.appendChild(heading('h2', 'muse-ps-group-title', 'Classes'));
    var any = false;
    Muse.TYPES.forEach(function (type) {
      C.classificationsOf(state.tree, type.id).forEach(function (cf) {
        any = true;
        section.appendChild(heading('h3', 'muse-ps-sub', cf.name + ' · ' + type.name));
        var list = Muse.el('ul', 'muse-ps-class-list');
        C.flatten(state.tree, cf.id).forEach(function (c) {
          var row = Muse.el('li', 'muse-ps-class');
          row.style.marginLeft = (c.depth - 1) * 1.2 + 'rem';
          row.appendChild(Muse.el('strong', '', c.name));
          if (c.description.trim()) {
            var text = Muse.el('div', 'muse-reading');
            Muse.markdown.into(text, c.description);
            row.appendChild(text);
          }
          list.appendChild(row);
        });
        section.appendChild(list);
      });
    });
    if (!any) section.appendChild(Muse.el('p', 'muse-empty', 'No classes yet.'));
    return section;
  }

  // What the project's PDF would hold: `groups` is the element types ticked,
  // `classes` and `timeline` whether those go at the end. Gives a promise of
  // the sheet's node, in the page as #muse-print-sheet.
  function buildProject(groups, classes, timeline) {
    var p = state.project;
    var box = sheet();
    box.textContent = '';
    box.dataset.kind = 'project';
    var wanted = Muse.TYPES.filter(function (type) {
      return groups.indexOf(type.id) !== -1;
    });
    return Promise.all([
      wanted.length ? Muse.elements.all(p.id) : [],
      wanted.length
        ? Muse.elements.projectRef(p.id).collection('relationships').get()
        : { docs: [] },
    ]).then(function (got) {
      var byId = {};
      got[0].forEach(function (e) {
        byId[e.id] = e;
      });
      var rels = got[1].docs.map(function (doc) {
        var d = doc.data() || {};
        return {
          id: doc.id,
          a: d.a,
          b: d.b,
          aToB: d.aToB || '',
          bToA: d.bToA || '',
          when: d.when || null,
          description: d.description || '',
        };
      });

      // The cover, title, short line, summary and stats.
      var cover = Muse.el('section', 'muse-ps-cover');
      var art = Muse.el('div', 'muse-ps-cover-art');
      picture(art, p.cover, 'muse-ps-cover-img');
      if (p.cover) cover.appendChild(art);
      cover.appendChild(heading('h1', 'muse-ps-title', p.title));
      if (p.short) cover.appendChild(Muse.el('p', 'muse-ps-short', p.short));
      if (p.summary.trim()) {
        var summary = Muse.el('div', 'muse-reading');
        Muse.markdown.into(summary, p.summary);
        cover.appendChild(summary);
      }
      var stats = Muse.el('dl', 'muse-stats');
      Muse.project.statsInto(stats);
      cover.appendChild(stats);
      box.appendChild(cover);

      // The contents: each group ticked, with the name of every element in it.
      var toc = Muse.el('section', 'muse-ps-toc');
      toc.appendChild(heading('h2', 'muse-ps-group-title', 'Contents'));
      var groupsOut = [];
      wanted.forEach(function (type) {
        var entries = Muse.elements.listOf(type.id).filter(function (entry) {
          return byId[entry.id];
        });
        toc.appendChild(heading('h3', 'muse-ps-sub', type.name + ' · ' + entries.length));
        var list = Muse.el('ol', 'muse-ps-toc-list');
        entries.forEach(function (entry) {
          var li = Muse.el('li', 'muse-ps-toc-entry', entry.name);
          li.dataset.id = entry.id;
          list.appendChild(li);
        });
        toc.appendChild(list);
        groupsOut.push({ type: type, entries: entries });
      });
      if (classes) toc.appendChild(heading('h3', 'muse-ps-sub', 'Classes'));
      if (timeline) toc.appendChild(heading('h3', 'muse-ps-sub', 'Timeline'));
      box.appendChild(toc);

      // The groups, each element on a page of its own.
      groupsOut.forEach(function (group) {
        var section = Muse.el('section', 'muse-ps-group');
        section.dataset.type = group.type.id;
        section.appendChild(heading('h2', 'muse-ps-group-title', group.type.name));
        group.entries.forEach(function (entry) {
          section.appendChild(elementSheet(byId[entry.id], rels));
        });
        box.appendChild(section);
      });
      if (classes) box.appendChild(classesSheet());
      if (timeline) {
        var tl = Muse.el('section', 'muse-ps-group muse-ps-timeline');
        tl.appendChild(heading('h2', 'muse-ps-group-title', 'Timeline'));
        var list = Muse.el('div', 'muse-tl-list');
        var count = Muse.timelinePage.printList(list);
        if (count) tl.appendChild(list);
        else tl.appendChild(Muse.el('p', 'muse-empty', 'Nothing on the timeline yet.'));
        box.appendChild(tl);
      }
      return box;
    });
  }

  // ── A manuscript as a book (BK1; M-504) ─────────
  // A5 or 6 × 9 in. The page size and its number in the foot margin are an
  // @page rule written for the size chosen (page numbers need a browser with
  // margin boxes: Chrome); the title page has none.
  var BOOK_SIZES = { a5: '148mm 210mm', '6x9': '6in 9in' };

  function bookPage(size) {
    var rule = document.getElementById('muse-book-page');
    if (!rule) {
      rule = document.createElement('style');
      rule.id = 'muse-book-page';
      document.head.appendChild(rule);
    }
    rule.textContent =
      '@page { size: ' +
      (BOOK_SIZES[size] || BOOK_SIZES.a5) +
      '; margin: 18mm 16mm 22mm; ' +
      '@bottom-center { content: counter(page); font: 10pt Georgia, serif; color: #333; } } ' +
      '@page :first { @bottom-center { content: none; } }';
  }

  // Waits for the studio images in `node` to have their pictures (or to be
  // found missing), then for the pictures to load.
  function figuresReady(node) {
    var started = Date.now();
    return new Promise(function (resolve) {
      (function check() {
        var waiting = Array.prototype.some.call(node.querySelectorAll('[data-im]'), function (box) {
          var img = box.querySelector('img');
          return img && !img.getAttribute('src');
        });
        if (!waiting || Date.now() - started > WAIT) resolve();
        else window.setTimeout(check, 50);
      })();
    }).then(function () {
      return loaded(node);
    });
  }

  // One chapter's text as blocks, a scene break a centred mark.
  function bookText(text) {
    var box = Muse.el('div', 'muse-bk-text');
    Muse.chapterPage.blocksOf(text).forEach(function (b) {
      if (/^\s*(\*\s*){3,}$/.test(b.text)) {
        var mark = Muse.el('div', 'muse-bk-break', '⁂');
        mark.setAttribute('role', 'separator');
        box.appendChild(mark);
      } else {
        box.appendChild(Muse.markdown.into(Muse.el('div', 'muse-bk-block'), b.text));
      }
    });
    return box;
  }

  // What the book would hold, in the page as #muse-print-sheet: a title page,
  // the contents, then each act (a page of its own, when there are acts) and
  // each live chapter on a new page. Notes and retired chapters aren't in it.
  function buildBook(m, size) {
    var box = sheet();
    box.textContent = '';
    box.dataset.kind = 'book';
    box.dataset.size = BOOK_SIZES[size] ? size : 'a5';
    bookPage(box.dataset.size);
    return Muse.manuscriptStore.live(m.id).then(function (live) {
      var out = Muse.manuscripts.outline(m);
      var groups = out.groups
        .map(function (g) {
          return {
            act: g.act && m.acts.length ? g.act : null,
            chapters: g.chapters.filter(function (row) {
              return live[row.id];
            }),
          };
        })
        .filter(function (g) {
          return g.chapters.length;
        });

      var title = Muse.el('section', 'muse-bk-title');
      title.appendChild(heading('h1', 'muse-bk-title-text', m.title));
      title.appendChild(Muse.el('p', 'muse-bk-project', state.project.title));
      box.appendChild(title);

      var toc = Muse.el('section', 'muse-bk-toc');
      toc.appendChild(heading('h2', 'muse-bk-toc-title', 'Contents'));
      groups.forEach(function (g) {
        if (g.act) toc.appendChild(Muse.el('p', 'muse-bk-toc-act', g.act.title));
        var list = Muse.el('ol', 'muse-bk-toc-list');
        g.chapters.forEach(function (row) {
          var li = Muse.el('li', 'muse-bk-toc-entry', row.title);
          li.value = row.number;
          li.dataset.id = row.id;
          list.appendChild(li);
        });
        toc.appendChild(list);
      });
      box.appendChild(toc);

      groups.forEach(function (g) {
        if (g.act) {
          var act = Muse.el('section', 'muse-bk-act');
          act.dataset.id = g.act.id;
          act.appendChild(Muse.el('p', 'muse-bk-act-no', 'Act ' + g.act.number));
          act.appendChild(heading('h2', 'muse-bk-act-title', g.act.title));
          box.appendChild(act);
        }
        g.chapters.forEach(function (row) {
          var art = Muse.el('article', 'muse-bk-chapter');
          art.dataset.id = row.id;
          art.appendChild(Muse.el('p', 'muse-bk-chapter-no', 'Chapter ' + row.number));
          art.appendChild(heading('h3', 'muse-bk-chapter-title', row.title));
          art.appendChild(bookText(live[row.id].text));
          box.appendChild(art);
        });
      });
      return box;
    });
  }

  // ── The timeline's list by date (EX4) ───────────
  function buildTimeline() {
    var p = state.project;
    var box = sheet();
    box.textContent = '';
    box.dataset.kind = 'timeline';
    var head = Muse.el('section', 'muse-ps-cover-small');
    head.appendChild(heading('h1', 'muse-ps-title', p.title));
    head.appendChild(Muse.el('p', 'muse-ps-short', 'Timeline'));
    box.appendChild(head);
    var list = Muse.el('div', 'muse-tl-list');
    var count = Muse.timelinePage.printList(list);
    box.appendChild(list);
    if (!count) {
      box.appendChild(Muse.el('p', 'muse-empty', 'Nothing here with these filters.'));
    }
    return box;
  }

  Muse.print = {
    // The page as it reads (EX1): an element's, a class's.
    page: function () {
      return go(null);
    },

    // Only the open schematic: its picture, numbered points and their list.
    schematic: function () {
      return go('schematic');
    },

    // The project's PDF of the groups ticked (EX3).
    project: function (groups, classes, timeline) {
      return buildProject(groups, !!classes, !!timeline).then(function (box) {
        return go('sheet', box);
      });
    },

    // A manuscript as a book, at A5 or 6 × 9 in (BK1).
    book: function (m, size) {
      return buildBook(m, size).then(function (box) {
        return figuresReady(box).then(function () {
          return go('sheet');
        });
      });
    },

    // The timeline's list by date, of what its filters keep (EX4).
    timeline: function () {
      return go('sheet', buildTimeline());
    },

    // What each would hold, without printing: for the page's checks.
    buildProject: buildProject,
    buildTimeline: buildTimeline,
    buildBook: buildBook,

    // The Settings page's "Print the project": a box per group with its count
    // (ticked when the group has elements), the classes and the timeline's list.
    // Drawn again as the page opens, keeping what was ticked or cleared.
    drawSettings: function () {
      var box = Muse.$('muse-p-print-groups');
      var counts = Muse.elements.counts();
      var was = {};
      box.querySelectorAll('input').forEach(function (input) {
        was[input.value] = input.checked;
      });
      box.textContent = '';
      Muse.TYPES.forEach(function (type) {
        var label = Muse.el('label', 'muse-check');
        var input = Muse.el('input');
        input.type = 'checkbox';
        input.value = type.id;
        input.id = 'muse-p-print-' + type.id;
        input.checked = type.id in was ? was[type.id] : (counts[type.id] || 0) > 0;
        label.appendChild(input);
        label.appendChild(
          document.createTextNode(' ' + type.name + ' · ' + (counts[type.id] || 0))
        );
        box.appendChild(label);
      });
      Muse.say(Muse.$('muse-p-print-error'), '');
    },

    init: function () {
      window.addEventListener('afterprint', clear);
      window.addEventListener('hashchange', clear);
      Muse.$('muse-e-print').addEventListener('click', function () {
        Muse.print.page();
      });
      Muse.$('muse-c-print').addEventListener('click', function () {
        Muse.print.page();
      });
      Muse.$('muse-tl-print').addEventListener('click', function () {
        Muse.print.timeline();
      });
      Muse.$('muse-ms-print-btn').addEventListener('click', function () {
        var m = Muse.manuscriptsPage.current();
        if (!m) return;
        Muse.say(Muse.$('muse-ms-print-error'), '');
        var button = Muse.$('muse-ms-print-btn');
        button.disabled = true;
        Muse.print
          .book(m, Muse.$('muse-ms-print-size').value)
          .catch(function (err) {
            Muse.say(Muse.$('muse-ms-print-error'), 'It couldn’t be printed: ' + err.message);
          })
          .then(function () {
            button.disabled = false;
          });
      });
      Muse.$('muse-p-print-btn').addEventListener('click', function () {
        var groups = [];
        Muse.$('muse-p-print-groups')
          .querySelectorAll('input:checked')
          .forEach(function (input) {
            groups.push(input.value);
          });
        var classes = Muse.$('muse-p-print-classes').checked;
        var timeline = Muse.$('muse-p-print-timeline').checked;
        if (!groups.length && !classes && !timeline) {
          Muse.say(Muse.$('muse-p-print-error'), 'Tick at least one group to print.');
          return;
        }
        Muse.say(Muse.$('muse-p-print-error'), '');
        var button = Muse.$('muse-p-print-btn');
        button.disabled = true;
        Muse.print
          .project(groups, classes, timeline)
          .catch(function (err) {
            Muse.say(Muse.$('muse-p-print-error'), 'It couldn’t be printed: ' + err.message);
          })
          .then(function () {
            button.disabled = false;
          });
      });
    },
  };
})();
