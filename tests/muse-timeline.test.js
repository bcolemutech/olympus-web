'use strict';

/**
 * What an element puts on the timeline, as plain data (planning/the-muse.md
 * §3 EV1–EV7, D12, D13; M-302 / #923): dates and ranges, significance, lanes,
 * the epoch an event or epoch is part of, date fields marked on the timeline,
 * and an element's `timeline` worked out from them; run on both the page's
 * copies and the server's.
 *
 * Run: cd tests && npx jest muse-timeline --verbose
 */

const copies = {
  page: {
    calendar: require('../public/apps/muse/js/calendar.js'),
    timeline: require('../public/apps/muse/js/timeline.js'),
    fields: require('../public/apps/muse/js/fields.js'),
    links: require('../public/apps/muse/js/links.js'),
    model: require('../public/apps/muse/js/model.js'),
  },
  server: {
    calendar: require('../functions/muse/calendar.js'),
    timeline: require('../functions/muse/timeline.js'),
    fields: require('../functions/muse/fields.js'),
    links: require('../functions/muse/links.js'),
    model: require('../functions/muse/model.js'),
  },
};

const LANES = [
  { id: 'lkingdom', name: 'The Kingdom', element: null },
  { id: 'lwar', name: 'The War', element: null },
];

describe.each([
  ['the page’s copy', copies.page],
  ['the server’s copy', copies.server],
])('%s', (_name, { calendar, timeline, fields, links, model }) => {
  const cal = calendar.gregorian();

  describe('a `when`', () => {
    test('an event is a date, or a range with its end', () => {
      expect(timeline.checkWhen(cal, '3 March 1492 CE', 'event').value).toEqual({
        year: 1492,
        month: 3,
        day: 3,
      });
      expect(timeline.checkWhen(cal, { year: 1195 }, 'event').value).toEqual({ year: 1195 });
      expect(timeline.checkWhen(cal, '1190 - 1210', 'event').error).toBeUndefined();
      expect(timeline.checkWhen(cal, '1190 - 1210', 'event').value).toEqual({
        from: { year: 1190 },
        to: { year: 1210 },
      });
      // A siege has its last day: an open end is for epochs.
      expect(timeline.checkWhen(cal, { from: { year: 1190 }, to: null }, 'event').error).toMatch(
        /last date/
      );
    });

    test('an epoch is a range, its end possibly open; a lone date is where it starts', () => {
      expect(timeline.checkWhen(cal, '1190 – ongoing', 'epoch').value).toEqual({
        from: { year: 1190 },
        to: null,
      });
      expect(timeline.checkWhen(cal, { year: 1190 }, 'epoch').value).toEqual({
        from: { year: 1190 },
        to: null,
      });
      expect(timeline.checkWhen(cal, '1200 – 1190', 'epoch').error).toMatch(/before it starts/);
    });

    test('nothing set is null; a date that does not fit the calendar is refused', () => {
      expect(timeline.checkWhen(cal, '', 'event').value).toBeNull();
      expect(timeline.checkWhen(cal, null, 'epoch').value).toBeNull();
      expect(timeline.checkWhen(cal, { year: 1492, month: 2, day: 30 }, 'event').error).toMatch(
        /February/
      );
    });

    test('a stored date that no longer fits is kept as it is (CA9)', () => {
      const stored = { year: 1492, month: 2, day: 30 };
      expect(timeline.checkWhen(cal, { ...stored }, 'event', stored).value).toEqual(stored);
      expect(timeline.whenMisfit(cal, stored)).toMatch(/February/);
      expect(timeline.whenMisfit(cal, { from: { year: 1 }, to: stored })).toMatch(/February/);
    });

    test('is written by the calendar, an open range as ongoing', () => {
      expect(timeline.whenText(cal, { year: 1195 })).toBe(calendar.write(cal, { year: 1195 }));
      expect(timeline.whenText(cal, { from: { year: 1190 }, to: null })).toMatch(/ongoing/);
    });
  });

  describe('where dates fall', () => {
    test('a year is the whole of it: a range ending in 1492 includes 1492’s March', () => {
      const range = { from: { year: 1400 }, to: { year: 1492 } };
      expect(timeline.overlaps({ year: 1492, month: 3 }, range)).toBe(true);
      expect(timeline.overlaps({ year: 1493 }, range)).toBe(false);
      expect(timeline.overlaps({ year: 1399, month: 12, day: 31 }, range)).toBe(false);
    });

    test('a range falls in a window it only overlaps; an open one never ends', () => {
      const window = { from: { year: 1200 }, to: { year: 1210 } };
      expect(timeline.overlaps({ from: { year: 1190 }, to: { year: 1205 } }, window)).toBe(true);
      expect(timeline.overlaps({ from: { year: 1190 }, to: { year: 1199 } }, window)).toBe(false);
      expect(timeline.overlaps({ from: { year: 1190 }, to: null }, window)).toBe(true);
      expect(timeline.overlaps({ from: { year: 1250 }, to: null }, window)).toBe(false);
      expect(timeline.overlaps({ year: 5 }, { from: null, to: null })).toBe(true);
    });

    test('orders by where each starts, then ends', () => {
      const list = [
        { from: { year: 5 }, to: null },
        { year: 3 },
        { from: { year: 5 }, to: { year: 6 } },
        { year: 4, month: 1 },
      ];
      expect(list.sort(timeline.compareWhen)).toEqual([
        { year: 3 },
        { year: 4, month: 1 },
        { from: { year: 5 }, to: { year: 6 } },
        { from: { year: 5 }, to: null },
      ]);
    });
  });

  describe('an epoch’s parts', () => {
    const parents = { b: 'a', c: 'b', d: null };
    const parentOf = (id) => parents[id] || null;

    test('an epoch can’t be part of itself', () => {
      expect(timeline.checkPartOf('a', 'a', parentOf).error).toMatch(/itself/);
    });

    test('nor part of its own part, at any depth', () => {
      // b is part of a, c part of b: a can't be part of c.
      expect(timeline.checkPartOf('a', 'b', parentOf).error).toMatch(/own parts/);
      expect(timeline.checkPartOf('a', 'c', parentOf).error).toMatch(/own parts/);
      expect(timeline.checkPartOf('a', 'd', parentOf).value).toBe('d');
      expect(timeline.checkPartOf('c', 'a', parentOf).value).toBe('a');
      expect(timeline.checkPartOf('a', null, parentOf).value).toBeNull();
    });

    test('a loop already in the data does not hang the walk', () => {
      const loop = (id) => (id === 'x' ? 'y' : 'x');
      expect(timeline.checkPartOf('a', 'x', loop).value).toBe('x');
    });

    test('an element checked into a part must name a live epoch, not itself or its own part', () => {
      const elementType = (id) => ({ war: 'epoch', battle: 'event', age: 'epoch' })[id] || null;
      const ctx = { elementType, parentOf: (id) => ({ war: 'age' })[id] || null };
      const ok = model.checkElement('event', { name: 'Siege', partOf: 'war' }, ctx);
      expect(ok.value.partOf).toBe('war');
      expect(model.checkElement('event', { name: 'Siege', partOf: 'battle' }, ctx).error).toMatch(
        /epoch/
      );
      expect(
        model.checkElement(
          'epoch',
          { name: 'The Age', partOf: 'war' },
          { ...ctx, current: { id: 'age' } }
        ).error
      ).toMatch(/own parts/);
      expect(
        model.checkElement(
          'epoch',
          { name: 'The Age', partOf: 'age' },
          { ...ctx, current: { id: 'age' } }
        ).error
      ).toMatch(/itself/);
    });
  });

  describe('lanes', () => {
    test('are named, ordered and may link to an element', () => {
      const checked = timeline.checkLanes(
        [{ name: ' The  Kingdom ' }, { name: 'Peter', element: 'el_peter' }],
        { elementType: (id) => (id === 'el_peter' ? 'character' : null) }
      );
      expect(checked.value.map((l) => [l.name, l.element])).toEqual([
        ['The Kingdom', null],
        ['Peter', 'el_peter'],
      ]);
      expect(checked.value[0].id).toMatch(/^l[a-z0-9]+$/);
      expect(checked.value[0].id).not.toBe(checked.value[1].id);
    });

    test('are refused with no name, a repeated name, a link to nothing or too many', () => {
      expect(timeline.checkLanes([{ name: '' }]).error).toMatch(/name/);
      expect(timeline.checkLanes([{ name: 'A' }, { name: 'a' }]).error).toMatch(/Two lanes/);
      expect(
        timeline.checkLanes([{ name: 'A', element: 'nope' }], { elementType: () => null }).error
      ).toMatch(/isn’t in this project/);
      const many = Array.from({ length: 51 }, (_, i) => ({ name: `Lane ${i}` }));
      expect(timeline.checkLanes(many).error).toMatch(/At most 50/);
    });

    test('a link kept from before is accepted though its element is retired', () => {
      const kept = [{ id: 'l1', name: 'A', element: 'gone' }];
      const checked = timeline.checkLanes([{ id: 'l1', name: 'A', element: 'gone' }], {
        elementType: () => null,
        kept,
      });
      expect(checked.value).toEqual(kept);
    });

    test('an event is put in a lane of the project, or none', () => {
      const ctx = { lanes: LANES };
      expect(model.checkElement('event', { name: 'Siege', lane: 'lwar' }, ctx).value.lane).toBe(
        'lwar'
      );
      expect(model.checkElement('event', { name: 'Siege', lane: 'nope' }, ctx).error).toMatch(
        /lane/
      );
      expect(model.checkElement('event', { name: 'Siege', lane: null }, ctx).value.lane).toBeNull();
    });
  });

  describe('what an element puts on the timeline', () => {
    const BORN = {
      key: 'born',
      label: 'Born',
      kind: 'date',
      timeline: { significance: 2, ends: null },
    };
    const DIED = {
      key: 'died',
      label: 'Died',
      kind: 'date',
      timeline: { significance: 2, ends: 'born' },
    };
    const WED = { key: 'wed', label: 'Wed', kind: 'date' };

    test('an event’s own mark comes first, with its significance, lane and epoch', () => {
      const checked = model.checkElement(
        'event',
        {
          name: 'The Siege',
          when: '3 March 1492 CE',
          significance: 4,
          lane: 'lwar',
          partOf: 'war',
        },
        {
          lanes: LANES,
          calendar: cal,
          elementType: (id) => (id === 'war' ? 'epoch' : null),
        }
      );
      expect(checked.value.timeline).toEqual([
        {
          key: null,
          when: { year: 1492, month: 3, day: 3 },
          significance: 4,
          lane: 'lwar',
          partOf: 'war',
        },
      ]);
    });

    test('an event with no date puts nothing on the timeline; significance defaults to 3', () => {
      const checked = model.checkElement('epoch', { name: 'The Age' }, {});
      expect(checked.value.timeline).toEqual([]);
      expect(checked.value.significance).toBe(3);
      expect(checked.value.when).toBeNull();
    });

    test('a significance outside 1–5 is refused', () => {
      expect(model.checkElement('event', { name: 'X', significance: 6 }, {}).error).toMatch(
        /1 to 5/
      );
      expect(model.checkElement('event', { name: 'X', significance: 2.5 }, {}).error).toMatch(
        /whole/
      );
    });

    test('a date field marked on the timeline puts its date there', () => {
      const checked = model.checkElement(
        'character',
        { name: 'Peter', fields: { born: '1 March 1200 CE', wed: '5 May 1220 CE' } },
        { defs: [BORN, WED], calendar: cal }
      );
      // `wed` isn't marked, so only `born` is.
      expect(checked.value.timeline).toEqual([
        {
          key: 'born',
          when: { year: 1200, month: 3, day: 1 },
          significance: 2,
          lane: null,
          partOf: null,
        },
      ]);
    });

    test('a field that ends another makes one bar from the first to its own', () => {
      const checked = model.checkElement(
        'character',
        { name: 'Peter', fields: { born: '1 March 1200 CE', died: '5 May 1250 CE' } },
        { defs: [BORN, DIED], calendar: cal }
      );
      expect(checked.value.timeline).toEqual([
        {
          key: 'born',
          when: { from: { year: 1200, month: 3, day: 1 }, to: { year: 1250, month: 5, day: 5 } },
          significance: 2,
          lane: null,
          partOf: null,
        },
      ]);
    });

    test('with only one of the pair set, that one is a point', () => {
      const born = model.checkElement(
        'character',
        { name: 'Peter', fields: { born: '1200' } },
        { defs: [BORN, DIED], calendar: cal }
      );
      expect(born.value.timeline.map((m) => [m.key, m.when])).toEqual([['born', { year: 1200 }]]);
      const died = model.checkElement(
        'character',
        { name: 'Peter', fields: { died: '1250' } },
        { defs: [BORN, DIED], calendar: cal }
      );
      expect(died.value.timeline.map((m) => [m.key, m.when])).toEqual([['died', { year: 1250 }]]);
    });

    test('a death before the birth is two points, not a backward bar', () => {
      const checked = model.checkElement(
        'character',
        { name: 'Peter', fields: { born: '1250', died: '1200' } },
        { defs: [BORN, DIED], calendar: cal }
      );
      expect(checked.value.timeline.map((m) => m.key).sort()).toEqual(['born', 'died']);
    });

    test('an event’s own mark and its marked fields share the list, its own first', () => {
      const checked = model.checkElement(
        'event',
        { name: 'Coronation', when: '1200', fields: { born: '1100' } },
        { defs: [BORN], calendar: cal }
      );
      expect(checked.value.timeline.map((m) => m.key)).toEqual([null, 'born']);
      expect(timeline.ownOf(checked.value.timeline).when).toEqual({ year: 1200 });
      expect(timeline.ownOf([{ key: 'born' }])).toBeNull();
    });

    test('the index line carries it (D13)', () => {
      const checked = model.checkElement(
        'event',
        { name: 'Siege', when: '1195', significance: 5 },
        { calendar: cal }
      );
      const writes = model.planCreate('p', 'el_siege', 'event', checked.value, { shards: {} });
      const element = writes[0].data;
      expect(element.when).toEqual({ year: 1195 });
      expect(element.significance).toBe(5);
      expect(element.timeline).toEqual(checked.value.timeline);
      expect(writes[1].data.entries.el_siege.timeline).toEqual(element.timeline);
      expect(writes[1].data.entries.el_siege).toEqual(model.entryOf(element));
    });

    test('other types have no date, significance, lane or epoch of their own', () => {
      expect(model.checkElement('character', { name: 'P', when: '1200' }, {}).error).toMatch(
        /Only events and epochs/
      );
      const writes = model.planCreate(
        'p',
        'el_p',
        'character',
        model.checkElement('character', { name: 'P' }, {}).value,
        { shards: {} }
      );
      expect(writes[0].data).not.toHaveProperty('when');
      expect(writes[0].data.timeline).toEqual([]);
    });

    test('a change keeps what it leaves out, and a stored date that misfits stays', () => {
      const current = {
        id: 'el_siege',
        type: 'event',
        name: 'Siege',
        aliases: [],
        bio: '',
        fields: {},
        when: { year: 1492, month: 2, day: 30 },
        significance: 4,
        lane: 'lwar',
        partOf: null,
      };
      const checked = model.checkElement(
        'event',
        { bio: 'New' },
        { current, calendar: cal, lanes: LANES }
      );
      expect(checked.value.when).toEqual(current.when);
      expect(checked.value.significance).toBe(4);
      expect(checked.value.lane).toBe('lwar');
      expect(checked.value.timeline[0].when).toEqual(current.when);
    });
  });

  describe('date fields on the timeline: their definitions', () => {
    const def = (key, extra = {}) => ({ key, label: key.toUpperCase(), kind: 'date', ...extra });
    const mark = (significance, ends = null) => ({ timeline: { significance, ends } });

    test('a date field can be marked, with a significance and what it ends', () => {
      const checked = fields.checkDefinitions([def('born', mark(3)), def('died', mark(3, 'born'))]);
      expect(checked.value.map((d) => d.timeline)).toEqual([
        { significance: 3, ends: null },
        { significance: 3, ends: 'born' },
      ]);
    });

    test('significance defaults to 3 and is 1–5', () => {
      expect(fields.checkDefinitions([def('born', { timeline: {} })]).value[0].timeline).toEqual({
        significance: 3,
        ends: null,
      });
      expect(fields.checkDefinitions([def('born', mark(0))]).error).toMatch(/1 to 5/);
      expect(fields.checkDefinitions([def('born', mark(6))]).error).toMatch(/1 to 5/);
    });

    test('only a date field can be on the timeline', () => {
      expect(
        fields.checkDefinitions([{ key: 'n', label: 'N', kind: 'number', timeline: {} }]).error
      ).toMatch(/Only a date field/);
    });

    test('a field can end only a marked field that ends nothing and that no other ends', () => {
      expect(fields.checkDefinitions([def('died', mark(3, 'born'))]).error).toMatch(/isn’t there/);
      expect(fields.checkDefinitions([def('born'), def('died', mark(3, 'born'))]).error).toMatch(
        /on the timeline/
      );
      expect(
        fields.checkDefinitions([def('a', mark(3, 'b')), def('b', mark(3, 'a'))]).error
      ).toMatch(/ends another/);
      expect(
        fields.checkDefinitions([
          def('born', mark(3)),
          def('died', mark(3, 'born')),
          def('exiled', mark(3, 'born')),
        ]).error
      ).toMatch(/only one/);
      expect(fields.checkDefinitions([def('born', mark(3, 'born'))]).error).toMatch(/isn’t there/);
    });

    test('events and epochs have custom fields like the other types', () => {
      expect(fields.TYPES).toEqual(
        expect.arrayContaining([
          'character',
          'faction',
          'location',
          'object',
          'concept',
          'event',
          'epoch',
        ])
      );
      expect(
        fields.checkAll({ event: [{ key: 'toll', label: 'Toll', kind: 'number' }] }).value
      ).toEqual({
        event: [{ key: 'toll', label: 'Toll', kind: 'number' }],
      });
    });
  });

  describe('a relationship’s time (EV6)', () => {
    const elementType = () => 'character';

    test('is a date or a range, the end possibly open, and shows from either side', () => {
      const date = links.checkRelationship(
        { a: 'a', b: 'b', aToB: 'married to', when: 'March 1201' },
        { elementType, calendar: cal }
      );
      expect(date.error).toBeUndefined();
      const range = links.checkRelationship(
        { a: 'a', b: 'b', aToB: 'ally of', when: '1190 – 1210' },
        { elementType, calendar: cal }
      );
      expect(range.value.when).toEqual({ from: { year: 1190 }, to: { year: 1210 } });
      const open = links.checkRelationship(
        { a: 'a', b: 'b', aToB: 'ally of', when: { from: { year: 1190 }, to: null } },
        { elementType, calendar: cal }
      );
      expect(open.value.when).toEqual({ from: { year: 1190 }, to: null });
      const rel = {
        id: 'r',
        a: 'a',
        b: 'b',
        aToB: 'ally of',
        bToA: 'ally of',
        when: range.value.when,
      };
      expect(links.sideOf(rel, 'a').when).toEqual(range.value.when);
      expect(links.sideOf(rel, 'b').when).toEqual(range.value.when);
    });

    test('is optional, can be cleared, and is checked', () => {
      const none = links.checkRelationship({ a: 'a', b: 'b', aToB: 'friend of' }, { elementType });
      expect(none.value).not.toHaveProperty('when');
      const cleared = links.checkKinds({ aToB: 'x', when: null });
      expect(cleared.value.when).toBeNull();
      expect(links.checkKinds({ aToB: 'x', when: '1200 – 1100' }, { calendar: cal }).error).toMatch(
        /before it starts/
      );
      expect(links.checkKinds({ aToB: 'x' }).value).not.toHaveProperty('when');
    });

    test('is written with the relationship, and a change writes or clears it', () => {
      const checked = links.checkRelationship(
        { a: 'a', b: 'b', aToB: 'ally of', when: '1190' },
        { elementType, calendar: cal }
      );
      const made = links.planRelate('p', 'r1', checked.value)[0].data;
      expect(made.when).toEqual({ year: 1190 });
      const plain = links.planRelate('p', 'r2', {
        a: 'a',
        b: 'b',
        aToB: 'x',
        bToA: 'x',
        description: '',
      })[0].data;
      expect(plain).not.toHaveProperty('when');
      const cleared = links.planRelationshipUpdate('p', 'r1', {
        aToB: 'x',
        bToA: 'x',
        description: '',
        when: null,
      })[0].data;
      expect(cleared.when).toBeNull();
      const kept = links.planRelationshipUpdate('p', 'r1', {
        aToB: 'x',
        bToA: 'x',
        description: '',
      })[0].data;
      expect(kept).not.toHaveProperty('when');
    });
  });
});
