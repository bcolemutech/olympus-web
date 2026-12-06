(function () {
  'use strict';

  // The trail at the top of every page below a project (planning/the-muse.md
  // §3 QM5; M-602 / #973): "Project › Characters › Aria", each step but the
  // last a link, so one tap leads back up. The project's own title is its
  // first step. The header's search box stays where it is.
  //
  //   Muse.trail.set(nodeId, [{ text, hash? }, …])
  //
  // The steps after the project; the last is the page itself.

  var Muse = window.Muse;
  var state = Muse.state;

  Muse.trail = {
    set: function (nodeId, steps) {
      var nav = Muse.$(nodeId);
      var project = state.project;
      nav.textContent = '';
      var all = [{ text: project.title, hash: '#/p/' + encodeURIComponent(project.id) }].concat(
        steps || []
      );
      all.forEach(function (step, i) {
        var last = i === all.length - 1;
        if (i > 0) {
          var sep = Muse.el('span', 'muse-trail-sep', '›');
          sep.setAttribute('aria-hidden', 'true');
          nav.appendChild(sep);
        }
        if (last || !step.hash) {
          var here = Muse.el('span', 'muse-trail-here', step.text);
          if (last) here.setAttribute('aria-current', 'page');
          nav.appendChild(here);
          return;
        }
        var a = Muse.el('a', 'muse-trail-step', step.text);
        a.href = step.hash;
        nav.appendChild(a);
      });
    },
  };
})();
