(function () {
  'use strict';

  // A league's Maintenance tab (planning/the-palaestra-design.md §7.2, §13.3;
  // LG10, CY2; P-402 / #1029), for its admins (an app admin, or one named in
  // the league's `admins`): the overdue sweep. It asks the server for the
  // pairings that owe the league's overdue-after past cycles
  // (`palaestraOverdueReport`) and lists each with a choice preselected by the
  // league's rule (the player more behind forfeits; equally behind, waive):
  // Forfeit A, Forfeit B, Both forfeit, Waive or Leave, with what it would
  // settle said beside it. **Apply** asks first, saying how many forfeits and
  // waivers, and sends the rows in one call (`palaestraApplySweep`); the
  // outcome lists each row, a pairing that moved since the report refused in
  // the server's words, and the rest applied. The page only reads and says
  // what came back; every change is the callable's (§9).
  //
  //   Palaestra.maintenance.show(current)  // the league page's: { id, data, admin }

  var Palaestra = window.Palaestra;
  var $ = Palaestra.$;
  var el = Palaestra.el;
  var call = Palaestra.call;

  var shown = null; // the league the tab was last drawn for
  var outcome = null; // what the last sweep did, said above the list

  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many || one + 's');
  }

  function button(text, className) {
    var node = el('button', 'pal-btn ' + (className || ''), text);
    node.type = 'button';
    return node;
  }

  // The choices of a row, in the order the design lists them (§13.3).
  function choicesOf(row) {
    return [
      { value: 'forfeitA', label: row.aName + ' forfeits' },
      { value: 'forfeitB', label: row.bName + ' forfeits' },
      { value: 'both', label: 'Both forfeit' },
      { value: 'waive', label: 'Waive' },
      { value: 'leave', label: 'Leave' },
    ];
  }

  // What a choice settles, in words.
  function settles(row, choice) {
    var n = row.owed;
    if (choice === 'leave') return 'Nothing changes.';
    if (choice === 'waive') {
      return plural(n, 'past cycle') + ' settled with no match and no points.';
    }
    return (
      plural(n, 'forfeit') +
      ' (one for each of ' +
      plural(n, 'past cycle') +
      '): ' +
      (choice === 'both'
        ? 'a loss for each, each time.'
        : (choice === 'forfeitA' ? row.bName : row.aName) +
          ' wins ' +
          (n === 1 ? 'it' : 'them') +
          '.')
    );
  }

  function rowCard(row, choices) {
    var item = el('li', 'pal-card pal-sweep-row');
    item.dataset.pairing = row.pairingId;
    item.appendChild(
      el(
        'h3',
        'pal-sweep-title',
        row.aName + ' v ' + row.bName + ' · owes ' + plural(row.owed, 'past cycle')
      )
    );
    var tags = el('p', 'pal-league-tags');
    tags.appendChild(el('span', 'pal-tag', row.aName + ' behind on ' + row.aBehind));
    tags.appendChild(el('span', 'pal-tag', row.bName + ' behind on ' + row.bBehind));
    tags.appendChild(el('span', 'pal-tag', 'Played ' + row.played));
    item.appendChild(tags);
    var choice = el('select', 'pal-input');
    choice.id = 'pal-sweep-' + row.pairingId;
    choice.dataset.pairing = row.pairingId;
    choicesOf(row).forEach(function (c) {
      var option = el('option', '', c.label);
      option.value = c.value;
      choice.appendChild(option);
    });
    choice.value = row.suggest;
    choices[row.pairingId] = choice;
    item.appendChild(Palaestra.field(choice.id, 'Choice', choice));
    var says = el('p', 'pal-hint pal-sweep-says', settles(row, choice.value));
    says.setAttribute('aria-live', 'polite');
    item.appendChild(says);
    choice.addEventListener('change', function () {
      says.textContent = settles(row, choice.value);
      choice.dispatchEvent(new window.CustomEvent('sweepchange', { bubbles: true }));
    });
    if (row.liveMatchId) {
      item.appendChild(
        el(
          'p',
          'pal-hint',
          'It has a match going: record or void that first, or the sweep refuses this row.'
        )
      );
    }
    return item;
  }

  // The last sweep's outcome, row by row, in words.
  function drawOutcome(host) {
    host.textContent = '';
    if (!outcome) return;
    var card = el('div', 'pal-card pal-sweep-outcome');
    card.id = 'pal-sweep-outcome';
    card.setAttribute('role', 'status');
    card.appendChild(el('p', 'pal-result', outcome.message));
    var list = el('ul', 'pal-sweep-results');
    (outcome.rows || []).forEach(function (r) {
      var who = r.names && r.names.length ? r.names.join(' v ') : r.pairingId;
      var text =
        r.status === 'applied'
          ? who +
            ': ' +
            (r.forfeits ? plural(r.forfeits, 'forfeit') : plural(r.waivers, 'waiver')) +
            '.'
          : r.status === 'left'
            ? who + ': left as it was.'
            : who + ': not applied. ' + r.reason;
      var item = el('li', 'pal-sweep-result pal-sweep-' + r.status, text);
      item.dataset.status = r.status;
      list.appendChild(item);
    });
    card.appendChild(list);
    host.appendChild(card);
  }

  function draw(current, host, report) {
    host.textContent = '';
    var outcomeHost = el('div');
    host.appendChild(outcomeHost);
    drawOutcome(outcomeHost);
    var rows = report.rows || [];
    host.appendChild(
      el(
        'p',
        'pal-hint',
        'Pairings that owe ' +
          report.threshold +
          ' or more past cycles. Each is set as the league’s rule suggests: the player more behind forfeits, and if they are equally behind it is waived. Change any row, then apply. A forfeit counts in the standings (never the ratings) and can be voided one by one; a waiver settles a cycle with no match.'
      )
    );
    if (!rows.length) {
      var empty = el('div', 'pal-card pal-empty');
      empty.id = 'pal-sweep-empty';
      empty.appendChild(el('p', 'pal-empty-title', 'Nothing is overdue.'));
      empty.appendChild(el('p', '', report.message));
      host.appendChild(empty);
      return;
    }
    var choices = {};
    var list = el('ul', 'pal-sweep-rows');
    rows.forEach(function (row) {
      list.appendChild(rowCard(row, choices));
    });
    host.appendChild(list);

    var error = el('p', 'pal-error hidden');
    error.id = 'pal-sweep-error';
    error.setAttribute('role', 'alert');
    host.appendChild(error);
    var bar = el('div', 'pal-actions pal-sweep-bar');
    var apply = button('Apply', 'pal-btn-primary');
    apply.id = 'pal-sweep-apply';
    var asking = null;
    bar.appendChild(apply);
    host.appendChild(bar);

    // What applying would do, counted from the choices now.
    function tally() {
      var forfeits = 0;
      var waivers = 0;
      var sweeping = 0;
      rows.forEach(function (row) {
        var c = choices[row.pairingId].value;
        if (c === 'leave') return;
        sweeping++;
        if (c === 'waive') waivers += row.owed;
        else forfeits += row.owed;
      });
      return { forfeits: forfeits, waivers: waivers, rows: sweeping };
    }
    function ready() {
      apply.disabled = tally().rows === 0;
    }
    host.addEventListener('sweepchange', ready);
    ready();

    apply.addEventListener('click', function () {
      if (asking) return;
      var n = tally();
      if (!n.rows) return;
      Palaestra.say(error, '');
      var ask = el('div', 'pal-confirm');
      ask.setAttribute('role', 'group');
      asking = ask;
      var parts = [];
      if (n.forfeits) parts.push(plural(n.forfeits, 'forfeit'));
      if (n.waivers) parts.push(plural(n.waivers, 'waiver'));
      ask.appendChild(
        el(
          'p',
          'pal-hint',
          'Apply the sweep to ' +
            plural(n.rows, 'pairing') +
            ': ' +
            parts.join(' and ') +
            '? Each pairing is left due in the current cycle. A waiver can’t be taken back; a forfeit can be voided.'
        )
      );
      var buttons = el('div', 'pal-actions');
      var yes = button('Apply sweep', 'pal-btn-danger');
      yes.id = 'pal-sweep-confirm';
      var no = button('Not now');
      no.addEventListener('click', function () {
        ask.remove();
        asking = null;
      });
      yes.addEventListener('click', function () {
        if (Palaestra.offline()) {
          Palaestra.say(error, 'Sweeping needs a connection. Try again when you are back online.');
          return;
        }
        yes.disabled = no.disabled = apply.disabled = true;
        call('palaestraApplySweep', {
          leagueId: current.id,
          rows: rows.map(function (row) {
            return {
              pairingId: row.pairingId,
              choice: choices[row.pairingId].value,
              owed: row.owed,
            };
          }),
        }).then(
          function (result) {
            var reply = result.data || {};
            var data = reply.data || {};
            // The names the sweep says its rows by, from the report.
            var byPairing = {};
            rows.forEach(function (row) {
              byPairing[row.pairingId] = [row.aName, row.bName];
            });
            outcome = {
              message: reply.message || 'Swept.',
              rows: (data.rows || []).map(function (r) {
                return Object.assign({}, r, { names: byPairing[r.pairingId] || r.names });
              }),
            };
            // The cycle and the league's header may have moved.
            return Palaestra.league.refresh().then(function () {
              return show(current, true);
            });
          },
          function (err) {
            yes.disabled = no.disabled = false;
            ready();
            Palaestra.say(error, err.message || 'That didn’t work.');
          }
        );
      });
      buttons.appendChild(yes);
      buttons.appendChild(no);
      ask.appendChild(buttons);
      bar.parentNode.insertBefore(ask, bar.nextSibling);
      no.focus();
    });
  }

  // Draws the tab: reads the report for the league (again, when `again`, after
  // a sweep; the outcome of it is kept above the new list).
  function show(current, again) {
    var host = $('pal-maintenance');
    if (!again && shown !== current.id) outcome = null;
    shown = current.id;
    if (current.data.status === 'archived') {
      host.textContent = '';
      var hint = el(
        'p',
        'pal-hint',
        'This league is archived. Make it active again in Settings to sweep it.'
      );
      hint.id = 'pal-sweep-archived';
      host.appendChild(hint);
      return Promise.resolve();
    }
    if (!again) {
      host.textContent = '';
      host.appendChild(el('p', 'pal-hint', 'Reading what is overdue…'));
    }
    return call('palaestraOverdueReport', { leagueId: current.id }).then(
      function (result) {
        if (shown !== current.id) return;
        var reply = result.data || {};
        draw(current, host, Object.assign({ message: reply.message }, reply.data || {}));
      },
      function (err) {
        host.textContent = '';
        var e = el(
          'p',
          'pal-error',
          'The overdue report couldn’t be read: ' + (err.message || err)
        );
        e.setAttribute('role', 'alert');
        host.appendChild(e);
      }
    );
  }

  Palaestra.maintenance = {
    show: function (current) {
      return show(current, false);
    },
  };
})();
