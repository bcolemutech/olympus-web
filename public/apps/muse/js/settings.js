(function () {
  'use strict';

  // A project's settings page (planning/the-muse.md §3 QM1, QM3; M-602 /
  // #973), at #/p/<id>/settings and opened from the project's header: the
  // classifications (made and changed here, QM3), the timeline's lanes, the
  // custom fields, the calendar's link, the project's versions, rename and
  // delete. Each part is as it was on the project's home (M-102 to M-302),
  // and shows its controls behind the page's own Edit (M-601). Printing the
  // project (M-402) and exporting it as Markdown (M-403) are there while
  // reading: they change nothing.

  var Muse = window.Muse;
  var state = Muse.state;
  var versionBox = null;

  function project() {
    return state.project;
  }

  function hash() {
    return '#/p/' + encodeURIComponent(project().id);
  }

  // How the project writes dates, and its calendar's page (M-301).
  function drawCalendar() {
    var p = project();
    var cal = Muse.calendar.of(p);
    Muse.$('muse-p-calendar-line').textContent =
      (p.calendar ? 'Its own calendar. ' : 'The Gregorian calendar, until you make its own. ') +
      'Dates are written like “' +
      Muse.calendar.write(cal, Muse.calendar.example(cal)) +
      '”.';
    Muse.$('muse-p-calendar-open').href = hash() + '/calendar';
  }

  function drawHead() {
    Muse.trail.set('muse-set-trail', [{ text: 'Settings' }]);
    document.title = 'Settings — ' + project().title;
    Muse.$('muse-p-rename-title').value = project().title;
  }

  // ── Delete, with a confirmation ──
  function confirmDelete(open) {
    Muse.show(Muse.$('muse-p-delete-confirm'), open);
    Muse.show(Muse.$('muse-p-delete'), !open);
    Muse.say(Muse.$('muse-p-delete-error'), '');
    if (open) {
      Muse.$('muse-p-delete-name').textContent = project().title;
      Muse.$('muse-p-delete-no').focus();
    }
  }

  function remove() {
    var p = project();
    var button = Muse.$('muse-p-delete-yes');
    button.disabled = true;
    Muse.projects
      .remove(p.id)
      .then(function () {
        state.project = null;
        Muse.go('#/');
      })
      .catch(function (err) {
        Muse.say(Muse.$('muse-p-delete-error'), 'It couldn’t be deleted: ' + err.message);
      })
      .then(function () {
        button.disabled = false;
      });
  }

  function resetRename() {
    Muse.$('muse-p-rename-title').value = project().title;
    Muse.say(Muse.$('muse-p-rename-done'), '');
    Muse.say(Muse.$('muse-p-rename-error'), '');
  }

  // ── The Markdown export (MU3, MU4; M-403) ──
  // museExport builds the zip in Storage and gives a link that lasts an hour;
  // the page waits, then opens it, which downloads it (it is sent as an
  // attachment), and keeps the link in view in case the download was stopped.
  var exporting = null;

  function resetExport() {
    Muse.say(Muse.$('muse-p-export-status'), '');
    Muse.say(Muse.$('muse-p-export-error'), '');
    Muse.show(Muse.$('muse-p-export-ready'), false);
    Muse.$('muse-p-export-btn').disabled = !!exporting;
  }

  function exportMarkdown() {
    var p = project();
    if (!p || exporting) return;
    var button = Muse.$('muse-p-export-btn');
    resetExport();
    button.disabled = true;
    Muse.say(Muse.$('muse-p-export-status'), 'Exporting… a big project takes a minute.');
    exporting = firebase
      .functions()
      .httpsCallable('museExport', { timeout: 540000 })({ projectId: p.id })
      .then(function (result) {
        var done = result.data;
        if (!project() || project().id !== p.id) return;
        Muse.say(Muse.$('muse-p-export-status'), '');
        var link = Muse.$('muse-p-export-link');
        link.href = done.link;
        link.textContent = done.name;
        Muse.show(Muse.$('muse-p-export-ready'), true);
        var a = document.createElement('a');
        a.href = done.link;
        a.download = done.name;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
      })
      .catch(function (err) {
        Muse.say(Muse.$('muse-p-export-status'), '');
        Muse.say(Muse.$('muse-p-export-error'), 'It couldn’t be exported: ' + err.message);
      })
      .then(function () {
        exporting = null;
        button.disabled = false;
      });
  }

  Muse.settingsPage = {
    init: function () {
      Muse.$('muse-p-rename-form').addEventListener('submit', function (event) {
        event.preventDefault();
        Muse.project
          .save(
            { title: Muse.$('muse-p-rename-title').value },
            Muse.$('muse-p-rename-error'),
            Muse.$('muse-p-rename-btn'),
            drawHead
          )
          .then(function (ok) {
            if (!ok) return;
            Muse.editing.clean(Muse.$('muse-p-rename-form'));
            Muse.say(Muse.$('muse-p-rename-done'), 'Renamed.');
          });
      });

      Muse.$('muse-p-delete').addEventListener('click', function () {
        confirmDelete(true);
      });
      Muse.$('muse-p-delete-no').addEventListener('click', function () {
        confirmDelete(false);
      });
      Muse.$('muse-p-delete-yes').addEventListener('click', remove);
      Muse.$('muse-p-export-btn').addEventListener('click', exportMarkdown);

      versionBox = Muse.versionForm.mount(Muse.$('muse-p-versions-box'), function () {
        return { projectId: project().id, collection: null, id: null };
      });

      // The page's Edit (M-601): Done closes what was opened and puts back
      // what wasn't saved.
      Muse.editing.when('settings', function (on) {
        if (!project() || on) return;
        confirmDelete(false);
        versionBox.reset();
        Muse.fieldEditor.reset();
        Muse.lanes.show();
        Muse.classifications.stopEditing();
        resetRename();
      });
      Muse.editing.unsaved('settings', function () {
        return Muse.lanes.dirty() || Muse.fieldEditor.dirty();
      });
    },

    // Opens a project's settings by id; false when it isn't there.
    show: function (id) {
      Muse.say(Muse.$('muse-set-error'), '');
      return Muse.project.load(id).then(function (found) {
        if (!found) return false;
        Muse.fieldEditor.reset();
        Muse.lanes.show();
        confirmDelete(false);
        versionBox.reset();
        resetRename();
        drawHead();
        drawCalendar();
        Muse.print.drawSettings();
        resetExport();
        Muse.classifications.show();
        return true;
      });
    },
  };
})();
