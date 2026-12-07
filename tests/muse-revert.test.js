'use strict';

/**
 * Comparing a version with now and reverting to it, as plain data
 * (planning/the-muse.md §3 VR1–VR4, "M-400 details"; M-401 / #992): the words
 * added and removed in a text; what changed in an element, a class, a
 * schematic and the project, and nothing when nothing did; a revert's batch,
 * the present kept first with its name, then the thing through the save's own
 * checks, its index line and `mentions` in step, the 51st dropping the
 * oldest; and what was deleted since (a class, a lane, an epoch, a residence,
 * a photo, a point's element, a field) left out and named.
 *
 * Run: cd tests && npx jest muse-revert.test --verbose
 */

const revert = require('../public/apps/muse/js/revert.js');
const model = require('../public/apps/muse/js/model.js');
const classes = require('../public/apps/muse/js/classes.js');
const calendar = require('../public/apps/muse/js/calendar.js');

const PETER = 'muse_projects/p1/elements/el_peter';
const BORN = { key: 'f_born', label: 'Born', kind: 'date' };
const TITLE = { key: 'f_title', label: 'Title', kind: 'text' };

// A tree with one classification of characters: Royalty › King, and Knight.
function tree() {
  return classes.readTree(
    [
      {
        id: 'cf_rank',
        data: { type: 'character', name: 'Rank', multiple: true },
      },
    ],
    [
      {
        id: 'cl_royal',
        data: { classification: 'cf_rank', parent: null, depth: 1, name: 'Royalty' },
      },
      {
        id: 'cl_king',
        data: { classification: 'cf_rank', parent: 'cl_royal', depth: 2, name: 'King' },
      },
      {
        id: 'cl_knight',
        data: { classification: 'cf_rank', parent: null, depth: 1, name: 'Knight' },
      },
    ]
  );
}

// King Peter as stored, with his id and shard, made through the save's checks.
function peter(input = {}, over = {}) {
  const checked = model.checkElement(
    'character',
    { name: 'King Peter', bio: 'He rode north to war.', ...input },
    { defs: [BORN, TITLE], tree: tree(), elementType: liveType }
  ).value;
  return {
    id: 'el_peter',
    type: 'character',
    ...checked,
    images: [],
    primary: null,
    shard: '0',
    retired: false,
    createdAt: 1000,
    updatedAt: 2000,
    ...over,
  };
}

const LIVE = { el_sea: 'location', el_castle: 'location', el_war: 'epoch', el_ann: 'character' };
function liveType(id) {
  return LIVE[id] || null;
}

const context = (over = {}) => ({
  defs: [BORN, TITLE],
  tree: tree(),
  elementType: liveType,
  elementName: (id) => ({ el_sea: 'The Sea', el_castle: 'Cair', el_ann: 'Ann' })[id] || null,
  className: (id) => {
    const t = tree();
    return t.classes[id] ? classes.pathText(t, id) : null;
  },
  calendar: calendar.gregorian(),
  lanes: [{ id: 'ln_war', name: 'The war', element: null }],
  parentOf: () => null,
  photoExists: () => true,
  ...over,
});

const version = (snapshot, over = {}) => ({
  id: 'v_old',
  of: PETER,
  snapshot,
  name: 'Before the war',
  by: 'page',
  at: 500,
  ...over,
});

const plan = (snapshot, now, over = {}) =>
  revert.planRevert({
    projectId: 'p1',
    version: version(snapshot, over.version),
    current: now,
    keepId: 'v_keep',
    existing: over.existing || [{ id: 'v_old', at: 500 }],
    by: over.by || 'page',
    context: context(over.context),
  });

describe('which thing a version is of, and its name', () => {
  test('the project, an element, a class and a schematic', () => {
    expect(revert.thingOf('muse_projects/p1')).toEqual({ kind: 'project', id: null });
    expect(revert.thingOf(PETER)).toEqual({ kind: 'element', id: 'el_peter' });
    expect(revert.thingOf('muse_projects/p1/classes/cl_king')).toEqual({
      kind: 'class',
      id: 'cl_king',
    });
    expect(revert.thingOf('muse_projects/p1/schematics/sc_1')).toEqual({
      kind: 'schematic',
      id: 'sc_1',
    });
    expect(revert.thingOf('loom_worlds/w1')).toBeNull();
    expect(revert.thingOf('muse_projects/p1/relationships/r1')).toBeNull();
  });

  test('an unnamed connector version reads as kept before Claude changed it', () => {
    expect(revert.labelOf({ name: 'Draft', by: 'page' })).toBe('Draft');
    expect(revert.labelOf({ name: null, by: 'mcp' })).toBe('Kept before Claude changed it');
    expect(revert.labelOf({ name: null, by: 'page' })).toBe('Saved without a name');
  });

  test('the version that keeps the present is named after the one reverted to, within 100', () => {
    expect(revert.keepName('Before the war')).toBe('Before reverting to “Before the war”');
    const long = revert.keepName('x'.repeat(300));
    expect(long.length).toBeLessThanOrEqual(100);
    expect(long.endsWith('…”')).toBe(true);
  });
});

describe('words added and removed', () => {
  test('a word changed, one added, the rest the same', () => {
    expect(revert.wordDiff('He rode north to war.', 'The king rode south to war.')).toEqual([
      { op: 'del', text: 'He ' },
      { op: 'add', text: 'The king ' },
      { op: 'same', text: 'rode ' },
      { op: 'del', text: 'north' },
      { op: 'add', text: 'south' },
      { op: 'same', text: ' to war.' },
    ]);
  });

  test('a short word shared by two different sentences doesn’t split the change', () => {
    expect(
      revert.wordDiff('Rules from Brass. Feared by the sailors.', 'Rules from the deep.')
    ).toEqual([
      { op: 'same', text: 'Rules from ' },
      { op: 'del', text: 'Brass. Feared by the sailors.' },
      { op: 'add', text: 'the deep.' },
    ]);
  });

  test('the same text is one same run, and an empty one all added', () => {
    expect(revert.wordDiff('Alike.', 'Alike.')).toEqual([{ op: 'same', text: 'Alike.' }]);
    expect(revert.wordDiff('', 'New words')).toEqual([{ op: 'add', text: 'New words' }]);
    expect(revert.wordDiff('Old words', '')).toEqual([{ op: 'del', text: 'Old words' }]);
  });

  test('a long text changed throughout is shown removed and added, not word by word', () => {
    const a = Array.from({ length: 1200 }, (_, i) => 'a' + i).join(' ');
    const b = Array.from({ length: 1200 }, (_, i) => 'b' + i).join(' ');
    const runs = revert.wordDiff(a, b);
    expect(runs).toEqual([
      { op: 'del', text: a },
      { op: 'add', text: b },
    ]);
  });
});

describe('what changed since a version', () => {
  test('an element: only the parts that changed, a text by its words, a date in the calendar', () => {
    const then = peter({ fields: { f_born: { year: 1200 }, f_title: 'Prince' } });
    const now = peter({
      bio: 'He rode south to war.',
      fields: { f_born: { year: 1201 }, f_title: 'Prince' },
      classes: ['cl_king'],
    });
    const changes = revert.compare('element', then, now, context());
    expect(changes.map((c) => c.key)).toEqual(['bio', 'fields.f_born', 'classes']);
    expect(changes[0].words).toEqual([
      { op: 'same', text: 'He rode ' },
      { op: 'del', text: 'north' },
      { op: 'add', text: 'south' },
      { op: 'same', text: ' to war.' },
    ]);
    expect(changes[1]).toMatchObject({ label: 'Born', before: '1200 CE', after: '1201 CE' });
    expect(changes[2]).toMatchObject({
      label: 'Classes',
      before: '',
      after: 'Rank › Royalty › King',
    });
  });

  test('photos are compared by their ids, and a deleted class is named so', () => {
    const then = { ...peter(), images: ['img_a', 'img_b'], primary: 'img_a', classes: ['cl_gone'] };
    const now = { ...peter(), images: ['img_b'], primary: 'img_b', classes: [] };
    const changes = revert.compare('element', then, now, context());
    expect(changes.find((c) => c.key === 'classes').before).toBe('a deleted class');
    expect(changes.find((c) => c.key === 'photos')).toMatchObject({
      before: '2 photos',
      after: '1 photo',
      photos: {
        before: { images: ['img_a', 'img_b'], primary: 'img_a' },
        after: { images: ['img_b'], primary: 'img_b' },
      },
    });
  });

  test('nothing, when nothing changed (times aside)', () => {
    expect(revert.compare('element', peter(), peter({}, { updatedAt: 9999 }), context())).toEqual(
      []
    );
  });

  test('a class, a schematic and the project', () => {
    expect(
      revert
        .compare(
          'class',
          { name: 'King', description: 'Who rules.', images: [], primary: null },
          { name: 'Kings', description: 'Who rules.', images: [], primary: null },
          context()
        )
        .map((c) => c.key)
    ).toEqual(['name']);
    const points = revert.compare(
      'schematic',
      { name: 'Keep', image: 'img_a', points: [{ id: 'p1', name: 'Hall', link: 'el_castle' }] },
      { name: 'Keep', image: 'img_a', points: [{ id: 'p1', name: 'Great hall', link: null }] },
      context()
    );
    expect(points.map((c) => c.key)).toEqual(['points']);
    expect(points[0].before).toBe('1. Hall → Cair');
    const project = revert.compare(
      'project',
      { title: 'Narnia', short: '', summary: 'A land.', lanes: [] },
      {
        title: 'Narnia',
        short: '',
        summary: 'A cold land.',
        lanes: [{ id: 'ln_war', name: 'The war' }],
      },
      context()
    );
    expect(project.map((c) => c.key)).toEqual(['summary', 'lanes']);
    expect(project[1].after).toBe('The war');
  });
});

describe('reverting an element', () => {
  test('keeps the present first, then the element as kept, its index line and mentions in step', () => {
    const then = peter({ bio: 'He loved [the sea](muse:el/el_sea).', classes: ['cl_king'] });
    const now = peter({ bio: 'He rode south.', aliases: ['Pete'] });
    const done = plan(then, now);
    expect(done.error).toBeUndefined();
    expect(done.left).toEqual([]);
    expect(done.kept).toBe('v_keep');
    const [keep, update, line] = done.writes;
    expect(keep).toMatchObject({
      op: 'set',
      path: 'muse_projects/p1/versions/v_keep',
      data: { of: PETER, name: 'Before reverting to “Before the war”', by: 'page' },
    });
    expect(keep.data.snapshot.bio).toBe('He rode south.');
    expect(keep.data.snapshot.id).toBeUndefined();
    expect(update).toMatchObject({
      op: 'update',
      path: PETER,
      data: {
        name: 'King Peter',
        aliases: [],
        bio: 'He loved [the sea](muse:el/el_sea).',
        mentions: ['el_sea'],
        classes: ['cl_king'],
        first: 'He loved the sea.',
        images: [],
        primary: null,
      },
    });
    expect(model.NOW).toBeDefined();
    expect(update.data.updatedAt).toBe(model.NOW);
    expect(line).toEqual({
      op: 'merge',
      path: 'muse_projects/p1/index/0',
      data: {
        entries: { el_peter: model.entryOf({ ...now, ...update.data }) },
        last: 'el_peter',
      },
    });
    expect(line.data.entries.el_peter.classes).toEqual(['cl_king']);
  });

  test('the connector keeps the present as mcp', () => {
    const done = plan(peter(), peter({ bio: 'Changed.' }), { by: 'mcp' });
    expect(done.writes[0].data.by).toBe('mcp');
  });

  test('with 50 versions kept, the oldest goes in the same batch', () => {
    const existing = Array.from({ length: 50 }, (_, i) => ({ id: 'v' + i, at: (i + 1) * 10 }));
    const done = plan(peter(), peter({ bio: 'Changed.' }), { existing });
    expect(done.dropped).toEqual(['v0']);
    expect(done.writes.filter((w) => w.op === 'delete')).toEqual([
      { op: 'delete', path: 'muse_projects/p1/versions/v0' },
    ]);
  });

  test('a retired element stays retired, and has no index line written', () => {
    const done = plan(peter(), peter({ bio: 'Changed.' }, { retired: true }));
    expect(done.writes.map((w) => w.op)).toEqual(['set', 'update']);
    expect(done.left).toEqual(['It stays retired: bring it back to list it again.']);
  });

  test('a class, photos and a field deleted since are left out, and said', () => {
    const then = {
      ...peter({ classes: ['cl_king'] }),
      classes: ['cl_king', 'cl_gone'],
      fields: { f_title: 'Prince', f_removed: 'x' },
      images: ['img_a', 'img_gone'],
      primary: 'img_gone',
    };
    const done = plan(then, peter(), {
      context: { photoExists: (id) => id !== 'img_gone' },
    });
    expect(done.error).toBeUndefined();
    const update = done.writes[1].data;
    expect(update.classes).toEqual(['cl_king']);
    expect(update.fields).toEqual({ f_title: 'Prince' });
    expect(update.images).toEqual(['img_a']);
    expect(update.primary).toBe('img_a');
    expect(done.left).toEqual([
      'A field no longer in the project was left out.',
      'A class deleted since was left out.',
      'A photo deleted from the studio since was left out.',
    ]);
  });

  test('a residence no longer a location is left out', () => {
    const then = peter({ residence: 'el_castle' });
    const done = plan({ ...then, residence: 'el_razed' }, peter());
    expect(done.writes[1].data.residence).toBeNull();
    expect(done.left).toEqual(['Its residence is no longer a location here, so it has none.']);
  });

  test('an event’s lane and epoch removed since are left out; its date comes back', () => {
    const battle = (input, over = {}) => ({
      id: 'el_battle',
      type: 'event',
      ...model.checkElement(
        'event',
        { name: 'The Battle', ...input },
        {
          lanes: [
            { id: 'ln_war', name: 'The war' },
            { id: 'ln_old', name: 'Old' },
          ],
          elementType: (id) => (id === 'el_war' || id === 'el_old' ? 'epoch' : null),
        }
      ).value,
      images: [],
      primary: null,
      shard: '0',
      retired: false,
      ...over,
    });
    const then = battle({ when: { year: 1000 }, lane: 'ln_old', partOf: 'el_old' });
    const now = battle({ when: { year: 1005 }, lane: 'ln_war', partOf: 'el_war' });
    const done = revert.planRevert({
      projectId: 'p1',
      version: version(then, { of: 'muse_projects/p1/elements/el_battle' }),
      current: now,
      keepId: 'v_keep',
      existing: [],
      by: 'page',
      context: context(),
    });
    expect(done.error).toBeUndefined();
    expect(done.writes[1].data).toMatchObject({
      when: { year: 1000 },
      lane: null,
      partOf: null,
    });
    expect(done.writes[1].data.timeline[0]).toMatchObject({ when: { year: 1000 }, lane: null });
    expect(done.left).toEqual([
      'Its lane was removed since, so it is in none.',
      'The epoch it was part of is no longer here, so it is part of none.',
    ]);
  });

  test('a version of another type of element is refused', () => {
    const done = plan({ ...peter(), type: 'location' }, peter());
    expect(done.error).toBe('That version is of another type of element.');
  });

  test('nothing to revert when the thing is gone', () => {
    expect(plan(peter(), null).error).toBe('It is no longer there.');
  });
});

describe('reverting a class, a schematic and the project', () => {
  test('a class: its name and description back, a gone photo left out', () => {
    const t = tree();
    const done = revert.planRevert({
      projectId: 'p1',
      version: version(
        {
          name: 'Kings',
          description: 'See [Ann](muse:el/el_ann).',
          images: ['img_gone'],
          primary: 'img_gone',
        },
        { of: 'muse_projects/p1/classes/cl_king' }
      ),
      current: { ...t.classes.cl_king, id: 'cl_king', description: '', images: [], primary: null },
      keepId: 'v_keep',
      existing: [],
      by: 'page',
      context: context({ photoExists: () => false }),
    });
    expect(done.error).toBeUndefined();
    expect(done.writes[1]).toMatchObject({
      op: 'update',
      path: 'muse_projects/p1/classes/cl_king',
      data: {
        name: 'Kings',
        description: 'See [Ann](muse:el/el_ann).',
        mentions: ['el_ann'],
        images: [],
        primary: null,
      },
    });
    expect(done.left).toEqual(['A photo deleted from the studio since was left out.']);
  });

  test('a class whose old name a sibling has taken keeps its name', () => {
    const t = tree();
    const done = revert.planRevert({
      projectId: 'p1',
      version: version(
        { name: 'Royalty', description: 'Old.', images: [], primary: null },
        { of: 'muse_projects/p1/classes/cl_knight' }
      ),
      current: { ...t.classes.cl_knight, id: 'cl_knight', description: '', images: [] },
      keepId: 'v_keep',
      existing: [],
      by: 'page',
      context: context(),
    });
    expect(done.writes[1].data.name).toBeUndefined();
    expect(done.writes[1].data.description).toBe('Old.');
    expect(done.left[0]).toMatch(/^Its name was left as it is now: /);
  });

  test('a schematic: its points back, a link to a gone element made none', () => {
    const done = revert.planRevert({
      projectId: 'p1',
      version: version(
        {
          element: 'el_castle',
          name: 'Keep',
          image: 'img_a',
          points: [
            { id: 'p1', name: 'Hall', description: '', x: 0.1, y: 0.2, link: 'el_castle' },
            { id: 'p2', name: 'Crypt', description: '', x: 0.5, y: 0.5, link: 'el_razed' },
          ],
        },
        { of: 'muse_projects/p1/schematics/sc_1' }
      ),
      current: { id: 'sc_1', element: 'el_castle', name: 'Keep', image: 'img_a', points: [] },
      keepId: 'v_keep',
      existing: [],
      by: 'page',
      context: context(),
    });
    expect(done.writes[1].data.points.map((p) => p.link)).toEqual(['el_castle', null]);
    expect(done.writes[1].data.links).toEqual(['el_castle']);
    expect(done.left).toEqual([
      'A point linked to an element no longer here is now linked to none.',
    ]);
  });

  test('the project: its text, fields, lanes and calendar back, with what follows', () => {
    const done = revert.planRevert({
      projectId: 'p1',
      version: version(
        {
          owner: 'ann',
          title: 'Narnia',
          short: 'A land',
          summary: 'Old.',
          cover: null,
          fields: { character: [BORN] },
          lanes: [{ id: 'ln_old', name: 'Old', element: 'el_razed' }],
        },
        { of: 'muse_projects/p1' }
      ),
      current: {
        owner: 'ann',
        title: 'Narnia!',
        short: 'A land',
        summary: 'New.',
        cover: null,
        fields: { character: [BORN, TITLE] },
        lanes: [{ id: 'ln_war', name: 'The war', element: null }],
        calendar: { months: [] },
      },
      keepId: 'v_keep',
      existing: [],
      by: 'mcp',
      context: context(),
    });
    expect(done.error).toBeUndefined();
    expect(done.writes[1]).toMatchObject({
      op: 'update',
      path: 'muse_projects/p1',
      data: {
        title: 'Narnia',
        summary: 'Old.',
        fields: { character: [BORN] },
        lanes: [{ id: 'ln_old', name: 'Old', element: null }],
        calendar: model.DELETE,
      },
    });
    expect(done.followUp).toEqual({ removedLanes: ['ln_war'], fieldTypes: ['character'] });
    expect(done.left).toEqual([
      'A lane linked to an element no longer here is now linked to none.',
    ]);
  });
});
