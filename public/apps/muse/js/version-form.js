(function () {
  'use strict';

  // "Save version" (planning/the-muse.md §3 VR1; M-105 / #893): a name,
  // optional, and a button, put into the element's page and the project's
  // settings. `target()` says what to keep, as { projectId, collection, id }
  // (no collection for the project itself).
  //
  // Below it, the thing's earlier versions (VR3, VR4; M-401 / #992): listed
  // newest first with who kept them and when; one opened shows only what
  // changed since, a text's words added and removed marked; "Revert to this
  // version" asks first, then brings it back (./version-store.js), the page
  // drawn again by `options.onReverted` (the route, by default). The box is
  // shown only while editing (QM9).

  var Muse = window.Muse;

  // When a version was kept, as a reader reads it.
  function whenKept(at) {
    var ms = Muse.millis(at);
    if (!ms) return 'just now';
    return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  // An unchanged run longer than this shows its ends only.
  var CONTEXT = 120;

  function drawWords(runs) {
    var p = Muse.el('p', 'muse-v-words');
    runs.forEach(function (run, i) {
      if (run.op === 'add') p.appendChild(Muse.el('ins', null, run.text));
      else if (run.op === 'del') p.appendChild(Muse.el('del', null, run.text));
      else {
        var text = run.text;
        var first = i === 0;
        var last = i === runs.length - 1;
        if (text.length > CONTEXT * 2 + 20) {
          if (first) text = '… ' + text.slice(-CONTEXT);
          else if (last) text = text.slice(0, CONTEXT) + ' …';
          else text = text.slice(0, CONTEXT) + ' … ' + text.slice(-CONTEXT);
        }
        p.appendChild(document.createTextNode(text));
      }
    });
    return p;
  }

  function drawPhotos(ids) {
    var row = Muse.el('div', 'muse-v-photos');
    if (!ids.length) row.appendChild(Muse.el('span', 'muse-hint', 'None'));
    ids.forEach(function (id) {
      var img = Muse.el('img', 'muse-v-thumb');
      img.alt = '';
      img.loading = 'lazy';
      row.appendChild(img);
      Muse.photos.info(id).then(function (picture) {
        if (picture) {
          img.alt = picture.title;
          Muse.photos.thumb(img, picture);
        } else {
          img.alt = 'Deleted from the studio';
          img.classList.add('muse-v-gone');
        }
      });
    });
    return row;
  }

  // One change: its label, then the words added and removed, the photos
  // then and now, or the value then and now.
  function drawChange(item) {
    var section = Muse.el('div', 'muse-v-change');
    section.dataset.key = item.key;
    section.appendChild(Muse.el('h4', 'muse-v-label', item.label));
    if (item.words) {
      section.appendChild(drawWords(item.words));
      return section;
    }
    var dl = Muse.el('dl', 'muse-v-pair');
    dl.appendChild(Muse.el('dt', null, 'Then'));
    var then = Muse.el('dd');
    dl.appendChild(then);
    dl.appendChild(Muse.el('dt', null, 'Now'));
    var now = Muse.el('dd');
    dl.appendChild(now);
    if (item.photos) {
      then.appendChild(drawPhotos(item.photos.before.images));
      now.appendChild(drawPhotos(item.photos.after.images));
    } else {
      then.textContent = item.before || '—';
      now.textContent = item.after || '—';
    }
    section.appendChild(dl);
    return section;
  }

  function mount(box, target, options) {
    options = options || {};
    var prefix = box.id;
    box.textContent = '';
    box.appendChild(
      Muse.el(
        'p',
        'muse-hint',
        'Keeps a copy as it was last saved, to come back to. The last ' +
          Muse.versions.KEEP +
          ' are kept, and the connector keeps one before it changes anything.'
      )
    );
    var row = Muse.el('div', 'muse-inline');
    var name = Muse.el('input', 'muse-input');
    name.id = prefix + '-name';
    name.maxLength = Muse.versions.LIMITS.name;
    name.autocomplete = 'off';
    name.placeholder = 'Name (optional)';
    name.setAttribute('aria-label', 'Version name (optional)');
    var button = Muse.el('button', 'muse-btn muse-btn-quiet', 'Save version');
    button.type = 'button';
    button.id = prefix + '-save';
    row.appendChild(name);
    row.appendChild(button);
    box.appendChild(row);
    var error = Muse.el('p', 'muse-error hidden');
    error.id = prefix + '-error';
    error.setAttribute('role', 'alert');
    var done = Muse.el('p', 'muse-done hidden');
    done.id = prefix + '-done';
    done.setAttribute('role', 'status');
    box.appendChild(error);
    box.appendChild(done);

    // Earlier versions (M-401).
    var toggle = Muse.el('button', 'muse-btn muse-btn-quiet muse-v-toggle', 'Earlier versions');
    toggle.type = 'button';
    toggle.id = prefix + '-show';
    toggle.setAttribute('aria-expanded', 'false');
    var listBox = Muse.el('div', 'muse-v-list hidden');
    listBox.id = prefix + '-list';
    toggle.setAttribute('aria-controls', listBox.id);
    box.appendChild(toggle);
    box.appendChild(listBox);
    var listOpen = false;
    var loads = 0;

    function showList(open) {
      listOpen = open;
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.textContent = open ? 'Hide earlier versions' : 'Earlier versions';
      Muse.show(listBox, open);
      if (open) load();
      else listBox.textContent = '';
    }

    function load() {
      var mine = ++loads;
      listBox.textContent = '';
      listBox.appendChild(Muse.el('p', 'muse-hint', 'Loading versions…'));
      Muse.versionStore
        .list(target())
        .then(function (list) {
          if (mine === loads && listOpen) drawList(list);
        })
        .catch(function (err) {
          if (mine !== loads) return;
          listBox.textContent = '';
          listBox.appendChild(
            Muse.el('p', 'muse-error', 'The versions couldn’t be read: ' + err.message)
          );
        });
    }

    function drawList(list) {
      listBox.textContent = '';
      if (!list.length) {
        listBox.appendChild(Muse.el('p', 'muse-hint', 'No versions yet.'));
        return;
      }
      var ol = Muse.el('ol', 'muse-v-rows');
      list.forEach(function (version) {
        var li = Muse.el('li', 'muse-v-item');
        li.dataset.version = version.id;
        var row = Muse.el('button', 'muse-v-row');
        row.type = 'button';
        row.setAttribute('aria-expanded', 'false');
        row.appendChild(Muse.el('span', 'muse-v-name', Muse.revert.labelOf(version)));
        row.appendChild(
          Muse.el(
            'span',
            'muse-v-meta',
            (version.by === 'mcp' ? 'by Claude' : 'by you') + ' · ' + whenKept(version.at)
          )
        );
        var detail = Muse.el('div', 'muse-v-detail hidden');
        row.addEventListener('click', function () {
          var opening = detail.classList.contains('hidden');
          Array.prototype.forEach.call(ol.querySelectorAll('.muse-v-detail'), function (d) {
            Muse.show(d, false);
            d.textContent = '';
          });
          Array.prototype.forEach.call(ol.querySelectorAll('.muse-v-row'), function (r) {
            r.setAttribute('aria-expanded', 'false');
          });
          if (!opening) return;
          row.setAttribute('aria-expanded', 'true');
          Muse.show(detail, true);
          drawDetail(version, detail);
        });
        li.appendChild(row);
        li.appendChild(detail);
        ol.appendChild(li);
      });
      listBox.appendChild(ol);
    }

    function drawDetail(version, detail) {
      detail.textContent = '';
      detail.appendChild(Muse.el('p', 'muse-hint', 'Comparing with now…'));
      Muse.versionStore
        .compare(target(), version)
        .then(function (got) {
          detail.textContent = '';
          if (!got.changes.length) {
            detail.appendChild(
              Muse.el('p', 'muse-hint', 'Nothing has changed since this version.')
            );
            return;
          }
          detail.appendChild(
            Muse.el(
              'p',
              'muse-hint',
              'What changed since: struck through as it was, marked as it is now.'
            )
          );
          got.changes.forEach(function (item) {
            detail.appendChild(drawChange(item));
          });
          detail.appendChild(revertControls(version));
        })
        .catch(function (err) {
          detail.textContent = '';
          detail.appendChild(Muse.el('p', 'muse-error', 'It couldn’t be compared: ' + err.message));
        });
    }

    function revertControls(version) {
      var wrap = Muse.el('div', 'muse-v-revert');
      var start = Muse.el('button', 'muse-btn muse-btn-quiet', 'Revert to this version');
      start.type = 'button';
      start.id = prefix + '-revert';
      var ask = Muse.el('div', 'muse-v-confirm hidden');
      ask.appendChild(
        Muse.el(
          'p',
          'muse-hint',
          'Revert to “' +
            Muse.revert.labelOf(version) +
            '”? What is there now is kept as a version first, so this can be undone.'
        )
      );
      var yes = Muse.el('button', 'muse-btn muse-btn-danger', 'Revert');
      yes.type = 'button';
      yes.id = prefix + '-revert-yes';
      var no = Muse.el('button', 'muse-btn muse-btn-quiet', 'Cancel');
      no.type = 'button';
      no.id = prefix + '-revert-no';
      var row = Muse.el('div', 'muse-inline');
      row.appendChild(yes);
      row.appendChild(no);
      ask.appendChild(row);
      start.addEventListener('click', function () {
        Muse.show(start, false);
        Muse.show(ask, true);
      });
      no.addEventListener('click', function () {
        Muse.show(ask, false);
        Muse.show(start, true);
      });
      yes.addEventListener('click', function () {
        yes.disabled = true;
        no.disabled = true;
        Muse.say(error, '');
        Muse.say(done, '');
        Muse.versionStore
          .revert(target(), version)
          .then(function (got) {
            var redraw = options.onReverted || (Muse.app && Muse.app.route);
            return Promise.resolve(redraw ? redraw() : null).then(function () {
              return got;
            });
          })
          .then(function (got) {
            Muse.say(
              done,
              'Reverted to “' +
                Muse.revert.labelOf(version) +
                '”.' +
                (got.left.length ? ' ' + got.left.join(' ') : '')
            );
            showList(true);
          })
          .catch(function (err) {
            yes.disabled = false;
            no.disabled = false;
            Muse.say(error, 'It couldn’t be reverted: ' + err.message);
          });
      });
      wrap.appendChild(start);
      wrap.appendChild(ask);
      return wrap;
    }

    function keep() {
      var at = target();
      Muse.say(error, '');
      Muse.say(done, '');
      var named = Muse.versions.checkName(name.value);
      if (named.error) {
        Muse.say(error, named.error);
        return;
      }
      button.disabled = true;
      Muse.versionStore
        .save(at.projectId, at.collection, at.id, named.value)
        .then(function (kept) {
          name.value = '';
          Muse.say(
            done,
            kept.dropped.length
              ? 'Version saved. The oldest was deleted: the last ' +
                  Muse.versions.KEEP +
                  ' are kept.'
              : 'Version saved.'
          );
          if (listOpen) load();
        })
        .catch(function (err) {
          Muse.say(error, 'It couldn’t be saved: ' + err.message);
        })
        .then(function () {
          button.disabled = false;
        });
    }

    button.addEventListener('click', keep);
    toggle.addEventListener('click', function () {
      showList(!listOpen);
    });
    name.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        keep();
      }
    });
    return {
      // Clears what a last use left, when the page is opened for another thing.
      reset: function () {
        name.value = '';
        Muse.say(error, '');
        Muse.say(done, '');
        showList(false);
      },
    };
  }

  Muse.versionForm = { mount: mount };
})();
