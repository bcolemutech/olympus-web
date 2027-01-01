(function () {
  'use strict';

  var Loom = window.Loom;
  var state = Loom.state;

  // What the panel shows lives in the store's journal; journal.js draws it
  // (L-726 / #597).
  var journal = Loom.journal;

  function setLoading(isLoading) {
    Loom.store.setUi({ busy: Boolean(isLoading) }); // the turn bars and the box
  }

  /**
   * The turn (L-614 / #444): its number, the movement left, and whether the
   * action is used, from loomGetMap's `turn`, for the turn bars.
   */
  // The turn, and the time for the map's clock (L-376): "Day 1, evening",
  // made on the server. Without a new time, the one shown stays.
  function showTurn(turn, time) {
    var before = Loom.store.get().turn;
    var label = time && time.label ? time.label : before && before.time;
    Loom.store.set({ turn: turn ? Object.assign({}, turn, { time: label || null }) : null });
  }

  // An answer's time, shown at once, before the map reloads.
  function showTime(time) {
    var turn = Loom.store.get().turn;
    if (turn && time && time.label) showTurn(turn, time);
  }

  /**
   * Plays a turn via the loomPlayTurn callable: typed text, or a structured
   * move from the world map. The client only ever receives { narration,
   * stateSummary, suggestedActions } — no raw state authority, per the
   * design doc's turn pipeline contract. The map reloads after every turn.
   *
   * A step on a battle map (L-613 / #443) answers with `step` and no
   * narration: only its plain lines ("You're out of movement…") join the
   * story, and the suggestions stay. `options.keep` keeps the suggestions
   * when none come back (ending the turn).
   *
   * Resolves once the map has reloaded, with what came of it for a panel that
   * asked (L-775): { line, refused, confirm (a card asks first), plain (the
   * rules' own words, not narrated) }, or null with a turn under way already.
   */
  function playTurn(turn, label, options) {
    if (state.turnInProgress) return Promise.resolve(null);
    options = options || {};
    var kept = journal.suggestions();

    state.turnInProgress = true;
    // Playing on: the turns still being shown are over.
    if (Loom.battle.skipPlayback) Loom.battle.skipPlayback();
    Loom.engine.follow(); // the camera follows the player's move again (K3)
    setLoading(true);
    journal.setError(null);
    journal.finishReveal();
    journal.setSuggestions([]);
    journal.setConfirm(null); // a confirm card is for the turn before (#673)
    Loom.engine.closeMenu(); // a click menu's choices are for before the turn
    Loom.map.render(); // the cards' buttons disable while a turn runs

    var loomPlayTurn = state.functions.httpsCallable('loomPlayTurn');
    var request = Object.assign({ worldId: state.worldId, saveId: state.saveId }, turn);
    return loomPlayTurn(request)
      .then(function (result) {
        var turns = result.data.turns || [];
        // Fallen, the map stays where it happened (L-778): the blows play out
        // there, then the player answers the card, before the story goes on
        // to where they woke. The turn isn't over till then.
        var fallen = result.data.fallen;
        if (!fallen) return result;
        setLoading(false);
        // Struck down on arriving somewhere, the map is still the last one:
        // the card alone tells it.
        var drawn = Loom.battle.current();
        var there = Boolean(drawn) && drawn.id === fallen.mapId;
        var step = result.data.step;
        if (there && step && step.cell) Loom.battle.placeYou(step.cell, step.point);
        return Promise.resolve(
          there && turns.length
            ? Loom.battle.playOut(turns, Boolean(Loom.store.get().ui.faster))
            : null
        )
          .then(function () {
            return Loom.fall.show(fallen, turns);
          })
          .then(function () {
            return result;
          });
      })
      .then(function (result) {
        state.turnInProgress = false;
        setLoading(false);
        var data = result.data;
        showTime(data.time);
        // The AP kept for reactions over the others' turns (L-837), shown
        // as held till the next turn.
        Loom.store.set({ held: data.held || null });
        // A level offered at a long rest, or the next after one taken (L-845);
        // any other turn takes the offer away.
        Loom.store.set({ levelUp: data.levelUp || null });
        // A second action turned down (L-614) keeps the suggestions, too.
        var keep = (options.keep || data.refused) && !(data.suggestedActions || []).length;
        // A walk that ends by going in or setting out (L-664), by walking
        // into a hazard (L-815), off a drop (L-923), or into sight of a foe
        // (L-821), is narrated, its roll a card.
        var told =
          data.step && (data.step.entered || data.step.left || data.step.hazard || data.step.fall);
        // Everyone else's turns (L-828; combat UI3): played out on the map,
        // their attack cards rolling themselves; Faster skips the show.
        var faster = Boolean(Loom.store.get().ui.faster);
        var turns = data.turns || [];
        var cards = turns
          .filter(function (t) {
            return t.attack && t.attack.card;
          })
          .map(function (t) {
            return {
              name: t.name + ' · ' + t.attack.card.name,
              roll: t.attack.card,
              damage: t.attack.hit ? t.attack.damage : 0,
            };
          });
        if (data.confirm) {
          // What it would do, to confirm first (#673): nothing done yet.
          journal.setConfirm(data.confirm);
          journal.setSuggestions(kept);
        } else if (data.step && !told && !data.step.fight) {
          if (data.step.lines.length) journal.add(label, data.step.lines.join(' '));
          journal.setSuggestions(kept);
        } else {
          // The roll as a card (L4); the foes' after it.
          journal.add(label, data.narration, data.roll, {
            cards: cards,
            faster: faster,
            // Experience earned and ranks risen by use (L-845): journal lines.
            awards: data.awards,
            // What everyone else's blows did to the player (L-778).
            turns: turns,
            rises: data.rises,
            itemLines: data.itemLines,
            // Who speaks which lines, and whom you talk to (L-731).
            speakers: data.speakers,
            talking: data.talking,
          });
          journal.setSuggestions(keep ? kept : data.suggestedActions);
        }
        journal.setSummary(data.stateSummary);
        var before = Loom.store.get().map;
        return Loom.map.load().then(function () {
          journal.arrived(before, Loom.store.get().map); // the banner (A5)
          // Everyone else's turns, once the map has them all on it. (Fallen,
          // they have been played already.) Down with the fight going on, as
          // someone fights beside them: told too.
          if (turns.length && !data.fallen && Loom.battle.playOut) {
            Loom.battle.playOut(turns, faster).then(function () {
              if (Loom.fall.felledIn(turns)) Loom.fall.show(null, turns);
            });
          }
          return {
            line: data.step ? data.step.lines.join(' ') : data.narration,
            refused: Boolean(data.refused),
            confirm: Boolean(data.confirm),
            plain: Boolean(data.step || data.ruled),
            // A deal that wants a new yes (L-783): { total, offer? }; or what
            // haggling came to (L-784): { haggle: { off }, says }.
            trade: data.trade || null,
          };
        });
      })
      .catch(function (err) {
        state.turnInProgress = false;
        setLoading(false);
        Loom.map.render();
        journal.setSuggestions(kept);
        var line = 'The Loom faltered: ' + (err.message || 'Unknown error');
        journal.setError(line);
        return { line: line, refused: true, confirm: false, plain: true };
      });
  }

  /**
   * One of the GM's suggestions (#673), `{ text, verb?, target? }` or plain
   * text: the server answers with what it would do, to confirm first.
   */
  function suggest(suggestion) {
    var text = typeof suggestion === 'string' ? suggestion : suggestion.text;
    var action = { verb: 'suggested', text: text };
    if (suggestion.verb) {
      action.act = { verb: suggestion.verb };
      if (suggestion.target) action.act.target = suggestion.target;
    }
    playTurn({ action: action }, text, { keep: true });
  }

  /** Do it (#673): the action on the confirm card, walked to and done. */
  function confirm(label) {
    playTurn({ action: { verb: 'confirm' } }, label);
  }

  function submitTurn(actionText) {
    var trimmed = (actionText || '').trim();
    if (!trimmed) return;
    playTurn({ actionText: trimmed }, trimmed);
  }

  /** Travels to a place chosen on the world map (L-332 / #394). */
  function travelTo(locationId, name) {
    playTurn({ action: { verb: 'move', target: locationId } }, 'travel to ' + name);
  }

  /**
   * Sets out across country (L-367; off-road travel TR1): `to` a place id or
   * `{ point: { x, y } }` on the region map. The journey goes in day legs; the
   * first is walked at once.
   */
  function travelAcross(to, label) {
    playTurn({ action: { verb: 'travel', to: to, offRoad: true } }, label);
  }

  /** Walks the journey's next day leg (L-367), from the camp. */
  function journeyOn() {
    playTurn({ action: { verb: 'travel', go: 'on' } }, 'go on');
  }

  /** Puts off the journey, where the player stands (L-367): in the wilds, at the camp. */
  function journeyStop() {
    playTurn({ action: { verb: 'travel', go: 'stop' } }, 'stop the journey', { keep: true });
  }

  /**
   * Steps to a cell on a battle map, from the grid view (L-354 / #403): as far
   * as this turn's movement goes, keeping the rest as the plan (L-613).
   */
  function moveToCell(cell, label) {
    playTurn({ action: { verb: 'move', cell: { x: cell.x, y: cell.y } } }, label);
  }

  /**
   * Walks in a town with ground (L-664), to `target`: { point: { x, y } } or
   * { target: <place id> }, as far as this turn's movement goes.
   */
  function walkTo(target, label) {
    playTurn({ action: Object.assign({ verb: 'move' }, target) }, label);
  }

  /** "Walk there" (L-664): walks on, turn after turn, until it arrives. */
  function walkThere(target, label) {
    playTurn({ action: Object.assign({ verb: 'walk-there' }, target) }, label);
  }

  /** Walks the plan kept from an earlier move (L-613 / #443). */
  function continuePlan() {
    playTurn({ action: { verb: 'continue' } }, 'continue');
  }

  /** Opens (open true) or closes a door beside the player, for 1 movement (L-625, L-627). */
  function doorAction(doorId, open, label) {
    playTurn({ action: { verb: 'door', door: doorId, open: open } }, label);
  }

  /**
   * An object's action chosen from its menu (L-926): open, search, unlock or
   * one of its own, at its AP cost; the rules roll any lock.
   */
  function objectAction(objectId, act, label) {
    playTurn({ action: { verb: 'object', object: objectId, act: act } }, label);
  }

  /**
   * Something done with an item, chosen from a menu (L-774): `action` is what
   * the server is told besides its verb: { act, item?, from?, to?, slot?,
   * forGood? }. The player's own things move at once, unnarrated.
   */
  function itemAction(action, label) {
    return playTurn({ action: Object.assign({ verb: 'item' }, action) }, label, { keep: true });
  }

  /**
   * A deal from the trade window (L-783; trade.js): { with, buy, sell, total,
   * pay? }, amounts in the smallest coin. All of it is done or none.
   */
  function trade(deal, label) {
    return playTurn({ action: Object.assign({ verb: 'trade' }, deal) }, label, { keep: true });
  }

  /**
   * Pays a trader for a service (L-785): `deal` { with, id, price, pay? }, from
   * the trade window or their menu.
   */
  function service(deal, label) {
    return playTurn({ action: Object.assign({ verb: 'service' }, deal) }, label, { keep: true });
  }

  /** Haggles with a trader, from the trade window (L-784): one roll a day. */
  function haggle(id, label) {
    return playTurn({ action: { verb: 'haggle', with: id } }, label, { keep: true });
  }

  /**
   * A custom action an author gave a character, a place or a feature
   * (L-743): `target` is "feature:<id>" for a feature of this map, else the
   * id of the character or place; the rules check reach and what it needs,
   * and the GM plays out its rule.
   */
  function customAction(target, actionId, label) {
    playTurn({ action: { verb: 'custom', target: target, actionId: actionId } }, label);
  }

  /**
   * Look (#672, L-742): the GM describes what was clicked, from what the
   * player knows of it: on a battle map a square, a door, an object or
   * someone; elsewhere a place, a route or a spot of ground. Free: the
   * suggestions stay.
   */
  function lookAt(target, label) {
    playTurn({ action: Object.assign({ verb: 'look' }, target) }, label, { keep: true });
  }

  /**
   * Enter (L-742): onto a place's map from where the player stands, a
   * building in town from its door, a place on the world map from standing
   * at it; checked and narrated as a move there is.
   */
  function enter(placeId, label) {
    playTurn({ action: { verb: 'enter', place: placeId } }, label);
  }

  /**
   * An attack at someone on the battle map (L-828; combat UI2): with one of
   * the character's attacks, to knock out when the Subdue toggle is on.
   */
  function attack(targetId, attackId, label) {
    var subdue = Boolean(Loom.store.get().ui.subdue);
    playTurn(
      {
        action: Object.assign(
          { verb: 'attack', target: targetId, attack: attackId },
          subdue ? { subdue: true } : {}
        ),
      },
      label + (subdue ? ' (to subdue)' : '')
    );
  }

  /**
   * A fight's other actions (L-828; combat TN5): Dash, Dodge, Withdraw, Ready
   * (`extra`: { attack, target? }) and Use (`extra`: { feature }).
   */
  function tactic(verb, extra, label) {
    playTurn({ action: Object.assign({ verb: verb }, extra || {}) }, label);
  }

  /** A short or long rest (L-827), from the Character panel (L-778). */
  function rest(kind) {
    playTurn({ action: { verb: 'rest', rest: kind } }, 'take a ' + kind + ' rest');
  }

  /** Ends the turn: movement and the action refilled (L-611 / #441). */
  function endTurn() {
    playTurn({ action: { verb: 'end-turn' } }, 'end turn', { keep: true });
  }

  /** Resets the play view for a newly-selected save; resolves once its map has loaded. */
  function init(saveId, save) {
    state.saveId = saveId;

    journal.reset(save.recentSummary || '');
    setLoading(false);
    var input = document.getElementById('loom-turn-input');
    if (input) input.value = '';

    showTurn(null);
    Loom.map.reset();
    return Loom.map.load(); // the loading cover stays until it has (L-729)
  }

  /** Takes a level offered at a long rest (L-845): the choices made on the form. */
  function levelUp(level, choices) {
    var word = (Loom.store.get().map.character || { level: { name: 'level' } }).level.name;
    playTurn(
      { action: { verb: 'levelUp', choices: choices } },
      'take ' + String(word).toLowerCase() + ' ' + level,
      { keep: true }
    );
  }

  Loom.play = {
    levelUp: levelUp,
    init: init,
    submitTurn: submitTurn,
    travelTo: travelTo,
    travelAcross: travelAcross,
    journeyOn: journeyOn,
    journeyStop: journeyStop,
    moveToCell: moveToCell,
    continuePlan: continuePlan,
    walkTo: walkTo,
    walkThere: walkThere,
    doorAction: doorAction,
    objectAction: objectAction,
    itemAction: itemAction,
    trade: trade,
    haggle: haggle,
    service: service,
    customAction: customAction,
    suggest: suggest,
    confirm: confirm,
    lookAt: lookAt,
    enter: enter,
    attack: attack,
    tactic: tactic,
    rest: rest,
    endTurn: endTurn,
    showTurn: showTurn,
  };
})();
