'use strict';

/**
 * The Muse's elements and index under the Firestore rules (planning/the-muse.md
 * §3 EL1, EL2, D1, D2, §4; M-102 / #890): the owner writes an element and its
 * index line together, in one batch, as the page's plans do; either alone is
 * refused, as is a line that doesn't match its element; badly shaped elements
 * and field definitions are refused; and no one else reads or writes them.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest muse-elements-rules --verbose"
 */

const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require('@firebase/rules-unit-testing');
const { readFileSync } = require('fs');
const { resolve } = require('path');
const {
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  collection,
  writeBatch,
  serverTimestamp,
  deleteField,
  Timestamp,
} = require('firebase/firestore');
const model = require('../public/apps/muse/js/model.js');

const PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || 'demo-olympus-rules-test';
const MUSE = { apps: ['muse'] };

let testEnv;

function firestoreConfig() {
  const config = { rules: readFileSync(resolve(__dirname, '../firestore.rules'), 'utf8') };
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  config.host = host;
  config.port = Number(port);
  return config;
}

const db = (uid, claims = MUSE) => testEnv.authenticatedContext(uid, claims).firestore();

// A plan from ./model.js done as one batch, as the page does it.
function toSdk(value) {
  if (value === model.NOW) return serverTimestamp();
  if (value === model.DELETE) return deleteField();
  if (Array.isArray(value)) return value.map(toSdk);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toSdk(v)]));
  }
  return value;
}

function commit(firestore, writes) {
  const batch = writeBatch(firestore);
  writes.forEach(({ op, path, data }) => {
    const ref = doc(firestore, path);
    if (op === 'set') batch.set(ref, toSdk(data));
    else if (op === 'merge') batch.set(ref, toSdk(data), { merge: true });
    else batch.update(ref, toSdk(data));
  });
  return batch.commit();
}

async function seedProject(id, owner, extra = {}) {
  await testEnv.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), 'muse_projects', id), {
      owner,
      title: 'Seeded',
      short: '',
      summary: '',
      cover: null,
      createdAt: Timestamp.fromMillis(1000),
      updatedAt: Timestamp.fromMillis(1000),
      ...extra,
    })
  );
}

// Reads an element as the page holds it.
async function current(firestore, projectId, id) {
  const snap = await getDoc(doc(firestore, 'muse_projects', projectId, 'elements', id));
  return { id, ...snap.data() };
}

async function readIndex(firestore, projectId) {
  const snap = await getDocs(collection(firestore, 'muse_projects', projectId, 'index'));
  return model.readIndex(snap.docs.map((d) => ({ id: d.id, data: d.data() })));
}

const checked = (type, input) => model.checkElement(type, input, {}).value;
const makePeter = (firestore, index = model.readIndex([])) =>
  commit(
    firestore,
    model.planCreate('p1', 'el_peter', 'character', checked('character', { name: 'Peter' }), index)
  );

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: firestoreConfig(),
  });
});

afterAll(async () => {
  await testEnv.cleanup();
});

afterEach(async () => {
  await testEnv.clearFirestore();
});

describe('the owner, through the page’s plans', () => {
  beforeEach(() => seedProject('p1', 'ann'));

  test('makes each type of element with its index line', async () => {
    const ann = db('ann');
    let index = model.readIndex([]);
    const types = ['character', 'faction', 'location', 'object', 'concept', 'event', 'epoch'];
    for (const type of types) {
      const writes = model.planCreate(
        'p1',
        `el_${type}`,
        type,
        checked(type, { name: type }),
        index
      );
      await assertSucceeds(commit(ann, writes));
      model.applyToIndex(index, writes);
    }
    index = await readIndex(ann, 'p1');
    expect(Object.keys(index.entries).sort()).toEqual(types.map((t) => `el_${t}`).sort());
    expect(index.entries.el_concept).toEqual({
      type: 'concept',
      name: 'concept',
      aliases: [],
      primary: null,
      classes: [],
      timeline: [],
      first: '',
      shard: '0',
    });
  });

  test('a character with a residence and custom fields', async () => {
    const ann = db('ann');
    await assertSucceeds(
      commit(
        ann,
        model.planCreate(
          'p1',
          'el_peter',
          'character',
          {
            ...checked('character', { name: 'Peter', appearance: 'Tall' }),
            residence: 'el_sea',
            fields: { age_x: 40, born_x: { year: 312 }, temper_x: 'Calm' },
          },
          model.readIndex([])
        )
      )
    );
    const peter = await current(ann, 'p1', 'el_peter');
    expect(peter).toMatchObject({ residence: 'el_sea', appearance: 'Tall', shard: '0' });
  });

  test('renames, changes aliases and the bio, retires and brings back', async () => {
    const ann = db('ann');
    await makePeter(ann);
    const change = async (input) => {
      const now = await current(ann, 'p1', 'el_peter');
      const value = model.checkElement('character', input, { current: now }).value;
      await assertSucceeds(commit(ann, model.planUpdate('p1', now, value)));
    };
    await change({ name: 'King Peter' });
    await change({ aliases: ['Peter', 'The Drowned King'] });
    await change({ aliases: ['The Drowned King'] });
    await change({ bio: '# A king' });
    let index = await readIndex(ann, 'p1');
    expect(index.entries.el_peter).toMatchObject({
      name: 'King Peter',
      aliases: ['The Drowned King'],
    });

    await assertSucceeds(commit(ann, model.planRetire('p1', await current(ann, 'p1', 'el_peter'))));
    index = await readIndex(ann, 'p1');
    expect(index.entries.el_peter).toBeUndefined();
    // A retired element can still be read and changed.
    await change({ bio: 'Lost' });

    await assertSucceeds(
      commit(ann, model.planRestore('p1', await current(ann, 'p1', 'el_peter')))
    );
    index = await readIndex(ann, 'p1');
    expect(index.entries.el_peter.name).toBe('King Peter');
  });

  test('keeps an element’s photos, with the primary one of them, and its index line (M-104)', async () => {
    const ann = db('ann');
    await makePeter(ann);
    const photos = async (next) => {
      const now = await current(ann, 'p1', 'el_peter');
      const checked = model.checkPhotos(next);
      return commit(ann, model.planUpdate('p1', now, checked.value));
    };
    await assertSucceeds(
      photos(model.addPhotos({ images: [], primary: null }, ['img_a', 'img_b']))
    );
    let peter = await current(ann, 'p1', 'el_peter');
    expect([peter.images, peter.primary]).toEqual([['img_a', 'img_b'], 'img_a']);
    expect((await readIndex(ann, 'p1')).entries.el_peter.primary).toBe('img_a');
    await assertSucceeds(photos(model.primaryPhoto(peter, 'img_b')));
    expect((await readIndex(ann, 'p1')).entries.el_peter.primary).toBe('img_b');
    peter = await current(ann, 'p1', 'el_peter');
    await assertSucceeds(photos(model.removePhoto(peter, 'img_b')));
    expect((await readIndex(ann, 'p1')).entries.el_peter.primary).toBe('img_a');
    peter = await current(ann, 'p1', 'el_peter');
    await assertSucceeds(photos(model.removePhoto(peter, 'img_a')));
    peter = await current(ann, 'p1', 'el_peter');
    expect([peter.images, peter.primary]).toEqual([[], null]);
    expect((await readIndex(ann, 'p1')).entries.el_peter.primary).toBe(null);
  });

  test('refuses a primary photo that is not among the element’s photos (M-104)', async () => {
    const ann = db('ann');
    await makePeter(ann);
    const now = await current(ann, 'p1', 'el_peter');
    const write = (data, entry) =>
      commit(ann, [
        {
          op: 'update',
          path: 'muse_projects/p1/elements/el_peter',
          data: { ...data, updatedAt: model.NOW },
        },
        {
          op: 'merge',
          path: 'muse_projects/p1/index/0',
          data: { entries: { el_peter: { ...model.entryOf(now), ...entry } }, last: 'el_peter' },
        },
      ]);
    // A primary with no images, or not among them.
    await assertFails(write({ images: [], primary: 'img_a' }, { primary: 'img_a' }));
    await assertFails(write({ images: ['img_b'], primary: 'img_a' }, { primary: 'img_a' }));
    // Too many photos.
    await assertFails(
      write({ images: Array.from({ length: 201 }, (_, i) => `img_${i}`), primary: null }, {})
    );
    // One of them is fine.
    await assertSucceeds(
      write({ images: ['img_a', 'img_b'], primary: 'img_b' }, { primary: 'img_b' })
    );
  });

  test('sets the project’s custom fields by type', async () => {
    await assertSucceeds(
      updateDoc(doc(db('ann'), 'muse_projects', 'p1'), {
        fields: {
          character: [{ key: 'age_x', label: 'Age', kind: 'number' }],
          concept: [],
        },
        updatedAt: serverTimestamp(),
      })
    );
  });

  test('deletes elements and the index, as deleting the project does', async () => {
    const ann = db('ann');
    await makePeter(ann);
    await assertSucceeds(deleteDoc(doc(ann, 'muse_projects', 'p1', 'elements', 'el_peter')));
    await assertSucceeds(deleteDoc(doc(ann, 'muse_projects', 'p1', 'index', '0')));
  });
});

describe('the element and its line move together', () => {
  beforeEach(() => seedProject('p1', 'ann'));

  test('an element alone is refused; so is a line alone', async () => {
    const ann = db('ann');
    const [element, line] = model.planCreate(
      'p1',
      'el_peter',
      'character',
      checked('character', { name: 'Peter' }),
      model.readIndex([])
    );
    await assertFails(commit(ann, [element]));
    await assertFails(commit(ann, [line]));
  });

  test('a rename without its line is refused', async () => {
    const ann = db('ann');
    await makePeter(ann);
    await assertFails(
      updateDoc(doc(ann, 'muse_projects', 'p1', 'elements', 'el_peter'), {
        name: 'King Peter',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(ann, 'muse_projects', 'p1', 'elements', 'el_peter'), {
        aliases: ['Pete'],
        updatedAt: serverTimestamp(),
      })
    );
  });

  test('a line that doesn’t match its element is refused', async () => {
    const ann = db('ann');
    await makePeter(ann);
    const line = (entry, last = 'el_peter') =>
      setDoc(
        doc(ann, 'muse_projects', 'p1', 'index', '0'),
        { entries: { el_peter: entry }, last },
        { merge: true }
      );
    await assertFails(
      line({ type: 'character', name: 'Someone else', aliases: [], primary: null })
    );
    await assertFails(line({ type: 'faction', name: 'Peter', aliases: [], primary: null }));
    await assertFails(line({ type: 'character', name: 'Peter', aliases: ['Pete'], primary: null }));
    await assertFails(
      line({ type: 'character', name: 'Peter', aliases: [], primary: null, colour: 'red' })
    );
    // A line for one element, named as another's.
    await assertFails(
      line({ type: 'character', name: 'Peter', aliases: [], primary: null }, 'el_other')
    );
    // Two lines at once.
    await assertFails(
      setDoc(
        doc(ann, 'muse_projects', 'p1', 'index', '0'),
        {
          entries: { el_ghost: { type: 'object', name: 'Ghost', aliases: [], primary: null } },
          last: 'el_peter',
        },
        { merge: true }
      )
    );
  });

  test('the first line of the bio is on the element and its line, and they must agree (M-603)', async () => {
    const ann = db('ann');
    await assertSucceeds(
      commit(
        ann,
        model.planCreate(
          'p1',
          'el_peter',
          'character',
          checked('character', { name: 'Peter', bio: '# Peter\n\nA king.' }),
          model.readIndex([])
        )
      )
    );
    expect((await current(ann, 'p1', 'el_peter')).first).toBe('Peter');
    expect((await readIndex(ann, 'p1')).entries.el_peter.first).toBe('Peter');
    const line = (entry) =>
      setDoc(
        doc(ann, 'muse_projects', 'p1', 'index', '0'),
        { entries: { el_peter: entry }, last: 'el_peter' },
        { merge: true }
      );
    const entry = (await readIndex(ann, 'p1')).entries.el_peter;
    delete entry.shard;
    await assertSucceeds(line(entry));
    // A line that says something else, or nothing, or not text, is refused.
    await assertFails(line({ ...entry, first: 'Something else' }));
    await assertFails(line({ ...entry, first: '' }));
    await assertFails(line({ ...entry, first: 7 }));
    // A change to the bio writes the new first line in both. (The rules can't
    // read it from the bio: the page and the connector work it out, and the
    // rules keep the element's and its line agreeing.)
    const peter = await current(ann, 'p1', 'el_peter');
    const changed = model.checkElement('character', { bio: 'Now a ghost.' }, { current: peter });
    await assertSucceeds(commit(ann, model.planUpdate('p1', peter, changed.value)));
    expect((await readIndex(ann, 'p1')).entries.el_peter.first).toBe('Now a ghost.');
  });

  test('an element and a line saved before M-603, with no first line, still agree', async () => {
    const ann = db('ann');
    const writes = model.planCreate(
      'p1',
      'el_peter',
      'character',
      checked('character', { name: 'Peter' }),
      model.readIndex([])
    );
    delete writes[0].data.first;
    const lineOf = writes[1].data.entries.el_peter;
    expect(lineOf.first).toBe('');
    await assertSucceeds(commit(ann, writes));
    // Its photos change, as the page does, without a bio check: still agreed.
    const peter = await current(ann, 'p1', 'el_peter');
    expect(peter.first).toBeUndefined();
    await assertSucceeds(
      commit(ann, [
        {
          op: 'update',
          path: 'muse_projects/p1/elements/el_peter',
          data: { images: [], primary: null, updatedAt: model.NOW },
        },
        {
          op: 'merge',
          path: 'muse_projects/p1/index/0',
          data: { entries: { el_peter: model.entryOf(peter) }, last: 'el_peter' },
        },
      ])
    );
  });

  test('retiring without taking the line away, or taking it away alone, is refused', async () => {
    const ann = db('ann');
    await makePeter(ann);
    await assertFails(
      updateDoc(doc(ann, 'muse_projects', 'p1', 'elements', 'el_peter'), {
        retired: true,
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(
        doc(ann, 'muse_projects', 'p1', 'index', '0'),
        { entries: { el_peter: deleteField() }, last: 'el_peter' },
        { merge: true }
      )
    );
  });

  test('an element can’t move shard, change type or reset its time', async () => {
    const ann = db('ann');
    await makePeter(ann);
    const ref = doc(ann, 'muse_projects', 'p1', 'elements', 'el_peter');
    await assertFails(updateDoc(ref, { type: 'faction', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref, { shard: '1', updatedAt: serverTimestamp() }));
    await assertFails(
      updateDoc(ref, { createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
    );
    await assertFails(updateDoc(ref, { bio: 'No time' }));
  });

  test('a new element can’t be born retired', async () => {
    const ann = db('ann');
    const [element] = model.planCreate(
      'p1',
      'el_peter',
      'character',
      checked('character', { name: 'Peter' }),
      model.readIndex([])
    );
    element.data.retired = true;
    await assertFails(commit(ann, [element]));
  });
});

describe('badly shaped elements are refused', () => {
  beforeEach(() => seedProject('p1', 'ann'));

  const bad = {
    'a type we don’t know': { type: 'dragon' },
    'no name': { name: '' },
    'a name too long': { name: 'x'.repeat(201) },
    'aliases that aren’t a list': { aliases: 'Pete' },
    'too many aliases': { aliases: Array.from({ length: 21 }, (_, i) => `a${i}`) },
    'a bio that isn’t text': { bio: 7 },
    'fields that aren’t a map': { fields: [] },
    'a shard that isn’t a number': { shard: 'x' },
    'a field it doesn’t know': { colour: 'red' },
    'a residence on a faction': { type: 'faction', residence: 'el_sea' },
    'an appearance on an object': { type: 'object', appearance: 'Shiny' },
    'a residence that isn’t an id': { residence: 42 },
    'a first line that isn’t text': { first: 7 },
    'a first line too long': { first: 'x'.repeat(161) },
  };

  Object.entries(bad).forEach(([name, overrides]) => {
    test(name, async () => {
      const ann = db('ann');
      const writes = model.planCreate(
        'p1',
        'el_x',
        'character',
        checked('character', { name: 'Peter' }),
        model.readIndex([])
      );
      Object.assign(writes[0].data, overrides);
      if (overrides.type === 'faction' || overrides.type === 'object') {
        delete writes[0].data[overrides.type === 'faction' ? 'appearance' : 'residence'];
      }
      // Its line matches it, so only the shape is wrong.
      writes[1] = {
        ...writes[1],
        data: { entries: { el_x: model.entryOf(writes[0].data) }, last: 'el_x' },
      };
      if (overrides.shard) writes[1].path = writes[1].path.replace(/\/0$/, `/${overrides.shard}`);
      await assertFails(commit(ann, writes));
    });
  });

  test('custom field definitions that aren’t lists by type', async () => {
    const ref = doc(db('ann'), 'muse_projects', 'p1');
    await assertFails(updateDoc(ref, { fields: { dragon: [] }, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref, { fields: { character: {} }, updatedAt: serverTimestamp() }));
    await assertFails(
      updateDoc(ref, {
        fields: {
          character: Array.from({ length: 31 }, (_, i) => ({
            key: `f${i}`,
            label: 'F',
            kind: 'text',
          })),
        },
        updatedAt: serverTimestamp(),
      })
    );
  });
});

describe('everyone else is refused', () => {
  beforeEach(async () => {
    await seedProject('p1', 'ann');
    await makePeter(db('ann'));
  });

  test('another user can’t read or write ann’s elements or index', async () => {
    const bob = db('bob');
    await assertFails(getDoc(doc(bob, 'muse_projects', 'p1', 'elements', 'el_peter')));
    await assertFails(getDocs(collection(bob, 'muse_projects', 'p1', 'index')));
    await assertFails(
      commit(
        bob,
        model.planCreate(
          'p1',
          'el_bob',
          'object',
          checked('object', { name: 'Bob’s' }),
          model.readIndex([])
        )
      )
    );
    await assertFails(deleteDoc(doc(bob, 'muse_projects', 'p1', 'elements', 'el_peter')));
    await assertFails(deleteDoc(doc(bob, 'muse_projects', 'p1', 'index', '0')));
  });

  test('the owner without the muse claim is refused', async () => {
    const ann = db('ann', { apps: ['loom'] });
    await assertFails(getDoc(doc(ann, 'muse_projects', 'p1', 'elements', 'el_peter')));
    await assertFails(getDocs(collection(ann, 'muse_projects', 'p1', 'index')));
  });

  test('a signed-out visitor is refused', async () => {
    const anon = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(anon, 'muse_projects', 'p1', 'elements', 'el_peter')));
  });
});

// ── Events and epochs (M-302 / #923) ─────────────

describe('events and epochs', () => {
  beforeEach(() => seedProject('p1', 'ann'));

  const SIEGE = {
    name: 'The Siege',
    when: { year: 1195, month: 3 },
    significance: 4,
    lane: 'lwar',
  };
  const WAR = { name: 'The War', when: '1190 – ongoing', significance: 5 };

  const made = (type, input, id = 'el_x') =>
    model.planCreate(
      'p1',
      id,
      type,
      model.checkElement(type, input, {
        elementType: (other) => (other === 'el_war' ? 'epoch' : null),
      }).value,
      model.readIndex([])
    );

  // A write of an element and its line, as the page makes it.
  const withLine = (writes, change) => {
    Object.assign(writes[0].data, change);
    writes[1] = {
      ...writes[1],
      data: { entries: { el_x: model.entryOf(writes[0].data) }, last: 'el_x' },
    };
    return writes;
  };

  test('are made with a date or range, significance, lane and epoch, and their line', async () => {
    const ann = db('ann');
    await assertSucceeds(commit(ann, made('epoch', WAR, 'el_war')));
    await assertSucceeds(commit(ann, made('event', { ...SIEGE, partOf: 'el_war' }, 'el_siege')));
    const siege = await current(ann, 'p1', 'el_siege');
    expect(siege.when).toEqual({ year: 1195, month: 3 });
    expect(siege.significance).toBe(4);
    expect(siege.lane).toBe('lwar');
    const index = await readIndex(ann, 'p1');
    expect(index.entries.el_siege.timeline).toEqual(siege.timeline);
    expect(index.entries.el_war.timeline[0].when).toEqual({
      from: { year: 1190 },
      to: null,
    });
  });

  test('an event without a date is allowed; so is a range for an event, with its end', async () => {
    const ann = db('ann');
    await assertSucceeds(commit(ann, made('event', { name: 'Someday' }, 'el_a')));
    await assertSucceeds(
      commit(
        ann,
        made('event', { name: 'A siege', when: { from: { year: 1 }, to: { year: 2 } } }, 'el_b')
      )
    );
  });

  const bad = {
    'a date that is text': (w) => withLine(w, { when: '1195' }),
    'a date with a text year': (w) => withLine(w, { when: { year: '1195' } }),
    'a day without its month': (w) => withLine(w, { when: { year: 1195, day: 3 } }),
    'a month of zero': (w) => withLine(w, { when: { year: 1195, month: 0 } }),
    'a minute without its hour': (w) =>
      withLine(w, { when: { year: 1195, month: 1, day: 1, minute: 5 } }),
    'a date with a part it doesn’t know': (w) => withLine(w, { when: { year: 1195, era: 'T.A.' } }),
    'a range with no end key': (w) => withLine(w, { when: { from: { year: 1 } } }),
    'an event’s range with an open end': (w) =>
      withLine(w, { when: { from: { year: 1 }, to: null } }),
    'a significance of 0': (w) => withLine(w, { significance: 0 }),
    'a significance of 6': (w) => withLine(w, { significance: 6 }),
    'a significance that is text': (w) => withLine(w, { significance: 'high' }),
    'a significance that is not whole': (w) => withLine(w, { significance: 2.5 }),
    'a lane that is a number': (w) => withLine(w, { lane: 7 }),
    'a lane that is empty': (w) => withLine(w, { lane: '' }),
    'a lane id too long': (w) => withLine(w, { lane: 'l'.repeat(41) }),
    'an epoch that is itself': (w) => withLine(w, { partOf: 'el_x' }),
    'an epoch that is a number': (w) => withLine(w, { partOf: 3 }),
  };

  Object.entries(bad).forEach(([name, change]) => {
    test(`refuses ${name}`, async () => {
      await assertFails(commit(db('ann'), change(made('event', SIEGE))));
    });
  });

  test('refuses an epoch whose date is not a range', async () => {
    const writes = made('epoch', WAR);
    await assertFails(commit(db('ann'), withLine(writes, { when: { year: 1190 } })));
  });

  test('other types have no date, significance, lane or epoch', async () => {
    for (const change of [
      { when: { year: 1 } },
      { significance: 3 },
      { lane: 'lwar' },
      { partOf: 'el_war' },
    ]) {
      const writes = made('character', { name: 'Peter' });
      await assertFails(commit(db('ann'), withLine(writes, change)));
    }
  });

  test('a line whose timeline disagrees with its element is refused', async () => {
    const ann = db('ann');
    const writes = made('event', SIEGE);
    const entry = model.entryOf(writes[0].data);
    for (const timeline of [
      [],
      [{ ...entry.timeline[0], significance: 1 }],
      [{ ...entry.timeline[0], when: { year: 1196 } }],
      [{ ...entry.timeline[0], lane: null }],
      [entry.timeline[0], entry.timeline[0]],
    ]) {
      const wrong = made('event', SIEGE);
      wrong[1] = {
        ...wrong[1],
        data: { entries: { el_x: { ...entry, timeline } }, last: 'el_x' },
      };
      await assertFails(commit(ann, wrong));
    }
    // And the element’s own timeline must say what its fields say.
    const lying = made('event', SIEGE);
    lying[0].data.timeline = [{ ...entry.timeline[0], significance: 1 }];
    lying[1] = {
      ...lying[1],
      data: { entries: { el_x: model.entryOf(lying[0].data) }, last: 'el_x' },
    };
    await assertFails(commit(ann, lying));
    await assertSucceeds(commit(ann, made('event', SIEGE)));
  });

  test('a timeline of marks is a list of at most 31', async () => {
    const writes = made('character', { name: 'Peter' });
    const mark = { key: 'born', when: { year: 1 }, significance: 3, lane: null, partOf: null };
    await assertFails(
      commit(db('ann'), withLine(made('character', { name: 'Peter' }), { timeline: 'x' }))
    );
    await assertFails(
      commit(db('ann'), withLine(writes, { timeline: Array.from({ length: 32 }, () => mark) }))
    );
    await assertSucceeds(
      commit(
        db('ann'),
        withLine(made('character', { name: 'Peter' }), {
          timeline: Array.from({ length: 31 }, () => mark),
        })
      )
    );
  });

  test('a change to an event writes its element and line together, and keeps its type', async () => {
    const ann = db('ann');
    await assertSucceeds(commit(ann, made('event', SIEGE)));
    const now = await current(ann, 'p1', 'el_x');
    const checkedChange = model.checkElement(
      'event',
      { significance: 2, lane: null },
      { current: now }
    );
    await assertSucceeds(commit(ann, model.planUpdate('p1', now, checkedChange.value)));
    const after = await current(ann, 'p1', 'el_x');
    expect(after.significance).toBe(2);
    expect((await readIndex(ann, 'p1')).entries.el_x.timeline[0].significance).toBe(2);
    await assertFails(
      updateDoc(doc(ann, 'muse_projects', 'p1', 'elements', 'el_x'), {
        type: 'epoch',
        updatedAt: serverTimestamp(),
      })
    );
  });

  test('the project keeps lanes (at most 50) and field definitions for both types', async () => {
    const ref = doc(db('ann'), 'muse_projects', 'p1');
    const lanes = (n) =>
      Array.from({ length: n }, (_, i) => ({ id: `l${i}`, name: `Lane ${i}`, element: null }));
    await assertSucceeds(updateDoc(ref, { lanes: lanes(50), updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref, { lanes: lanes(51), updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref, { lanes: 'x', updatedAt: serverTimestamp() }));
    await assertSucceeds(
      updateDoc(ref, {
        fields: {
          event: [{ key: 'toll', label: 'Toll', kind: 'number' }],
          epoch: [
            {
              key: 'born',
              label: 'Began',
              kind: 'date',
              timeline: { significance: 3, ends: null },
            },
          ],
        },
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(ref, {
        fields: {
          event: Array.from({ length: 31 }, (_, i) => ({ key: `f${i}`, label: 'F', kind: 'text' })),
        },
        updatedAt: serverTimestamp(),
      })
    );
  });
});
