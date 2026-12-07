'use strict';

/**
 * The Markdown export's pages (planning/the-muse.md §3 MU3, MU5; M-403 /
 * #994), as pure functions: safe and unique file names, every link rewritten
 * to a relative path that is in the zip, retired and missing links, and each
 * type's front matter and text. No emulator: ./muse-export.test.js zips a
 * real project.
 *
 * Run: cd tests && npx jest muse-export-pages --verbose
 */

const yaml = require('js-yaml');
const pages = require('../functions/muse/export');
const calendar = require('../functions/muse/calendar');
const classes = require('../functions/muse/classes');
const { createZip, readZip } = require('../functions/muse/zip');
const { PassThrough } = require('stream');

// The front matter of a page, read back as YAML, and its text after it.
function split(page) {
  const m = /^---\n([\s\S]*?)\n---\n\n?([\s\S]*)$/.exec(page);
  if (!m) throw new Error(`No front matter in:\n${page}`);
  return { front: yaml.load(m[1]), body: m[2] };
}

// Every relative link (and image) in a page, resolved against its folder and
// decoded: the paths in the zip it points to.
function targets(from, page) {
  const out = [];
  const re = /!?\[(?:[^\]\\]|\\.)*\]\(([^)\s]+)\)/g;
  let m;
  while ((m = re.exec(page))) {
    const href = m[1];
    if (/^[a-z]+:/i.test(href)) {
      out.push(href);
      continue;
    }
    const parts = from.split('/').slice(0, -1);
    decodeURIComponent(href)
      .split('/')
      .forEach((seg) => {
        if (seg === '..') parts.pop();
        else if (seg !== '.') parts.push(seg);
      });
    out.push(parts.join('/'));
  }
  return out;
}

// A small court: live elements of every type, a retired one, two that share
// a name, a class tree, a schematic, photos and relationships with times.
function court() {
  const cal = calendar.of({});
  const tree = classes.readTree(
    [{ id: 'cf_arms', data: { type: 'object', name: 'Weapons', multiple: false } }],
    [
      {
        id: 'cl_sword',
        data: {
          classification: 'cf_arms',
          name: 'Sword',
          depth: 1,
          description: 'A long blade. Like [Brand](muse:el/el_brand).',
        },
      },
      {
        id: 'cl_long',
        data: { classification: 'cf_arms', parent: 'cl_sword', name: 'Longsword', depth: 2 },
      },
    ]
  );
  const project = {
    id: 'p1',
    title: 'The Drowned Court',
    short: 'Tides and bells',
    summary:
      'Ruled by [the king](muse:el/el_peter). Swords: [swords](muse:cl/cl_sword). [Nobody](muse:el/el_gone).',
    cover: 'img_cover',
    fields: {
      character: [
        { key: 'born', label: 'Born', kind: 'date', timeline: true },
        { key: 'title', label: 'Title', kind: 'text' },
        { key: 'liege', label: 'Liege', kind: 'element' },
        { key: 'age', label: 'Age', kind: 'number' },
      ],
    },
    lanes: [{ id: 'north', name: 'North front', element: 'el_sea' }],
  };
  const elements = {
    el_peter: {
      id: 'el_peter',
      type: 'character',
      name: 'King Peter',
      aliases: ['The Drowned King', 'Pete'],
      bio: 'Rules from [Old Brass](muse:el/el_sea).\n\nOnce served [Old Tom](muse:el/el_tom) and [a ghost](muse:el/el_gone).',
      appearance: 'A crown of coral.',
      residence: 'el_sea',
      fields: { born: { year: 1180 }, title: 'King: of *all*', liege: 'el_tom', age: 40 },
      images: ['img_a', 'img_b', 'img_lost'],
      primary: 'img_b',
      retired: false,
    },
    el_peter2: { id: 'el_peter2', type: 'character', name: 'king peter', bio: '', retired: false },
    el_marta: {
      id: 'el_marta',
      type: 'character',
      name: 'Marta',
      bio: 'Keeps the court.',
      retired: false,
    },
    el_sea: {
      id: 'el_sea',
      type: 'location',
      name: 'The Sunken City: Old/Brass',
      bio: 'Bells.',
      retired: false,
    },
    el_brand: {
      id: 'el_brand',
      type: 'object',
      name: 'Brand',
      classes: ['cl_long'],
      retired: false,
    },
    el_idea: { id: 'el_idea', type: 'concept', name: 'The Tide', retired: false },
    el_crows: { id: 'el_crows', type: 'faction', name: 'The Crows', retired: false },
    el_war: {
      id: 'el_war',
      type: 'epoch',
      name: 'The Border War',
      when: { from: { year: 1190 }, to: { year: 1210 } },
      significance: 5,
      retired: false,
    },
    el_ford: {
      id: 'el_ford',
      type: 'event',
      name: 'Battle of the Ford',
      when: { year: 1195 },
      significance: 4,
      lane: 'north',
      partOf: 'el_war',
      retired: false,
    },
    el_tom: {
      id: 'el_tom',
      type: 'character',
      name: 'Old Tom',
      bio: 'Knew [King Peter](muse:el/el_peter).',
      retired: true,
    },
  };
  const own = (el) => [
    {
      key: null,
      when: el.when,
      significance: el.significance,
      lane: el.lane || null,
      partOf: el.partOf || null,
    },
  ];
  const entries = {};
  Object.values(elements)
    .filter((e) => !e.retired)
    .forEach((e) => {
      entries[e.id] = {
        type: e.type,
        name: e.name,
        aliases: e.aliases || [],
        classes: e.classes || [],
        timeline: e.when
          ? own(e)
          : e.id === 'el_peter'
            ? [{ key: 'born', when: { year: 1180 }, significance: 3, lane: null }]
            : [],
      };
    });
  const named = new Map(
    Object.values(elements).map((e) => [e.id, { name: e.name, type: e.type, retired: e.retired }])
  );
  const rels = [
    {
      id: 'r1',
      a: 'el_marta',
      b: 'el_peter',
      aToB: 'mother of',
      bToA: 'son of',
      description: 'Raised him.',
      when: { year: 1180 },
    },
    {
      id: 'r2',
      a: 'el_peter',
      b: 'el_ford',
      aToB: 'fought in',
      bToA: 'fought by',
      description: '',
    },
    { id: 'r3', a: 'el_peter', b: 'el_tom', aToB: 'squire of', bToA: 'knight of', description: '' },
  ];
  const plans = [
    {
      id: 'sc1',
      element: 'el_sea',
      name: 'Ground floor',
      order: 0,
      image: 'img_a',
      points: [
        { id: 'pt1', name: 'Throne', description: 'Coral.', x: 0.5, y: 0.5, link: 'el_peter' },
        { id: 'pt2', name: '', description: '', x: 0.2, y: 0.2, link: null },
        { id: 'pt3', name: 'Crypt', description: '', x: 0.1, y: 0.9, link: 'el_gone' },
      ],
    },
  ];
  const images = new Map([
    ['img_a', { title: 'Peter: young', ext: 'png' }],
    ['img_b', { title: 'Peter: young', ext: 'webp' }],
    ['img_cover', { title: 'Cover', ext: 'jpg' }],
  ]);
  const paths = pages.planPaths({
    elements: Object.values(elements),
    tree,
    schematics: plans,
    images: [...images].map(([id, r]) => ({ id, ...r })),
  });
  const ctx = {
    project,
    cal,
    entries,
    named,
    tree,
    paths,
    images,
    relsOf: (id) => rels.filter((r) => r.a === id || r.b === id),
    schematicsOf: (id) => plans.filter((s) => s.element === id),
  };
  return { ctx, elements, plans, tree, paths };
}

// Every page of the court, by its path.
function allPages({ ctx, elements, plans, tree, paths }) {
  const out = new Map();
  out.set('README.md', pages.readmePage(ctx, { exportedAt: '2026-12-07' }));
  Object.values(elements).forEach((el) => out.set(paths.el.get(el.id), pages.elementPage(el, ctx)));
  classes.classificationsOf(tree).forEach((c) => {
    out.set(paths.cf.get(c.id), pages.classificationPage(c.id, ctx));
    classes
      .flatten(tree, c.id)
      .forEach((k) => out.set(paths.cl.get(k.id), pages.classPage(k.id, ctx)));
  });
  plans.forEach((s) =>
    out.set(paths.sc.get(s.id), pages.schematicPage(s, ctx, { pinned: paths.pins.has(s.id) }))
  );
  out.set('Timeline.md', pages.timelinePage(ctx));
  return out;
}

describe('file names', () => {
  test('a name made safe: what file systems and note apps refuse becomes a space', () => {
    expect(pages.safeName('The Sunken City: Old/Brass')).toBe('The Sunken City Old Brass');
    expect(pages.safeName('a\\b*c?d"e<f>g|h#i^j[k]l')).toBe('a b c d e f g h i j k l');
    expect(pages.safeName('  ..hidden.  ')).toBe('hidden');
    expect(pages.safeName('Tab\there\nnewline')).toBe('Tab here newline');
    expect(pages.safeName('')).toBe('Untitled');
    expect(pages.safeName('???', 'Image')).toBe('Image');
    expect(pages.safeName('CON')).toBe('CON_');
    expect(pages.safeName('Ária Ö')).toBe('Ária Ö');
    const long = pages.safeName('x'.repeat(200));
    expect(Array.from(long)).toHaveLength(80);
  });

  test('names in a folder are unique however they are cased, a number added', () => {
    const taken = new Set();
    expect(pages.uniqueName('Aria', '.md', taken)).toBe('Aria.md');
    expect(pages.uniqueName('aria', '.md', taken)).toBe('aria 2.md');
    expect(pages.uniqueName('ARIA', '.md', taken)).toBe('ARIA 3.md');
    expect(pages.uniqueName('Aria', '.png', taken)).toBe('Aria.png');
  });

  test('every page has its folder: groups, Retired, Classes, Schematics, images', () => {
    const { paths } = court();
    expect(paths.el.get('el_peter')).toBe('Characters/King Peter.md');
    expect(paths.el.get('el_peter2')).toBe('Characters/king peter 2.md');
    expect(paths.el.get('el_sea')).toBe('Locations/The Sunken City Old Brass.md');
    expect(paths.el.get('el_crows')).toBe('Factions/The Crows.md');
    expect(paths.el.get('el_brand')).toBe('Objects/Brand.md');
    expect(paths.el.get('el_idea')).toBe('Concepts/The Tide.md');
    expect(paths.el.get('el_ford')).toBe('Events/Battle of the Ford.md');
    expect(paths.el.get('el_war')).toBe('Epochs/The Border War.md');
    expect(paths.el.get('el_tom')).toBe('Retired/Old Tom.md');
    expect(paths.cf.get('cf_arms')).toBe('Classes/Weapons.md');
    expect(paths.cl.get('cl_sword')).toBe('Classes/Weapons/Sword.md');
    expect(paths.cl.get('cl_long')).toBe('Classes/Weapons/Longsword.md');
    expect(paths.sc.get('sc1')).toBe('Schematics/The Sunken City Old Brass - Ground floor.md');
    expect(paths.img.get('img_a')).toBe('images/Peter young.png');
    expect(paths.img.get('img_b')).toBe('images/Peter young.webp');
    expect(paths.img.get('img_cover')).toBe('images/Cover.jpg');
    // A schematic with points and a picture also has its picture with the pins drawn on.
    expect(paths.pins.get('sc1')).toBe('images/The Sunken City Old Brass - Ground floor.jpg');
    // Every path is different.
    const all = [].concat(
      ...['el', 'cf', 'cl', 'sc', 'img', 'pins'].map((k) => [...paths[k].values()])
    );
    expect(new Set(all.map((p) => p.toLowerCase())).size).toBe(all.length);
  });

  test('every page is in a folder, so none takes README.md or Timeline.md', () => {
    const paths = pages.planPaths({
      elements: [{ id: 'a', type: 'concept', name: 'README' }],
      tree: null,
    });
    expect(paths.el.get('a')).toBe('Concepts/README.md');
    const top = pages.planPaths({ elements: [], tree: null });
    expect(top.el.size).toBe(0);
  });
});

describe('links', () => {
  test('relative paths between pages, with spaces and brackets written as %-codes', () => {
    expect(pages.relPath('Characters/Aria.md', 'Characters/Bob.md')).toBe('Bob.md');
    expect(pages.relPath('Characters/Aria.md', 'Locations/The Keep.md')).toBe(
      '../Locations/The%20Keep.md'
    );
    expect(pages.relPath('README.md', 'Characters/Aria (old).md')).toBe(
      'Characters/Aria%20%28old%29.md'
    );
    expect(pages.relPath('Classes/Weapons/Sword.md', 'Classes/Weapons.md')).toBe('../Weapons.md');
    expect(pages.relPath('Classes/Weapons/Sword.md', 'images/a.png')).toBe('../../images/a.png');
  });

  test('a muse: link becomes a relative one; to a retired element its Retired/ page; to something gone, its words', () => {
    const { paths } = court();
    const text =
      'From [Old Brass](muse:el/el_sea), once [Old Tom](muse:el/el_tom)’s, not [a ghost](muse:el/el_gone); a [sword](muse:cl/cl_sword), a [lost class](muse:cl/cl_gone). [Web](https://example.com) stays.';
    expect(pages.rewriteLinks(text, 'Characters/King Peter.md', paths)).toBe(
      'From [Old Brass](../Locations/The%20Sunken%20City%20Old%20Brass.md), once [Old Tom](../Retired/Old%20Tom.md)’s, not a ghost; a [sword](../Classes/Weapons/Sword.md), a lost class. [Web](https://example.com) stays.'
    );
  });

  test('every link in every page goes to a file in the zip', () => {
    const c = court();
    const all = allPages(c);
    const files = new Set(
      [...all.keys()].concat([...c.paths.img.values()], [...c.paths.pins.values()])
    );
    let count = 0;
    all.forEach((page, from) => {
      targets(from, page).forEach((to) => {
        count += 1;
        expect({ from, to, there: files.has(to) }).toEqual({ from, to, there: true });
      });
      expect(page).not.toMatch(/muse:(el|cl)\//);
    });
    expect(count).toBeGreaterThan(40);
  });
});

describe('front matter', () => {
  test('YAML that reads back: text quoted, numbers bare, empty values left out', () => {
    const text = pages.frontMatter({
      type: 'character',
      aliases: ['Pete', 'The "King"'],
      classes: [],
      fields: { Born: '1180 CE', 'Age: years': 40, yes: 'no', Empty: '' },
      none: null,
      retired: true,
    });
    expect(text.startsWith('---\n') && text.endsWith('---\n')).toBe(true);
    expect(yaml.load(text.slice(4, -4))).toEqual({
      type: 'character',
      aliases: ['Pete', 'The "King"'],
      fields: { Born: '1180 CE', 'Age: years': 40, yes: 'no' },
      retired: true,
    });
  });
});

describe('pages', () => {
  test('a character: front matter, then photos, bio, details, appearance, relationships and events', () => {
    const { ctx, elements } = court();
    const page = pages.elementPage(elements.el_peter, ctx);
    const { front, body } = split(page);
    expect(front).toEqual({
      type: 'character',
      aliases: ['The Drowned King', 'Pete'],
      residence: 'The Sunken City: Old/Brass',
      Born: '1180 CE',
      Title: 'King: of *all*',
      Liege: 'Old Tom',
      Age: 40,
    });
    // Fields are properties of their own, after the element's own: Obsidian and Craft read them.
    expect(Object.keys(front)).toEqual([
      'type',
      'aliases',
      'residence',
      'Born',
      'Title',
      'Liege',
      'Age',
    ]);
    expect(body).toMatch(
      /^# King Peter\n\n\*Character\*  \nAlso called The Drowned King, Pete\.\n\n/
    );
    // The primary photo first; one no longer in the studio left out.
    expect(body).toContain(
      '![Peter: young](../images/Peter%20young.webp)\n\n![Peter: young](../images/Peter%20young.png)'
    );
    expect(body).toContain(
      'Rules from [Old Brass](../Locations/The%20Sunken%20City%20Old%20Brass.md).'
    );
    expect(body).toContain('and a ghost.');
    expect(body).toContain(
      '## Details\n\n- **Residence:** [The Sunken City: Old/Brass](../Locations/The%20Sunken%20City%20Old%20Brass.md)\n- **Born:** 1180 CE\n- **Title:** King: of \\*all\\*\n- **Liege:** [Old Tom](../Retired/Old%20Tom.md)\n- **Age:** 40'
    );
    expect(body).toContain('## Appearance\n\nA crown of coral.');
    expect(body).toContain(
      '## Relationships\n\n- fought in [Battle of the Ford](../Events/Battle%20of%20the%20Ford.md)\n- son of [Marta](Marta.md) (1180 CE). Raised him.\n- squire of [Old Tom](../Retired/Old%20Tom.md)'
    );
    expect(body).toContain(
      '## Events\n\n- [Battle of the Ford](../Events/Battle%20of%20the%20Ford.md) — 1195 CE'
    );
  });

  test("a field named like one of the element's own properties is told apart", () => {
    const c = court();
    c.ctx.project.fields.character.push(
      { key: 'kind', label: 'Type', kind: 'text' },
      { key: 'home', label: 'residence', kind: 'text' },
      { key: 'kind2', label: 'Type (field)', kind: 'text' }
    );
    Object.assign(c.elements.el_peter.fields, { kind: 'Merfolk', home: 'Reef', kind2: 'Royal' });
    const { front } = split(pages.elementPage(c.elements.el_peter, c.ctx));
    expect(front).toMatchObject({
      type: 'character',
      residence: 'The Sunken City: Old/Brass',
      'Type (field)': 'Merfolk',
      'residence (field)': 'Reef',
      'Type (field) (field)': 'Royal',
    });
  });

  test('a character with nothing written has only its name and type', () => {
    const { ctx, elements } = court();
    const page = pages.elementPage(elements.el_peter2, ctx);
    expect(split(page)).toEqual({
      front: { type: 'character' },
      body: '# king peter\n\n*Character*\n',
    });
  });

  test('an event and an epoch: their date, significance, lane and parts', () => {
    const { ctx, elements } = court();
    const ford = split(pages.elementPage(elements.el_ford, ctx));
    expect(ford.front).toEqual({
      type: 'event',
      when: '1195 CE',
      significance: 4,
      lane: 'North front',
      partOf: 'The Border War',
    });
    expect(ford.body).toContain(
      '## Details\n\n- **When:** 1195 CE\n- **Significance:** 4 of 5 (Major)\n- **Lane:** North front\n- **Part of:** [The Border War](../Epochs/The%20Border%20War.md)'
    );
    expect(ford.body).toContain(
      '## Relationships\n\n- fought by [King Peter](../Characters/King%20Peter.md)'
    );

    const war = split(pages.elementPage(elements.el_war, ctx));
    expect(war.front).toEqual({ type: 'epoch', when: '1190 CE – 1210 CE', significance: 5 });
    expect(war.body).toContain(
      '## Parts\n\n- [Battle of the Ford](../Events/Battle%20of%20the%20Ford.md) — 1195 CE'
    );
  });

  test('a location lists its schematics and the events in its lane', () => {
    const { ctx, elements } = court();
    const sea = split(pages.elementPage(elements.el_sea, ctx));
    expect(sea.front).toEqual({ type: 'location' });
    expect(sea.body).toContain(
      '## Events\n\n- [Battle of the Ford](../Events/Battle%20of%20the%20Ford.md) — 1195 CE'
    );
    expect(sea.body).toContain(
      '## Schematics\n\n- [Ground floor](../Schematics/The%20Sunken%20City%20Old%20Brass%20-%20Ground%20floor.md)'
    );
  });

  test('an object with classes, a faction and a concept', () => {
    const { ctx, elements } = court();
    const brand = split(pages.elementPage(elements.el_brand, ctx));
    expect(brand.front).toEqual({ type: 'object', classes: ['Weapons › Sword › Longsword'] });
    expect(brand.body).toContain(
      'Classes: [Weapons › Sword › Longsword](../Classes/Weapons/Longsword.md)'
    );
    expect(split(pages.elementPage(elements.el_crows, ctx)).front).toEqual({ type: 'faction' });
    expect(split(pages.elementPage(elements.el_idea, ctx)).front).toEqual({ type: 'concept' });
  });

  test('a retired element says so, and its links still work from Retired/', () => {
    const { ctx, elements } = court();
    const tom = split(pages.elementPage(elements.el_tom, ctx));
    expect(tom.front).toEqual({ type: 'character', retired: true });
    expect(tom.body).toContain('*Character, retired*');
    expect(tom.body).toContain('Knew [King Peter](../Characters/King%20Peter.md).');
    expect(tom.body).toContain('- knight of [King Peter](../Characters/King%20Peter.md)');
  });

  test('a class, its classification, a schematic and the timeline', () => {
    const { ctx } = court();
    const sword = split(pages.classPage('cl_sword', ctx));
    expect(sword.front).toEqual({
      type: 'class',
      classification: 'Weapons',
      of: 'objects',
      path: 'Weapons › Sword',
    });
    expect(sword.body).toContain('[Weapons](../Weapons.md)');
    expect(sword.body).toContain('A long blade. Like [Brand](../../Objects/Brand.md).');
    expect(sword.body).toContain('## Subclasses\n\n- [Longsword](Longsword.md)');
    expect(sword.body).toContain('## Beneath it\n\n- [Brand](../../Objects/Brand.md)');
    const long = split(pages.classPage('cl_long', ctx));
    expect(long.front.parent).toBe('Sword');
    expect(long.body).toContain('## In it\n\n- [Brand](../../Objects/Brand.md)');

    const kind = split(pages.classificationPage('cf_arms', ctx));
    expect(kind.front).toEqual({ type: 'classification', of: 'objects', multiple: false });
    expect(kind.body).toContain(
      '- [Sword](Weapons/Sword.md)\n  - [Longsword](Weapons/Longsword.md)'
    );

    const plan = split(pages.schematicPage(court().plans[0], ctx));
    expect(plan.front).toEqual({ type: 'schematic', of: 'The Sunken City: Old/Brass', points: 3 });
    expect(plan.body).toContain('![Peter: young](../images/Peter%20young.png)');
    expect(plan.body).toContain(
      '## Points\n\n1. **Throne** — [King Peter](../Characters/King%20Peter.md). Coral.\n2. **Point 2**\n3. **Crypt** — Something no longer there'
    );

    // With its picture's pins drawn on: that picture, and a link to the plain one.
    const pinned = split(pages.schematicPage(court().plans[0], ctx, { pinned: true }));
    expect(pinned.front).toEqual(plan.front);
    expect(pinned.body).toContain(
      '![Ground floor, its points numbered](../images/The%20Sunken%20City%20Old%20Brass%20-%20Ground%20floor.jpg)\n\n[The picture without its pins](../images/Peter%20young.png)'
    );
    expect(pinned.body).not.toContain('![Peter: young]');
    expect(pinned.body).toContain('## Points\n\n1. **Throne**');

    const line = split(pages.timelinePage(ctx));
    expect(line.front).toEqual({ type: 'timeline', items: 3 });
    expect(line.body).toBe(
      [
        '# Timeline',
        '',
        '## 1180 CE',
        '',
        '- **1180 CE** — [King Peter](Characters/King%20Peter.md): Born · 3 of 5 (Ordinary)',
        '',
        '## 1190 CE',
        '',
        '- **1190 CE – 1210 CE** — [The Border War](Epochs/The%20Border%20War.md) · 5 of 5 (Defining)',
        '',
        '## 1195 CE',
        '',
        '- **1195 CE** — [Battle of the Ford](Events/Battle%20of%20the%20Ford.md) · 4 of 5 (Major) · North front',
        '',
      ].join('\n')
    );
  });

  test('the README: the cover, summary and contents', () => {
    const { ctx } = court();
    const readme = split(pages.readmePage(ctx, { exportedAt: '2026-12-07' }));
    expect(readme.front).toEqual({
      title: 'The Drowned Court',
      short: 'Tides and bells',
      calendar: 'Gregorian',
      exported: '2026-12-07',
    });
    expect(readme.body).toMatch(
      /^# The Drowned Court\n\n!\[Cover\]\(images\/Cover\.jpg\)\n\n\*Tides and bells\*\n\n/
    );
    expect(readme.body).toContain(
      'Ruled by [the king](Characters/King%20Peter.md). Swords: [swords](Classes/Weapons/Sword.md). Nobody.'
    );
    expect(readme.body).toContain(
      '### Characters\n\n- [King Peter](Characters/King%20Peter.md)\n- [king peter](Characters/king%20peter%202.md)\n- [Marta](Characters/Marta.md)'
    );
    expect(readme.body).toContain('### Classes\n\n- [Weapons](Classes/Weapons.md)');
    expect(readme.body).toContain('### Timeline\n\n- [Timeline](Timeline.md)');
    expect(readme.body).toContain('### Retired\n\n- [Old Tom](Retired/Old%20Tom.md)');
    expect(readme.body).not.toContain('Old Tom](Characters');
  });
});

describe('the zip', () => {
  test('files written in turn read back whole, text deflated and images stored', async () => {
    const out = new PassThrough();
    const chunks = [];
    out.on('data', (c) => chunks.push(c));
    const zip = createZip(out, { now: Date.UTC(2026, 11, 7, 12, 0, 0) });
    const text = Buffer.from('# Hi\n'.repeat(500));
    const image = Buffer.alloc(3000, 7);
    await zip.add('README.md', text);
    await zip.add('Characters/Ária.md', Buffer.from('x'));
    await zip.add('images/a.png', image, { store: true });
    await expect(zip.add('README.md', text)).rejects.toThrow(/Two files called README\.md/);
    await expect(zip.add('/abs.md', text)).rejects.toThrow(/A bad name/);
    await zip.end();
    const buf = Buffer.concat(chunks);
    expect(buf.length).toBeLessThan(text.length + image.length);
    expect(zip.count()).toBe(3);
    expect(readZip(buf)).toEqual([
      { name: 'README.md', bytes: text },
      { name: 'Characters/Ária.md', bytes: Buffer.from('x') },
      { name: 'images/a.png', bytes: image },
    ]);
  });
});
