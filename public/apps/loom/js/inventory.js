(function () {
  'use strict';

  // The Inventory panel (planning/inventory.md §4.7, IV10; L-775 / #1109):
  // what the player carries, from what loomGetMap sends (`carrying`,
  // functions/loom-modules/items/carried.js viewOf).
  //
  // - From the menu bar's Inventory button: the slots of the world's own
  //   system beside a figure, the pack as a grid of icons under a weight bar,
  //   and each bag they carry as a tab. An open container or someone searched
  //   within reach (Loom.battle.nearby) is shown beside the pack.
  // - Above the pack, what all their coins come to (`carrying.purse`, L-764;
  //   planning/currency.md §4.6), in a world with money.
  // - Choosing a thing shows its card: its picture, what it is, weighs and is
  //   worth, in the world's coins, and what can be done with it. Dragging it onto a slot, the pack,
  //   a tab or the chest does the same moves; everything is on the card, so
  //   nothing needs dragging (touch, keyboard).
  // - Every move is one of the click actions (actions.js, L-774), found here
  //   by where it puts the thing (`moveFor`), so its price and the reason it
  //   can't be done are the map menu's own. Nothing moves until the server
  //   has moved it and the map has reloaded; what it refuses is said in the
  //   panel, and everything stays where it was.
  // - When a move turns into story (a guard saw the theft) or needs a yes,
  //   the panel shuts, so the journal can be read.

  var Loom = window.Loom;
  var ui = Loom.ui;
  var html = ui.html;
  var hooks = ui.hooks;
  var store = Loom.store;

  var PACK = 'pack';
  var root = null;

  // ── Icons ─────────────────────────────────────────

  // A built-in icon for each kind (functions/loom-canon/items.js KINDS), for
  // an item with no picture; a world's own kinds have `other`'s. Drawn in a
  // 24 × 24 box, in the text's colour.
  var ICONS = {
    weapon: 'M19.5 3 L21 4.5 L10.5 15 L9 13.5 Z M7 12 L12 17 M8.6 15.4 L4 20 M3 19 L5 21',
    armour: 'M8 3 L4 6 L5.5 11 L7 10.5 L7 21 L17 21 L17 10.5 L18.5 11 L20 6 L16 3 Q12 7 8 3 Z',
    tool: 'M14.5 3.5 A5 5 0 0 0 11 10 L3.5 17.5 A2 2 0 0 0 6.5 20.5 L14 13 A5 5 0 0 0 20.5 9.5 L17 11 L13 7 Z',
    consumable:
      'M9.5 3 L14.5 3 M10.5 3 L10.5 8 L6 16.5 A3 3 0 0 0 8.7 21 L15.3 21 A3 3 0 0 0 18 16.5 L13.5 8 L13.5 3 M7.5 14.5 L16.5 14.5',
    key: 'M12 8 A4 4 0 1 1 4 8 A4 4 0 1 1 12 8 Z M11 11 L20 20 M17 17 L19.5 14.5 M14.5 14.5 L16.5 12.5',
    document:
      'M6 3 L15 3 L19 7 L19 21 L6 21 Z M15 3 L15 7 L19 7 M9 11 L16 11 M9 14 L16 14 M9 17 L13 17',
    treasure: 'M7 4 L17 4 L21 9.5 L12 21 L3 9.5 Z M3 9.5 L21 9.5 M7 4 L9 9.5 L12 21 L15 9.5 L17 4',
    'trade-goods':
      'M3.5 7.5 L12 3 L20.5 7.5 L20.5 16.5 L12 21 L3.5 16.5 Z M3.5 7.5 L12 12 L20.5 7.5 M12 12 L12 21',
    // A stack of three.
    coin: 'M4 7 A8 3.5 0 0 0 20 7 A8 3.5 0 0 0 4 7 Z M4 7 L4 17 A8 3.5 0 0 0 20 17 L20 7 M4 12 A8 3.5 0 0 0 20 12',
    other:
      'M8 8 L16 8 Q21 13 19 18 Q18 21 12 21 Q6 21 5 18 Q3 13 8 8 Z M9 8 L7.5 3.5 L12 5 L16.5 3.5 L15 8',
  };

  function Icon(props) {
    var item = props.item;
    var link = item.image && item.image.link;
    var pair = hooks.useState(null); // a picture that didn't load
    if (link && pair[0] !== link) {
      return html`<img
        class="loom-inv-picture"
        src=${link}
        alt=""
        draggable="false"
        onError=${function () {
          pair[1](link);
        }}
      />`;
    }
    return html`<svg class="loom-inv-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d=${ICONS[item.kind] || ICONS.other} />
    </svg>`;
  }

  // Someone standing, for the slots to sit beside.
  function Figure() {
    return html`<svg class="loom-inv-figure" viewBox="0 0 60 150" aria-hidden="true">
      <circle cx="30" cy="16" r="11" />
      <path
        d="M18 31 Q30 27 42 31 Q49 34 50 44 L54 78 Q54 83 50 83 Q47 83 46 79 L42 56 L42 84 L44 140 Q44 146 38 146 Q33 146 33 140 L30 94 L27 140 Q27 146 22 146 Q16 146 16 140 L18 84 L18 56 L14 79 Q13 83 10 83 Q6 83 6 78 L10 44 Q11 34 18 31 Z"
      />
    </svg>`;
  }

  // ── Words ─────────────────────────────────────────

  function capitalise(text) {
    var s = String(text || '');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function kindOf(item) {
    return capitalise(String(item.kind || 'other').replace(/-/g, ' '));
  }

  function round(n) {
    return Math.round(n * 1000) / 1000;
  }

  function weightOf(item) {
    return round((item.weight || 0) * item.qty);
  }

  function countOf(item) {
    return item.name + (item.qty > 1 ? ' × ' + item.qty : '');
  }

  // ── Moves ─────────────────────────────────────────

  function insideOf(carrying, id) {
    return carrying.items.filter(function (i) {
      return i.where === id;
    });
  }

  function slotOf(carrying, id) {
    return (
      carrying.slots.filter(function (s) {
        return s.id === id;
      })[0] || null
    );
  }

  // The registry's entries for a thing they carry.
  function ownEntries(ctx, item) {
    return Loom.actions.entries(ctx, { kind: 'item', item: item });
  }

  // Putting it in something nearby; null when that can't be done at all.
  function putEntry(ctx, item, near) {
    if (near.thing.kind !== 'object') return null;
    return (
      Loom.actions.entries(ctx, Object.assign({}, near.thing, { kind: 'stash', item: item }))[0] ||
      null
    );
  }

  // Taking it from something nearby.
  function takeEntry(ctx, item, near) {
    return (
      Loom.actions.entries(ctx, near.thing).filter(function (e) {
        if (e.id !== 'battle.take') return false;
        var action = e.build().action;
        return action.item === item.id && action.from === near.key;
      })[0] || null
    );
  }

  // Taking everything from something nearby (L-778); null with fewer than two.
  function takeAllEntry(ctx, near) {
    // Only what is in it: not what lies on the same square.
    var thing = Object.assign({}, near.thing, { lying: [] });
    return (
      Loom.actions.entries(ctx, thing).filter(function (e) {
        return e.id === 'battle.takeAll';
      })[0] || null
    );
  }

  /**
   * The action that puts a thing somewhere: `held` { item, near? } (near: it
   * lies in something nearby), `to` { kind: 'pack' } | { kind: 'slot', id } |
   * { kind: 'bag', id } | { kind: 'near', near }. An entry of the registry,
   * `{ refused }` with why there is none, or null where it is already.
   */
  function moveFor(ctx, held, to) {
    var item = held.item;
    var no = function (why) {
      return { refused: why };
    };
    if (held.near) {
      if (to.kind === 'near') return to.near.key === held.near.key ? null : no('Take it first.');
      if (to.kind !== 'pack') return no('Take it into your pack first.');
      return takeEntry(ctx, item, held.near) || no("That can't be taken.");
    }
    if (to.kind === 'near') {
      return putEntry(ctx, item, to.near) || no("You can't put things on " + to.near.name + '.');
    }
    if (item.where === (to.kind === 'pack' ? PACK : to.id)) return null;
    var slot = slotOf(ctx.carrying, item.where);
    var want = { id: slot ? 'item.unequip' : 'item.takeOut' };
    if (to.kind === 'bag') want = { id: 'item.stow', key: 'to', value: to.id };
    if (to.kind === 'slot') {
      var target = slotOf(ctx.carrying, to.id);
      // One for both hands goes in its own, whichever it is dropped on.
      var both = (item.hands || 1) > 1 && target && target.hand;
      if (both && slot && slot.hand) return null;
      want = { id: 'item.equip', key: 'slot', value: both ? item.slot : to.id };
    }
    var found = ownEntries(ctx, item).filter(function (e) {
      return e.id === want.id && (!want.key || e.build().action[want.key] === want.value);
    })[0];
    if (found) return found;
    if (to.kind === 'slot') return no(capitalise(item.name) + " doesn't go there.");
    if (to.kind === 'bag' && item.capacity) return no("A bag won't go in another.");
    return no("That can't be done.");
  }

  // ── State ─────────────────────────────────────────

  function setOpen(open) {
    store.setUi({ inventory: Boolean(open) });
  }

  function close() {
    setOpen(false);
    var button = document.getElementById('loom-menu-inventory');
    if (button) button.focus();
  }

  // What is open beside the player, and what they carry and can do, as things
  // stand; read again whenever the map or the turn under way changes.
  function nearby() {
    return (Loom.battle && Loom.battle.nearby && Loom.battle.nearby()) || [];
  }

  // ── Parts ─────────────────────────────────────────

  // A thing in the grid or a slot: chosen by a press, or dragged. Not a
  // <button>, which Firefox won't drag.
  function Thing(props) {
    var item = props.item;
    var p = props.panel;
    var chosen = p.chosen && p.chosen.key === props.id;
    var held = { key: props.id, item: item, near: props.near || null };
    return html`<div
      role="button"
      tabindex="0"
      class=${'loom-inv-thing' +
      (chosen ? ' is-chosen' : '') +
      (p.drag && p.drag.key === props.id ? ' is-dragged' : '')}
      data-item=${props.id}
      draggable=${p.moving ? 'false' : 'true'}
      aria-pressed=${String(Boolean(chosen))}
      aria-label=${(props.place ? props.place + ': ' : '') + countOf(item)}
      onClick=${function () {
        p.choose(chosen ? null : held, false);
      }}
      onKeyDown=${function (event) {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        p.choose(held, true); // from the keyboard, on to its card
      }}
      onDragStart=${function (event) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', item.name);
        p.setDrag(held);
      }}
      onDragEnd=${function () {
        p.setDrag(null);
      }}
    >
      <${Icon} item=${item} />
      ${item.qty > 1 && html`<span class="loom-inv-count">${item.qty}</span>`}
      ${!props.place && html`<span class="loom-inv-name">${item.name}</span>`}
    </div>`;
  }

  // Where something can be dropped, lit while a thing it takes is dragged.
  // Dropped where it can't go, the panel says why.
  function dropProps(p, to) {
    if (!p.drag) return { class: '' };
    var move = moveFor(p.ctx, p.drag, to);
    return {
      class: !move ? '' : move.refused || move.disabled ? ' is-refusing' : ' is-taking',
      onDragOver: function (event) {
        event.preventDefault();
      },
      onDrop: function (event) {
        event.preventDefault();
        event.stopPropagation();
        p.setDrag(null);
        if (move) p.make(move, p.drag);
      },
    };
  }

  function Grid(props) {
    var p = props.panel;
    var drop = dropProps(p, props.to);
    // The arrow keys move between things, by where they are on the screen.
    function onKey(event) {
      var by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
        event.key
      ];
      var from = event.target.closest('.loom-inv-thing');
      if (!by || !from) return;
      event.preventDefault();
      var all = Array.prototype.slice.call(event.currentTarget.querySelectorAll('.loom-inv-thing'));
      var next = null;
      if (by[0]) next = all[all.indexOf(from) + by[0]];
      else {
        next = all
          .filter(function (el) {
            return (el.offsetTop - from.offsetTop) * by[1] > 0;
          })
          .sort(function (a, b) {
            var d = function (el) {
              return (
                Math.abs(el.offsetTop - from.offsetTop) * 100 +
                Math.abs(el.offsetLeft - from.offsetLeft)
              );
            };
            return d(a) - d(b);
          })[0];
      }
      if (next) next.focus();
    }
    return html`<div
      class=${'loom-inv-grid' + drop.class}
      id=${props.id}
      role=${props.role}
      aria-label=${props.label}
      onDragOver=${drop.onDragOver}
      onDrop=${drop.onDrop}
      onKeyDown=${onKey}
    >
      ${props.items.map(function (item) {
        var id = props.near ? props.near.key + '/' + item.id : item.id;
        return html`<${Thing} key=${id} id=${id} item=${item} near=${props.near} panel=${p} />`;
      })}
      ${!props.items.length && html`<p class="loom-inv-empty">${props.empty}</p>`}
    </div>`;
  }

  // One place to wear or wield something: what is in it, or its name alone.
  function Slot(props) {
    var p = props.panel;
    var slot = props.slot;
    var item = props.item;
    var drop = dropProps(p, { kind: 'slot', id: slot.id });
    return html`<div
      class=${'loom-inv-slot' + (item ? '' : ' is-empty') + drop.class}
      data-slot=${slot.id}
      onDragOver=${drop.onDragOver}
      onDrop=${drop.onDrop}
    >
      ${item
        ? html`<${Thing} id=${item.id} item=${item} place=${slot.name} panel=${p} />`
        : html`<span class="loom-inv-hollow">
            ${props.other && html`<${Icon} item=${props.other} />`}
          </span>`}
      <span class="loom-inv-slot-name">
        ${slot.name}${!item &&
        html`<span class="loom-inv-unseen">${props.other ? ': both hands' : ': empty'}</span>`}
      </span>
    </div>`;
  }

  function Slots(props) {
    var p = props.panel;
    var c = p.ctx.carrying;
    // Something for both hands is in one slot, and shows in the other.
    var both = c.items.filter(function (i) {
      var slot = slotOf(c, i.where);
      return (i.hands || 1) > 1 && slot && slot.hand;
    })[0];
    var cells = [];
    c.slots.forEach(function (slot) {
      var here = insideOf(c, slot.id);
      for (var n = 0; n < Math.max(slot.count, here.length); n++) {
        cells.push(
          html`<${Slot}
            key=${slot.id + n}
            slot=${slot}
            item=${here[n] || null}
            other=${slot.hand && both && both.where !== slot.id ? both : null}
            panel=${p}
          />`
        );
      }
    });
    if (!cells.length) return null;
    var half = Math.ceil(cells.length / 2);
    return html`<section
      class="loom-inv-worn"
      id="loom-inventory-slots"
      aria-label="Worn and wielded"
    >
      <div class="loom-inv-slots">${cells.slice(0, half)}</div>
      <${Figure} />
      <div class="loom-inv-slots">${cells.slice(half)}</div>
    </section>`;
  }

  // Their money, in the world's coins as the server words it (L-764): those in
  // bags too, and whatever they come to, as the fewest coins.
  function Purse(props) {
    if (!props.carrying.purse) return null;
    return html`<p class="loom-inv-purse" id="loom-inventory-purse">
      <${Icon} item=${{ kind: 'coin' }} />
      <span><span class="loom-inv-unseen">Money: </span>${props.carrying.purse}</span>
    </p>`;
  }

  // What it all weighs, against what they can carry (RI7): over it, moving
  // costs double; at twice it, nothing more can be picked up.
  function Weight(props) {
    var c = props.carrying;
    if (c.limit === null || c.limit === undefined) {
      return html`<p class="loom-inv-weight" id="loom-inventory-weight">
        <span>${c.weight} ${c.unit} carried</span>
      </p>`;
    }
    var share = c.limit > 0 ? Math.min(1, c.weight / c.limit) : c.weight ? 1 : 0;
    var word = c.full
      ? "You can't carry any more"
      : c.over
        ? props.apOff
          ? 'More than you carry easily'
          : 'Over your limit: moving costs double'
        : '';
    return html`<div
      class=${'loom-inv-weight' + (c.full ? ' is-full' : c.over ? ' is-over' : '')}
      id="loom-inventory-weight"
    >
      <span>${c.weight} of ${c.limit} ${c.unit}</span>
      <span class="loom-track-bar" aria-hidden="true">
        <span class="loom-track-fill" style=${{ width: share * 100 + '%' }}></span>
      </span>
      ${word && html`<span class="loom-inv-over">${word}</span>`}
    </div>`;
  }

  // The pack and each bag, a tab each (IV10).
  function Tabs(props) {
    var p = props.panel;
    function onKey(event) {
      var by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!by) return;
      event.preventDefault();
      var all = Array.prototype.slice.call(event.currentTarget.querySelectorAll('[role="tab"]'));
      var next = all[(all.indexOf(event.target) + by + all.length) % all.length];
      if (!next) return;
      next.focus();
      props.onTab(next.getAttribute('data-tab'));
    }
    return html`<div
      class="loom-inv-tabs"
      role="tablist"
      aria-label="Containers"
      onKeyDown=${onKey}
    >
      ${props.tabs.map(function (tab) {
        var on = tab.id === props.tab;
        var drop = dropProps(p, tab.id === PACK ? { kind: 'pack' } : { kind: 'bag', id: tab.id });
        return html`<button
          key=${tab.id}
          type="button"
          role="tab"
          id=${'loom-inventory-tab-' + tab.id}
          class=${'loom-inv-tab' + (on ? ' is-on' : '') + drop.class}
          data-tab=${tab.id}
          aria-selected=${String(on)}
          aria-controls="loom-inventory-grid"
          tabindex=${on ? '0' : '-1'}
          onClick=${function () {
            props.onTab(tab.id);
          }}
          onDragOver=${drop.onDragOver}
          onDrop=${drop.onDrop}
        >
          ${tab.name}${tab.note && html`<span class="loom-inv-tab-note"> ${tab.note}</span>`}
        </button>`;
      })}
    </div>`;
  }

  // What is known of a thing, in lines.
  function factsOf(c, held) {
    var item = held.item;
    var slot = slotOf(c, item.slot);
    var facts = [kindOf(item) + (slot ? ' · ' + slot.name : '')];
    if ((item.hands || 1) > 1) facts.push('Takes both hands');
    if (item.weight) {
      facts.push(
        weightOf(item) + ' ' + c.unit + (item.qty > 1 ? ' (' + item.weight + ' each)' : '')
      );
    }
    // In coins (L-764); a bare number only in a world with none.
    var worth = item.worth || (c.purse ? '' : item.value);
    if (worth) facts.push('Worth ' + worth + (item.qty > 1 ? ' each' : ''));
    if (item.capacity) {
      var held2 = insideOf(c, item.id).reduce(function (sum, i) {
        return sum + weightOf(i);
      }, 0);
      facts.push('Holds ' + round(held2) + ' of ' + item.capacity + ' ' + c.unit);
    }
    return facts;
  }

  // The card of the thing chosen: what it is, and everything to do with it.
  function Card(props) {
    var p = props.panel;
    var held = p.chosen;
    var item = held.item;
    var pair = hooks.useState(null); // the id of an action that asks again first
    var asking = pair[0];
    var setAsking = pair[1];
    var entries = held.near
      ? [takeEntry(p.ctx, item, held.near)]
      : ownEntries(p.ctx, item).concat(
          p.near
            .map(function (near) {
              var entry = putEntry(p.ctx, item, near);
              return entry && Object.assign({}, entry, { label: 'Put in ' + near.name });
            })
            .filter(Boolean)
        );
    var shown = [];
    entries.filter(Boolean).forEach(function (entry) {
      if (!entry.group) shown.push({ entry: entry });
      else if (asking === entry.id) {
        entry.group.forEach(function (e) {
          shown.push({ entry: e, sure: true });
        });
      } else shown.push({ entry: entry, asks: true });
    });
    return html`<section class="loom-inv-card" id="loom-inventory-card" aria-label=${item.name}>
      <div class="loom-inv-card-art"><${Icon} item=${item} /></div>
      <div class="loom-inv-card-text">
        <h3 class="loom-inv-card-name">${countOf(item)}</h3>
        <p class="loom-inv-facts">${factsOf(p.ctx.carrying, held).join(' · ')}</p>
        ${(item.numbers || []).length > 0 &&
        html`<p class="loom-inv-numbers">${item.numbers.join(' · ')}</p>`}
        ${item.description && html`<p class="loom-inv-about">${item.description}</p>`}
      </div>
      <div class="loom-inv-actions">
        ${shown.map(function (s, i) {
          var off = s.entry.disabled || (p.moving && s.entry.id !== 'item.read');
          // Greyed out but still reachable: pressing it says why.
          return html`<button
            key=${s.entry.id + i}
            type="button"
            class=${'loom-inv-action' + (s.sure ? ' is-sure' : '')}
            aria-disabled=${String(Boolean(off))}
            onClick=${function () {
              if (s.asks) setAsking(s.entry.id);
              else p.make(s.entry, held);
            }}
          >
            <span>${s.entry.label}</span>
            ${s.entry.note && html`<span class="loom-inv-note">${s.entry.note}</span>`}
          </button>`;
        })}
      </div>
    </section>`;
  }

  // ── The panel ─────────────────────────────────────

  function Inventory() {
    var open = ui.useStore(function (s) {
      return s.ui.inventory;
    });
    var map = ui.useStore(function (s) {
      return s.map;
    });
    ui.useStore(function (s) {
      return s.ui.busy; // a turn under way greys the actions out
    });
    var t = hooks.useState(PACK);
    var tab = t[0];
    var setTab = t[1];
    var h = hooks.useState(null);
    var picked = h[0]; // { key, item, near } as it was when chosen
    var setPicked = h[1];
    var d = hooks.useState(null);
    var m = hooks.useState(null);
    var message = m[0]; // { text, refused }
    var setMessage = m[1];
    var v = hooks.useState(false);
    var moving = v[0];
    var setMoving = v[1];
    var dialog = hooks.useRef(null);
    var toCard = hooks.useRef(false);

    // The focus moves before the next key can be pressed.
    hooks.useLayoutEffect(
      function () {
        if (!open) return;
        setPicked(null);
        setMessage(null);
        setTab(PACK);
        var button = document.getElementById('loom-inventory-close');
        if (button) button.focus();
      },
      [open]
    );

    // A thing chosen from the keyboard: on to what can be done with it.
    hooks.useLayoutEffect(
      function () {
        if (!toCard.current) return;
        toCard.current = false;
        var first = document.querySelector('#loom-inventory-card .loom-inv-action');
        if (first) first.focus();
      },
      [picked]
    );

    var carrying = map && map.carrying;
    if (!open || !carrying) return null;

    var ctx = Loom.map.actionCtx();
    var near = nearby();
    var bags = carrying.items.filter(function (i) {
      return i.capacity;
    });
    var tabs = [{ id: PACK, name: 'Pack' }].concat(
      bags.map(function (bag) {
        var held = insideOf(carrying, bag.id).reduce(function (sum, i) {
          return sum + weightOf(i);
        }, 0);
        return { id: bag.id, name: bag.name, note: round(held) + '/' + bag.capacity };
      })
    );
    // A bag gone (robbed, dropped): the pack.
    var shown = tabs.some(function (x) {
      return x.id === tab;
    })
      ? tab
      : PACK;

    // The thing chosen as it is now, or nothing once it has gone.
    var chosen = null;
    if (picked) {
      var from = picked.near
        ? near.filter(function (n) {
            return n.key === picked.near.key;
          })[0]
        : null;
      var now = (picked.near ? (from ? from.items : []) : carrying.items).filter(function (i) {
        return i.id === picked.item.id;
      })[0];
      if (now) chosen = { key: picked.key, item: now, near: from };
    }

    // Keeps the keyboard in the panel after a move: the thing where it is now.
    function refocus(key) {
      var box = dialog.current;
      if (!box || box.contains(document.activeElement)) return;
      var target = null;
      box.querySelectorAll('.loom-inv-thing').forEach(function (el) {
        if (el.getAttribute('data-item') === key) target = el;
      });
      (target || document.getElementById('loom-inventory-close')).focus();
    }

    // Does what an entry says, or says why not. Nothing is shown as moved
    // until the server has moved it and the map has come back.
    function make(entry, held) {
      if (moving) return;
      if (entry.refused || entry.disabled) {
        setMessage({ text: entry.refused || entry.note, refused: true });
        return;
      }
      var built = entry.build();
      if (built.verb === 'read') {
        Loom.reader.open(built.item);
        return;
      }
      setMoving(true);
      setMessage(null);
      Promise.resolve(Loom.play.itemAction(built.action, built.said)).then(function (answer) {
        setMoving(false);
        if (!answer) return;
        // Narrated, or a yes wanted first: the journal has it.
        if (answer.confirm || (!answer.refused && !answer.plain)) {
          setOpen(false);
          return;
        }
        setMessage({ text: answer.line, refused: answer.refused });
        window.setTimeout(function () {
          refocus(held.key);
        }, 0);
      });
    }

    var panel = {
      ctx: ctx,
      near: near,
      chosen: chosen,
      drag: d[0],
      setDrag: d[1],
      moving: moving,
      make: make,
      choose: function (held, byKey) {
        toCard.current = Boolean(held && byKey);
        setPicked(held);
        setMessage(null);
      },
    };
    var current = tabs.filter(function (x) {
      return x.id === shown;
    })[0];

    return html`<div
      class="loom-rules-backdrop"
      onClick=${function (event) {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        class=${'loom-rules loom-inventory' + (near.length ? ' has-near' : '')}
        id="loom-inventory"
        ref=${dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="loom-inventory-title"
        aria-busy=${String(moving)}
        onKeyDown=${function (event) {
          // Keys here are the panel's: not the map's, nor the journal's
          // shortcuts (E ends the turn).
          event.stopPropagation();
          if (event.key !== 'Escape') return;
          event.preventDefault();
          close();
        }}
      >
        <div class="loom-rules-head">
          <h2 class="loom-rules-title" id="loom-inventory-title">Inventory</h2>
          <button class="loom-rules-close" id="loom-inventory-close" type="button" onClick=${close}>
            Close
          </button>
        </div>
        <div class="loom-rules-body loom-inv-body">
          <${Slots} panel=${panel} />
          <section class="loom-inv-pack" aria-label="What you carry">
            <${Purse} carrying=${carrying} />
            <${Weight} carrying=${carrying} apOff=${Boolean(ctx.turn && ctx.turn.apOff)} />
            <${Tabs} tabs=${tabs} tab=${shown} onTab=${setTab} panel=${panel} />
            <${Grid}
              id="loom-inventory-grid"
              role="tabpanel"
              label=${current.name}
              items=${insideOf(carrying, shown)}
              to=${shown === PACK ? { kind: 'pack' } : { kind: 'bag', id: shown }}
              empty=${shown === PACK ? 'Nothing in your pack.' : 'Nothing in it.'}
              panel=${panel}
            />
          </section>
          ${near.length > 0 &&
          html`<div class="loom-inv-near" id="loom-inventory-near">
            ${near.map(function (n) {
              var all = takeAllEntry(ctx, n);
              return html`<section key=${n.key} aria-label=${capitalise(n.name)}>
                <h3 class="loom-rules-heading">${capitalise(n.name)}</h3>
                ${all &&
                html`<button
                  type="button"
                  class="loom-inv-action loom-inv-all"
                  data-all=${n.key}
                  aria-disabled=${String(Boolean(all.disabled || moving))}
                  onClick=${function () {
                    make(all, { key: null });
                  }}
                >
                  <span>${all.label}</span>
                  ${all.note && html`<span class="loom-inv-note">${all.note}</span>`}
                </button>`}
                <${Grid}
                  items=${n.items}
                  near=${n}
                  to=${{ kind: 'near', near: n }}
                  role="group"
                  label=${capitalise(n.name)}
                  empty="Nothing in it."
                  panel=${panel}
                />
              </section>`;
            })}
          </div>`}
        </div>
        <div class="loom-inv-foot">
          <p
            class=${'loom-inv-message' + (message && message.refused ? ' is-refused' : '')}
            id="loom-inventory-message"
            role="status"
          >
            ${message ? message.text : ''}
          </p>
          ${chosen
            ? html`<${Card} key=${chosen.key} panel=${panel} />`
            : html`<p class="loom-rules-note">
                Choose something to see what it is and what you can do with it.
              </p>`}
        </div>
      </div>
    </div>`;
  }

  /** Adds the Inventory button to the menu bar and the panel to the page, once. */
  function mount() {
    if (root) return;
    root = document.createElement('div');
    root.id = 'loom-inventory-root';
    document.body.appendChild(root);
    ui.render(html`<${Inventory} />`, root);
    Loom.shell.addMenuButton({
      id: 'inventory',
      label: 'Inventory',
      onClick: function () {
        setOpen(!store.get().ui.inventory);
      },
    });
  }

  Loom.inventory = {
    mount: mount,
    open: setOpen,
    ICONS: ICONS,
    // What the trade window is built from too (L-783; trade.js).
    parts: { Icon: Icon, slotOf: slotOf, factsOf: factsOf },
  };
})();
