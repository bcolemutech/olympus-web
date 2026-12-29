(function () {
  'use strict';

  // The player's fall, given its own moment (L-778; combat DF9): a card over
  // the page once the blows have played out on the map, saying what brought
  // them down, that they must answer before anything else is shown: the place
  // they woke in, the epilogue, or the fight going on. No key, click beside
  // it or timer shuts it: only its button.

  var Loom = window.Loom;
  var html = Loom.ui.html;

  var root = null;

  /** Every blow that hurt the player in these turns: { name, what, damage, felled }. */
  function blowsOf(turns) {
    return (turns || [])
      .filter(function (t) {
        return t.attack && t.attack.target === 'player' && t.attack.hit && t.attack.damage;
      })
      .map(function (t) {
        return {
          name: t.name,
          what: t.attack.card ? t.attack.card.name : '',
          damage: t.attack.damage,
          felled: Boolean(t.attack.felled),
        };
      });
  }

  // What each end is called, what is said of it, and its button. Where they
  // woke is the story's to tell, after it.
  function wordsFor(fallen) {
    if (!fallen) {
      return {
        title: 'You are down',
        next: 'The fight goes on around you. You can only end your turn until someone helps you or it is over.',
        button: 'Go on',
      };
    }
    if (fallen.outcome === 'dead') {
      return {
        title: 'You have died',
        next: 'Your story ends here.',
        button: 'Read your epilogue',
      };
    }
    return {
      title: 'You have fallen',
      next: fallen.to
        ? 'Everything goes dark. You are carried from here, and hours pass.'
        : 'Everything goes dark, and hours pass.',
      button: 'Wake up',
    };
  }

  function Card(props) {
    var words = wordsFor(props.fallen);
    var blows = props.blows;
    var last = blows.filter(function (b) {
      return b.felled;
    })[0];
    var place = props.fallen && props.fallen.place;
    var how =
      (last
        ? last.name + (last.what ? ' (' + last.what + ')' : '') + ' brings you down'
        : 'You go down') + (place ? ' at ' + place.replace(/^The /, 'the ') : '');
    return html`<div class="loom-fall-backdrop" onKeyDown=${stay}>
      <div
        class="loom-fall"
        id="loom-fall"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="loom-fall-title"
        aria-describedby="loom-fall-how"
      >
        <h2 class="loom-fall-title" id="loom-fall-title">${words.title}</h2>
        <p class="loom-fall-how" id="loom-fall-how">${how}.</p>
        ${blows.length > 0 &&
        html`<ul class="loom-fall-blows">
          ${blows.map(function (b, i) {
            return html`<li key=${i} class=${b.felled ? 'is-last' : ''}>
              <span>${b.name}${b.what ? ' · ' + b.what : ''}</span>
              <span>${b.damage} damage</span>
            </li>`;
          })}
        </ul>`}
        <p class="loom-fall-next">${words.next}</p>
        <button class="app-btn loom-fall-go" id="loom-fall-go" type="button" onClick=${props.go}>
          ${words.button}
        </button>
      </div>
    </div>`;
  }

  // Its keys are its own: the journal's E, say, must not end the turn behind
  // it, and Tab stays on its one button.
  function stay(event) {
    event.stopPropagation();
    if (event.key === 'Tab') event.preventDefault();
  }

  /**
   * Shows the fall and resolves once its button is pressed. `fallen` is the
   * answer's (what became of them), or null while the fight goes on without
   * them; `turns` the others' turns, for the blows.
   */
  function show(fallen, turns) {
    if (!root) {
      root = document.createElement('div');
      root.id = 'loom-fall-root';
      document.body.appendChild(root);
    }
    return new Promise(function (resolve) {
      function go() {
        Loom.ui.render(null, root);
        resolve();
      }
      Loom.ui.render(html`<${Card} fallen=${fallen} blows=${blowsOf(turns)} go=${go} />`, root);
      root.querySelector('.loom-fall-go').focus();
    });
  }

  Loom.fall = {
    show: show,
    /** Whether these turns brought the player down (L-778). */
    felledIn: function (turns) {
      return blowsOf(turns).some(function (b) {
        return b.felled;
      });
    },
  };
})();
