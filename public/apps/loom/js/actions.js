/* global module */
(function () {
  'use strict';

  // The click actions' registry (planning/click-actions.md §4.1, §4.2, CK1;
  // L-741 / #940): one list of what can be done with a thing clicked on any
  // map (battle, town, region and world), from which every click menu is
  // built, and which a double-click's first action is taken from.
  //
  // - An action is data: { id, label, category, appliesTo, available, build }
  //   and, where it needs them, options, note, primary, local and reach.
  //   - appliesTo: the kinds of thing it is for, as 'level:kind' ('battle:door',
  //     'town:place', 'world:ground'…).
  //   - options(ctx, thing): its targets when it is offered once each (an
  //     attack per weapon, an object's own actions, a way out per route);
  //     otherwise it is offered once, with no target.
  //   - available(ctx, thing, target): false hides it (C9); true offers it; a
  //     string greys it out with that reason, as the menus always have.
  //   - build(ctx, thing, target): the structured action it sends, as data
  //     ({ verb, …, said }); perform() hands it to the play view.
  //   - primary: a double-click may do it (CK1): moves, doors and objects.
  //     Never an attack. reach(ctx, thing): it is greyed out for being out of
  //     reach, so a double-click walks to the nearest spot it can be done from.
  //   - local: it only changes the view, so a turn under way doesn't grey it
  //     out.
  // - ctx is the level's state when clicked: { level, busy, turn, combat,
  //   fight, subdue, lying, before(built), show(built) }. A thing is what was
  //   clicked, with the facts the level knows of it (where you stand, whether
  //   you're beside it, the way there previewed).
  // - The menu lists what applies in the registry's order; past LONG items it
  //   groups them by category (§4.1), a category of one showing its item.
  // - An action with `group` in place of `build` opens a menu of its own: the
  //   entries group(ctx, thing) gives (L-774: Your things).
  // - Later epics register their own (hiring; §4.2).
  //
  // Pure but for perform(), so its available and build are unit-tested in
  // Node (tests/loom-actions.test.js).

  var FEET = 5; // a square, in feet (map-paths.js FEET)
  var LONG = 7; // a menu with more items than this is grouped by category

  var CATEGORIES = {
    move: 'Move',
    interact: 'Interact',
    items: 'Things',
    talk: 'Talk',
    fight: 'Fight',
    inspect: 'Inspect',
  };

  var registry = [];

  /** Adds an action, or replaces the one with its id, keeping its place. */
  function register(action) {
    var at = registry.findIndex(function (a) {
      return a.id === action.id;
    });
    if (at === -1) registry.push(action);
    else registry[at] = action;
    return action;
  }

  function get(id) {
    return (
      registry.filter(function (a) {
        return a.id === id;
      })[0] || null
    );
  }

  function list() {
    return registry.slice();
  }

  // ── Words and turns ───────────────────────────────

  function capitalise(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function listOf(words) {
    if (words.length < 2) return words.join('');
    return words.slice(0, -1).join(', ') + ' or ' + words[words.length - 1];
  }

  function same(a, b) {
    return Boolean(a && b) && a.x === b.x && a.y === b.y;
  }

  function distance(a, b) {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  }

  function apOff(ctx) {
    return Boolean(ctx.turn && ctx.turn.apOff);
  }

  // What an action costs this character (L-837), from the turn's prices: `id`
  // one of its actions (dodge, withdraw, standUp, object…); null with AP off,
  // or when it isn't known.
  function actionCost(ctx, id) {
    var turn = ctx.turn;
    if (!turn || turn.apOff || !turn.prices || !turn.prices.actions) return null;
    var n = turn.prices.actions[id];
    return n === undefined ? null : n;
  }

  // A cost as the menu says it: "10 AP"; '' with AP off.
  function apText(ctx, cost) {
    if (cost === undefined || ctx.turn == null || ctx.turn.apOff) return '';
    return cost === null ? 'not possible now' : cost + ' AP';
  }

  // Why the AP left won't pay for `cost`, or null (L-837): "Costs 10 AP; you
  // have 6." A cost of null (a condition's 'never') can't be paid at all.
  function short(ctx, cost) {
    var turn = ctx.turn;
    if (!turn || turn.apOff || cost === undefined) return null;
    if (cost === null) return "You can't do that now.";
    return cost > turn.ap ? 'Costs ' + cost + ' AP; you have ' + turn.ap + '.' : null;
  }

  // A menu item's note: its cost first, then the rest.
  function noted(ctx, cost, rest) {
    return [apText(ctx, cost), rest].filter(Boolean).join(' · ');
  }

  // With AP off (L-838), the turn's one action, once used.
  function acted(ctx) {
    return Boolean(ctx.turn && ctx.turn.apOff && ctx.turn.acted);
  }

  var ACTED = "You've acted this turn.";

  // What a weapon uses up (L-777; combatView's `uses` { name, left }): "Arrow:
  // 3 left", or why it can't be used with none; null for one that uses nothing.
  function usesText(a) {
    return a.uses ? a.uses.name + ': ' + a.uses.left + ' left' : null;
  }
  function empty(a) {
    return a.uses && a.uses.left < 1 ? a.uses.name + ': none left.' : null;
  }

  // ── Battle maps ───────────────────────────────────
  // Things: { kind: 'door', door, beside }, { kind: 'object', object, item,
  // beside }, { kind: 'self', cell, here }, { kind: 'person', cell, here,
  // person, about, preview, bands, seen, mapId } and { kind: 'square', cell,
  // here, feature, about, preview, seen, mapId }. `about` is the square as the
  // menu titles it ({ title, go, coords }); `preview` the way there (battle.js
  // computePreview); `bands` how far each attack reaches them.

  /** Why a move to a square can't be made, or null. */
  function moveRefusal(preview, cell, here) {
    if (same(cell, here)) return 'You are here.';
    if (preview && preview.unseen) return "You haven't seen that.";
    if (preview && preview.beside) return "You're beside " + preview.beside.name + '.';
    if (!preview || preview.none) return "There's no way there from here.";
    return null;
  }

  /**
   * What a move costs, when it gets there and what it climbs over (L-758):
   * "8 AP · this turn · climbs over the bar".
   */
  function costLine(ctx, preview) {
    var when;
    if (!preview.short) when = 'this turn';
    else if (preview.turns === Infinity) when = 'too far to walk';
    else if (preview.walked.length <= 1) {
      when = preview.turns === 1 ? 'next turn' : preview.turns + ' turns, from next turn';
    } else when = preview.turns + ' turns';
    return (
      (apOff(ctx) ? Math.round(preview.feet) + ' ft' : preview.cost + ' AP') +
      ' · ' +
      when +
      ((preview.climbs || []).length
        ? ' · climbs over ' + listOf(preview.climbs).replace(/ or /, ' and ')
        : '') +
      (preview.doors.length ? ' · opens ' + listOf(preview.doors).replace(/ or /, ' and ') : '')
    );
  }

  // A door's cost (L-837): the door's own or the system's; a lock's to try one.
  function doorCost(ctx, door) {
    var prices = (ctx.turn && ctx.turn.prices) || null;
    if (!prices || apOff(ctx)) return undefined;
    if (door.state === 'locked') return actionCost(ctx, 'lock');
    return typeof (prices.doors || {})[door.id] === 'number' ? prices.doors[door.id] : prices.door;
  }

  // A feature's cost: its own, or the system's for using an object.
  function featureCost(ctx, feature) {
    var prices = ctx.turn && !ctx.turn.apOff && ctx.turn.prices;
    if (!prices) return undefined;
    var own = prices.features ? prices.features[feature.id] : undefined;
    return own !== undefined ? own : actionCost(ctx, 'object');
  }

  function besideFeature(thing) {
    return distance(thing.here, thing.feature) <= 1;
  }

  var BAND_WORDS = { reach: 'in reach', normal: 'in range', long: 'long range' };

  // The tactics on your own square: each at its cost, greyed out with the
  // reason when it can't be paid. `label` a string or (ctx, thing, target).
  function tactic(id, label, note, verb, said, opts) {
    opts = opts || {};
    return {
      id: id,
      label: label,
      category: opts.category || 'fight',
      appliesTo: ['battle:self'],
      options: opts.options,
      available: function (ctx, thing, target) {
        if (opts.when && !opts.when(ctx)) return false;
        if (acted(ctx)) return ACTED;
        var stopped = opts.stops && opts.stops(target);
        return stopped || short(ctx, opts.cost(ctx, target)) || true;
      },
      note: function (ctx, thing, target) {
        return noted(ctx, opts.cost(ctx, target), typeof note === 'function' ? note(target) : note);
      },
      build: function (ctx, thing, target) {
        return {
          verb: 'tactic',
          tactic: verb,
          extra: opts.extra ? opts.extra(target) : null,
          said: typeof said === 'function' ? said(target) : said,
        };
      },
    };
  }

  // Move (L-613, L-642): step there, go to someone or a feature, go out by an
  // exit; beyond this turn the rest is kept as the plan.
  register({
    id: 'battle.move',
    label: function (ctx, thing) {
      return thing.about.go;
    },
    category: 'move',
    appliesTo: ['battle:square', 'battle:person'],
    primary: true,
    available: function (ctx, thing) {
      return moveRefusal(thing.preview, thing.cell, thing.here) || true;
    },
    note: function (ctx, thing) {
      return costLine(ctx, thing.preview);
    },
    build: function (ctx, thing) {
      var about = thing.about;
      return {
        verb: 'move',
        cell: { x: thing.cell.x, y: thing.cell.y },
        said: about.coords ? 'move to ' + about.coords : about.go.toLowerCase(),
        mapId: thing.mapId,
        points: thing.preview.walked,
      };
    },
  });

  // A door (L-627): Open, Close or Try it from beside it.
  register({
    id: 'battle.door',
    label: function (ctx, thing) {
      var door = thing.door;
      var name = door.name || 'the door';
      return capitalise(
        door.state === 'open'
          ? 'Close ' + name
          : door.state === 'locked'
            ? 'Try ' + name + ' (locked)'
            : 'Open ' + name
      );
    },
    category: 'interact',
    appliesTo: ['battle:door'],
    primary: true,
    reach: function (ctx, thing) {
      return !thing.beside;
    },
    available: function (ctx, thing) {
      if (!thing.beside) return 'Walk beside it to open or close it.';
      return short(ctx, doorCost(ctx, thing.door)) || true;
    },
    note: function (ctx, thing) {
      return noted(ctx, doorCost(ctx, thing.door), apOff(ctx) ? 'free' : '');
    },
    build: function (ctx, thing) {
      var door = thing.door;
      var open = door.state !== 'open';
      return {
        verb: 'door',
        door: door.id,
        open: open,
        said: (open ? 'open ' : 'close ') + (door.name || 'the door'),
      };
    },
  });

  // An object's actions (L-926): open, search, unlock, its own (a lever's
  // Pull); a long one (a lock picked over turns) is put in as AP allow.
  register({
    id: 'battle.object',
    label: function (ctx, thing, a) {
      return a.name;
    },
    category: 'interact',
    appliesTo: ['battle:object'],
    primary: true,
    options: function (ctx, thing) {
      return thing.object.actions || [];
    },
    reach: function (ctx, thing) {
      return !thing.beside;
    },
    available: function (ctx, thing, a) {
      if (!thing.beside) return 'Walk beside it to ' + a.name.toLowerCase() + '.';
      if (acted(ctx)) return ACTED;
      return a.long ? true : short(ctx, a.cost) || true;
    },
    note: function (ctx, thing, a) {
      return a.long
        ? noted(ctx, undefined, a.long + ' AP of work, over turns')
        : noted(ctx, a.cost, apOff(ctx) ? 'your action' : '');
    },
    build: function (ctx, thing, a) {
      return {
        verb: 'object',
        object: thing.object.id,
        action: a.id,
        said: a.name.toLowerCase() + ' ' + thing.object.name,
      };
    },
  });

  // Use a feature on the square (TN5): the GM says what it does.
  register({
    id: 'battle.use',
    label: function (ctx, thing) {
      return 'Use ' + thing.feature.name;
    },
    category: 'interact',
    appliesTo: ['battle:square'],
    primary: true,
    reach: function (ctx, thing) {
      return !besideFeature(thing);
    },
    available: function (ctx, thing) {
      if (!thing.feature) return false;
      if (!besideFeature(thing)) return 'Walk beside it to use it.';
      if (acted(ctx)) return ACTED;
      var long = thing.feature.long && thing.feature.long.ap;
      return long ? true : short(ctx, featureCost(ctx, thing.feature)) || true;
    },
    note: function (ctx, thing) {
      var long = thing.feature.long && thing.feature.long.ap;
      return long
        ? noted(ctx, undefined, long + ' AP of work, over turns')
        : noted(ctx, featureCost(ctx, thing.feature), apOff(ctx) ? 'your action' : '');
    },
    build: function (ctx, thing) {
      return {
        verb: 'tactic',
        tactic: 'use',
        extra: { feature: thing.feature.id },
        said: 'use ' + thing.feature.name,
      };
    },
  });

  // Talk (L-392): answering someone wary before it comes to blows.
  register({
    id: 'battle.talk',
    label: function (ctx, thing) {
      return 'Talk to ' + thing.person.name;
    },
    category: 'talk',
    appliesTo: ['battle:person'],
    available: function (ctx, thing) {
      return thing.person.side === 'wary' && !thing.person.down;
    },
    note: function () {
      return 'wary of you';
    },
    build: function (ctx, thing) {
      return { verb: 'talk', target: thing.person.id, said: 'talk to ' + thing.person.name };
    },
  });

  // Trade (L-783): opens the trade window with someone who keeps a shop, from
  // within talking range; shut, it says when they open (RB11), as a price that
  // can't be paid does.
  register({
    id: 'battle.trade',
    label: function (ctx, thing) {
      return 'Trade with ' + thing.person.name;
    },
    category: 'talk',
    appliesTo: ['battle:person'],
    available: function (ctx, thing) {
      var shop = thing.person.shop;
      if (!shop) return false;
      if (ctx.fight) return 'Not in a fight.';
      if (!shop.open) return 'Shut: opens ' + shop.opens + '.';
      if (distance(thing.here, thing.cell) > TALK_RANGE) {
        return 'Get closer: within ' + TALK_RANGE + ' squares.';
      }
      return true;
    },
    note: function (ctx, thing) {
      return thing.person.shop.name || '';
    },
    build: function (ctx, thing) {
      return { verb: 'trade', with: thing.person.id };
    },
  });

  // What a trader does for money (L-785): a room, healing, a small job, passage by
  // sea (L-786: they sail at once), each with its price, or why it can't be had; a room paid for is slept in from here. One
  // that wants another yes (the till has no change) opens the trade window.
  register({
    id: 'battle.service',
    label: function (ctx, thing, s) {
      return s.yours ? 'Sleep: a long rest in your room' : s.label;
    },
    category: 'talk',
    appliesTo: ['battle:person'],
    options: function (ctx, thing) {
      return (thing.person.shop && thing.person.shop.services) || [];
    },
    available: function (ctx, thing, s) {
      var shop = thing.person.shop;
      if (ctx.fight) return 'Not in a fight.';
      if (s.yours) return s.no || true;
      if (!shop.open) return 'Shut: opens ' + shop.opens + '.';
      if (distance(thing.here, thing.cell) > TALK_RANGE) {
        return 'Get closer: within ' + TALK_RANGE + ' squares.';
      }
      return s.no || true;
    },
    note: function (ctx, thing, s) {
      return s.yours || [s.coins].concat(s.does || []).join(' · ');
    },
    build: function (ctx, thing, s) {
      return s.yours
        ? { verb: 'rest', rest: 'long' }
        : { verb: 'service', with: thing.person.id, service: s, name: thing.person.name };
    },
  });

  // Attack (L-828, UI2): each of your attacks at them (your own, then what you
  // wield, L-777), with whether it reaches (in reach, range, long range), their
  // cover, the roll and the ammunition left; out of reach, range or ammunition
  // it can't be chosen. Not at someone down, or on your side. Never a
  // double-click's.
  register({
    id: 'battle.attack',
    label: function (ctx, thing, a) {
      return 'Attack with ' + a.name.toLowerCase();
    },
    category: 'fight',
    appliesTo: ['battle:person'],
    options: function (ctx, thing) {
      var p = thing.person;
      if (!ctx.combat || p.down || p.side === 'party') return [];
      return ctx.combat.attacks;
    },
    available: function (ctx, thing, a) {
      var band = (thing.bands || {})[a.id];
      if (acted(ctx)) return ACTED;
      if (band) return empty(a) || short(ctx, a.ap) || true;
      return a.range
        ? 'Out of range (' + a.range.long * FEET + ' ft).'
        : 'Out of reach: get closer.';
    },
    note: function (ctx, thing, a) {
      var band = (thing.bands || {})[a.id];
      var p = thing.person;
      return [
        apText(ctx, a.ap),
        band ? BAND_WORDS[band] : null,
        p.cover ? p.cover + ' cover' : null,
        a.attack,
        usesText(a),
        ctx.subdue && a.lethal ? 'to subdue' : null,
      ]
        .filter(Boolean)
        .join(' · ');
    },
    build: function (ctx, thing, a) {
      return {
        verb: 'attack',
        target: thing.person.id,
        attack: a.id,
        said: 'attack ' + thing.person.name + ' with ' + a.name.toLowerCase(),
      };
    },
  });

  // Your own square: Stand up when lying down (L-834); Search (L-927); in a
  // fight Dodge, Withdraw and Ready (Dash went with action points, L-832).
  register(
    tactic('battle.standUp', 'Stand up', 'ends lying down', 'stand', 'stand up', {
      category: 'move',
      when: function (ctx) {
        return Boolean(ctx.lying);
      },
      cost: function (ctx) {
        return actionCost(ctx, 'standUp');
      },
    })
  );
  register(
    tactic('battle.search', 'Search', 'for what is hidden in sight', 'search', 'search the area', {
      category: 'inspect',
      cost: function (ctx) {
        return actionCost(ctx, 'search');
      },
    })
  );
  register(
    tactic('battle.dodge', 'Dodge', 'harder to hit until your next turn', 'dodge', 'dodge', {
      when: function (ctx) {
        return Boolean(ctx.fight);
      },
      cost: function (ctx) {
        return actionCost(ctx, 'dodge');
      },
    })
  );
  register(
    tactic(
      'battle.withdraw',
      'Withdraw',
      'move away without drawing blows',
      'withdraw',
      'withdraw',
      {
        when: function (ctx) {
          return Boolean(ctx.fight);
        },
        cost: function (ctx) {
          return actionCost(ctx, 'withdraw');
        },
      }
    )
  );
  register(
    tactic(
      'battle.ready',
      function (ctx, thing, a) {
        return 'Ready ' + a.name.toLowerCase();
      },
      function (a) {
        return 'set aside: strikes the first foe to come into its ' + (a.range ? 'range' : 'reach');
      },
      'ready',
      function (a) {
        return 'ready ' + a.name.toLowerCase();
      },
      {
        options: function (ctx) {
          return ctx.fight && ctx.combat ? ctx.combat.attacks || [] : [];
        },
        cost: function (ctx, a) {
          return a.ap;
        },
        stops: empty,
        extra: function (a) {
          return { attack: a.id };
        },
      }
    )
  );
  // ── Things (L-774; planning/inventory.md §4.6) ────
  // What the player does with items. In the world: pick up what lies on a
  // square, take from an open chest or someone down and searched, search the
  // fallen, and put something in a chest, each at the price of handling an
  // object; from too far off it is chosen all the same, and the server offers
  // the walk there first. Their own (ctx.carrying, as loomGetMap sends it):
  // "Your things", in the menu of wherever they stand, opens a menu for each
  // ({ kind: 'item', item }): wear or wield it, put it away, stow it in a bag,
  // read it, drop it. Free, but for what is worn or wielded in a fight.

  var HEAVY = "That's more than you can carry.";
  var ARMOUR = 'Body armour can’t be changed in a fight.';

  function carriedOf(ctx) {
    return (ctx.carrying && ctx.carrying.items) || [];
  }

  function countOf(item) {
    return item.name + (item.qty > 1 ? ' × ' + item.qty : '');
  }

  // A thing in a sentence: "the Brass Key", "Arrow × 20".
  function theItem(item) {
    return item.qty > 1 ? countOf(item) : 'the ' + item.name.replace(/^(a|an|the)\s+/i, '');
  }

  function slotNamed(ctx, id) {
    return (
      ((ctx.carrying && ctx.carrying.slots) || []).filter(function (s) {
        return s.id === id;
      })[0] || null
    );
  }

  function carriedById(ctx, id) {
    return (
      carriedOf(ctx).filter(function (i) {
        return i.id === id;
      })[0] || null
    );
  }

  function insideOf(ctx, id) {
    return carriedOf(ctx).filter(function (i) {
      return i.where === id;
    });
  }

  // Body armour worn, in a fight: it waits (RI6).
  function armourWaits(ctx, item) {
    return Boolean(ctx.fight) && item.where === 'body';
  }

  // Whether something is more than they can lift: past twice their limit.
  function tooHeavy(ctx, item) {
    var c = ctx.carrying;
    if (!c || c.limit === null || c.limit === undefined) return false;
    return c.full || c.weight + (item.weight || 0) * item.qty > 2 * c.limit + 0.0005;
  }

  // Whether the thing clicked is beside the player.
  function atHand(thing) {
    return thing.kind === 'object' ? thing.beside : distance(thing.here, thing.cell) <= 1;
  }

  // Why something in the world can't be handled now, or true: its price, once
  // beside it; from further off the walk there comes first, and is priced.
  // `cost` is the `object` cost unless given.
  function handling(ctx, thing, cost) {
    if (!atHand(thing)) return true;
    var price = cost === undefined ? actionCost(ctx, 'object') : cost;
    return acted(ctx) ? ACTED : short(ctx, price) || true;
  }

  // What picking up `count` things costs: each its own, a stack as one, and
  // five at most (L-778; item-actions.js takingPrice).
  function takingCost(ctx, count) {
    var each = actionCost(ctx, 'take');
    return each === null ? null : each * Math.min(count, 5);
  }

  function handlingNote(ctx, thing, cost) {
    return noted(
      ctx,
      cost === undefined ? actionCost(ctx, 'object') : cost,
      [atHand(thing) ? '' : 'walk there first', apOff(ctx) ? 'your action' : '']
        .filter(Boolean)
        .join(' · ')
    );
  }

  function itemBuilt(action, said) {
    return { verb: 'item', action: action, said: said };
  }

  // What can be taken here: lying on the square, in the open chest, on the
  // fallen; each with where from, as the server is told it.
  function takeable(thing) {
    var from = function (where, items) {
      return (items || []).map(function (item) {
        return { item: item, from: where };
      });
    };
    return from('map', thing.lying)
      .concat(thing.object ? from('object:' + thing.object.id, thing.object.items) : [])
      .concat(thing.person ? from('person:' + thing.person.id, thing.person.items) : []);
  }

  function onGround(t) {
    return t.from === 'map';
  }

  register({
    id: 'battle.searchFallen',
    label: function (ctx, thing) {
      return 'Search ' + thing.person.name;
    },
    category: 'items',
    appliesTo: ['battle:person'],
    available: function (ctx, thing) {
      // Searched already: what they carry is in the menu.
      if (!thing.person.down || thing.person.items) return false;
      return handling(ctx, thing);
    },
    note: handlingNote,
    build: function (ctx, thing) {
      return itemBuilt(
        { act: 'search', from: 'person:' + thing.person.id },
        'search ' + thing.person.name
      );
    },
  });

  // Several things there: all of them in one go (L-778).
  register({
    id: 'battle.takeAll',
    label: function (ctx, thing) {
      return takeable(thing).every(onGround) ? 'Pick up everything' : 'Take everything';
    },
    category: 'items',
    appliesTo: ['battle:square', 'battle:self', 'battle:object', 'battle:person'],
    available: function (ctx, thing) {
      var all = takeable(thing);
      if (all.length < 2) return false;
      var none = all.every(function (t) {
        return tooHeavy(ctx, t.item);
      });
      return none ? HEAVY : handling(ctx, thing, takingCost(ctx, all.length));
    },
    note: function (ctx, thing) {
      var all = takeable(thing);
      var together = all.reduce(function (sum, t) {
        return sum + (t.item.weight || 0) * t.item.qty;
      }, 0);
      return [
        handlingNote(ctx, thing, takingCost(ctx, all.length)),
        tooHeavy(ctx, { weight: together, qty: 1 }) ? 'as much as you can carry' : '',
      ]
        .filter(Boolean)
        .join(' · ');
    },
    build: function (ctx, thing) {
      var all = takeable(thing);
      var from = all.every(function (t) {
        return t.from === all[0].from;
      });
      var holder = thing.object || thing.person;
      return itemBuilt(
        {
          act: 'take-all',
          things: all.map(function (t) {
            return { item: t.item.id, from: t.from };
          }),
        },
        from && !onGround(all[0]) ? 'take everything from ' + holder.name : 'pick up everything'
      );
    },
  });

  register({
    id: 'battle.take',
    label: function (ctx, thing, t) {
      return (t.from === 'map' ? 'Pick up ' : 'Take ') + theItem(t.item);
    },
    category: 'items',
    appliesTo: ['battle:square', 'battle:self', 'battle:object', 'battle:person'],
    options: function (ctx, thing) {
      return takeable(thing);
    },
    available: function (ctx, thing, t) {
      return tooHeavy(ctx, t.item) ? HEAVY : handling(ctx, thing, takingCost(ctx, 1));
    },
    note: function (ctx, thing) {
      return handlingNote(ctx, thing, takingCost(ctx, 1));
    },
    build: function (ctx, thing, t) {
      return itemBuilt(
        { act: 'take', item: t.item.id, from: t.from },
        t.from === 'map'
          ? 'pick up ' + theItem(t.item)
          : 'take ' + theItem(t.item) + ' from ' + (thing.object || thing.person).name
      );
    },
  });

  // Into an open chest: a menu of what the player has.
  register({
    id: 'battle.put',
    label: 'Put something in',
    category: 'items',
    appliesTo: ['battle:object'],
    available: function (ctx, thing) {
      return thing.object.state === 'open' && carriedOf(ctx).length > 0;
    },
    note: handlingNote,
    group: function (ctx, thing) {
      return [].concat.apply(
        [],
        carriedOf(ctx).map(function (item) {
          return entries(ctx, Object.assign({}, thing, { kind: 'stash', item: item }));
        })
      );
    },
  });
  register({
    id: 'battle.stash',
    label: function (ctx, thing) {
      return countOf(thing.item);
    },
    category: 'items',
    appliesTo: ['battle:stash'],
    available: function (ctx, thing) {
      if (armourWaits(ctx, thing.item)) return ARMOUR;
      if (insideOf(ctx, thing.item.id).length) return 'Empty it first.';
      return !thing.beside || handling(ctx, { kind: 'object', beside: true });
    },
    note: function (ctx, thing) {
      return handlingNote(ctx, { kind: 'object', beside: thing.beside });
    },
    build: function (ctx, thing) {
      return itemBuilt(
        { act: 'put', item: thing.item.id, to: 'object:' + thing.object.id },
        'put ' + theItem(thing.item) + ' in ' + thing.object.name
      );
    },
  });

  // Your things, where you stand: worn and wielded first, then the pack, then
  // what is in each bag.
  function yoursInOrder(ctx) {
    var slots = ((ctx.carrying && ctx.carrying.slots) || []).map(function (s) {
      return s.id;
    });
    var rank = function (item) {
      var at = slots.indexOf(item.where);
      return at !== -1 ? at : item.where === 'pack' ? slots.length : slots.length + 1;
    };
    return carriedOf(ctx)
      .map(function (item, i) {
        return { item: item, i: i };
      })
      .sort(function (a, b) {
        return rank(a.item) - rank(b.item) || a.i - b.i;
      })
      .map(function (x) {
        return x.item;
      });
  }

  function whereWords(ctx, item) {
    var slot = slotNamed(ctx, item.where);
    if (slot) return slot.name;
    var bag = carriedById(ctx, item.where);
    return bag ? 'in ' + theItem(bag) : 'in your pack';
  }

  register({
    id: 'things',
    label: 'Your things',
    category: 'items',
    appliesTo: ['battle:self', 'town:place', 'world:place', 'world:you'],
    available: function (ctx, thing) {
      var here =
        thing.kind !== 'place' ||
        (ctx.level === 'world' ? thing.place.id === thing.here : Boolean(thing.here));
      return here && carriedOf(ctx).length > 0;
    },
    note: function (ctx) {
      var c = ctx.carrying;
      var weight = c.weight + (c.limit ? ' of ' + c.limit : '') + ' ' + c.unit;
      return (
        (c.items.length === 1 ? '1 thing' : c.items.length + ' things') +
        (c.weight || c.limit ? ' · ' + weight : '') +
        (c.over ? ', more than you carry easily' : '')
      );
    },
    group: function (ctx) {
      return yoursInOrder(ctx).map(function (item) {
        return {
          label: countOf(item),
          note: whereWords(ctx, item),
          group: entries(ctx, { kind: 'item', item: item }),
        };
      });
    },
  });

  var OWN = ['battle:item', 'town:item', 'world:item'];

  // Wearing or wielding something, or putting it away: free, or in a fight its
  // price, body armour not at all.
  function changing(ctx, item, slotId) {
    if (!ctx.fight) return true;
    if (slotId === 'body' || item.where === 'body') return ARMOUR;
    return acted(ctx) ? ACTED : short(ctx, actionCost(ctx, 'equip')) || true;
  }
  function changingNote(ctx, rest) {
    return ctx.fight
      ? noted(
          ctx,
          actionCost(ctx, 'equip'),
          [apOff(ctx) ? 'your action' : '', rest].filter(Boolean).join(' · ')
        )
      : ['Free', rest].filter(Boolean).join(' · ');
  }

  // The slots something goes in: its own, or for one hand either.
  function slotsFor(ctx, item) {
    var own = slotNamed(ctx, item.slot);
    if (!own) return [];
    return ctx.carrying.slots.filter(function (s) {
      var fits = s.id === own.id || (s.hand && own.hand && (item.hands || 1) === 1);
      return fits && s.id !== item.where;
    });
  }

  register({
    id: 'item.equip',
    label: function (ctx, thing, slot) {
      if (!slot.hand) return 'Wear';
      return (thing.item.hands || 1) > 1 ? 'Wield' : 'Wield, ' + slot.name.toLowerCase();
    },
    category: 'items',
    appliesTo: OWN,
    options: function (ctx, thing) {
      // One for both hands, in them already, has nowhere else to go.
      if ((thing.item.hands || 1) > 1 && (slotNamed(ctx, thing.item.where) || {}).hand) return [];
      return slotsFor(ctx, thing.item);
    },
    available: function (ctx, thing, slot) {
      return changing(ctx, thing.item, slot.id);
    },
    note: function (ctx, thing, slot) {
      var there = insideOf(ctx, slot.id);
      return changingNote(
        ctx,
        there.length >= slot.count ? 'in place of ' + theItem(there[0]) : ''
      );
    },
    build: function (ctx, thing, slot) {
      return itemBuilt(
        { act: 'equip', item: thing.item.id, slot: slot.id },
        (slot.hand ? 'wield ' : 'put on ') + theItem(thing.item)
      );
    },
  });

  register({
    id: 'item.unequip',
    label: function (ctx, thing) {
      return slotNamed(ctx, thing.item.where).hand ? 'Put away' : 'Take off';
    },
    category: 'items',
    appliesTo: OWN,
    available: function (ctx, thing) {
      return slotNamed(ctx, thing.item.where) ? changing(ctx, thing.item) : false;
    },
    note: function (ctx) {
      return changingNote(ctx);
    },
    build: function (ctx, thing) {
      var hand = slotNamed(ctx, thing.item.where).hand;
      return itemBuilt(
        { act: 'unequip', item: thing.item.id },
        (hand ? 'put away ' : 'take off ') + theItem(thing.item)
      );
    },
  });

  // Using one of a consumable (L-777; RI4): what it does is on its card
  // (`numbers`); `use` has its cost on a battle map, and why it would do
  // nothing now.
  register({
    id: 'item.use',
    label: 'Use',
    category: 'items',
    appliesTo: OWN,
    available: function (ctx, thing) {
      var use = thing.item.use;
      if (!use) return false;
      if (use.no) return use.no;
      if (ctx.level !== 'battle') return true;
      return acted(ctx) ? ACTED : short(ctx, use.cost) || true;
    },
    note: function (ctx, thing) {
      var onMap = ctx.level === 'battle';
      return (
        noted(
          ctx,
          onMap ? thing.item.use.cost : undefined,
          onMap && apOff(ctx) ? 'your action' : ''
        ) || 'Free'
      );
    },
    build: function (ctx, thing) {
      return itemBuilt(
        { act: 'use', item: thing.item.id },
        'use ' + theItem({ name: thing.item.name })
      );
    },
  });

  // Reading a document (RI4): its text on a card, by the page alone.
  register({
    id: 'item.read',
    label: 'Read',
    category: 'items',
    appliesTo: OWN,
    local: true,
    available: function (ctx, thing) {
      return Boolean(thing.item.text);
    },
    note: function () {
      return 'Free';
    },
    build: function (ctx, thing) {
      return { verb: 'read', item: thing.item };
    },
  });

  register({
    id: 'item.takeOut',
    label: 'Take out',
    category: 'items',
    appliesTo: OWN,
    available: function (ctx, thing) {
      return Boolean(carriedById(ctx, thing.item.where));
    },
    note: function () {
      return 'Free';
    },
    build: function (ctx, thing) {
      return itemBuilt(
        { act: 'stow', item: thing.item.id, to: 'pack' },
        'take out ' + theItem(thing.item)
      );
    },
  });

  // Into each bag they carry (IV6: one deep, so never one bag in another).
  register({
    id: 'item.stow',
    label: function (ctx, thing, bag) {
      return 'Put in ' + theItem(bag);
    },
    category: 'items',
    appliesTo: OWN,
    options: function (ctx, thing) {
      if (thing.item.capacity) return [];
      return carriedOf(ctx).filter(function (i) {
        return i.capacity && i.id !== thing.item.where;
      });
    },
    available: function (ctx, thing, bag) {
      var full = insideOf(ctx, bag.id).reduce(
        function (sum, i) {
          return sum + (i.weight || 0) * i.qty;
        },
        (thing.item.weight || 0) * thing.item.qty
      );
      if (full > bag.capacity + 0.0005) return "It won't fit.";
      return slotNamed(ctx, thing.item.where) ? changing(ctx, thing.item) : true;
    },
    note: function (ctx, thing) {
      return slotNamed(ctx, thing.item.where) ? changingNote(ctx) : 'Free';
    },
    build: function (ctx, thing, bag) {
      return itemBuilt(
        { act: 'stow', item: thing.item.id, to: bag.id },
        'put ' + theItem(thing.item) + ' in ' + theItem(bag)
      );
    },
  });

  function dropRefusal(ctx, item) {
    if (armourWaits(ctx, item)) return ARMOUR;
    return insideOf(ctx, item.id).length ? 'Empty it first.' : null;
  }

  // On a battle map it lies on your square; anywhere else it is gone, so the
  // menu asks first.
  register({
    id: 'item.drop',
    label: 'Drop',
    category: 'items',
    appliesTo: ['battle:item'],
    available: function (ctx, thing) {
      return dropRefusal(ctx, thing.item) || true;
    },
    note: function () {
      return 'Free';
    },
    build: function (ctx, thing) {
      return itemBuilt({ act: 'drop', item: thing.item.id }, 'drop ' + theItem(thing.item));
    },
  });
  register({
    id: 'item.leave',
    label: 'Leave behind',
    category: 'items',
    appliesTo: ['town:item', 'world:item'],
    available: function (ctx, thing) {
      return dropRefusal(ctx, thing.item) || true;
    },
    note: function () {
      return 'You won’t find it again';
    },
    group: function (ctx, thing) {
      return entries(ctx, { kind: 'leaving', item: thing.item });
    },
  });
  register({
    id: 'item.leaveForGood',
    label: function (ctx, thing) {
      return 'Leave ' + theItem(thing.item) + ' for good';
    },
    category: 'items',
    appliesTo: ['town:leaving', 'world:leaving'],
    available: function () {
      return true;
    },
    build: function (ctx, thing) {
      return itemBuilt(
        { act: 'drop', item: thing.item.id, forGood: true },
        'leave ' + theItem(thing.item) + ' behind'
      );
    },
  });

  // Look (#672, L-742): the GM describes it, free. At a door, an object or
  // someone, named; at a square, "What's here?".
  register({
    id: 'battle.look',
    label: function (ctx, thing) {
      if (thing.kind === 'door') return 'Look at ' + (thing.door.name || 'the door');
      if (thing.kind === 'object') return 'Look at ' + (thing.object.name || 'it');
      if (thing.kind === 'person') return 'Look at ' + thing.person.name;
      return "What's here?";
    },
    category: 'inspect',
    appliesTo: ['battle:door', 'battle:object', 'battle:self', 'battle:person', 'battle:square'],
    available: function (ctx, thing) {
      return thing.cell && thing.seen === false ? "You haven't seen that spot." : true;
    },
    note: function () {
      return 'Free';
    },
    build: function (ctx, thing) {
      if (thing.kind === 'person') {
        return {
          verb: 'look',
          target: { person: thing.person.id },
          said: 'look at ' + thing.person.name,
        };
      }
      if (thing.kind === 'door') {
        return {
          verb: 'look',
          target: { door: thing.door.id },
          said: 'look at ' + (thing.door.name || 'the door'),
        };
      }
      if (thing.kind === 'object') {
        return {
          verb: 'look',
          target: { object: thing.object.id },
          said: 'look at ' + (thing.object.name || 'it'),
        };
      }
      var c = thing.cell;
      return {
        verb: 'look',
        target: { cell: { x: c.x, y: c.y } },
        said: "what's here at (" + c.x + ', ' + c.y + ')',
      };
    },
  });

  // ── Towns ─────────────────────────────────────────
  // Things: { kind: 'place', place, walking, atDoor, here, next, walk, exits,
  // away } and, on a town with ground, { kind: 'street', point, walk }.
  // `walk` is the way there previewed (town.js computePreview); `next`
  // whether a way leads there from here; `exits` its world routes out.

  /** Why a walk can't be made, or null. */
  function walkRefusal(walk) {
    if (!walk) return "There's no way there from here.";
    if (walk.blocked) return "You can't stand there.";
    if (walk.none) return "There's no way there from here.";
    return null;
  }

  function distanceWords(metres) {
    return metres >= 1000 ? (metres / 1000).toFixed(1) + ' km' : Math.round(metres) + ' m';
  }

  /** "320 m · this turn", "1.2 km · 3 turns", "2 turns, from next turn". */
  function walkLine(walk) {
    var when;
    if (walk.thisTurn) when = 'this turn';
    else if (walk.fromNextTurn) {
      when = walk.turns === 1 ? 'next turn' : walk.turns + ' turns, from next turn';
    } else when = walk.turns + ' turns';
    return distanceWords(walk.metres) + ' · ' + when;
  }

  // Walking there (L-664, #671): there this turn, or across the turns it
  // takes (Walk there's walk) from the next turn when this one has no
  // movement left.
  function walkBuilt(thing) {
    var walk = thing.walk;
    if (!walk || !walk.path) return null;
    var place = thing.kind === 'place' ? thing.place : null;
    var there = !walk.thisTurn;
    return {
      verb: 'walk',
      target: place ? { target: place.id } : { point: { x: thing.point.x, y: thing.point.y } },
      there: there,
      said: 'walk to ' + (place ? place.name : 'a spot in the street'),
      points: there || walk.thisTurn ? walk.path.points : walk.walked,
    };
  }

  // Enter (L-742): onto a place's map from where you stand, at its door on
  // a town with ground, or at it off its map. Offered only when the server
  // says it can be done now (the place's `enter`; C9).
  register({
    id: 'town.enter',
    label: function (ctx, thing) {
      return 'Enter ' + thing.place.name;
    },
    category: 'move',
    appliesTo: ['town:place'],
    primary: true,
    available: function (ctx, thing) {
      return Boolean(thing.place.enter);
    },
    build: function (ctx, thing) {
      return { verb: 'enter', place: thing.place.id, said: 'go into ' + thing.place.name };
    },
  });

  // Move: to a place a way leads to, or on a town with ground, walking there.
  register({
    id: 'town.move',
    label: 'Move',
    category: 'move',
    appliesTo: ['town:place', 'town:street'],
    primary: true,
    available: function (ctx, thing) {
      if (thing.kind === 'street') return walkRefusal(thing.walk) || true;
      var place = thing.place;
      if (place.enter) return false; // Enter instead
      if (!thing.walking && thing.here) return 'You are here.';
      if (place.retired) return "That place can't be reached anymore.";
      if (!place.open) return 'Not built yet. The way is closed.';
      if (thing.walking) return walkRefusal(thing.walk) || true;
      return thing.next ? true : "There's no open way there from here.";
    },
    note: function (ctx, thing) {
      return thing.kind === 'street' || thing.walking ? walkLine(thing.walk) : undefined;
    },
    build: function (ctx, thing) {
      if (thing.kind === 'street' || thing.walking) return walkBuilt(thing);
      return { verb: 'travel', to: thing.place.id, said: thing.place.name };
    },
  });

  // A trip's time, and what it costs to sail where passage is sold (L-786):
  // "about 5 hours by sea · passage 30 silver". Asked about before it is paid.
  function tripOf(travel) {
    if (!travel) return '';
    return travel.label + (travel.passage ? ' · passage ' + travel.passage : '');
  }

  // Setting out along the world routes from a way out (#669, L-383): one
  // entry a route, from anywhere in town, walking to the way out first.
  register({
    id: 'town.setOut',
    label: function (ctx, thing, exit) {
      return 'Set out for ' + exit.name + (exit.via ? ' by ' + exit.via : '');
    },
    category: 'move',
    appliesTo: ['town:place'],
    options: function (ctx, thing) {
      var place = thing.place;
      if (!place.entranceFor || place.retired || !place.open) return [];
      return thing.exits || [];
    },
    available: function (ctx, thing, exit) {
      return exit.open ? true : 'The way is closed.';
    },
    note: function (ctx, thing, exit) {
      var first = thing.away ? 'Walking to ' + thing.place.name + ' first' : null;
      return [first, tripOf(exit.travel)].filter(Boolean).join(' · ') || undefined;
    },
    build: function (ctx, thing, exit) {
      return { verb: 'travel', to: exit.id, said: exit.name };
    },
  });

  // Look (L-742): the GM describes the place, or a spot in the street, from
  // what you know of it, free; a place is selected too, its card under the map.
  register({
    id: 'town.look',
    label: function (ctx, thing) {
      return thing.kind === 'place' ? 'Look at ' + thing.place.name : 'Look';
    },
    category: 'inspect',
    appliesTo: ['town:place', 'town:street'],
    available: function () {
      return true;
    },
    note: function () {
      return 'Free';
    },
    build: function (ctx, thing) {
      if (thing.kind === 'street') {
        var p = thing.point;
        return {
          verb: 'look',
          target: { point: { x: p.x, y: p.y }, street: true },
          said: 'look at the street there',
        };
      }
      return {
        verb: 'look',
        target: { place: thing.place.id },
        view: { verb: 'view', place: thing.place.id },
        said: 'look at ' + thing.place.name,
      };
    },
  });

  // ── Region and world maps ─────────────────────────
  // Things: { kind: 'place', place, here, via, trip, cross, offRoad },
  // { kind: 'route', link }, { kind: 'ground', cross } (open country, where
  // the world has wilds) and { kind: 'you', journey }. `via` is the route from
  // here, if it is a neighbour; `trip` how long the trip takes; `cross` the way
  // across country previewed (wild-view.js), `offRoad` that you are in the
  // wilds, where across country is the only way.

  /** Why a place can't be travelled to now, or null. */
  function travelRefusal(ctx, thing) {
    var place = thing.place;
    if (place.id === thing.here) return 'You are here.';
    if (!place.open) return 'Not built yet. The way is closed.';
    if (!thing.via) {
      if (place.journey) return null;
      return place.journey === false
        ? 'No way you know leads there.'
        : 'Not directly reachable from here.';
    }
    return ctx.busy ? 'A turn is under way.' : null;
  }

  // A journey's time and the towns passed (L-384): "about 3 days, through
  // Hatham and Bridgeford".
  function journeyWords(journey) {
    var names = journey.through || [];
    var through =
      names.length < 2
        ? names.join('')
        : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
    return (
      journey.label +
      (through ? ', through ' + through : '') +
      (journey.passage ? ' · passage ' + journey.passage : '')
    );
  }

  // A place you've been that isn't a neighbour (L-384, JA6): a journey there.
  function journeying(thing) {
    return thing.place.journey !== undefined && !thing.via;
  }

  function round3(n) {
    return Math.round(n * 1000) / 1000;
  }

  // Enter (L-742): onto the map of the place you stand at, from the world
  // or a region map. Offered only when the server says it can be done now
  // (the place's `enter`; C9).
  register({
    id: 'world.enter',
    label: function (ctx, thing) {
      return 'Enter ' + thing.place.name;
    },
    category: 'move',
    appliesTo: ['world:place'],
    primary: true,
    available: function (ctx, thing) {
      return Boolean(thing.place.enter);
    },
    build: function (ctx, thing) {
      return { verb: 'enter', place: thing.place.id, said: 'go into ' + thing.place.name };
    },
  });

  register({
    id: 'world.journey',
    label: function (ctx, thing) {
      var j = thing.place.journey;
      return 'Journey to ' + thing.place.name + (j ? ' · ' + journeyWords(j) : '');
    },
    category: 'move',
    appliesTo: ['world:place'],
    primary: true,
    available: function (ctx, thing) {
      if (!journeying(thing) || thing.offRoad) return false;
      if (!thing.place.open) return 'Not built yet. The way is closed.';
      return thing.place.journey === false ? 'No way you know leads there.' : true;
    },
    build: function (ctx, thing) {
      return { verb: 'travel', to: thing.place.id, said: thing.place.name };
    },
  });

  // Travel to a neighbour (L-376): one entry, arriving by the way in facing
  // here (L-381, L-383).
  register({
    id: 'world.travel',
    label: function (ctx, thing) {
      var trip = travelRefusal(ctx, thing) ? null : thing.trip;
      return trip ? 'Travel to ' + thing.place.name + ' · ' + trip : 'Move';
    },
    category: 'move',
    appliesTo: ['world:place'],
    primary: true,
    available: function (ctx, thing) {
      if (journeying(thing) || thing.offRoad) return false;
      return travelRefusal(ctx, thing) || true;
    },
    build: function (ctx, thing) {
      return { verb: 'travel', to: thing.place.id, said: thing.place.name };
    },
  });

  // Across country (L-367, TR5): to a place, beside its route, or to open
  // ground; its time and how wild the way is in the label.
  register({
    id: 'world.across',
    label: function (ctx, thing) {
      var s = thing.cross && thing.cross.summary;
      return 'Travel across country' + (s ? ' · ' + s.time + ', ' + s.rating : '');
    },
    category: 'move',
    appliesTo: ['world:place', 'world:ground'],
    primary: true,
    available: function (ctx, thing) {
      if (thing.kind === 'place' && !thing.cross) return false;
      if (!thing.cross) return 'There is nowhere to set out from here.';
      if (!thing.cross.plan) return 'There is no way across country there that you can take.';
      return true;
    },
    build: function (ctx, thing) {
      var c = thing.cross;
      if (c.placeId) {
        return { verb: 'across', to: c.placeId, said: 'set out across country for ' + c.name };
      }
      return {
        verb: 'across',
        to: { point: { x: round3(c.x), y: round3(c.y) } },
        said: 'set out across country',
      };
    },
  });

  // Look (L-742): the GM describes a place, a route or open country from
  // what you know of it, free; a place is brought into view too, a route lit.
  register({
    id: 'world.look',
    label: function (ctx, thing) {
      return thing.kind === 'place' ? 'Look at ' + thing.place.name : 'Look';
    },
    category: 'inspect',
    appliesTo: ['world:place', 'world:route', 'world:ground'],
    available: function (ctx, thing) {
      return thing.kind !== 'ground' || Boolean(thing.point);
    },
    note: function () {
      return 'Free';
    },
    build: function (ctx, thing) {
      if (thing.kind === 'ground') {
        return {
          verb: 'look',
          target: { point: { x: round3(thing.point.x), y: round3(thing.point.y) } },
          said: 'look at the country there',
        };
      }
      if (thing.kind === 'route') {
        var link = thing.link;
        return {
          verb: 'look',
          target: { route: { from: link.from, to: link.to } },
          view: { verb: 'view', route: link },
          said: 'look at the way',
        };
      }
      return {
        verb: 'look',
        target: { place: thing.place.id },
        view: { verb: 'view', place: thing.place.id },
        said: 'look at ' + thing.place.name,
      };
    },
  });

  // On a journey across country (L-733): your token's Continue and Stop.
  register({
    id: 'world.journeyOn',
    label: 'Continue',
    category: 'move',
    appliesTo: ['world:you'],
    available: function (ctx, thing) {
      return Boolean(thing.journey);
    },
    build: function () {
      return { verb: 'journeyOn' };
    },
  });
  register({
    id: 'world.journeyStop',
    label: 'Stop',
    category: 'move',
    appliesTo: ['world:you'],
    available: function (ctx, thing) {
      return Boolean(thing.journey);
    },
    build: function () {
      return { verb: 'journeyStop' };
    },
  });

  // ── Custom actions (L-743; planning/click-actions.md §4.4, CK4) ──
  // What an author gave a character, a place or a feature to do: "Pull the
  // lever", "Bribe the guard". They arrive on the thing's row as `actions:
  // [{ id, label, category, cost?, price? }]` (never the rule, which is the
  // GM's), `price` what it costs in the world's coins, { coins, no? } (L-762):
  // shown beside its AP, and greyed out with `no`, why they can't pay it;
  // each is offered once, in the menu of whatever carries it, and sends
  // { verb: 'custom', target, actionId }. A place's are sent only while the
  // player is at it, so they are offered as they come; a character's and a
  // feature's are greyed out, with the reason, out of reach (the server
  // checks it again).

  // Squares: how near talk and a character's custom actions need you (§4.3;
  // L-757; the server's is in functions/loom-turn/adjudicate.js).
  var TALK_RANGE = 6;

  /**
   * Whether someone is too far off to talk to: a double-click on them walks
   * into range (L-757). Never a foe, someone down, or in a fight, where
   * words carry and a double-click is a move toward them.
   */
  function outOfTalk(ctx, thing) {
    if (thing.kind !== 'person' || ctx.fight) return false;
    var p = thing.person;
    if (p.down || p.side === 'hostile') return false;
    return distance(thing.here, thing.cell) > TALK_RANGE;
  }

  /** The custom actions on a row, or none. */
  function customOf(row) {
    return (row && row.actions) || [];
  }

  /**
   * Registers custom actions for one kind of thing. `rowOf(thing)` is the row
   * carrying them, `targetOf(thing)` what the server is told ('feature:id' or
   * an id), `reach(ctx, thing)` the reason it is out of reach or null, and
   * `onMap` whether it is paid for in AP (a battle map).
   */
  function custom(id, appliesTo, rowOf, targetOf, reach, onMap) {
    register({
      id: id,
      label: function (ctx, thing, a) {
        return a.label;
      },
      category: function (ctx, thing, a) {
        return a.category || 'interact';
      },
      appliesTo: [appliesTo],
      options: function (ctx, thing) {
        return customOf(rowOf(thing));
      },
      reach: function (ctx, thing) {
        return Boolean(reach(ctx, thing));
      },
      available: function (ctx, thing, a) {
        var why = reach(ctx, thing);
        if (why) return why;
        if (a.price && a.price.no) return a.price.no;
        if (!onMap) return true;
        if (acted(ctx)) return ACTED;
        return short(ctx, a.cost) || true;
      },
      note: function (ctx, thing, a) {
        var coins = a.price ? a.price.coins : '';
        if (!onMap) return coins || undefined;
        var rest = [apOff(ctx) ? 'your action' : '', coins].filter(Boolean).join(' · ');
        return noted(ctx, a.cost, rest);
      },
      build: function (ctx, thing, a) {
        return {
          verb: 'custom',
          target: targetOf(thing),
          actionId: a.id,
          said: a.label.charAt(0).toLowerCase() + a.label.slice(1),
        };
      },
    });
  }

  custom(
    'battle.custom.person',
    'battle:person',
    function (thing) {
      return thing.person;
    },
    function (thing) {
      return thing.person.id;
    },
    function (ctx, thing) {
      return distance(thing.here, thing.cell) > TALK_RANGE
        ? 'Get closer: within ' + TALK_RANGE + ' squares.'
        : null;
    },
    true
  );
  custom(
    'battle.custom.feature',
    'battle:square',
    function (thing) {
      return thing.feature;
    },
    function (thing) {
      return 'feature:' + thing.feature.id;
    },
    function (ctx, thing) {
      return besideFeature(thing) ? null : 'Walk beside it first.';
    },
    true
  );
  custom(
    'town.custom.place',
    'town:place',
    function (thing) {
      return thing.place;
    },
    function (thing) {
      return thing.place.id;
    },
    function () {
      return null;
    },
    false
  );
  custom(
    'world.custom.place',
    'world:place',
    function (thing) {
      return thing.place;
    },
    function (thing) {
      return thing.place.id;
    },
    function () {
      return null;
    },
    false
  );

  // ── Menus ─────────────────────────────────────────

  function valueOf(field, ctx, thing, target) {
    return typeof field === 'function' ? field(ctx, thing, target) : field;
  }

  /**
   * The entries a thing's menu offers, in the registry's order: { id, label,
   * note, disabled, category, primary, outOfReach, build(), onSelect }, or for
   * one that opens a menu of its own, `group`, its entries. With a turn under
   * way, what isn't local is greyed out (the turn's own reason).
   */
  function entries(ctx, thing) {
    var key = ctx.level + ':' + thing.kind;
    var out = [];
    registry.forEach(function (action) {
      if (action.appliesTo.indexOf(key) === -1) return;
      var targets = action.options ? action.options(ctx, thing) || [] : [undefined];
      targets.forEach(function (target) {
        var ok = action.available(ctx, thing, target);
        if (ok === false || ok == null) return;
        var why = typeof ok === 'string' ? ok : null;
        if (action.group && !why) {
          var inside = action.group(ctx, thing, target);
          if (!inside.length) return;
          out.push({
            id: action.id,
            label: valueOf(action.label, ctx, thing, target),
            note: action.note ? action.note(ctx, thing, target) : undefined,
            category: action.category,
            group: inside,
          });
          return;
        }
        if (!why && ctx.busy && !action.local) why = 'A turn is under way.';
        var build = function () {
          return action.build(ctx, thing, target);
        };
        out.push({
          id: action.id,
          label: valueOf(action.label, ctx, thing, target),
          note: why || (action.note ? action.note(ctx, thing, target) : undefined),
          disabled: Boolean(why),
          category: valueOf(action.category, ctx, thing, target),
          primary: Boolean(action.primary),
          outOfReach: Boolean(why && action.reach && action.reach(ctx, thing)),
          build: build,
          onSelect: function () {
            perform(ctx, build());
          },
        });
      });
    });
    return out;
  }

  /**
   * A double-click's action (CK1): the menu's first that may be one (a move,
   * a door, an object's, never an attack). { entry } when it can be done now;
   * { entry, approach: true } when it is only out of reach, so the level walks
   * to the nearest spot it can be done from; null otherwise (the menu opens,
   * saying why). On someone too far off to talk to, the walk is into range
   * (L-757), `entry` still their Go to for when there is no such walk.
   */
  function primary(ctx, thing) {
    if (ctx.busy) return null;
    var first = entries(ctx, thing).filter(function (e) {
      return e.primary;
    })[0];
    if (!first) return null;
    if (outOfTalk(ctx, thing)) return { entry: first, approach: true };
    if (!first.disabled) return { entry: first };
    return first.outOfReach ? { entry: first, approach: true } : null;
  }

  /**
   * A long menu grouped by category (§4.1): past LONG items, each category of
   * one shows its item and each of several becomes { label, note, group:
   * [items] }, in the order each first appears. A short menu is as it is.
   */
  function group(items) {
    if (items.length <= LONG) return items;
    var order = [];
    var by = {};
    items.forEach(function (item) {
      var cat = item.category || 'other';
      if (!by[cat]) {
        by[cat] = [];
        order.push(cat);
      }
      by[cat].push(item);
    });
    if (order.length < 2) return items;
    return order.map(function (cat) {
      var items = by[cat];
      if (items.length === 1) return items[0];
      var open = items.filter(function (i) {
        return !i.disabled;
      }).length;
      return {
        label: CATEGORIES[cat] || capitalise(cat),
        note: open + ' of ' + items.length + ' possible now',
        category: cat,
        group: items,
      };
    });
  }

  // Hands a structured action to the play view (or, for a view action, back
  // to the level), once the level has noted what it needs (a move's walk).
  function perform(ctx, built) {
    if (!built) return;
    if (ctx.before) ctx.before(built);
    var play = window.Loom.play;
    switch (built.verb) {
      case 'view':
        if (ctx.show) ctx.show(built);
        return;
      case 'move':
        play.moveToCell(built.cell, built.said);
        return;
      case 'door':
        play.doorAction(built.door, built.open, built.said);
        return;
      case 'object':
        play.objectAction(built.object, built.action, built.said);
        return;
      case 'item':
        play.itemAction(built.action, built.said);
        return;
      case 'read':
        window.Loom.reader.open(built.item);
        return;
      case 'trade':
        window.Loom.trade.open(built.with);
        return;
      case 'rest':
        play.rest(built.rest);
        return;
      case 'service':
        window.Loom.trade.pay(built.with, built.service, built.name);
        return;
      case 'custom':
        play.customAction(built.target, built.actionId, built.said);
        return;
      case 'look':
        // A place or a route looked at is brought into view as well (L-742).
        if (built.view && ctx.show) ctx.show(built.view);
        play.lookAt(built.target, built.said);
        return;
      case 'enter':
        play.enter(built.place, built.said);
        return;
      case 'talk':
        play.suggest({ text: built.said, verb: 'talk', target: built.target });
        return;
      case 'attack':
        play.attack(built.target, built.attack, built.said);
        return;
      case 'tactic':
        play.tactic(built.tactic, built.extra, built.said);
        return;
      case 'travel':
        play.travelTo(built.to, built.said);
        return;
      case 'walk':
        if (built.there) play.walkThere(built.target, built.said);
        else play.walkTo(built.target, built.said);
        return;
      case 'across':
        play.travelAcross(built.to, built.said);
        return;
      case 'journeyOn':
        play.journeyOn();
        return;
      case 'journeyStop':
        play.journeyStop();
        return;
    }
  }

  var api = {
    LONG: LONG,
    TALK_RANGE: TALK_RANGE,
    CATEGORIES: CATEGORIES,
    register: register,
    get: get,
    list: list,
    entries: entries,
    primary: primary,
    group: group,
    perform: perform,
    moveRefusal: moveRefusal,
    costLine: costLine,
    walkRefusal: walkRefusal,
    walkLine: walkLine,
    travelRefusal: travelRefusal,
    journeyWords: journeyWords,
    tripOf: tripOf,
  };

  if (typeof window !== 'undefined') {
    window.Loom = window.Loom || {};
    window.Loom.actions = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
