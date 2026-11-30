'use strict';

/**
 * The timeline view's plans (planning/the-muse.md §3 TV2, TV5, D14, D15;
 * M-303 / #924), as plain data: a calendar as a line of time, significance by
 * zoom, the axis's ticks from a calendar with eras and festival days, labels
 * kept from overlapping (the most significant kept), and the items and lanes
 * laid out from an index.
 *
 * Run: cd tests && npx jest muse-timeline-view --verbose
 */

const calendar = require('../public/apps/muse/js/calendar.js');
const TV = require('../public/apps/muse/js/timeline-view.js');

// A calendar with a festival day outside the week between its months, and
// two eras: one counted backward to the other's start (CA1, CA3).
const DALE = {
  months: [
    { name: 'Hammer', short: 'Ham', days: 30, outsideWeek: false },
    { name: 'Midwinter', short: 'Mid', days: 1, outsideWeek: true },
    { name: 'Alturiak', short: 'Alt', days: 30, outsideWeek: false },
    { name: 'Ches', short: 'Che', days: 30, outsideWeek: false },
  ],
  weekdays: ['First', 'Second', 'Third'],
  firstWeekday: 0,
  seasons: [],
  hoursPerDay: 24,
  minutesPerHour: 60,
  eras: [
    { name: 'Before the Dale', short: 'BD', start: -100, backward: true },
    { name: 'Dale Reckoning', short: 'DR', start: 1, backward: false },
  ],
  format: '{d} {M} {y} {E}',
};

describe('the scale: a calendar as a line of time in years', () => {
  const g = TV.makeScale(calendar.gregorian());

  test('a date starts at its first moment and ends at its last, at its precision', () => {
    expect(g.start({ year: 1 })).toBe(0);
    expect(g.end({ year: 1 })).toBe(1);
    expect(g.start({ year: 1492 })).toBe(1491);
    expect(g.end({ year: 1492 })).toBe(1492);
    // February starts 31 days in; it lasts 28.
    expect(g.start({ year: 1, month: 2 })).toBeCloseTo(31 / 365);
    expect(g.end({ year: 1, month: 2 })).toBeCloseTo(59 / 365);
    expect(g.end({ year: 1, month: 2, day: 1 }) - g.start({ year: 1, month: 2, day: 1 })).toBeCloseTo(
      1 / 365
    );
    expect(g.start({ year: 1, month: 1, day: 1, hour: 12 })).toBeCloseTo(0.5 / 365);
    expect(g.start({ year: 1, month: 1, day: 1, hour: 6, minute: 30 })).toBeCloseTo(6.5 / 24 / 365);
    // Before year 1.
    expect(g.start({ year: 0 })).toBe(-1);
  });

  test('the date at a point, to a precision, is the date that point falls in', () => {
    const t = g.start({ year: 1192, month: 5, day: 1, hour: 14 }) + 0.0001 / 365;
    expect(g.at(t, 'year')).toEqual({ year: 1192 });
    expect(g.at(t, 'month')).toEqual({ year: 1192, month: 5 });
    expect(g.at(t, 'day')).toEqual({ year: 1192, month: 5, day: 1 });
    expect(g.at(t, 'hour')).toEqual({ year: 1192, month: 5, day: 1, hour: 14 });
    expect(g.at(-0.5, 'day')).toEqual({ year: 0, month: 7, day: 2 });
  });

  test('in a calendar with no months a date is its year, and the view stops at a few years', () => {
    const s = TV.makeScale(calendar.blank());
    expect(s.start({ year: 10 })).toBe(9);
    expect(s.end({ year: 10 })).toBe(10);
    expect(s.at(9.7, 'day')).toEqual({ year: 10 });
    expect(TV.minSpan(s)).toBe(3);
    expect(TV.precisionFor(s, 10000)).toBe('year');
  });

  test('a tap names the finest part about a fingertip wide (down to hours)', () => {
    expect(TV.minSpan(g)).toBeCloseTo(6 / (365 * 24));
    expect(TV.precisionFor(g, 1)).toBe('year');
    expect(TV.precisionFor(g, 12 * 20)).toBe('month');
    expect(TV.precisionFor(g, 365 * 20)).toBe('day');
    expect(TV.precisionFor(g, 365 * 24 * 25)).toBe('hour');
  });
});

describe('significance by zoom (D14)', () => {
  test('the wider the view, the higher the least significance shown', () => {
    expect(TV.minSignificance(2000)).toBe(5);
    expect(TV.minSignificance(501)).toBe(5);
    expect(TV.minSignificance(500)).toBe(4);
    expect(TV.minSignificance(120)).toBe(4);
    expect(TV.minSignificance(50)).toBe(3);
    expect(TV.minSignificance(6)).toBe(3);
    expect(TV.minSignificance(5)).toBe(2);
    expect(TV.minSignificance(1)).toBe(2);
    expect(TV.minSignificance(0.5)).toBe(1);
    expect(TV.minSignificance(1 / 365)).toBe(1);
  });

  test('the widest view each significance shows at', () => {
    expect(TV.widestFor(5)).toBe(Infinity);
    expect(TV.widestFor(4)).toBe(500);
    expect(TV.widestFor(3)).toBe(50);
    expect(TV.widestFor(2)).toBe(5);
    expect(TV.widestFor(1)).toBe(0.5);
    for (let s = 1; s <= 4; s++) expect(TV.minSignificance(TV.widestFor(s))).toBeLessThanOrEqual(s);
  });
});

describe('the axis’s ticks from a calendar with eras and festival days', () => {
  const s = TV.makeScale(DALE);
  const DIY = 91;

  test('years, a few hundred across: steps in each era’s own count, and where an era begins', () => {
    const out = TV.ticks(s, -60, 60, 1000); // 120 years across 1000 px: 10-year steps
    expect(out.level).toBe('year');
    expect(TV.yearStep(1000 / 120)).toBe(10);
    const labels = out.minor.map((t) => t.label);
    // Before the Dale counts down to its end (BD 1 is the running year 0).
    expect(labels).toContain('50 BD');
    expect(labels).toContain('10 BD');
    expect(labels).toContain('10 DR');
    expect(labels).toContain('50 DR');
    // A tick sits at its year's start: 10 BD is the running year -9.
    expect(out.minor.find((t) => t.label === '10 BD').t).toBe(-10);
    expect(out.minor.find((t) => t.label === '10 DR').t).toBe(9);
    // Every tick is a multiple of the step in its own era.
    labels.forEach((l) => expect(Number(l.split(' ')[0]) % 10).toBe(0));
    // The era boundary, and the era the view starts in, a level up.
    expect(out.eras).toEqual([{ t: 0, label: 'Dale Reckoning', priority: 100 }]);
    expect(out.major.map((t) => t.label)).toEqual(['Before the Dale', 'Dale Reckoning']);
    expect(out.major[0].t).toBe(-Infinity);
  });

  test('months, a few years across: the festival day has its tick, and its label goes first', () => {
    const out = TV.ticks(s, 1491, 1493, 1000); // 2 years across: 500 px a year
    expect(out.level).toBe('month');
    const year = out.minor.filter((t) => t.t >= 1491 && t.t < 1492);
    expect(year.map((t) => t.label)).toEqual(['Ham', 'Mid', 'Alt', 'Che']);
    expect(year[1].t).toBeCloseTo(1491 + 30 / DIY);
    expect(year[2].t).toBeCloseTo(1491 + 31 / DIY);
    // Midwinter is one day: least important when the labels crowd.
    expect(year[1].priority).toBeLessThan(year[0].priority);
    expect(out.major.map((t) => t.label)).toEqual(['1492 DR', '1493 DR', '1494 DR']);
    // Its label is only ~5 px from Alturiak's, so it is the one dropped.
    const x = (t) => ((t - 1491) / 2) * 1000;
    const placed = TV.placeLabels(
      year.map((t) => ({ x: x(t.t), w: 24, row: 0, priority: t.priority, tick: t }))
    );
    expect(placed.map((l) => l.tick.label).sort()).toEqual(['Alt', 'Che', 'Ham']);
  });

  test('days, a month or so across, with the month a level up; the festival day among them', () => {
    const t0 = s.start({ year: 1492, month: 1, day: 20 });
    const out = TV.ticks(s, t0, t0 + 20 / DIY, 1400); // 20 days: 70 px a day
    expect(out.level).toBe('day');
    const days = out.minor.map((t) => t.label);
    expect(days.slice(0, 4)).toEqual(['20', '21', '22', '23']);
    // Hammer 30, then Midwinter's one day, then Alturiak 1.
    const i = days.indexOf('30');
    expect(days.slice(i, i + 3)).toEqual(['30', '1', '1']);
    expect(out.minor[i + 1].t).toBeCloseTo(s.start({ year: 1492, month: 2, day: 1 }));
    expect(out.major.map((t) => t.label)).toEqual([
      'Hammer 1492 DR',
      'Midwinter 1492 DR',
      'Alturiak 1492 DR',
    ]);
  });

  test('hours, a day or two across, with the day a level up', () => {
    const t0 = s.start({ year: 1492, month: 3, day: 4 });
    const out = TV.ticks(s, t0, t0 + 1 / DIY, 800); // one day across 800 px
    expect(out.level).toBe('hour');
    // 800 / 24 ≈ 33 px an hour: every second hour is labelled.
    expect(out.minor.slice(0, 3).map((t) => t.label)).toEqual(['00h', '02h', '04h']);
    expect(out.major[0].label).toBe('4 Alturiak 1492 DR');
  });

  test('a calendar without eras or months still has its years', () => {
    const out = TV.ticks(TV.makeScale(calendar.blank()), 0, 1000, 1000);
    expect(out.level).toBe('year');
    expect(out.minor.map((t) => t.label).slice(0, 3)).toEqual(['100', '200', '300']);
    expect(out.major).toEqual([]);
    expect(out.eras).toEqual([]);
  });

  test('the ticks are bounded however wide the view', () => {
    const out = TV.ticks(s, -1e8, 1e8, 1200);
    expect(out.minor.length).toBeLessThanOrEqual(1200 / TV.MIN_GAP + 2);
  });
});

describe('labels kept from overlapping', () => {
  test('the most significant is kept, the less significant hidden; rows never meet', () => {
    const labels = [
      { id: 'minor', x: 100, w: 80, row: 0, priority: 20 },
      { id: 'war', x: 150, w: 80, row: 0, priority: 50 },
      { id: 'far', x: 400, w: 80, row: 0, priority: 10 },
      { id: 'other lane', x: 120, w: 80, row: 1, priority: 10 },
    ];
    const kept = TV.placeLabels(labels).map((l) => l.id);
    expect(kept.sort()).toEqual(['far', 'other lane', 'war']);
    expect(labels.find((l) => l.id === 'minor').shown).toBe(false);
    expect(labels.find((l) => l.id === 'war').shown).toBe(true);
  });

  test('among equals the earlier keeps its place; the gap counts as overlap', () => {
    const labels = [
      { id: 'b', x: 104, w: 50, row: 'r', priority: 3 },
      { id: 'a', x: 0, w: 100, row: 'r', priority: 3 },
      { id: 'c', x: 160, w: 50, row: 'r', priority: 3 },
    ];
    expect(TV.placeLabels(labels, 6).map((l) => l.id)).toEqual(['a', 'c']);
    expect(TV.placeLabels(labels, 0).map((l) => l.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('items and lanes', () => {
  const s = TV.makeScale(calendar.gregorian());
  const own = (when, significance, lane = null, partOf = null) => ({
    key: null,
    when,
    significance,
    lane,
    partOf,
  });
  const PROJECT = {
    lanes: [
      { id: 'lnorth', name: 'North front', element: null },
      { id: 'lpeter', name: 'Peter’s own', element: 'el_peter' },
    ],
    fields: {
      character: [
        { key: 'born', label: 'Born', kind: 'date', timeline: { significance: 2 } },
        { key: 'died', label: 'Died', kind: 'date', timeline: { significance: 2, ends: 'born' } },
        { key: 'crowned', label: 'Crowned', kind: 'date', timeline: { significance: 4 } },
      ],
    },
  };
  const WAR = { from: { year: 1190 }, to: { year: 1210 } };
  const ENTRIES = {
    el_war: { type: 'epoch', name: 'The Border War', classes: [], timeline: [own(WAR, 5)] },
    el_siege: {
      type: 'epoch',
      name: 'The Long Siege',
      classes: [],
      timeline: [own({ from: { year: 1195 }, to: { year: 1197 } }, 3, null, 'el_war')],
    },
    el_ford: {
      type: 'event',
      name: 'Battle of the Ford',
      classes: ['cl_battle'],
      timeline: [own({ year: 1195, month: 3, day: 4 }, 2, 'lnorth', 'el_war')],
    },
    el_gone: {
      type: 'event',
      name: 'In a lane that went',
      classes: [],
      timeline: [own({ year: 1200, circa: true }, 3, 'lgone')],
    },
    el_age: {
      type: 'epoch',
      name: 'The Long Peace',
      classes: [],
      timeline: [own({ from: { year: 1211 }, to: null }, 4)],
    },
    el_peter: {
      type: 'character',
      name: 'King Peter',
      classes: [],
      timeline: [
        { key: 'born', when: { from: { year: 1150 }, to: { year: 1220 } }, significance: 2 },
        { key: 'crowned', when: { year: 1185 }, significance: 4 },
      ],
    },
  };

  test('one item per mark: lanes as they stand, a field’s in its element’s lane, lives as bars', () => {
    const items = TV.itemsOf(ENTRIES, PROJECT, s);
    const by = Object.fromEntries(items.map((i) => [i.uid, i]));
    expect(items.map((i) => i.uid)).toEqual([
      'el_peter:born',
      'el_peter:crowned',
      'el_war:',
      'el_siege:',
      'el_ford:',
      'el_gone:',
      'el_age:',
    ]);
    expect(by['el_war:']).toMatchObject({ bar: 'epoch', start: 1189, end: 1210, depth: 0 });
    expect(by['el_siege:']).toMatchObject({ bar: 'epoch', depth: 1, partOf: 'el_war' });
    expect(by['el_ford:']).toMatchObject({ bar: null, lane: 'lnorth', depth: 1, range: false });
    // A lane the project no longer has is read as none.
    expect(by['el_gone:']).toMatchObject({ lane: null, circa: true });
    // An epoch still going ends at Infinity.
    expect(by['el_age:'].end).toBe(Infinity);
    // A Born–Died pair: one bar, a life, in the lane linked to Peter.
    expect(by['el_peter:born']).toMatchObject({
      bar: 'life',
      lane: 'lpeter',
      label: 'King Peter · Born – Died',
      start: 1149,
      end: 1220,
    });
    expect(by['el_peter:crowned']).toMatchObject({
      bar: null,
      lane: 'lpeter',
      label: 'King Peter · Crowned',
    });
    expect(TV.extentOf(items)).toEqual({ from: 1149, to: 1220 });
  });

  test('the layout: lanes in order then “No lane”; parts under their epoch; bars never overlap', () => {
    const items = TV.itemsOf(ENTRIES, PROJECT, s);
    const by = Object.fromEntries(items.map((i) => [i.uid, i]));
    const out = TV.layout(items, PROJECT.lanes);
    expect(out.lanes.map((l) => l.name)).toEqual(['North front', 'Peter’s own', 'No lane']);
    // The war and the peace share a row; the siege, its part, sits under the war.
    expect(by['el_war:'].row).toBe(0);
    expect(by['el_age:'].row).toBe(0);
    expect(by['el_siege:'].row).toBe(1);
    expect(by['el_siege:'].laneAt).toBe(2);
    // Points go in the lane's row of points, under its bars.
    expect(by['el_ford:']).toMatchObject({ laneAt: 0, row: -1 });
    expect(by['el_peter:born']).toMatchObject({ laneAt: 1, row: 0 });
    const none = out.lanes[2];
    const S = TV.SIZE;
    expect(none.barRows).toBe(2);
    expect(none.pointsAt).toBe(S.laneHead + 2 * S.bar + S.points / 2);
    expect(out.lanes[0].barRows).toBe(0);
    expect(out.lanes[1].top).toBe(out.lanes[0].height);
    expect(out.height).toBe(out.lanes.reduce((sum, l) => sum + l.height, 0));
    expect(TV.laneAtY(out.lanes, out.lanes[1].top + 3)).toBe(1);
    expect(TV.laneAtY(out.lanes, out.height + 1)).toBe(-1);
  });

  test('a hidden lane’s items aren’t placed', () => {
    const items = TV.itemsOf(ENTRIES, PROJECT, s);
    const out = TV.layout(items, PROJECT.lanes, { lnorth: true, '': true });
    expect(out.lanes.map((l) => l.name)).toEqual(['Peter’s own']);
    const by = Object.fromEntries(items.map((i) => [i.uid, i]));
    expect(by['el_ford:'].laneAt).toBe(-1);
    expect(by['el_war:'].laneAt).toBe(-1);
    expect(by['el_peter:crowned'].laneAt).toBe(0);
  });

  test('2,000 items are laid out quickly', () => {
    const many = {};
    for (let i = 0; i < 2000; i++) {
      const year = 1000 + ((i * 37) % 900);
      many['e' + i] = {
        type: i % 10 ? 'event' : 'epoch',
        name: 'Item ' + i,
        classes: [],
        timeline: [
          own(
            i % 10 ? { year, month: 1 + (i % 12), day: 1 + (i % 28) } : { from: { year }, to: { year: year + 1 + (i % 40) } },
            1 + (i % 5),
            i % 3 ? 'lnorth' : null
          ),
        ],
      };
    }
    const began = Date.now();
    const items = TV.itemsOf(many, PROJECT, s);
    TV.layout(items, PROJECT.lanes);
    expect(items).toHaveLength(2000);
    expect(Date.now() - began).toBeLessThan(500);
  });
});

describe('labels and the marks drawn', () => {
  test('a label may pass over its own dot, never another’s', () => {
    const marks = [
      { x: 0, w: 8, row: 0, owner: 'a' },
      { x: 60, w: 8, row: 0, owner: 'b' },
      { x: 300, w: 8, row: 0, owner: 'c' },
      { x: 60, w: 8, row: 1, owner: 'd' },
    ];
    const labels = [
      { owner: 'a', x: 2, w: 80, row: 0, priority: 50 },
      { owner: 'b', x: 70, w: 40, row: 0, priority: 10 },
      { owner: 'c', x: 310, w: 40, row: 0, priority: 10 },
      { owner: 'e', x: 0, w: 80, row: 1, priority: 10 },
    ];
    const kept = TV.placeLabels(labels, 6, marks).map((l) => l.owner);
    // a's label runs over b's dot, so it is hidden, though more significant;
    // b's then fits; e's runs over d's dot in its own row.
    expect(kept.sort()).toEqual(['b', 'c']);
  });
});
