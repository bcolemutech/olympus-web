/* global module, window, require */
(function () {
  'use strict';

  // Manuscripts, acts and chapters (planning/the-muse.md §3 MS1–MS5, "M-500
  // details": MN1–MN4, ME1, MC3, §4; M-501 / #1004), as plain data: what they
  // hold, the order a manuscript reads in, and the writes that make, change,
  // move, retire and bring them back. This file is the same, byte for byte, in
  // functions/muse/manuscripts.js (a test fails if the copies differ), so the
  // page and the Muse connector make the same checks and the same writes.
  //
  //   muse_projects/{p}/manuscripts/{id}
  //     title     "The Drowned King"
  //     peek      the sneak peek (Markdown), shown in the list (MN1)
  //     order     its place among the project's manuscripts, from 0
  //     acts      an ordered list of { id, title } (MN2: acts are optional)
  //     contents  { <chapter id>: { act, place, title, status, words } }: every
  //               live chapter's line, so the manuscript's page is one read.
  //               `act` is an act's id or null, `place` its place among its
  //               act's chapters. A chapter's act and place are kept here only,
  //               so a move is one write; its title, status and words are the
  //               chapter's own, copied, and the rules check they agree.
  //     createdAt, updatedAt
  //
  //   muse_projects/{p}/chapters/{id}
  //     manuscript  the manuscript it belongs to (fixed)
  //     title, status (idea, draft, revised or done; MN3)
  //     text        Markdown: the chapter itself; a *** line is a scene break
  //     notes       Markdown: the writer's own, not part of the text or its count
  //     words       the text's words (./words.js)
  //     mentions    the ids its text links to (ME1, as ./links.js mentionsOf)
  //     images      the studio images in its text, ![caption](muse:im/<id>)
  //     retired     a retired chapter leaves its manuscript's contents
  //     createdAt, updatedAt
  //
  // A manuscript reads its chapters without an act first, then each act's in
  // the acts' order; within one, by place. Its words are the sum of its lines,
  // worked out when read, so two chapters saved at once can't leave a total
  // wrong. A line is written by a merge of its own key only, for the same
  // reason. Checks give { value } or { error }; plans are lists of writes,
  // { op, path, data }, as in ./model.js, done in one batch. A version of a
  // chapter or a manuscript is kept by ./versions.js.

  function dep(name, file) {
    return typeof window !== 'undefined' && window.Muse && window.Muse[name]
      ? window.Muse[name]
      : require(file);
  }

  var links = dep('links', './links.js');
  var words = dep('words', './words.js');

  var NOW = links.NOW;
  var DELETE = { __muse: 'delete' };
  var STATUSES = ['idea', 'draft', 'revised', 'done'];
  var STATUS_NAME = { idea: 'Idea', draft: 'Draft', revised: 'Revised', done: 'Done' };
  var LIMITS = {
    title: 200,
    peek: 5000,
    acts: 50,
    chapters: 500, // live chapters in one manuscript
    manuscripts: 50, // in one project
    text: 400000,
    notes: 50000,
    images: 200,
    lines: 2000, // read at once over the connector
  };
  var ID = /^[A-Za-z0-9_-]{1,128}$/;
  var ACT_ID = /^a[a-z0-9]{1,12}$/;

  function projectPath(projectId) {
    return 'muse_projects/' + projectId;
  }

  function manuscriptPath(projectId, id) {
    return projectPath(projectId) + '/manuscripts/' + id;
  }

  function chapterPath(projectId, id) {
    return projectPath(projectId) + '/chapters/' + id;
  }

  function tidy(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/\s+/g, ' ')
      .trim();
  }

  function has(map, key) {
    return !!map && Object.prototype.hasOwnProperty.call(map, key);
  }

  // A text as stored: a string, with Unix line ends.
  function textOf(value) {
    return String(value === undefined || value === null ? '' : value).replace(/\r\n?/g, '\n');
  }

  // ── Reading ─────────────────────────────────────

  function lineOf(line) {
    line = line || {};
    return {
      act: typeof line.act === 'string' && line.act ? line.act : null,
      place: typeof line.place === 'number' && isFinite(line.place) ? line.place : 0,
      title: typeof line.title === 'string' ? line.title : '',
      status: STATUSES.indexOf(line.status) === -1 ? 'draft' : line.status,
      words: typeof line.words === 'number' && line.words >= 0 ? line.words : 0,
    };
  }

  // A manuscript as stored, with its id, as plain values.
  function read(id, data) {
    data = data || {};
    var contents = {};
    var stored = data.contents && typeof data.contents === 'object' ? data.contents : {};
    Object.keys(stored).forEach(function (key) {
      if (stored[key] && typeof stored[key] === 'object') contents[key] = lineOf(stored[key]);
    });
    return {
      id: id,
      title: data.title || '',
      peek: data.peek || '',
      order: typeof data.order === 'number' ? data.order : 0,
      acts: (Array.isArray(data.acts) ? data.acts : [])
        .filter(function (a) {
          return a && typeof a.id === 'string';
        })
        .map(function (a) {
          return { id: a.id, title: a.title || '' };
        }),
      contents: contents,
      createdAt: data.createdAt || null,
      updatedAt: data.updatedAt || null,
    };
  }

  // A chapter as stored, with its id, as plain values.
  function readChapter(id, data) {
    data = data || {};
    return {
      id: id,
      manuscript: data.manuscript || null,
      title: data.title || '',
      status: STATUSES.indexOf(data.status) === -1 ? 'draft' : data.status,
      text: data.text || '',
      notes: data.notes || '',
      words: typeof data.words === 'number' ? data.words : 0,
      mentions: Array.isArray(data.mentions) ? data.mentions.slice() : [],
      images: Array.isArray(data.images) ? data.images.slice() : [],
      retired: data.retired === true,
      createdAt: data.createdAt || null,
      updatedAt: data.updatedAt || null,
    };
  }

  // A project's manuscripts in their order.
  function inOrder(list) {
    return (list || []).slice().sort(function (a, b) {
      return a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
  }

  function actIn(manuscript, id) {
    var acts = (manuscript && manuscript.acts) || [];
    for (var i = 0; i < acts.length; i++) if (acts[i].id === id) return acts[i];
    return null;
  }

  // The group a line reads in: its act, or none when it has none (or its act
  // has gone).
  function groupOf(manuscript, line) {
    return line && line.act && actIn(manuscript, line.act) ? line.act : null;
  }

  // The chapter ids of one group (an act's id, or null), by place.
  function groupIds(manuscript, act) {
    var contents = manuscript.contents || {};
    return Object.keys(contents)
      .filter(function (id) {
        return groupOf(manuscript, contents[id]) === act;
      })
      .sort(function (a, b) {
        return contents[a].place - contents[b].place || (a < b ? -1 : a > b ? 1 : 0);
      });
  }

  // How a manuscript reads (MN2): { groups, order, count, words }.
  //   groups  [{ act: null or { id, title, number }, words, chapters }]: the
  //           chapters with no act first (when there are any, or no acts),
  //           then every act, even an empty one
  //   chapters [{ id, number, title, status, words, act }], numbered across
  //           the whole manuscript from 1
  //   order   every chapter's id in reading order
  function outline(manuscript) {
    var contents = manuscript.contents || {};
    var groups = [];
    var order = [];
    var number = 0;
    function group(act) {
      var ids = groupIds(manuscript, act ? act.id : null);
      var chapters = ids.map(function (id) {
        var line = contents[id];
        number++;
        order.push(id);
        return {
          id: id,
          number: number,
          title: line.title,
          status: line.status,
          words: line.words,
          act: act ? act.id : null,
        };
      });
      return { act: act, words: words.total(chapters), chapters: chapters };
    }
    var loose = group(null);
    if (loose.chapters.length || !manuscript.acts.length) groups.push(loose);
    manuscript.acts.forEach(function (act, i) {
      groups.push(group({ id: act.id, title: act.title, number: i + 1 }));
    });
    return { groups: groups, order: order, count: order.length, words: wordsOf(manuscript) };
  }

  // A manuscript's words: the sum of its lines.
  function wordsOf(manuscript) {
    var contents = (manuscript && manuscript.contents) || {};
    return words.total(
      Object.keys(contents).map(function (id) {
        return contents[id];
      })
    );
  }

  // Where a chapter is (MN2): { number, act, previous, next }, each of those
  // a chapter row of outline(), or null; null when it isn't in the contents.
  function neighbours(manuscript, id) {
    var out = outline(manuscript);
    var rows = [];
    out.groups.forEach(function (g) {
      rows = rows.concat(g.chapters);
    });
    var at = -1;
    for (var i = 0; i < rows.length; i++) if (rows[i].id === id) at = i;
    if (at === -1) return null;
    return {
      number: rows[at].number,
      act: actIn(manuscript, rows[at].act),
      previous: at > 0 ? rows[at - 1] : null,
      next: at < rows.length - 1 ? rows[at + 1] : null,
    };
  }

  // ── Checks ──────────────────────────────────────

  function checkTitle(value, what) {
    var text = tidy(value);
    if (!text) return { error: (what || 'A manuscript') + ' needs a title.' };
    if (text.length > LIMITS.title) {
      return { error: 'A title is at most ' + LIMITS.title + ' characters.' };
    }
    return { value: text };
  }

  function checkLong(value, limit, what) {
    var text = textOf(value);
    if (text.length > limit) {
      return { error: what + ' is at most ' + limit.toLocaleString('en-GB') + ' characters.' };
    }
    return { value: text.trim() ? text : '' };
  }

  function checkStatus(value) {
    if (value === undefined || value === null || value === '') return { value: 'draft' };
    var text = tidy(value).toLowerCase();
    if (STATUSES.indexOf(text) === -1) {
      return { error: 'A chapter’s status is idea, draft, revised or done.' };
    }
    return { value: text };
  }

  // The studio images a text shows, ![caption](muse:im/<id>), once each.
  function imagesOf(text) {
    var out = [];
    var re = /!\[[^\]\n]*\]\(muse:im\/([A-Za-z0-9_-]{1,200})\)/g;
    var m;
    while ((m = re.exec(String(text || '')))) {
      if (out.indexOf(m[1]) === -1) out.push(m[1]);
    }
    return out.slice(0, LIMITS.images);
  }

  // A chapter's own fields, `input` merged over `current` (a chapter as read,
  // or none for a new one), with what is worked out from its text.
  function checkChapter(input, current) {
    input = input || {};
    var base = current || { title: '', status: 'draft', text: '', notes: '' };
    var title = checkTitle(has(input, 'title') ? input.title : base.title, 'A chapter');
    if (title.error) return title;
    var status = checkStatus(has(input, 'status') ? input.status : base.status);
    if (status.error) return status;
    var text = checkLong(has(input, 'text') ? input.text : base.text, LIMITS.text, 'A chapter');
    if (text.error) return text;
    var notes = checkLong(
      has(input, 'notes') ? input.notes : base.notes,
      LIMITS.notes,
      'A chapter’s notes'
    );
    if (notes.error) return notes;
    return {
      value: {
        title: title.value,
        status: status.value,
        text: text.value,
        notes: notes.value,
        words: words.count(text.value),
        mentions: links.mentionsOf(text.value),
        images: imagesOf(text.value),
      },
    };
  }

  // A chapter's line in its manuscript's contents (without its act and place).
  function lineFields(fields) {
    return { title: fields.title, status: fields.status, words: fields.words };
  }

  function liveCount(manuscript) {
    return Object.keys(manuscript.contents || {}).length;
  }

  // The next place at the end of a group.
  function nextPlace(manuscript, act) {
    var contents = manuscript.contents || {};
    return groupIds(manuscript, act).reduce(function (top, id) {
      return Math.max(top, contents[id].place + 1);
    }, 0);
  }

  // An act named by its id, its number ("2", "Act 2") or a title only it has.
  // Gives { value: act } or { error }.
  function findAct(manuscript, ref) {
    var text = tidy(ref);
    if (!text) return { error: 'Name an act.' };
    var acts = manuscript.acts || [];
    var direct = actIn(manuscript, text);
    if (direct) return { value: direct };
    var folded = links.fold(text);
    var named = acts.filter(function (a) {
      return links.fold(a.title) === folded;
    });
    if (named.length === 1) return { value: named[0] };
    if (named.length > 1) return { error: '“' + text + '” names ' + named.length + ' acts.' };
    var m = /^(?:act\s*)?#?(\d+)$/i.exec(text);
    if (m && Number(m[1]) >= 1 && Number(m[1]) <= acts.length) {
      return { value: acts[Number(m[1]) - 1] };
    }
    return { error: 'No act “' + text + '” in ' + (manuscript.title || 'this manuscript') + '.' };
  }

  // A live chapter named by its id, its number in the manuscript ("3", "#3")
  // or a title only one has. Gives { value: chapter row of outline() }.
  function findChapter(manuscript, ref) {
    var text = tidy(ref);
    if (!text) return { error: 'Name a chapter.' };
    var rows = [];
    outline(manuscript).groups.forEach(function (g) {
      rows = rows.concat(g.chapters);
    });
    for (var i = 0; i < rows.length; i++) if (rows[i].id === text) return { value: rows[i] };
    var folded = links.fold(text);
    var named = rows.filter(function (r) {
      return links.fold(r.title) === folded;
    });
    if (named.length === 1) return { value: named[0] };
    if (named.length > 1) {
      return { error: '“' + text + '” names ' + named.length + ' chapters: give its number.' };
    }
    var m = /^(?:chapter\s*|ch\.?\s*)?#?(\d+)$/i.exec(text);
    if (m && Number(m[1]) >= 1 && Number(m[1]) <= rows.length) {
      return { value: rows[Number(m[1]) - 1] };
    }
    return {
      error: 'No chapter “' + text + '” in ' + (manuscript.title || 'this manuscript') + '.',
    };
  }

  // ── Manuscripts ─────────────────────────────────

  // A new manuscript, `input` { title, peek? }, after `siblings` (read()).
  function planCreate(projectId, id, input, siblings) {
    input = input || {};
    siblings = siblings || [];
    if (siblings.length >= LIMITS.manuscripts) {
      return { error: 'A project has at most ' + LIMITS.manuscripts + ' manuscripts.' };
    }
    var title = checkTitle(input.title);
    if (title.error) return title;
    var peek = checkLong(input.peek, LIMITS.peek, 'A sneak peek');
    if (peek.error) return peek;
    var order = siblings.reduce(function (top, m) {
      return Math.max(top, m.order + 1);
    }, 0);
    return {
      value: [
        {
          op: 'set',
          path: manuscriptPath(projectId, id),
          data: {
            title: title.value,
            peek: peek.value,
            order: order,
            acts: [],
            contents: {},
            createdAt: NOW,
            updatedAt: NOW,
          },
        },
      ],
    };
  }

  // A change to a manuscript's title or sneak peek.
  function planUpdate(projectId, current, changes) {
    changes = changes || {};
    var data = { updatedAt: NOW };
    if (has(changes, 'title')) {
      var title = checkTitle(changes.title);
      if (title.error) return title;
      data.title = title.value;
    }
    if (has(changes, 'peek')) {
      var peek = checkLong(changes.peek, LIMITS.peek, 'A sneak peek');
      if (peek.error) return peek;
      data.peek = peek.value;
    }
    return { value: [{ op: 'update', path: manuscriptPath(projectId, current.id), data: data }] };
  }

  // A manuscript is deleted only when it holds no chapters, live or retired
  // (`chapters`: how many it has).
  function planDelete(projectId, current, chapters) {
    if (chapters > 0) {
      return {
        error:
          'Only a manuscript with no chapters can be deleted: retire its chapters and delete ' +
          'them first.',
      };
    }
    return { value: [{ op: 'delete', path: manuscriptPath(projectId, current.id), data: {} }] };
  }

  // Puts a manuscript at `position` (from 1) among the project's, the others
  // keeping their order (as ./schematics.js planPlace).
  function planPlace(projectId, siblings, id, position) {
    var list = inOrder(siblings);
    var at = list.findIndex(function (m) {
      return m.id === id;
    });
    if (at === -1) return { error: 'That manuscript is no longer there.' };
    var to = Math.max(0, Math.min(list.length - 1, Math.round(Number(position) || 1) - 1));
    var moved = list.splice(at, 1)[0];
    list.splice(to, 0, moved);
    var writes = [];
    list.forEach(function (m, n) {
      if (m.order !== n) {
        writes.push({
          op: 'update',
          path: manuscriptPath(projectId, m.id),
          data: { order: n, updatedAt: NOW },
        });
      }
    });
    return { value: writes };
  }

  function planMove(projectId, siblings, id, direction) {
    var at = inOrder(siblings).findIndex(function (m) {
      return m.id === id;
    });
    if (at === -1) return { error: 'That manuscript is no longer there.' };
    return planPlace(projectId, siblings, id, at + 1 + (direction < 0 ? -1 : 1));
  }

  // ── Acts ────────────────────────────────────────

  function makeActId(taken, random) {
    for (var n = 0; n < 1000; n++) {
      var tail = random ? String(random()) : Math.random().toString(36).slice(2, 8);
      var id =
        'a' +
        tail
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '')
          .slice(0, 8);
      if (id.length > 1 && !taken[id] && ACT_ID.test(id)) return id;
    }
    return 'a' + Date.now().toString(36);
  }

  // The acts as `list` says, in its order: [{ id?, title }]. An act given
  // with an id keeps it (and its chapters); one without is new. An act left
  // out is deleted, which is refused while chapters are in it.
  function checkActs(manuscript, list, random) {
    if (!Array.isArray(list)) return { error: 'The acts are a list.' };
    if (list.length > LIMITS.acts) {
      return { error: 'A manuscript has at most ' + LIMITS.acts + ' acts.' };
    }
    var taken = {};
    (manuscript.acts || []).forEach(function (a) {
      taken[a.id] = true;
    });
    var seen = {};
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i] || {};
      var title = checkTitle(item.title, 'An act');
      if (title.error) return title;
      var id = item.id;
      if (id !== undefined && id !== null && id !== '') {
        if (!actIn(manuscript, id)) return { error: 'No act with the id “' + id + '”.' };
        if (seen[id]) return { error: 'An act is listed twice.' };
      } else {
        id = makeActId(taken, random);
        taken[id] = true;
      }
      seen[id] = true;
      out.push({ id: id, title: title.value });
    }
    for (var j = 0; j < (manuscript.acts || []).length; j++) {
      var act = manuscript.acts[j];
      if (seen[act.id]) continue;
      var held = groupIds(manuscript, act.id).length;
      if (held) {
        return {
          error:
            '“' +
            act.title +
            '” holds ' +
            (held === 1 ? 'a chapter' : held + ' chapters') +
            ': move ' +
            (held === 1 ? 'it' : 'them') +
            ' out before deleting it.',
        };
      }
    }
    return { value: out };
  }

  function planSetActs(projectId, manuscript, list, random) {
    var acts = checkActs(manuscript, list, random);
    if (acts.error) return acts;
    return {
      value: [
        {
          op: 'update',
          path: manuscriptPath(projectId, manuscript.id),
          data: { acts: acts.value, updatedAt: NOW },
        },
      ],
      acts: acts.value,
    };
  }

  // ── Chapters ────────────────────────────────────

  // The write of a manuscript's lines, merged key by key: `lines` maps a
  // chapter id to its line's fields (some or all), or DELETE.
  function contentsWrite(projectId, manuscriptId, lines) {
    return {
      op: 'merge',
      path: manuscriptPath(projectId, manuscriptId),
      data: { contents: lines, updatedAt: NOW },
    };
  }

  // A new chapter at the end of an act (or of the chapters with none).
  // `input`: { title, status?, text?, notes?, act? (an act's id or null) }.
  function planCreateChapter(projectId, manuscript, id, input) {
    input = input || {};
    if (liveCount(manuscript) >= LIMITS.chapters) {
      return { error: 'A manuscript has at most ' + LIMITS.chapters + ' chapters.' };
    }
    var act = input.act === undefined || input.act === '' ? null : input.act;
    if (act !== null && !actIn(manuscript, act)) return { error: 'That act is no longer there.' };
    var checked = checkChapter(input, null);
    if (checked.error) return checked;
    var f = checked.value;
    var lines = {};
    lines[id] = Object.assign({ act: act, place: nextPlace(manuscript, act) }, lineFields(f));
    return {
      value: [
        {
          op: 'set',
          path: chapterPath(projectId, id),
          data: {
            manuscript: manuscript.id,
            title: f.title,
            status: f.status,
            text: f.text,
            notes: f.notes,
            words: f.words,
            mentions: f.mentions,
            images: f.images,
            retired: false,
            createdAt: NOW,
            updatedAt: NOW,
          },
        },
        contentsWrite(projectId, manuscript.id, lines),
      ],
      fields: f,
    };
  }

  // A change to a chapter's title, status, text or notes, its line kept in
  // step while it is live.
  function planUpdateChapter(projectId, manuscript, current, changes) {
    var checked = checkChapter(changes, current);
    if (checked.error) return checked;
    var f = checked.value;
    var writes = [
      {
        op: 'update',
        path: chapterPath(projectId, current.id),
        data: {
          title: f.title,
          status: f.status,
          text: f.text,
          notes: f.notes,
          words: f.words,
          mentions: f.mentions,
          images: f.images,
          updatedAt: NOW,
        },
      },
    ];
    if (!current.retired) {
      var lines = {};
      var line = lineFields(f);
      // A line missing from the contents is put back at the end.
      if (!has(manuscript.contents, current.id)) {
        var act = lastAct(manuscript);
        line = Object.assign({ act: act, place: nextPlace(manuscript, act) }, line);
      }
      lines[current.id] = line;
      writes.push(contentsWrite(projectId, manuscript.id, lines));
    }
    return { value: writes, fields: f };
  }

  function lastAct(manuscript) {
    var acts = manuscript.acts || [];
    return acts.length ? acts[acts.length - 1].id : null;
  }

  // Moves a chapter (MN2): `to` { act? (an act's id, or null for none),
  // position? (from 1, in its act), direction? (-1 earlier, 1 later) }. Every
  // line whose act or place changes is written; the others are left alone.
  function planMoveChapter(projectId, manuscript, id, to) {
    to = to || {};
    var contents = manuscript.contents || {};
    if (!has(contents, id)) return { error: 'That chapter isn’t in this manuscript’s contents.' };
    var from = groupOf(manuscript, contents[id]);
    var target = has(to, 'act') ? (to.act === '' ? null : to.act) : from;
    if (target !== null && !actIn(manuscript, target)) {
      return { error: 'That act is no longer there.' };
    }
    var groups = {};
    var key = function (act) {
      return act === null ? '' : act;
    };
    groups[key(from)] = groupIds(manuscript, from).filter(function (x) {
      return x !== id;
    });
    if (target !== from) groups[key(target)] = groupIds(manuscript, target);
    var into = groups[key(target)];
    var at;
    if (has(to, 'position') && to.position !== undefined && to.position !== null) {
      at = Math.round(Number(to.position) || 1) - 1;
    } else if (has(to, 'direction') && target === from) {
      at = groupIds(manuscript, from).indexOf(id) + (to.direction < 0 ? -1 : 1);
    } else {
      at = into.length;
    }
    at = Math.max(0, Math.min(into.length, at));
    into.splice(at, 0, id);
    var lines = {};
    Object.keys(groups).forEach(function (k) {
      var act = k === '' ? null : k;
      groups[k].forEach(function (chapter, place) {
        var line = contents[chapter];
        var actNow = chapter === id ? target : act;
        // A line whose act has gone is in none: it is written with null.
        if (line.place !== place || line.act !== actNow) {
          lines[chapter] = { act: actNow, place: place };
        }
      });
    });
    if (!Object.keys(lines).length) return { value: [] };
    return { value: [contentsWrite(projectId, manuscript.id, lines)] };
  }

  // Retires a chapter: it leaves the contents and the counts, and keeps its
  // page, to be brought back.
  function planRetireChapter(projectId, manuscript, chapter) {
    if (chapter.retired) return { error: 'That chapter is already retired.' };
    var lines = {};
    lines[chapter.id] = DELETE;
    return {
      value: [
        {
          op: 'update',
          path: chapterPath(projectId, chapter.id),
          data: { retired: true, updatedAt: NOW },
        },
        contentsWrite(projectId, manuscript.id, lines),
      ],
    };
  }

  // Brings a retired chapter back, at the end of the manuscript (in its last
  // act, when it has acts).
  function planRestoreChapter(projectId, manuscript, chapter) {
    if (!chapter.retired) return { error: 'That chapter isn’t retired.' };
    if (liveCount(manuscript) >= LIMITS.chapters) {
      return { error: 'A manuscript has at most ' + LIMITS.chapters + ' chapters.' };
    }
    var act = lastAct(manuscript);
    var lines = {};
    lines[chapter.id] = Object.assign(
      { act: act, place: nextPlace(manuscript, act) },
      lineFields(chapter)
    );
    return {
      value: [
        {
          op: 'update',
          path: chapterPath(projectId, chapter.id),
          data: { retired: false, updatedAt: NOW },
        },
        contentsWrite(projectId, manuscript.id, lines),
      ],
    };
  }

  // Deletes a retired chapter for good, with its versions (`versionIds`).
  function planDeleteChapter(projectId, chapter, versionIds) {
    if (!chapter.retired) return { error: 'Retire a chapter before deleting it.' };
    var writes = [{ op: 'delete', path: chapterPath(projectId, chapter.id), data: {} }];
    (versionIds || []).forEach(function (id) {
      writes.push({ op: 'delete', path: projectPath(projectId) + '/versions/' + id, data: {} });
    });
    return { value: writes };
  }

  // ── Lines (MC3) ─────────────────────────────────

  // A text's lines (a text with nothing in it has one, empty).
  function linesOf(text) {
    return textOf(text).split('\n');
  }

  // Lines `from` to `to` (from 1, both kept, as far as the text goes):
  // { lines: [{ n, text }], from, to, total } or { error }.
  function readLines(text, from, to) {
    var all = linesOf(text);
    var total = all.length;
    var start = from === undefined || from === null ? 1 : Math.round(Number(from));
    if (!isFinite(start) || start < 1) return { error: 'Lines are counted from 1.' };
    if (start > total) {
      return { error: 'It has ' + total + (total === 1 ? ' line' : ' lines') + '.' };
    }
    var end = to === undefined || to === null ? total : Math.round(Number(to));
    if (!isFinite(end) || end < start) return { error: 'The last line is before the first.' };
    end = Math.min(end, total, start + LIMITS.lines - 1);
    var lines = [];
    for (var n = start; n <= end; n++) lines.push({ n: n, text: all[n - 1] });
    return { lines: lines, from: start, to: end, total: total };
  }

  function occurrences(text, find) {
    var count = 0;
    var at = text.indexOf(find);
    var first = at;
    while (at !== -1) {
      count++;
      at = text.indexOf(find, at + find.length);
    }
    return { count: count, first: first };
  }

  // The line a character offset is on, from 1.
  function lineAt(text, offset) {
    return text.slice(0, offset).split('\n').length;
  }

  // An edit of a chapter's text (MC3), one of:
  //   { from, to, expected, text }  lines from–to (from 1) replaced by `text`;
  //                                  `expected` must be exactly what they hold
  //                                  now, so an out-of-date edit is refused
  //   { after, text }                `text` put in after line `after` (0: at
  //                                  the start)
  //   { find, replace }              an exact passage, found once, replaced
  // Gives { value: the new text, lines: { from, to } (the lines it now fills) }
  // or { error }.
  function planEdit(text, edit) {
    text = textOf(text);
    edit = edit || {};
    var all = linesOf(text);
    var total = all.length;
    if (has(edit, 'find') && edit.find !== undefined) {
      var find = textOf(edit.find);
      if (!find) return { error: 'Say what passage to find.' };
      var replace = textOf(edit.replace);
      var found = occurrences(text, find);
      if (!found.count) {
        return { error: 'That passage isn’t in the chapter as it is now: read it again.' };
      }
      if (found.count > 1) {
        return {
          error:
            'That passage is in the chapter ' +
            found.count +
            ' times: give more of it, so it is found once, or edit by lines.',
        };
      }
      var out = text.slice(0, found.first) + replace + text.slice(found.first + find.length);
      var start = lineAt(text, found.first);
      return { value: out, lines: { from: start, to: start + linesOf(replace).length - 1 } };
    }
    if (has(edit, 'after') && edit.after !== undefined) {
      var after = Math.round(Number(edit.after));
      if (!isFinite(after) || after < 0 || after > total) {
        return { error: 'Put it after a line from 0 to ' + total + '.' };
      }
      var added = linesOf(edit.text);
      var lines = all.slice(0, after).concat(added, all.slice(after));
      return { value: lines.join('\n'), lines: { from: after + 1, to: after + added.length } };
    }
    if (!has(edit, 'from') || !has(edit, 'to')) {
      return {
        error: 'Give lines (from, to and the text expected there), after, or find and replace.',
      };
    }
    var from = Math.round(Number(edit.from));
    var to = Math.round(Number(edit.to));
    if (!isFinite(from) || !isFinite(to) || from < 1 || to < from || to > total) {
      return {
        error:
          'Lines ' + edit.from + '–' + edit.to + ' aren’t in it: it has ' + total + ' lines now.',
      };
    }
    if (edit.expected === undefined || edit.expected === null) {
      return { error: 'Say what lines ' + from + '–' + to + ' hold now (expected).' };
    }
    var now = all.slice(from - 1, to).join('\n');
    if (now !== textOf(edit.expected)) {
      return {
        error:
          'Lines ' +
          from +
          '–' +
          to +
          ' don’t hold what was expected: the chapter has changed. Read it again.',
      };
    }
    var put = edit.text === undefined || edit.text === null ? [] : linesOf(edit.text);
    var next = all.slice(0, from - 1).concat(put, all.slice(to));
    return {
      value: next.join('\n'),
      lines: put.length ? { from: from, to: from + put.length - 1 } : { from: from, to: from - 1 },
    };
  }

  var api = {
    STATUSES: STATUSES,
    STATUS_NAME: STATUS_NAME,
    LIMITS: LIMITS,
    ID: ID,
    DELETE: DELETE,
    manuscriptPath: manuscriptPath,
    chapterPath: chapterPath,
    read: read,
    readChapter: readChapter,
    lineOf: lineOf,
    inOrder: inOrder,
    actIn: actIn,
    outline: outline,
    wordsOf: wordsOf,
    neighbours: neighbours,
    checkTitle: checkTitle,
    checkStatus: checkStatus,
    checkChapter: checkChapter,
    imagesOf: imagesOf,
    findAct: findAct,
    findChapter: findChapter,
    planCreate: planCreate,
    planUpdate: planUpdate,
    planDelete: planDelete,
    planPlace: planPlace,
    planMove: planMove,
    checkActs: checkActs,
    planSetActs: planSetActs,
    planCreateChapter: planCreateChapter,
    planUpdateChapter: planUpdateChapter,
    planMoveChapter: planMoveChapter,
    planRetireChapter: planRetireChapter,
    planRestoreChapter: planRestoreChapter,
    planDeleteChapter: planDeleteChapter,
    linesOf: linesOf,
    readLines: readLines,
    planEdit: planEdit,
  };

  if (typeof window !== 'undefined') {
    window.Muse = window.Muse || {};
    window.Muse.manuscripts = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
