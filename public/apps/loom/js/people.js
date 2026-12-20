(function () {
  'use strict';

  // The People panel (planning/portraits-and-tokens.md §4.6, PT4; L-732 /
  // #938): everyone the player has met, from the menu bar's People button.
  //
  // - The list: each person's picture (their token, as battle maps and the
  //   narration show it; initials without one), name, where they were met and
  //   how they feel about the player. Most recently seen first, as
  //   loomGetMap sends them (`met`, functions/loom-turn/people.js): only
  //   people the save has met.
  // - A card, from a press on one: their picture larger, name, how they feel,
  //   a line of their description and where they were met. Back returns to
  //   the list, Escape does the same, and Escape on the list shuts it.
  //
  // - Their types (L-755; planning/npc-types.md §4.6, DI1): under the name in
  //   the list and on the card, primary first, each with its icon (the same
  //   one as its token's badge, badges.js). A type this save has set aside
  //   is struck through, with the reason beside it.
  //
  // The map reloads after every turn, so the list follows who has been met.

  var Loom = window.Loom;
  var ui = Loom.ui;
  var html = ui.html;
  var hooks = ui.hooks;
  var store = Loom.store;

  var LIST_FACE = 40; // px: a person's picture in the list
  var CARD_FACE = 96; // px: on their card

  var root = null;

  function setOpen(open) {
    store.setUi({ people: Boolean(open) });
  }

  function close() {
    setOpen(false);
    var button = document.getElementById('loom-menu-people');
    if (button) button.focus();
  }

  // A name's initials, for a person with no picture: "Orla Vance" → "OV".
  function initialsOf(name) {
    return String(name || '?')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(function (w) {
        return w.charAt(0).toUpperCase();
      })
      .join('');
  }

  // Where they were met, in words.
  function metText(person) {
    return person.where ? 'Met at ' + person.where : 'Met on the road';
  }

  // How they feel: friendly and hostile are toned, anything else is plain.
  function feelingClass(feeling) {
    var f = String(feeling || '').toLowerCase();
    return f === 'friendly' ? ' is-friendly' : f === 'hostile' ? ' is-hostile' : '';
  }

  function Face(props) {
    var person = props.person;
    return html`<${Loom.tokenPicker.Token}
      picture=${person.token || null}
      size=${props.size}
      initials=${initialsOf(person.name)}
    />`;
  }

  function Feeling(props) {
    return html`<span class=${'loom-person-feeling' + feelingClass(props.feeling)}
      >${props.feeling}</span
    >`;
  }

  // A type's icon, the token badge's own shapes as an inline SVG.
  function TypeIcon(props) {
    var badges = Loom.badges;
    if (!badges) return null;
    return html`<svg
      class="loom-type-icon"
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="currentColor"
      fill-rule="evenodd"
      aria-hidden="true"
      focusable="false"
    >
      <path d=${badges.pathOf(props.icon)} />
    </svg>`;
  }

  // Their types, primary first, then any set aside: struck through, with the
  // reason. Nothing for someone with none.
  function Types(props) {
    var types = props.person.types || [];
    var aside = props.person.setAside || [];
    if (!types.length && !aside.length) return null;
    return html`<span class="loom-person-types" data-types=${types.length + aside.length}>
      ${types.map(function (t) {
        return html`<span class="loom-person-type" key=${t.id} data-type=${t.id}>
          <${TypeIcon} icon=${t.icon} />${t.label}
        </span>`;
      })}
      ${aside.map(function (t) {
        return html`<span
          class="loom-person-type is-aside"
          key=${t.id}
          data-type=${t.id}
          title=${t.reason ? 'Set aside: ' + t.reason : 'Set aside'}
        >
          <${TypeIcon} icon=${t.icon} /><s>${t.label}</s>${t.reason &&
          html`<span class="loom-person-type-reason">${t.reason}</span>`}
        </span>`;
      })}
    </span>`;
  }

  function Entry(props) {
    var person = props.person;
    return html`<li class="loom-person-item">
      <button
        class="loom-person"
        type="button"
        data-person=${person.characterId}
        onClick=${function () {
          props.onOpen(person.characterId);
        }}
      >
        <${Face} person=${person} size=${LIST_FACE} />
        <span class="loom-person-text">
          <span class="loom-person-name">${person.name}</span>
          <${Types} person=${person} />
          <span class="loom-person-where">${metText(person)}</span>
        </span>
        <${Feeling} feeling=${person.feeling} />
      </button>
    </li>`;
  }

  // Their card: a bigger picture, how they feel, a line about them, and
  // where they were met.
  function Card(props) {
    var person = props.person;
    return html`<article
      class="loom-person-card"
      id="loom-person-card"
      data-person=${person.characterId}
    >
      <div class="loom-person-card-head">
        <${Face} person=${person} size=${CARD_FACE} />
        <div class="loom-person-card-title">
          <h3 class="loom-person-card-name">${person.name}</h3>
          <${Feeling} feeling=${person.feeling} />
          ${person.gone && html`<span class="loom-person-gone">Gone from the story</span>`}
        </div>
      </div>
      <${Types} person=${person} />
      ${person.line && html`<p class="loom-person-line">${person.line}</p>`}
      <p class="loom-person-met">${metText(person)}</p>
      <button class="loom-back-link" type="button" id="loom-person-back" onClick=${props.onBack}>
        Back to people
      </button>
    </article>`;
  }

  function People() {
    var open = ui.useStore(function (s) {
      return s.ui.people;
    });
    var list = ui.useStore(function (s) {
      return (s.map && s.map.met) || [];
    });
    var pair = hooks.useState(null);
    var chosen = pair[0];
    var setChosen = pair[1];
    var closeRef = hooks.useRef(null);
    var lastRef = hooks.useRef(null); // the person last opened, to return focus to

    // Each opening starts at the list.
    hooks.useEffect(
      function () {
        if (!open) return;
        setChosen(null);
        lastRef.current = null;
      },
      [open]
    );

    // Focus follows: Close on opening, Back on a card, and the person's own
    // entry on coming back (their button was replaced by the card), so the
    // keys keep reaching the panel.
    hooks.useEffect(
      function () {
        if (!open) return;
        var target;
        if (chosen) {
          lastRef.current = chosen;
          target = document.getElementById('loom-person-back');
        } else {
          target =
            (lastRef.current &&
              document.querySelector('.loom-person[data-person="' + lastRef.current + '"]')) ||
            closeRef.current;
        }
        if (target) target.focus();
      },
      [open, chosen]
    );

    if (!open) return null;
    var person =
      chosen &&
      list.find(function (p) {
        return p.characterId === chosen;
      });
    return html`<div
      class="loom-rules-backdrop"
      onClick=${function (event) {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        class="loom-rules loom-people"
        id="loom-people"
        role="dialog"
        aria-modal="true"
        aria-labelledby="loom-people-title"
        onKeyDown=${function (event) {
          if (event.key !== 'Escape') return;
          event.stopPropagation();
          event.preventDefault();
          if (person) setChosen(null);
          else close();
        }}
      >
        <div class="loom-rules-head">
          <h2 class="loom-rules-title" id="loom-people-title">
            People${list.length > 0 &&
            html`<span class="loom-people-count"> · ${list.length}</span>`}
          </h2>
          <button class="loom-rules-close" type="button" ref=${closeRef} onClick=${close}>
            Close
          </button>
        </div>
        <div class="loom-rules-body">
          ${person
            ? html`<${Card}
                person=${person}
                onBack=${function () {
                  setChosen(null);
                }}
              />`
            : list.length === 0
              ? html`<p class="loom-rules-note" id="loom-people-empty">
                  You haven't met anyone yet. People you see or speak with are kept here.
                </p>`
              : html`<ul class="loom-people-list" id="loom-people-list">
                  ${list.map(function (p) {
                    return html`<${Entry} key=${p.characterId} person=${p} onOpen=${setChosen} />`;
                  })}
                </ul>`}
        </div>
      </div>
    </div>`;
  }

  /** Adds the People button to the menu bar and the panel to the page, once. */
  function mount() {
    if (root) return;
    root = document.createElement('div');
    root.id = 'loom-people-root';
    document.body.appendChild(root);
    ui.render(html`<${People} />`, root);
    Loom.shell.addMenuButton({
      id: 'people',
      label: 'People',
      onClick: function () {
        setOpen(!store.get().ui.people);
      },
    });
  }

  Loom.people = { mount: mount, open: setOpen };
})();
