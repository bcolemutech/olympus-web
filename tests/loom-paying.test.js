'use strict';

/**
 * Paying (planning/currency.md §4.3, §4.4; L-762 / #1135): which coins change
 * hands, checked against every other way of doing it; purses, the player's in
 * the pack and in bags and other people's; change in the story and from a
 * till; and the price of a custom action, someone's own or their type's.
 * Pure, under the d20 and the dice-pool built-ins. Played through the pipeline
 * in loom-paying-play; written over MCP in cartographer-mcp-actions and
 * cartographer-mcp-npc-types.
 *
 * Run: cd tests && npx jest loom-paying.test
 */

const currency = require('../functions/loom-canon/currency');
const custom = require('../functions/loom-canon/custom-actions');
const npcTypes = require('../functions/loom-canon/npc-types');
const { BUILT_IN } = require('../functions/loom-canon/systems');
const { purse, placed } = require('../functions/loom-modules/items');
const { applyStateMutations } = require('../functions/loom-models');
const customs = require('../functions/loom-turn/custom');
const itemChanges = require('../functions/loom-turn/item-changes');

const coin = (id, value) => ({
  id,
  name: `Old ${id}`,
  kind: 'coin',
  description: '',
  value,
  weight: 0.01,
  stackable: true,
});
const CATALOG = {
  copper: coin('copper', 1),
  penny: coin('penny', 10),
  crown: coin('crown', 200),
  pouch: {
    id: 'pouch',
    name: 'Pouch',
    kind: 'container',
    value: 0,
    weight: 0,
    capacity: 0.1,
    stackable: false,
  },
  rope: { id: 'rope', name: 'Rope', kind: 'gear', value: 5, weight: 5, stackable: false },
};
const MONEY = {
  denominations: [
    { itemId: 'copper', name: 'copper', plural: 'coppers' },
    { itemId: 'penny', name: 'silver penny', plural: 'silver pennies' },
    { itemId: 'crown', name: 'gold crown', plural: 'gold crowns' },
  ],
  starting: 0,
};
const MIRA = {
  id: 'mira',
  name: 'Mira',
  locationId: 'cove',
  carries: [{ itemId: 'copper', qty: 4 }, { itemId: 'rope' }],
};
const worldOf = (system, more = {}) => ({
  id: 'w',
  system,
  items: CATALOG,
  currency: MONEY,
  rules: {},
  locations: { cove: { id: 'cove', name: 'The Cove' } },
  places: {},
  battleMaps: {},
  characters: { mira: MIRA },
  ...more,
});
const have = (coins, where = 'pack') =>
  Object.entries(coins).map(([itemId, qty], i) => ({ id: `${where[0]}${i}`, itemId, qty, where }));
const saveOf = (list, more = {}) => ({
  location: 'cove',
  character: { name: 'Tam', items: list },
  ...more,
});
const coins = (list) => Object.fromEntries(list.map(({ itemId, qty }) => [itemId, qty]));

describe('which coins change hands', () => {
  const WORLD = worldOf(BUILT_IN['d20-fantasy']);
  const exchange = (mine, theirs, amount) =>
    currency.exchange(WORLD, { have: have(mine), theirs: have(theirs), amount });

  test('the fewest that will do it, and change', () => {
    expect(exchange({ crown: 1, penny: 2, copper: 30 }, {}, 15)).toEqual({
      gave: [
        { itemId: 'penny', qty: 1 },
        { itemId: 'copper', qty: 5 },
      ],
      back: [],
      over: 0,
    });
    // One coin over and one back, rather than nine.
    expect(exchange({ penny: 1, copper: 9 }, { copper: 5 }, 9)).toEqual({
      gave: [{ itemId: 'penny', qty: 1 }],
      back: [{ itemId: 'copper', qty: 1 }],
      over: 0,
    });
    // Nothing between them to settle it with: the least over.
    expect(exchange({ penny: 1, copper: 3 }, {}, 5)).toEqual({
      gave: [{ itemId: 'penny', qty: 1 }],
      back: [],
      over: 5,
    });
    expect(exchange({ copper: 4 }, { crown: 9 }, 5)).toBeNull();
    expect(exchange({ copper: 4 }, {}, 0)).toEqual({ gave: [], back: [], over: 0 });
  });

  test('no other way overpays less, or moves fewer coins', () => {
    // Every purse of up to three of each coin, against a till of every kind.
    const ids = ['copper', 'penny', 'crown'];
    const VALUES = { copper: 1, penny: 5, crown: 10 };
    const small = worldOf(BUILT_IN['d20-fantasy'], {
      items: Object.fromEntries(ids.map((id) => [id, coin(id, VALUES[id])])),
    });
    const purses = [];
    for (let c = 0; c <= 3; c++)
      for (let p = 0; p <= 3; p++) for (let g = 0; g <= 3; g++) purses.push([c, p, g]);
    const listed = (counts) => ids.map((itemId, i) => ({ itemId, qty: counts[i] }));
    const wrong = [];
    for (const mine of purses) {
      const total = currency.amountOf(small, listed(mine));
      for (const theirs of purses.filter((_, i) => i % 5 === 0)) {
        for (const amount of [1, 4, 7, 13, 22]) {
          let best = null;
          const from = (i, net, size) => {
            if (i === ids.length) {
              const better = !best || net < best[0] || (net === best[0] && size < best[1]);
              if (net >= amount && better) best = [net, size];
              return;
            }
            for (let d = -theirs[i]; d <= mine[i]; d++) {
              from(i + 1, net + d * VALUES[ids[i]], size + Math.abs(d));
            }
          };
          from(0, 0, 0);
          const done = currency.exchange(small, {
            have: listed(mine),
            theirs: listed(theirs),
            amount,
          });
          const got = done && [
            amount + done.over,
            done.gave.concat(done.back).reduce((n, { qty }) => n + qty, 0),
          ];
          const want = total < amount ? null : best;
          if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push({ mine, theirs, amount });
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  test('a coin is known by its id and by what one or several are called', () => {
    for (const name of ['penny', 'Silver Penny', 'silver pennies', 'an old penny']) {
      expect(currency.named(WORLD, name)).toMatchObject({ itemId: 'penny' });
    }
    expect(currency.named(WORLD, 'rope')).toBeNull();
    expect(currency.listed(WORLD, have({ copper: 12, penny: 1 }))).toBe(
      '1 silver penny, 12 coppers'
    );
  });
});

describe.each(['d20-fantasy', 'pool-scifi'])('paying under %s', (id) => {
  const world = worldOf(BUILT_IN[id]);
  const amounts = (save) => [purse.amountIn(world, save), purse.amountIn(world, save, MIRA)];
  // A payment, and the save as it leaves it.
  const paid = (save, payment) => {
    const done = purse.pay(world, save, { to: MIRA, ...payment });
    const after = applyStateMutations(JSON.parse(JSON.stringify(save)), done.mutations || []);
    return { ...done, after };
  };

  test('is exact, however the purse is made up, and nothing is made or lost', () => {
    for (const mine of [{ copper: 57 }, { penny: 5, copper: 7 }, { penny: 9 }, { crown: 1 }]) {
      for (const amount of [1, 9, 10, 23, 57]) {
        const save = saveOf(have(mine));
        const [before, theirs] = amounts(save);
        if (before < amount) continue;
        const { payment, after } = paid(save, { amount });
        const made = currency.amountOf(world, payment.made);
        expect(amounts(after)).toEqual([before - amount, theirs + amount + made]);
        // Only what Mira couldn't give is made up.
        expect(made).toBeLessThan(200);
        expect(
          currency.amountOf(world, payment.gave) - currency.amountOf(world, payment.back)
        ).toBe(amount);
      }
    }
  });

  test('change is the other’s own coins first, and the world makes up the rest', () => {
    // 7 coppers are wanted, and Mira has 4.
    const { payment, after } = paid(saveOf(have({ penny: 1 })), { amount: 3, why: 'Ale' });
    expect(payment).toEqual({
      from: 'player',
      to: 'mira',
      amount: 3,
      gave: [{ itemId: 'penny', qty: 1 }],
      back: [{ itemId: 'copper', qty: 7 }],
      made: [{ itemId: 'copper', qty: 3 }],
      why: 'Ale',
    });
    expect(coins(purse.purseOf(world, after, MIRA))).toEqual({ penny: 1 });
    expect(coins(purse.purseOf(world, after))).toEqual({ copper: 7 });
    // With enough of her own, nothing is made.
    const exact = paid(saveOf(have({ penny: 1 })), { amount: 6 });
    expect(exact.payment).not.toHaveProperty('made');
    expect(coins(purse.purseOf(world, exact.after, MIRA))).toEqual({ penny: 1 });
  });

  test('a till has only what is in it: the least it could settle at is offered', () => {
    const save = saveOf(have({ penny: 1 }));
    expect(purse.pay(world, save, { to: MIRA, amount: 3, strict: true })).toEqual({ offer: 6 });
    // Taken up, it is exact.
    const { payment, after } = paid(save, { amount: 6, strict: true });
    expect(payment).not.toHaveProperty('made');
    expect(amounts(after)).toEqual([4, 10]);
    // An empty one can't change anything.
    const bare = { ...MIRA, id: 'bo', carries: [] };
    expect(purse.pay(world, save, { to: bare, amount: 3, strict: true })).toEqual({ offer: 10 });
    expect(purse.pay(world, save, { to: bare, amount: 11, strict: true })).toEqual({ short: 1 });
  });

  test('more than they have is refused, with how much more it wants', () => {
    const save = saveOf(have({ penny: 1, copper: 2 }));
    expect(purse.pay(world, save, { to: MIRA, amount: 20 })).toEqual({ short: 8 });
    expect(purse.shortOf(world, save, 20)).toBe(8);
    expect(purse.shortOf(world, save, 12)).toBe(0);
  });

  test('coins come from the pack, then the bags; change joins what is there, if it fits', () => {
    const pouch = { id: 'b', itemId: 'pouch', qty: 1, where: 'pack' };
    const save = saveOf([pouch, ...have({ copper: 3 }, 'b'), ...have({ copper: 2 })]);
    const wheres = (after) =>
      after.character.items
        .filter((e) => e.itemId !== 'pouch')
        .map((e) => [e.itemId, e.qty, e.where]);
    expect(wheres(paid(save, { amount: 3 }).after)).toEqual([['copper', 2, 'b']]);
    // The pouch's coppers are joined, while it has room (it holds ten); else the pack.
    const change = saveOf([pouch, ...have({ copper: 1 }, 'b'), ...have({ penny: 1 })]);
    expect(wheres(paid(change, { amount: 6 }).after)).toEqual([['copper', 5, 'b']]);
    const full = saveOf([pouch, ...have({ copper: 9 }, 'b'), ...have({ penny: 1 })]);
    expect(wheres(paid(full, { amount: 10 }).after)).toEqual([['copper', 9, 'b']]);
    const over = saveOf([pouch, ...have({ copper: 1 }, 'b'), ...have({ crown: 1 })]);
    expect(wheres(paid(over, { amount: 180 }).after)).toEqual([
      ['copper', 1, 'b'],
      ['penny', 1, 'pack'],
      ['copper', 10, 'pack'],
    ]);
  });

  test('from someone to the player, and to nobody', () => {
    const save = saveOf(have({ copper: 1 }));
    const wage = purse.pay(world, save, { from: MIRA, to: purse.PLAYER, amount: 4 });
    expect(amounts(applyStateMutations(save, wage.mutations))).toEqual([5, 0]);
    // What else she carries is hers still.
    expect(placed.carriedBy(world, save, MIRA).map((e) => e.itemId)).toEqual(['rope']);
    const box = purse.pay(world, save, { amount: 2 });
    expect(box.payment).toMatchObject({ from: 'player', to: null });
    expect(purse.amountIn(world, applyStateMutations(save, box.mutations))).toBe(3);
  });

  test('is said in the world’s coins', () => {
    const { payment } = paid(saveOf(have({ penny: 1 })), { amount: 6 });
    expect(purse.lineOf(world, payment, 'Mira')).toBe(
      'You pay Mira 6 coppers, handing over 1 silver penny and getting 4 coppers back.'
    );
    const exact = paid(saveOf(have({ penny: 1 })), { amount: 10 });
    expect(purse.lineOf(world, exact.payment)).toBe('You pay 1 silver penny.');
  });

  describe('an action with a price', () => {
    const MEND = {
      id: 'mend',
      label: 'Have it mended',
      rule: 'She mends it.',
      price: { amount: 12 },
    };
    const person = { ...MIRA, actions: [MEND], types: ['priest'] };
    const priced = worldOf(BUILT_IN[id], {
      characters: { mira: person },
      npcTypes: { priest: { interactionPrices: { blessing: 3 } } },
    });
    const offered = (save, w = priced) => customs.viewOf(w, save, person, { person: true });

    test('is shown in coins, and with why when they can’t pay it', () => {
      expect(offered(saveOf(have({ penny: 2 })))).toEqual([
        {
          id: 'mend',
          label: 'Have it mended',
          category: 'interact',
          price: { coins: '1 silver penny, 2 coppers' },
        },
        {
          id: 'ask-blessing',
          label: 'Ask for a blessing or healing',
          category: 'talk',
          price: { coins: '3 coppers' },
        },
      ]);
      expect(offered(saveOf(have({ copper: 5 }))).map((a) => a.price.no)).toEqual([
        'That costs 1 silver penny, 2 coppers: you are 7 coppers short.',
        undefined,
      ]);
      expect(offered(saveOf([]))[1].price.no).toBe('That costs 3 coppers: you have no money.');
    });

    test('is refused when they can’t pay, after reach and what it requires', () => {
      const located = { kind: 'character', id: 'mira', thing: person, name: 'Mira' };
      const no = (save, action = MEND) => customs.refusal(priced, save, located, action);
      expect(no(saveOf(have({ penny: 2 })))).toBeNull();
      expect(no(saveOf([]))).toMatch(/you have no money/);
      expect(no(saveOf([]), { ...MEND, requires: { item: 'rope' } })).toMatch(/You need/);
      expect(no(saveOf([], { location: 'elsewhere' }))).toBe("Mira isn't here.");
    });

    test('costs nothing in a world with no money', () => {
      const none = { ...priced, currency: undefined };
      const save = saveOf([]);
      expect(offered(save, none).every((a) => !a.price)).toBe(true);
      const located = { kind: 'character', id: 'mira', thing: person, name: 'Mira' };
      expect(customs.refusal(none, save, located, MEND)).toBeNull();
      expect(customs.charge(none, save, located, MEND)).toBeNull();
    });

    test('goes to whom it names, or to nobody once they are gone', () => {
      const box = { kind: 'feature', id: 'box', thing: {}, name: 'the box' };
      const give = { ...MEND, price: { amount: 2, to: 'mira' } };
      const save = saveOf(have({ copper: 2 }));
      expect(customs.charge(priced, save, box, give)).toMatchObject({
        payment: { to: 'mira', why: 'Have it mended' },
        line: 'You pay Mira 2 coppers.',
      });
      const gone = { ...priced, characters: { mira: { ...person, retired: true } } };
      expect(customs.charge(gone, save, box, give)).toMatchObject({
        payment: { to: null },
        line: 'You pay 2 coppers.',
      });
    });
  });

  test('the story can’t charge for it again, nor give change', () => {
    const save = () =>
      saveOf([...have({ copper: 9 }), { id: 'i9', itemId: 'rope', qty: 1, where: 'pack' }]);
    const changes = [
      { change: 'remove', item: 'p0', qty: 2, reason: 'the price' },
      { change: 'remove', item: 'silver pennies', reason: 'the price' },
      { change: 'add', item: 'copper', qty: 3, reason: 'change' },
      { change: 'remove', item: 'i9', reason: 'left as a pledge' },
    ];
    const mine = save();
    const told = itemChanges.apply(world, mine, changes, { paid: true });
    expect(told.refused.map((r) => r.why)).toEqual(Array(3).fill('it is paid already'));
    expect(told.accepted.map((a) => a.itemId)).toEqual(['rope']);
    expect(purse.amountIn(world, mine)).toBe(9);
    // With no price taken it is as before (until L-763).
    expect(itemChanges.apply(world, save(), changes.slice(0, 1)).accepted).toHaveLength(1);
  });
});

describe('a price as it is stored', () => {
  const ACTION = { id: 'mend', label: 'Mend', rule: 'She mends it.' };
  const stored = (price) => custom.normalise([{ ...ACTION, price }]);

  test('is an amount, and perhaps whom it is paid to', () => {
    expect(stored({ amount: 3 }).actions[0].price).toEqual({ amount: 3 });
    expect(stored({ amount: 3, to: 'mira' }).actions[0].price).toEqual({ amount: 3, to: 'mira' });
    for (const bad of [3, {}, { amount: 0 }, { amount: 1.5 }, { amount: 2, to: 'a b' }]) {
      expect(stored(bad).problems).toHaveLength(1);
    }
    expect(stored({ amount: 2, coin: 'penny' }).problems[0]).toMatch(/price has no "coin"/);
  });

  test('needs a world with money, and someone there to pay', () => {
    const world = worldOf(BUILT_IN['d20-fantasy']);
    const problems = (price, options, w = world) =>
      custom.priceProblems(w, { ...ACTION, price }, options).join(' ');
    expect(problems({ amount: 3, to: 'mira' })).toBe('');
    expect(problems({ amount: 3 }, { person: true })).toBe('');
    expect(problems({ amount: 3, to: 'mira' }, { person: true })).toMatch(/leave out price\.to/);
    expect(problems({ amount: 3, to: 'bo' })).toMatch(/"bo" is no character/);
    expect(problems({ amount: 3 }, {}, { ...world, currency: null })).toMatch(/set_currency/);
  });

  test('a type’s is for what it offers, and changes the free blessing’s rule', () => {
    const check = (interactionPrices) => npcTypes.checkEntry('priest', { interactionPrices });
    expect(check({ blessing: 3 })).toEqual([]);
    expect(check({ way: 3 })).toEqual([expect.stringMatching(/doesn't offer "way"/)]);
    expect(check({ fly: 3 })).toEqual([expect.stringMatching(/no interaction "fly"/)]);
    expect(check({ blessing: 0 })).toEqual([expect.stringMatching(/whole number/)]);
    expect(check([3])).toEqual([expect.stringMatching(/must be \{ interaction: amount \}/)]);
    const actionOf = (entry) =>
      npcTypes.interactionActions([npcTypes.typeOf({ npcTypes: { priest: entry } }, 'priest')])[0];
    expect(actionOf({}).rule).toMatch(/no coin or gift is taken/);
    expect(actionOf({ interactionPrices: { blessing: 3 } })).toMatchObject({
      price: { amount: 3 },
      rule: expect.not.stringMatching(/no coin/),
    });
    expect(
      actionOf({ interactionPrices: { blessing: 3 }, interactionRules: { blessing: 'Hums.' } }).rule
    ).toBe('Hums.');
  });
});
