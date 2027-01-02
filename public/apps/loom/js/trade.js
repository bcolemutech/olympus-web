(function () {
  'use strict';

  // The trade window (planning/businesses.md §4.4, BU8; L-783 / #1151): what a
  // trader has beside what the player carries, from what loomGetMap sends of
  // them once the player is near enough to deal (`shop`,
  // functions/loom-turn/trading.js viewOf).
  //
  // - From Trade in a trader's menu (actions.js). Each thing has its price, and
  //   how many of it are in the deal, by − and + or typed. On a phone the two
  //   sides are tabs.
  // - Below them, the deal: what is bought and sold, what it comes to in the
  //   world's coins, what the player has and the trader has to pay with, and the
  //   weight after; and one button that does all of it.
  // - The sums here are for showing. The server works them out again and does
  //   all of it or none: what it refuses is said here, and nothing has moved.
  //   When the price has changed, the map has reloaded with the new one, for a
  //   new yes; when the till can't make the change, the nearest they can settle
  //   at is offered on the button.
  // - Once it is done the window shuts, so the journal can be read.
  // - Haggle (RB3; L-784) is one roll a day with each trader, by the check the
  //   system names. What it takes off shows on every price until midnight, the
  //   old one struck through; the window stays open for it.
  //
  // - Under their goods, what they do for money (L-785): each with its price and a
  //   button of its own, outside the basket. A room paid for is slept in from
  //   here. From their menu the same is paid without the window, which opens only
  //   when it wants another yes.
  //
  // It is built from the Inventory panel's parts (inventory.js): its icons, its
  // facts and its look.

  var Loom = window.Loom;
  var ui = Loom.ui;
  var html = ui.html;
  var hooks = ui.hooks;
  var store = Loom.store;
  var parts = Loom.inventory.parts;

  var SIDES = [
    { id: 'buy', tab: 'They sell' },
    { id: 'sell', tab: 'You sell' },
  ];
  var root = null;
  var cameFrom = null; // what had the focus before it opened
  var opening = null; // what it says as it opens: { text, offer?, service? }

  // ── Sums ──────────────────────────────────────────

  /** An amount in coins, in words, as the server says one (currency.js say). */
  function say(coins, amount) {
    var left = Math.abs(amount);
    var said = [];
    coins.forEach(function (coin) {
      var n = Math.floor(left / coin.value);
      left -= n * coin.value;
      if (n) said.push(n + ' ' + (n === 1 ? coin.name : coin.plural));
    });
    return said.join(', ') || (coins.length ? '0 ' + coins[coins.length - 1].plural : '');
  }

  function round(n) {
    return Math.round(n * 1000) / 1000;
  }

  // What is in a basket, of the rows there are now: never more than there is.
  function chosen(rows, basket) {
    return rows
      .map(function (row) {
        return { row: row, qty: Math.min(row.qty, basket[row.id] || 0) };
      })
      .filter(function (c) {
        return c.qty > 0;
      });
  }

  /**
   * The deal as it stands: `{ buy, sell, total, weight }`, `total` what the
   * player pays (below 0, is paid), `weight` what they would carry after.
   */
  function dealOf(shop, carrying, mine, basket) {
    var buy = chosen(shop.stock, basket.buy);
    var sell = chosen(mine, basket.sell);
    var sum = function (list, of) {
      return list.reduce(function (n, c) {
        return n + of(c.row) * c.qty;
      }, 0);
    };
    var price = function (row) {
      return row.price;
    };
    var heavy = function (row) {
      return row.weight || 0;
    };
    return {
      buy: buy,
      sell: sell,
      total: sum(buy, price) - sum(sell, price),
      weight: round(carrying.weight + sum(buy, heavy) - sum(sell, heavy)),
    };
  }

  // The player's things to sell, each with what it fetches; money left out.
  function mineOf(carrying, shop) {
    return carrying.items
      .filter(function (item) {
        return item.kind !== 'coin';
      })
      .map(function (item) {
        var full = carrying.items.some(function (i) {
          return i.where === item.id;
        });
        var price = shop.pays[item.id] || 0;
        var worn = parts.slotOf(carrying, item.where);
        return Object.assign({}, item, {
          price: price,
          no: !price ? "They won't buy this." : full ? 'Empty it first.' : null,
          note: worn ? (worn.hand ? 'in hand' : 'worn') : null,
        });
      });
  }

  // Why the deal can't be done, or null: what the page can tell before asking.
  function refusal(shop, carrying, deal) {
    var words = function (n) {
      return say(shop.coins, n);
    };
    if (!deal.buy.length && !deal.sell.length) return 'Choose what to buy or sell.';
    if (deal.total > shop.purse) return 'You are ' + words(deal.total - shop.purse) + ' short.';
    if (-deal.total > shop.till) return 'They have only ' + words(shop.till) + ' to pay with.';
    var most = carrying.limit === null || carrying.limit === undefined ? null : 2 * carrying.limit;
    if (most !== null && deal.weight > most && deal.weight > carrying.weight) {
      return "You can't carry that much.";
    }
    return null;
  }

  // ── State ─────────────────────────────────────────

  function open(id, message) {
    cameFrom = document.activeElement;
    opening = message || null;
    store.setUi({ trade: id });
  }

  function close() {
    store.setUi({ trade: null });
    if (cameFrom && cameFrom.isConnected && cameFrom.focus) cameFrom.focus();
    cameFrom = null;
  }

  // Asks for a service; refused, what the server said, as the window's message.
  function buy(id, service, name, pay) {
    var deal = { with: id, id: service.id, price: service.price };
    if (pay) deal.pay = pay;
    var label = service.label.charAt(0).toLowerCase() + service.label.slice(1);
    return Promise.resolve(Loom.play.service(deal, label + ', from ' + name)).then(
      function (answer) {
        if (!answer || !answer.refused) return null;
        var trade = answer.trade || {};
        return { text: answer.line, offer: trade.offer, service: service.id };
      }
    );
  }

  /** Pays for a service from a trader's menu (L-785), the window kept for a refusal. */
  function pay(id, service, name) {
    return buy(id, service, name).then(function (refused) {
      if (refused) open(id, refused);
    });
  }

  // ── Parts ─────────────────────────────────────────

  // How many of a thing are in the deal.
  function Stepper(props) {
    var row = props.row;
    var n = props.count;
    function set(value) {
      if (!props.moving) props.onSet(Math.max(0, Math.min(row.qty, value)));
    }
    return html`<span class="loom-trade-step">
      <button
        type="button"
        class="loom-trade-less"
        aria-label=${'One fewer ' + row.name}
        aria-disabled=${String(n < 1)}
        onClick=${function () {
          set(n - 1);
        }}
      >
        −
      </button>
      <input
        type="number"
        inputmode="numeric"
        min="0"
        max=${row.qty}
        value=${n}
        aria-label=${(props.side === 'buy' ? 'Buy ' : 'Sell ') + row.name + ', how many'}
        onFocus=${function (event) {
          event.target.select();
        }}
        onChange=${function (event) {
          var typed = parseInt(event.target.value, 10) || 0;
          set(typed);
          // Typed past what there is: shown as what it became.
          event.target.value = Math.max(0, Math.min(row.qty, typed));
        }}
      />
      <button
        type="button"
        class="loom-trade-more"
        aria-label=${'One more ' + row.name}
        aria-disabled=${String(n >= row.qty)}
        onClick=${function () {
          set(n + 1);
        }}
      >
        +
      </button>
    </span>`;
  }

  // One thing on either side: what it is, its price and how many are in the deal.
  function Row(props) {
    var row = props.row;
    var pair = hooks.useState(false); // whether what is known of it shows
    var about = pair[0];
    var facts = parts
      .factsOf(props.carrying, { item: Object.assign({}, row, { worth: ' ', capacity: null }) })
      .filter(function (fact) {
        return !/^Worth/.test(fact);
      });
    return html`<li
      class=${'loom-trade-row' + (props.count ? ' is-in' : '') + (row.no ? ' is-not' : '')}
      data-row=${row.id}
    >
      <button
        type="button"
        class="loom-trade-what"
        aria-expanded=${String(about)}
        onClick=${function () {
          pair[1](!about);
        }}
      >
        <${parts.Icon} item=${row} />
        <span class="loom-trade-name">
          ${row.name}${row.qty > 1 && html`<span class="loom-trade-qty"> × ${row.qty}</span>`}
          ${row.note && html`<span class="loom-trade-note"> (${row.note})</span>`} ${' '}
          <span class="loom-trade-price">
            ${row.was &&
            html`<s><span class="loom-sr-only">was </span>${say(props.coins, row.was)}</s>${' '}`}
            ${row.no || say(props.coins, row.price) + (row.qty > 1 ? ' each' : '')}
          </span>
        </span>
      </button>
      ${!row.no &&
      html`<${Stepper}
        row=${row}
        side=${props.side}
        count=${props.count}
        moving=${props.moving}
        onSet=${props.onSet}
      />`}
      ${about &&
      html`<div class="loom-trade-about">
        <p class="loom-inv-facts">${facts.join(' · ')}</p>
        ${(row.numbers || []).length > 0 &&
        html`<p class="loom-inv-numbers">${row.numbers.join(' · ')}</p>`}
        ${row.description && html`<p class="loom-inv-about">${row.description}</p>`}
      </div>`}
    </li>`;
  }

  // What they do for money (L-785), each paid for by its own button.
  function Service(props) {
    var s = props.service;
    var words = function (n) {
      return say(props.coins, n);
    };
    // Passage paid for sets sail at once (L-786), so the button says so.
    var sails = s.kind === 'passage' ? ' and sail' : '';
    return html`<li
      class=${'loom-trade-row' + (s.no ? ' is-not' : '') + (s.yours ? ' is-in' : '')}
      data-service=${s.id}
    >
      <span class="loom-trade-name">
        ${s.label}${' '}
        <span class="loom-trade-price">
          ${s.yours
            ? 'Yours ' + s.yours
            : html`${s.was &&
              html`<s><span class="loom-sr-only">was </span>${words(s.was)}</s>${' '}`}
              ${words(s.price)}`}
        </span>
        ${(s.does || s.no) &&
        html`${' '}<span class="loom-trade-price loom-trade-does">
            ${(s.does || []).concat(s.no || []).join(' · ')}
          </span>`}
      </span>
      ${!s.no &&
      html`<button
        type="button"
        class="loom-inv-action loom-trade-pay"
        aria-disabled=${String(props.moving)}
        aria-label=${(s.yours
          ? 'Sleep now: '
          : 'Pay ' + words(props.offer || s.price) + sails + ': ') + s.label}
        onClick=${function () {
          props.onPay(s);
        }}
      >
        ${s.yours ? 'Sleep now' : (props.offer ? 'Pay ' + words(props.offer) : 'Pay') + sails}
      </button>`}
    </li>`;
  }

  function Services(props) {
    if (!props.services.length) return null;
    return html`<h3 class="loom-rules-heading loom-trade-services">Services</h3>
      <ul class="loom-trade-rows" id="loom-trade-services">
        ${props.services.map(function (s) {
          return html`<${Service}
            key=${s.id}
            service=${s}
            coins=${props.coins}
            offer=${props.offer && props.offer.service === s.id ? props.offer.offer : 0}
            moving=${props.moving}
            onPay=${props.onPay}
          />`;
        })}
      </ul>`;
  }

  function Side(props) {
    var side = props.side;
    return html`<section
      class=${'loom-trade-side' + (props.on ? ' is-on' : '')}
      id=${'loom-trade-' + side}
      aria-label=${props.title}
    >
      <h3 class="loom-rules-heading">${props.title}</h3>
      ${props.rows.length
        ? html`<ul class="loom-trade-rows">
            ${props.rows.map(function (row) {
              return html`<${Row}
                key=${row.id}
                row=${row}
                side=${side}
                coins=${props.coins}
                carrying=${props.carrying}
                count=${Math.min(row.qty, props.basket[row.id] || 0)}
                moving=${props.moving}
                onSet=${function (n) {
                  props.onSet(side, row.id, n);
                }}
              />`;
            })}
          </ul>`
        : props.empty && html`<p class="loom-inv-empty">${props.empty}</p>`}
      ${props.children}
    </section>`;
  }

  // On a phone, one side at a time, each with how many things are in the deal.
  function Tabs(props) {
    return html`<div class="loom-trade-tabs" role="group" aria-label="Which side">
      ${SIDES.map(function (side) {
        var n = props.deal[side.id].length;
        return html`<button
          key=${side.id}
          type="button"
          class=${'loom-inv-tab' + (props.side === side.id ? ' is-on' : '')}
          data-side=${side.id}
          aria-pressed=${String(props.side === side.id)}
          onClick=${function () {
            props.onSide(side.id);
          }}
        >
          ${side.tab}${n > 0 && html`<span class="loom-inv-tab-note"> ${n}</span>`}
        </button>`;
      })}
    </div>`;
  }

  function listed(list) {
    return list
      .map(function (c) {
        return c.row.name + (c.qty > 1 ? ' × ' + c.qty : '');
      })
      .join(', ');
  }

  // Haggling (L-784): the button for the day's one roll, or what it came to.
  function Haggle(props) {
    var haggle = props.shop.haggle;
    if (!haggle) return null;
    if (haggle.off !== undefined) {
      return html`<p class="loom-inv-facts loom-trade-haggled" id="loom-trade-haggled">
        ${haggle.off
          ? 'Haggled: ' + haggle.off + '% off what they sell until midnight.'
          : 'Haggled today: their prices stand until midnight.'}
      </p>`;
    }
    return html`<button
      type="button"
      class="loom-inv-action loom-trade-haggle"
      id="loom-trade-haggle"
      aria-disabled=${String(props.moving)}
      onClick=${props.onHaggle}
    >
      <span>Haggle</span>${' '}
      <span class="loom-inv-note">${'Roll ' + haggle.check + ', once a day'}</span>
    </button>`;
  }

  // ── The window ────────────────────────────────────

  function Trade() {
    var id = ui.useStore(function (s) {
      return s.ui.trade;
    });
    var map = ui.useStore(function (s) {
      return s.map;
    });
    var busy = ui.useStore(function (s) {
      return s.ui.busy;
    });
    var b = hooks.useState({ buy: {}, sell: {} });
    var basket = b[0];
    var setBasket = b[1];
    var s = hooks.useState('buy');
    var m = hooks.useState(null);
    var message = m[0]; // { text, offer? }: what the server said, and its offer
    var setMessage = m[1];
    var v = hooks.useState(false);
    var moving = v[0];
    var setMoving = v[1];

    hooks.useLayoutEffect(
      function () {
        if (!id) return;
        setBasket({ buy: {}, sell: {} });
        setMessage(opening);
        opening = null;
        s[1]('buy');
        var button = document.getElementById('loom-trade-close');
        if (button) button.focus();
      },
      [id]
    );

    var carrying = map && map.carrying;
    if (!id || !carrying) return null;
    var person = ((map.battleMap && map.battleMap.people) || []).filter(function (p) {
      return p.id === id;
    })[0];
    var shop = (person && person.shop) || null;
    var dealing = Boolean(shop && shop.stock);
    var name = person ? person.name : 'They';

    var mine = dealing ? mineOf(carrying, shop) : [];
    var deal = dealing
      ? dealOf(shop, carrying, mine, basket)
      : { buy: [], sell: [], total: 0, weight: 0 };
    var no = dealing ? refusal(shop, carrying, deal) : null;
    // An offer is for the basket, or for one service.
    var offer = message && !message.service && message.offer;
    var words = function (n) {
      return say(shop.coins, n);
    };

    function put(side, row, n) {
      var next = Object.assign({}, basket);
      next[side] = Object.assign({}, basket[side]);
      next[side][row] = n;
      setBasket(next);
      setMessage(null); // an offer was for the deal before
    }

    function done() {
      if (moving || busy) return;
      if (no) {
        setMessage({ text: no });
        return;
      }
      var send = function (key) {
        return function (c) {
          var row = { qty: c.qty };
          row[key] = c.row.id;
          return row;
        };
      };
      var action = {
        with: id,
        buy: deal.buy.map(send('item')),
        sell: deal.sell.map(send('entry')),
        total: deal.total,
      };
      if (offer) action.pay = offer;
      setMoving(true);
      setMessage(null);
      Promise.resolve(Loom.play.trade(action, 'trade with ' + name)).then(function (answer) {
        setMoving(false);
        if (!answer) return;
        if (!answer.refused) {
          close(); // the journal tells it
          return;
        }
        setMessage({ text: answer.line, offer: answer.trade && answer.trade.offer });
        var button = document.getElementById('loom-trade-do');
        if (button) button.focus();
      });
    }

    // One roll: the prices come back with the map, and it stays open for them.
    function haggle() {
      if (moving || busy) return;
      setMoving(true);
      setMessage(null);
      Promise.resolve(Loom.play.haggle(id, 'haggle with ' + name)).then(function (answer) {
        setMoving(false);
        if (!answer) return;
        var came = answer.trade || {};
        setMessage({ text: came.says || answer.line, good: Boolean((came.haggle || {}).off) });
        // Its button is gone; what it came to is said, and the deal goes on.
        var button = document.getElementById('loom-trade-do');
        if (button) button.focus();
      });
    }

    // A service (L-785), paid for at once; done, the window shuts for the story.
    function serve(service) {
      if (moving || busy) return;
      if (service.yours) {
        close();
        Loom.play.rest('long');
        return;
      }
      var agreed = message && message.service === service.id ? message.offer : undefined;
      setMoving(true);
      setMessage(null);
      buy(id, service, name, agreed).then(function (refused) {
        setMoving(false);
        if (!refused) {
          close();
          return;
        }
        setMessage(refused);
        var button = document.querySelector('[data-service="' + service.id + '"] button');
        if (button) button.focus();
      });
    }

    var does = (shop && shop.services) || [];
    var label = offer
      ? 'Pay ' + words(offer)
      : deal.buy.length && deal.sell.length
        ? 'Buy and sell'
        : deal.sell.length
          ? 'Sell'
          : 'Buy';
    var over = carrying.limit && deal.weight > carrying.limit;

    return html`<div
      class="loom-rules-backdrop"
      onClick=${function (event) {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        class="loom-rules loom-trade"
        id="loom-trade"
        role="dialog"
        aria-modal="true"
        aria-labelledby="loom-trade-title"
        aria-busy=${String(moving)}
        onKeyDown=${function (event) {
          event.stopPropagation(); // its keys are its own, not the map's
          if (event.key !== 'Escape') return;
          event.preventDefault();
          close();
        }}
      >
        <div class="loom-rules-head">
          <h2 class="loom-rules-title" id="loom-trade-title">
            ${(shop && shop.name) || 'Trade with ' + name}
          </h2>
          <button class="loom-rules-close" id="loom-trade-close" type="button" onClick=${close}>
            Close
          </button>
        </div>
        ${dealing
          ? html`<${Tabs} side=${s[0]} onSide=${s[1]} deal=${deal} />
              <div class="loom-rules-body loom-trade-body">
                <${Side}
                  side="buy"
                  title=${name + ' sells'}
                  on=${s[0] === 'buy'}
                  rows=${shop.stock}
                  empty=${does.length ? '' : 'Nothing left to sell.'}
                  coins=${shop.coins}
                  carrying=${carrying}
                  basket=${basket.buy}
                  moving=${moving}
                  onSet=${put}
                >
                  <${Services}
                    services=${does}
                    coins=${shop.coins}
                    offer=${message}
                    moving=${moving || busy}
                    onPay=${serve}
                  />
                <//>
                <${Side}
                  side="sell"
                  title="You carry"
                  on=${s[0] === 'sell'}
                  rows=${mine}
                  empty="Nothing to sell."
                  coins=${shop.coins}
                  carrying=${carrying}
                  basket=${basket.sell}
                  moving=${moving}
                  onSet=${put}
                />
              </div>
              <div class="loom-inv-foot loom-trade-foot">
                <div class="loom-trade-deal">
                  ${deal.buy.length > 0 &&
                  html`<p id="loom-trade-buying">Buying: ${listed(deal.buy)}</p>`}
                  ${deal.sell.length > 0 &&
                  html`<p id="loom-trade-selling">Selling: ${listed(deal.sell)}</p>`}
                  <p class="loom-trade-total" id="loom-trade-total" aria-live="polite">
                    ${!deal.buy.length && !deal.sell.length
                      ? 'Nothing chosen yet.'
                      : deal.total > 0
                        ? 'You pay ' + words(deal.total)
                        : deal.total < 0
                          ? 'You get ' + words(deal.total)
                          : 'An even trade'}
                  </p>
                  <p class="loom-inv-facts" id="loom-trade-purses">
                    You have ${words(shop.purse)} · they have ${words(shop.till)} to pay with
                  </p>
                  <p
                    class=${'loom-inv-facts' + (over ? ' loom-inv-over' : '')}
                    id="loom-trade-weight"
                  >
                    ${'Carrying ' +
                    deal.weight +
                    (carrying.limit ? ' of ' + carrying.limit : '') +
                    ' ' +
                    carrying.unit +
                    ' after'}
                  </p>
                  <${Haggle} shop=${shop} moving=${moving || busy} onHaggle=${haggle} />
                </div>
                <p
                  class=${'loom-inv-message' + (message && message.good ? '' : ' is-refused')}
                  id="loom-trade-message"
                  role="status"
                >
                  ${message ? message.text : ''}
                </p>
                <button
                  type="button"
                  class="loom-inv-action loom-trade-do"
                  id="loom-trade-do"
                  aria-disabled=${String(Boolean(no || moving || busy))}
                  onClick=${done}
                >
                  <span>${label}</span>
                  ${no && html` <span class="loom-inv-note">${no}</span>`}
                </button>
              </div>`
          : html`<div class="loom-rules-body">
              <p id="loom-trade-shut">
                ${shop && !shop.open
                  ? 'Shut. ' + name + ' opens ' + shop.opens + '.'
                  : name + " can't trade with you now."}
              </p>
            </div>`}
      </div>
    </div>`;
  }

  /** Adds the window to the page, once. */
  function mount() {
    if (root) return;
    root = document.createElement('div');
    root.id = 'loom-trade-root';
    document.body.appendChild(root);
    ui.render(html`<${Trade} />`, root);
  }

  Loom.trade = { mount: mount, open: open, close: close, pay: pay, say: say };
})();
