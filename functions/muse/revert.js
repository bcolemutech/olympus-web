/* global module, window, require */
(function () {
  'use strict';

  // Comparing a version with now, and reverting to it (planning/the-muse.md
  // §3 VR1–VR4, "M-400 details"; M-401 / #992), as plain data. This file is
  // the same, byte for byte, in functions/muse/revert.js (a test fails if the
  // copies differ), so the page and the Muse connector compare and revert
  // alike.
  //
  // A version (./versions.js) is a whole copy of one thing: the project, an
  // element, a class, a schematic, a manuscript or a chapter (M-501). Comparing (VR3) gives what changed from
  // the thing as it is now, field by field, with the words added and removed
  // in a text. Reverting (VR4) brings back the whole document as kept, through
  // the same checks a save goes through (./model.js, ./classes.js,
  // ./schematics.js), so an element's index line and `mentions` follow and the
  // rules' checks hold. First the present is kept as a version (VR1). What was
  // deleted since (a class, a lane, an epoch, a residence, a photo, a point's
  // element) is left out, and the plan says so in `left`. Relationships and
  // schematics are their own things and stay as they are; an element stays
  // retired or live as it is now.

  function dep(name, file) {
    return typeof window !== 'undefined' && window.Muse && window.Muse[name]
      ? window.Muse[name]
      : require(file);
  }

  var versions = dep('versions', './versions.js');
  var model = dep('model', './model.js');
  var fields = dep('fields', './fields.js');
  var classes = dep('classes', './classes.js');
  var schematics = dep('schematics', './schematics.js');
  var calendar = dep('calendar', './calendar.js');
  var timeline = dep('timeline', './timeline.js');
  var manuscripts = dep('manuscripts', './manuscripts.js');

  var KINDS = ['project', 'element', 'class', 'schematic', 'manuscript', 'chapter'];
  var COLLECTION = {
    element: 'elements',
    class: 'classes',
    schematic: 'schematics',
    manuscript: 'manuscripts',
    chapter: 'chapters',
  };
  var KIND_OF = {
    elements: 'element',
    classes: 'class',
    schematics: 'schematic',
    manuscripts: 'manuscript',
    chapters: 'chapter',
  };
  var MCP_LABEL = 'Kept before Claude changed it';
  var PAGE_LABEL = 'Saved without a name';
  // Past this many token pairs, a text's changed middle is shown removed and
  // added whole, not word by word (a word diff is quadratic).
  var DIFF_LIMIT = 1000000;

  // ── Which thing a version is of ─────────────────

  // { kind, id } from a version's `of`, or null for a path that isn't one.
  function thingOf(of) {
    var parts = String(of || '').split('/');
    if (parts[0] !== 'muse_projects' || !parts[1]) return null;
    if (parts.length === 2) return { kind: 'project', id: null };
    if (parts.length === 4 && KIND_OF[parts[2]] && parts[3]) {
      return { kind: KIND_OF[parts[2]], id: parts[3] };
    }
    return null;
  }

  // A version's name as a list shows it.
  function labelOf(version) {
    if (version && version.name) return version.name;
    return version && version.by === 'mcp' ? MCP_LABEL : PAGE_LABEL;
  }

  // ── Words added and removed ─────────────────────

  function tokens(text) {
    return String(text === undefined || text === null ? '' : text).match(/\s+|[^\s]+/g) || [];
  }

  function push(out, op, text) {
    if (!text) return;
    var last = out[out.length - 1];
    if (last && last.op === op) last.text += text;
    else out.push({ op: op, text: text });
  }

  // Runs made easier to read: the changes between two unchanged stretches
  // as one removal then one addition, a space or a short word alone between
  // them counted in both ("He rode" to "The king rode" reads as He → The
  // king, not as words threaded around a shared space).
  function tidy(runs) {
    var out = [];
    var i = 0;
    var del = '';
    var add = '';
    // An unchanged run between changes is counted in them when it is only
    // space, or shorter than the changes on both sides of it (a lone "the"
    // shared by two different sentences).
    function absorbs(text, at) {
      if (/^\s+$/.test(text)) return true;
      var next = 0;
      for (var k = at + 1; k < runs.length && runs[k].op !== 'same'; k++) {
        next = Math.max(next, runs[k].text.length);
      }
      return text.length < Math.max(del.length, add.length) && text.length < next;
    }
    while (i < runs.length) {
      if (runs[i].op === 'same') {
        push(out, 'same', runs[i].text);
        i++;
        continue;
      }
      del = '';
      add = '';
      var j = i;
      while (j < runs.length) {
        var run = runs[j];
        if (run.op === 'del') del += run.text;
        else if (run.op === 'add') add += run.text;
        else if (j + 1 < runs.length && runs[j + 1].op !== 'same' && absorbs(run.text, j)) {
          del += run.text;
          add += run.text;
        } else break;
        j++;
      }
      push(out, 'del', del);
      push(out, 'add', add);
      i = j;
    }
    return out;
  }

  // The runs between two lists of tokens, `a` and `b` (pushed onto `out`),
  // by their longest common run; past DIFF_LIMIT pairs, `a` removed and `b`
  // added whole. `inner(del, add)`, when given, makes runs of a changed
  // stretch (a removal next to an addition) instead of leaving it whole.
  function runsOf(a, b, out, inner) {
    var start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    var endA = a.length;
    var endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
      endA--;
      endB--;
    }
    push(out, 'same', a.slice(0, start).join(''));
    var midA = a.slice(start, endA);
    var midB = b.slice(start, endB);
    var n = midA.length;
    var m = midB.length;
    if (n && m && (n + 1) * (m + 1) <= DIFF_LIMIT) {
      // The longest common run of tokens, then walked back into runs.
      var width = m + 1;
      var table = new Uint32Array((n + 1) * width);
      for (var i = n - 1; i >= 0; i--) {
        for (var j = m - 1; j >= 0; j--) {
          table[i * width + j] =
            midA[i] === midB[j]
              ? table[(i + 1) * width + j + 1] + 1
              : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
        }
      }
      var x = 0;
      var y = 0;
      while (x < n && y < m) {
        if (midA[x] === midB[y]) {
          push(out, 'same', midA[x]);
          x++;
          y++;
        } else if (table[(x + 1) * width + y] >= table[x * width + y + 1]) {
          push(out, 'del', midA[x++]);
        } else {
          push(out, 'add', midB[y++]);
        }
      }
      push(out, 'del', midA.slice(x).join(''));
      push(out, 'add', midB.slice(y).join(''));
    } else {
      push(out, 'del', midA.join(''));
      push(out, 'add', midB.join(''));
    }
    push(out, 'same', a.slice(endA).join(''));
    if (!inner) return out;
    // Each changed stretch, a removal and an addition side by side, by words.
    var fine = [];
    for (var k = 0; k < out.length; k++) {
      var del = out[k].op === 'del' ? out[k].text : '';
      var add = '';
      var step = k;
      if (del && out[k + 1] && out[k + 1].op === 'add') {
        add = out[k + 1].text;
        step = k + 1;
      } else if (out[k].op === 'add') {
        add = out[k].text;
      }
      if (del && add) {
        inner(del, add).forEach(function (run) {
          push(fine, run.op, run.text);
        });
        k = step;
      } else {
        push(fine, out[k].op, out[k].text);
      }
    }
    return fine;
  }

  // The words of `before` and `after` as runs: { op: same, del or add, text }.
  function wordDiff(before, after) {
    return tidy(runsOf(tokens(before), tokens(after), []));
  }

  // A long text's runs (a chapter's): its paragraphs first, then the words of
  // each paragraph that changed, so a word-by-word table is only ever of a
  // changed stretch, not of the whole (M-501).
  function paragraphs(text) {
    return (
      String(text === undefined || text === null ? '' : text).match(/\n[ \t]*\n\s*|[^\n]+|\n/g) ||
      []
    );
  }

  function longDiff(before, after) {
    return tidy(
      runsOf(paragraphs(before), paragraphs(after), [], function (del, add) {
        return runsOf(tokens(del), tokens(add), []);
      })
    );
  }

  // ── Comparing ───────────────────────────────────

  function same(a, b) {
    return JSON.stringify(plain(a)) === JSON.stringify(plain(b));
  }

  // A value with its keys in order and nothing undefined, for comparing.
  function plain(value) {
    if (value === undefined) return null;
    if (Array.isArray(value)) return value.map(plain);
    if (value && typeof value === 'object') {
      if (typeof value.toMillis === 'function') return value.toMillis();
      var out = {};
      Object.keys(value)
        .sort()
        .forEach(function (key) {
          if (value[key] !== undefined) out[key] = plain(value[key]);
        });
      return out;
    }
    return value;
  }

  function nameOr(fn, id, missing) {
    if (!id) return '';
    var name = fn ? fn(id) : null;
    return name || missing;
  }

  function listText(list) {
    return (list || []).filter(Boolean).join(', ');
  }

  function actTitles(acts) {
    return (acts || []).map(function (a) {
      return a && a.title;
    });
  }

  function photosOf(doc) {
    return {
      images: Array.isArray(doc && doc.images) ? doc.images.slice() : [],
      primary: doc && doc.primary ? doc.primary : null,
    };
  }

  function photoText(photos) {
    var n = photos.images.length;
    return n === 0 ? 'No photos' : n === 1 ? '1 photo' : n + ' photos';
  }

  // The lines a schematic's points read as, one a point.
  function pointsText(points, context) {
    return (points || [])
      .map(function (p, i) {
        var line = i + 1 + '. ' + (p.name || '');
        if (p.link) line += ' → ' + nameOr(context.elementName, p.link, 'a retired element');
        if (p.description) line += ' — ' + String(p.description).replace(/\s+/g, ' ');
        return line;
      })
      .join('\n');
  }

  function defsText(all) {
    return fields.TYPES.filter(function (type) {
      return all && Array.isArray(all[type]) && all[type].length;
    })
      .map(function (type) {
        return (
          type +
          ': ' +
          all[type]
            .map(function (def) {
              return def.label;
            })
            .join(', ')
        );
      })
      .join('\n');
  }

  function lanesText(lanes, context) {
    return (lanes || [])
      .map(function (lane) {
        return lane.element
          ? lane.name + ' (' + nameOr(context.elementName, lane.element, 'a retired element') + ')'
          : lane.name;
      })
      .join('\n');
  }

  function calendarText(cal) {
    if (!cal) return 'The Gregorian calendar';
    var lines = [];
    var names = function (list) {
      return (list || [])
        .map(function (x) {
          return x.name;
        })
        .join(', ');
    };
    if ((cal.months || []).length) lines.push('Months: ' + names(cal.months));
    if ((cal.weekdays || []).length) lines.push('Weekdays: ' + names(cal.weekdays));
    if ((cal.seasons || []).length) lines.push('Seasons: ' + names(cal.seasons));
    if ((cal.eras || []).length) lines.push('Eras: ' + names(cal.eras));
    lines.push('Hours a day: ' + (cal.hoursPerDay || 24));
    if (cal.format) lines.push('Dates written: ' + cal.format);
    return lines.join('\n');
  }

  // One change, or nothing when they are the same. A text (`words`) also
  // has its words added and removed; photos have their ids (`photos`).
  function change(out, key, label, before, after, show, how) {
    if (same(before, after)) return;
    var item = { key: key, label: label, before: show(before), after: show(after) };
    if (how === 'words') item.words = wordDiff(item.before, item.after);
    if (how === 'long') item.words = longDiff(item.before, item.after);
    if (how === 'photos') item.photos = { before: before, after: after };
    out.push(item);
  }

  function asText(value) {
    return value === undefined || value === null ? '' : String(value);
  }

  // What changed between a version's `before` (its snapshot) and `now` (the
  // thing as stored), in the order the page shows it. `context`:
  //   calendar          the project's calendar now (dates are written in it)
  //   defs              an element's type's field definitions now
  //   elementName(id)   a live element's name, or null
  //   className(id)     a class's path or name, or null
  //   lanes             the project's lanes now
  // Gives [{ key, label, before, after (as words), words?, photos? }].
  function compare(kind, before, now, context) {
    context = context || {};
    before = before || {};
    now = now || {};
    var out = [];
    var cal = context.calendar || calendar.gregorian();
    var text = asText;
    if (kind === 'project') {
      change(out, 'title', 'Title', before.title, now.title, text);
      change(out, 'short', 'Short line', before.short, now.short, text);
      change(out, 'summary', 'Summary', before.summary || '', now.summary || '', text, 'words');
      change(
        out,
        'cover',
        'Cover',
        { images: before.cover ? [before.cover] : [], primary: before.cover || null },
        { images: now.cover ? [now.cover] : [], primary: now.cover || null },
        function (p) {
          return p.images.length ? 'A cover' : 'No cover';
        },
        'photos'
      );
      change(out, 'fields', 'Custom fields', before.fields || {}, now.fields || {}, defsText);
      change(out, 'lanes', 'Lanes', before.lanes || [], now.lanes || [], function (lanes) {
        return lanesText(lanes, context);
      });
      change(
        out,
        'calendar',
        'Calendar',
        before.calendar || null,
        now.calendar || null,
        function (c) {
          return calendarText(c);
        }
      );
      return out;
    }
    if (kind === 'class') {
      change(out, 'name', 'Name', before.name, now.name, text);
      change(
        out,
        'description',
        'Description',
        before.description || '',
        now.description || '',
        text,
        'words'
      );
      change(out, 'photos', 'Photos', photosOf(before), photosOf(now), photoText, 'photos');
      return out;
    }
    if (kind === 'schematic') {
      change(out, 'name', 'Name', before.name, now.name, text);
      change(
        out,
        'image',
        'Picture',
        { images: before.image ? [before.image] : [], primary: before.image || null },
        { images: now.image ? [now.image] : [], primary: now.image || null },
        function () {
          return 'The picture';
        },
        'photos'
      );
      change(
        out,
        'points',
        'Points',
        pointsText(before.points, context),
        pointsText(now.points, context),
        text,
        'words'
      );
      return out;
    }
    if (kind === 'manuscript') {
      change(out, 'title', 'Title', before.title, now.title, text);
      change(out, 'peek', 'Sneak peek', before.peek || '', now.peek || '', text, 'words');
      change(out, 'acts', 'Acts', actTitles(before.acts), actTitles(now.acts), listText);
      return out;
    }
    if (kind === 'chapter') {
      change(out, 'title', 'Title', before.title, now.title, text);
      change(
        out,
        'status',
        'Status',
        before.status || 'draft',
        now.status || 'draft',
        function (s) {
          return manuscripts.STATUS_NAME[s] || s;
        }
      );
      change(out, 'text', 'Text', before.text || '', now.text || '', text, 'long');
      change(out, 'notes', 'Notes', before.notes || '', now.notes || '', text, 'words');
      return out;
    }
    // An element.
    var element = function (id) {
      return nameOr(context.elementName, id, 'a retired element');
    };
    change(out, 'name', 'Name', before.name, now.name, text);
    change(out, 'aliases', 'Aliases', before.aliases || [], now.aliases || [], listText);
    change(out, 'bio', 'Bio', before.bio || '', now.bio || '', text, 'words');
    if (now.type === 'character' || before.type === 'character') {
      change(
        out,
        'appearance',
        'Appearance',
        before.appearance || '',
        now.appearance || '',
        text,
        'words'
      );
      change(
        out,
        'residence',
        'Residence',
        before.residence || null,
        now.residence || null,
        element
      );
    }
    if (model.TIMED.indexOf(now.type || before.type) !== -1) {
      change(out, 'when', 'Date', before.when || null, now.when || null, function (w) {
        return timeline.whenText(cal, w);
      });
      change(out, 'significance', 'Significance', before.significance, now.significance, text);
      change(out, 'lane', 'Lane', before.lane || null, now.lane || null, function (id) {
        if (!id) return '';
        var lane = timeline.laneIn(context.lanes || [], id);
        return lane ? lane.name : 'a removed lane';
      });
      change(out, 'partOf', 'Part of', before.partOf || null, now.partOf || null, element);
    }
    var defs = context.defs || [];
    var shown = {};
    var beforeFields = before.fields || {};
    var nowFields = now.fields || {};
    defs.forEach(function (def) {
      shown[def.key] = true;
      change(
        out,
        'fields.' + def.key,
        def.label,
        beforeFields[def.key] === undefined ? null : beforeFields[def.key],
        nowFields[def.key] === undefined ? null : nowFields[def.key],
        function (value) {
          return fields.format(def, value, { elementName: context.elementName, calendar: cal });
        }
      );
    });
    Object.keys(beforeFields)
      .concat(Object.keys(nowFields))
      .forEach(function (key) {
        if (shown[key]) return;
        shown[key] = true;
        change(
          out,
          'fields.' + key,
          'A field no longer in the project',
          beforeFields[key] === undefined ? null : beforeFields[key],
          nowFields[key] === undefined ? null : nowFields[key],
          function (value) {
            return value === null
              ? ''
              : typeof value === 'object'
                ? JSON.stringify(value)
                : String(value);
          }
        );
      });
    change(out, 'classes', 'Classes', before.classes || [], now.classes || [], function (ids) {
      return listText(
        ids.map(function (id) {
          return nameOr(context.className, id, 'a deleted class');
        })
      );
    });
    change(out, 'photos', 'Photos', photosOf(before), photosOf(now), photoText, 'photos');
    return out;
  }

  // ── Reverting ───────────────────────────────────

  function count(n, one, many) {
    return n === 1 ? one : n + ' ' + many;
  }

  // The photos of a version still in the studio (`exists(id)`), the primary
  // kept when it is one of them.
  function keptPhotos(doc, exists, left) {
    var photos = photosOf(doc);
    var images = photos.images.filter(function (id) {
      return !exists || exists(id);
    });
    var gone = photos.images.length - images.length;
    if (gone) {
      left.push(
        count(gone, 'A photo', 'photos') +
          ' deleted from the studio since ' +
          (gone === 1 ? 'was' : 'were') +
          ' left out.'
      );
    }
    var primary = images.indexOf(photos.primary) !== -1 ? photos.primary : images[0] || null;
    return { images: images, primary: primary };
  }

  // The name of the version that keeps the present (VR1), within its limit.
  function keepName(label) {
    var head = 'Before reverting to “';
    var room = versions.LIMITS.name - head.length - 1;
    var text = String(label || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (text.length > room) text = text.slice(0, room - 1).trimEnd() + '…';
    return head + text + '”';
  }

  // An element as kept, made fit for now: its own fields through the save's
  // checks, what was deleted since left out (in `left`).
  function revertElement(projectId, current, snap, context, left) {
    var type = current.type;
    var cal = context.calendar || calendar.gregorian();
    var defs = context.defs || [];
    var elementType =
      context.elementType ||
      function () {
        return null;
      };
    var snapFields = snap.fields || {};
    var nowFields = current.fields || {};
    var input = {
      name: snap.name,
      aliases: snap.aliases || [],
      bio: snap.bio || '',
      fields: {},
    };
    defs.forEach(function (def) {
      var value = snapFields[def.key];
      var checked = fields.checkValue(def, value, {
        elementType: elementType,
        calendar: cal,
        kept: nowFields[def.key],
      });
      if (checked.error) {
        left.push(def.label + ' was left as it is now: ' + checked.error);
        value = nowFields[def.key];
      }
      if (value !== undefined && value !== null) input.fields[def.key] = value;
    });
    var dropped = Object.keys(snapFields).filter(function (key) {
      return !defs.some(function (def) {
        return def.key === key;
      });
    }).length;
    if (dropped) {
      left.push(
        count(dropped, 'A field', 'fields') +
          ' no longer in the project ' +
          (dropped === 1 ? 'was' : 'were') +
          ' left out.'
      );
    }
    // Its classes: those deleted since are left out.
    var tree = context.tree || classes.emptyTree();
    var held = (snap.classes || []).filter(function (id) {
      return !!tree.classes[id];
    });
    var goneClasses = (snap.classes || []).length - held.length;
    if (goneClasses) {
      left.push(
        count(goneClasses, 'A class', 'classes') +
          ' deleted since ' +
          (goneClasses === 1 ? 'was' : 'were') +
          ' left out.'
      );
    }
    var fit = classes.checkClasses(tree, type, held, []);
    if (fit.error) {
      left.push('Its classes were left as they are now: ' + fit.error);
      input.classes = (current.classes || []).slice();
    } else {
      input.classes = fit.value;
    }
    if (type === 'character') {
      input.appearance = snap.appearance || '';
      var residence = snap.residence || null;
      if (residence && residence !== current.residence && elementType(residence) !== 'location') {
        left.push('Its residence is no longer a location here, so it has none.');
        residence = null;
      }
      input.residence = residence;
    }
    if (model.TIMED.indexOf(type) !== -1) {
      var when = snap.when === undefined ? null : snap.when;
      var fits = timeline.checkWhen(cal, when, type === 'epoch' ? 'epoch' : 'event', current.when);
      if (fits.error) {
        left.push('Its date was left as it is now: ' + fits.error);
        when = current.when === undefined ? null : current.when;
      }
      input.when = when;
      input.significance = snap.significance;
      var lane = snap.lane || null;
      if (lane && !timeline.laneIn(context.lanes || [], lane)) {
        left.push('Its lane was removed since, so it is in none.');
        lane = null;
      }
      input.lane = lane;
      var partOf = snap.partOf || null;
      if (partOf && partOf !== current.partOf) {
        if (elementType(partOf) !== 'epoch') {
          left.push('The epoch it was part of is no longer here, so it is part of none.');
          partOf = null;
        } else if (timeline.checkPartOf(current.id || null, partOf, context.parentOf).error) {
          left.push('It can’t be part of that epoch now, so it is part of none.');
          partOf = null;
        }
      }
      input.partOf = partOf;
    }
    var checked = model.checkElement(type, input, {
      defs: defs,
      elementType: elementType,
      current: current,
      tree: tree,
      calendar: cal,
      lanes: context.lanes || [],
      parentOf: context.parentOf,
    });
    if (checked.error) return { error: 'It couldn’t be reverted: ' + checked.error };
    var photos = model.checkPhotos(keptPhotos(snap, context.photoExists, left));
    if (photos.error) return { error: 'It couldn’t be reverted: ' + photos.error };
    if (!!snap.retired !== !!current.retired) {
      left.push(
        current.retired
          ? 'It stays retired: bring it back to list it again.'
          : 'It was retired then; it stays as it is now.'
      );
    }
    return {
      value: model.planUpdate(projectId, current, Object.assign({}, checked.value, photos.value)),
    };
  }

  function revertClass(projectId, current, snap, context, left) {
    var tree = context.tree || classes.emptyTree();
    var photos = model.checkPhotos(keptPhotos(snap, context.photoExists, left));
    if (photos.error) return { error: 'It couldn’t be reverted: ' + photos.error };
    var input = { name: snap.name, description: snap.description || '' };
    var plan = classes.planUpdateClass(projectId, tree, current.id, input, photos.value);
    if (plan.error && snap.name !== current.name) {
      var tried = plan.error;
      plan = classes.planUpdateClass(
        projectId,
        tree,
        current.id,
        { description: input.description },
        photos.value
      );
      if (!plan.error) left.push('Its name was left as it is now: ' + tried);
    }
    if (plan.error) return { error: 'It couldn’t be reverted: ' + plan.error };
    return { value: plan.value };
  }

  function revertSchematic(projectId, current, snap, context, left) {
    var elementType =
      context.elementType ||
      function () {
        return null;
      };
    var image = snap.image;
    if (!image || (context.photoExists && !context.photoExists(image))) {
      left.push('Its picture was deleted from the studio since, so it keeps the one it has.');
      image = current.image;
    }
    var unlinked = 0;
    var points = (snap.points || []).map(function (p) {
      var point = schematics.pointOf(p);
      if (point.link && !elementType(point.link)) {
        unlinked++;
        point.link = null;
      }
      return point;
    });
    if (unlinked) {
      left.push(
        count(unlinked, 'A point', 'points') +
          ' linked to an element no longer here ' +
          (unlinked === 1 ? 'is' : 'are') +
          ' now linked to none.'
      );
    }
    var plan = schematics.planUpdate(projectId, current, {
      name: snap.name,
      image: image,
      points: points,
    });
    if (plan.error) return { error: 'It couldn’t be reverted: ' + plan.error };
    return { value: plan.value };
  }

  // A chapter as kept (M-501): its title, status, text and notes, through a
  // save's checks, so its words, `mentions` and its line in the manuscript's
  // contents follow. `context.manuscript` is its manuscript now (read()).
  function revertChapter(projectId, current, snap, context, left) {
    var manuscript = context.manuscript;
    if (!manuscript)
      return { error: 'It couldn’t be reverted: its manuscript is no longer there.' };
    var chapter = manuscripts.readChapter(current.id, current);
    if ((snap.retired === true) !== chapter.retired) {
      left.push(
        chapter.retired
          ? 'It stays retired: bring it back to put it in the contents again.'
          : 'It stays in the contents, though it was retired then.'
      );
    }
    var plan = manuscripts.planUpdateChapter(projectId, manuscript, chapter, {
      title: snap.title,
      status: snap.status,
      text: snap.text || '',
      notes: snap.notes || '',
    });
    if (plan.error) return { error: 'It couldn’t be reverted: ' + plan.error };
    return { value: plan.value };
  }

  // A manuscript as kept: its title, sneak peek and acts, never its contents,
  // which follow its chapters. An act that holds chapters now and wasn't
  // there then is kept, at the end.
  function revertManuscript(projectId, current, snap, context, left) {
    var manuscript = manuscripts.read(current.id, current);
    var acts = (Array.isArray(snap.acts) ? snap.acts : []).map(function (a) {
      return { id: a.id, title: a.title };
    });
    var known = {};
    acts.forEach(function (a) {
      known[a.id] = true;
    });
    var held = manuscripts.outline(manuscript).groups.filter(function (g) {
      return g.act && !known[g.act.id] && g.chapters.length;
    });
    held.forEach(function (g) {
      acts.push({ id: g.act.id, title: g.act.title });
    });
    if (held.length) {
      left.push(
        count(held.length, 'An act', 'acts') +
          ' holding chapters now ' +
          (held.length === 1 ? 'was' : 'were') +
          ' kept, at the end: ' +
          held
            .map(function (g) {
              return '“' + g.act.title + '”';
            })
            .join(', ') +
          '.'
      );
    }
    // Acts kept then and still known keep their ids; one gone since comes back.
    var restored = {
      id: current.id,
      acts: manuscript.acts.concat(
        acts.filter(function (a) {
          return !manuscripts.actIn(manuscript, a.id);
        })
      ),
      contents: manuscript.contents,
    };
    var checked = manuscripts.checkActs(restored, acts);
    if (checked.error) return { error: 'It couldn’t be reverted: ' + checked.error };
    var plan = manuscripts.planUpdate(projectId, manuscript, {
      title: snap.title,
      peek: snap.peek || '',
    });
    if (plan.error) return { error: 'It couldn’t be reverted: ' + plan.error };
    plan.value[0].data.acts = checked.value;
    return { value: plan.value };
  }

  // The project's document as kept. Lanes it doesn't have are taken away
  // (`followUp.removedLanes`: the caller leaves their events in none, as
  // setting lanes does), and types whose fields differ have their elements'
  // timelines brought up to date (`followUp.fieldTypes`).
  function revertProject(projectId, current, snap, context, left) {
    var elementType =
      context.elementType ||
      function () {
        return null;
      };
    var title = String(snap.title || '').trim();
    if (!title) return { error: 'It couldn’t be reverted: the version has no title.' };
    var cover = snap.cover || null;
    if (cover && context.photoExists && !context.photoExists(cover)) {
      left.push('Its cover was deleted from the studio since, so it keeps the one it has.');
      cover = current.cover || null;
    }
    var unlinked = 0;
    var lanes = (snap.lanes || []).map(function (lane) {
      var out = { id: lane.id, name: lane.name, element: lane.element || null };
      if (out.element && !elementType(out.element)) {
        unlinked++;
        out.element = null;
      }
      return out;
    });
    if (unlinked) {
      left.push(
        count(unlinked, 'A lane', 'lanes') +
          ' linked to an element no longer here ' +
          (unlinked === 1 ? 'is' : 'are') +
          ' now linked to none.'
      );
    }
    var kept = {};
    lanes.forEach(function (lane) {
      kept[lane.id] = true;
    });
    var removedLanes = (current.lanes || [])
      .map(function (lane) {
        return lane.id;
      })
      .filter(function (id) {
        return !kept[id];
      });
    var nowFields = current.fields || {};
    var snapFields = snap.fields || {};
    var fieldTypes = fields.TYPES.filter(function (type) {
      return !same(nowFields[type] || [], snapFields[type] || []);
    });
    var data = {
      title: title,
      short: snap.short || '',
      summary: snap.summary || '',
      cover: cover,
      fields: snap.fields ? JSON.parse(JSON.stringify(snap.fields)) : model.DELETE,
      lanes: lanes,
      calendar: snap.calendar ? JSON.parse(JSON.stringify(snap.calendar)) : model.DELETE,
      updatedAt: versions.NOW,
    };
    return {
      value: [{ op: 'update', path: 'muse_projects/' + projectId, data: data }],
      followUp: { removedLanes: removedLanes, fieldTypes: fieldTypes },
    };
  }

  // Reverts one thing to a version of it. `request`:
  //   projectId
  //   version     { id, of, snapshot, name, by, at }: the one to go back to
  //   current     the thing as stored now (with its `id`, but the project's)
  //   keepId      the id of the version that keeps the present
  //   existing    [{ id, at }]: every version of the thing now
  //   by          page or mcp (who keeps the present)
  //   context     as compare's, and for a chapter its `manuscript` now
  //               (./manuscripts.js read()); for an element its type's `defs`,
  //               `elementType(id)`, `tree`, `lanes`, `parentOf(id)`; for any
  //               thing with photos `photoExists(id)` (a studio image is
  //               still there)
  // Gives { writes, kept, dropped, left, followUp } or { error }. The writes
  // are one batch: the present kept first, then the thing as kept.
  function planRevert(request) {
    request = request || {};
    var version = request.version || {};
    var thing = thingOf(version.of);
    if (!thing) return { error: 'That isn’t a version of anything in a project.' };
    if (!request.current) return { error: 'It is no longer there.' };
    var snap = version.snapshot || {};
    var context = request.context || {};
    var left = [];
    var current = Object.assign({}, request.current);
    if (thing.kind !== 'project') current.id = current.id || thing.id;
    var own;
    if (thing.kind === 'element') {
      if (snap.type && snap.type !== current.type) {
        return { error: 'That version is of another type of element.' };
      }
      own = revertElement(request.projectId, current, snap, context, left);
    } else if (thing.kind === 'class') {
      own = revertClass(request.projectId, current, snap, context, left);
    } else if (thing.kind === 'schematic') {
      own = revertSchematic(request.projectId, current, snap, context, left);
    } else if (thing.kind === 'chapter') {
      own = revertChapter(request.projectId, current, snap, context, left);
    } else if (thing.kind === 'manuscript') {
      own = revertManuscript(request.projectId, current, snap, context, left);
    } else {
      own = revertProject(request.projectId, current, snap, context, left);
    }
    if (own.error) return own;
    var data = Object.assign({}, request.current);
    delete data.id;
    var keep = versions.planSave({
      projectId: request.projectId,
      id: request.keepId,
      of: version.of,
      data: data,
      existing: request.existing || [],
      by: request.by,
      name: keepName(labelOf(version)),
    });
    if (keep.error) return keep;
    return {
      writes: keep.writes.concat(own.value),
      kept: keep.id,
      dropped: keep.dropped,
      left: left,
      followUp: own.followUp || null,
    };
  }

  var api = {
    KINDS: KINDS,
    COLLECTION: COLLECTION,
    MCP_LABEL: MCP_LABEL,
    PAGE_LABEL: PAGE_LABEL,
    thingOf: thingOf,
    labelOf: labelOf,
    wordDiff: wordDiff,
    longDiff: longDiff,
    compare: compare,
    keepName: keepName,
    planRevert: planRevert,
  };

  if (typeof window !== 'undefined') {
    window.Muse = window.Muse || {};
    window.Muse.revert = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
