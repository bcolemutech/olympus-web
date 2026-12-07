'use strict';

/**
 * Reverting under the Firestore rules (planning/the-muse.md §3 VR1–VR4; M-401
 * / #992): the page's revert batch (./revert.js planRevert: the present kept
 * as a version, then the thing as kept) passes for the owner, for an element
 * with its index line, a class, a schematic and the project, and the thing
 * reads back as it was; anyone else's batch is refused, and a version is
 * still never updated.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest muse-revert-rules --verbose"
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
  collection,
  query,
  where,
  writeBatch,
  serverTimestamp,
  deleteField,
  Timestamp,
} = require('firebase/firestore');
const model = require('../public/apps/muse/js/model.js');
const versions = require('../public/apps/muse/js/versions.js');
const revert = require('../public/apps/muse/js/revert.js');
const classes = require('../public/apps/muse/js/classes.js');
const schematics = require('../public/apps/muse/js/schematics.js');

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

// A plan's sentinels as the SDK's, as the page's ./elements.js does them.
function toSdk(value) {
  if (value && typeof value === 'object' && value.__muse === 'now') return serverTimestamp();
  if (value && typeof value === 'object' && value.__muse === 'delete') return deleteField();
  if (Array.isArray(value)) return value.map(toSdk);
  if (value && typeof value === 'object' && value.constructor === Object) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toSdk(v)]));
  }
  return value;
}

function commit(firestore, writes) {
  const batch = writeBatch(firestore);
  writes.forEach(({ op, path, data }) => {
    const ref = doc(firestore, path);
    if (op === 'delete') batch.delete(ref);
    else if (op === 'set') batch.set(ref, toSdk(data));
    else if (op === 'merge') batch.set(ref, toSdk(data), { merge: true });
    else batch.update(ref, toSdk(data));
  });
  return batch.commit();
}

async function seedProject(id, owner) {
  await testEnv.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), 'muse_projects', id), {
      owner,
      title: 'Narnia',
      short: '',
      summary: 'A land.',
      cover: null,
      lanes: [{ id: 'ln_war', name: 'The war', element: null }],
      createdAt: Timestamp.fromMillis(1000),
      updatedAt: Timestamp.fromMillis(1000),
    })
  );
}

async function read(firestore, path) {
  const snap = await getDoc(doc(firestore, path));
  return snap.exists() ? { ...snap.data(), id: snap.id } : null;
}

async function versionsOf(firestore, of) {
  const snap = await getDocs(
    query(collection(firestore, 'muse_projects/p1/versions'), where('of', '==', of))
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function readTree(firestore) {
  const docs = async (name) =>
    (await getDocs(collection(firestore, `muse_projects/p1/${name}`))).docs.map((d) => ({
      id: d.id,
      data: d.data(),
    }));
  return classes.readTree(await docs('classifications'), await docs('classes'));
}

// Keeps a version of `of` as the page does, and gives it.
async function keep(firestore, of, id, name) {
  const plan = versions.planSave({
    projectId: 'p1',
    id,
    of,
    data: (({ id: _id, ...rest }) => rest)(await read(firestore, of)),
    existing: [],
    by: 'page',
    name,
  });
  await commit(firestore, plan.writes);
  return (await getDoc(doc(firestore, `muse_projects/p1/versions/${id}`))).data();
}

// The page's revert of `of` to version `versionId`, as `who`'s batch.
async function revertPlan(firestore, of, versionId, context = {}) {
  const version = {
    id: versionId,
    ...(await getDoc(doc(firestore, `muse_projects/p1/versions/${versionId}`))).data(),
  };
  const existing = (await versionsOf(firestore, of)).map((v) => ({ id: v.id, at: v.at }));
  return revert.planRevert({
    projectId: 'p1',
    version,
    current: await read(firestore, of),
    keepId: 'v_keep',
    existing,
    by: 'page',
    context: { photoExists: () => true, ...context },
  });
}

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: firestoreConfig(),
  });
});

afterAll(async () => {
  if (testEnv) await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await seedProject('p1', 'ann');
});

// Suites in a CI shard share one emulator: leave nothing for the next.
afterEach(async () => {
  await testEnv.clearFirestore();
});

describe('reverting an element', () => {
  const PETER = 'muse_projects/p1/elements/el_peter';

  async function makePeter(ann) {
    const checked = model.checkElement(
      'character',
      { name: 'King Peter', bio: 'He loved [the sea](muse:el/el_sea).' },
      {}
    ).value;
    await commit(
      ann,
      model.planCreate('p1', 'el_peter', 'character', checked, model.readIndex([]))
    );
  }

  async function changePeter(ann) {
    const now = await read(ann, PETER);
    const checked = model.checkElement(
      'character',
      { name: 'Peter the Bold', bio: 'He rode south.' },
      { current: now }
    ).value;
    await commit(ann, model.planUpdate('p1', now, checked));
  }

  test('the owner’s batch passes, and the element and its index line read back as kept', async () => {
    const ann = db('ann');
    await makePeter(ann);
    await keep(ann, PETER, 'v_old', 'Before the change');
    await changePeter(ann);
    const plan = await revertPlan(ann, PETER, 'v_old');
    expect(plan.error).toBeUndefined();
    await assertSucceeds(commit(ann, plan.writes));
    const peter = await read(ann, PETER);
    expect(peter).toMatchObject({
      name: 'King Peter',
      bio: 'He loved [the sea](muse:el/el_sea).',
      mentions: ['el_sea'],
    });
    const line = (await getDoc(doc(ann, 'muse_projects/p1/index/0'))).data().entries.el_peter;
    expect(line.name).toBe('King Peter');
    const kept = await versionsOf(ann, PETER);
    expect(kept.map((v) => v.name).sort()).toEqual([
      'Before reverting to “Before the change”',
      'Before the change',
    ]);
    expect(kept.find((v) => v.id === 'v_keep').snapshot.name).toBe('Peter the Bold');
  });

  test('anyone else’s batch is refused', async () => {
    const ann = db('ann');
    await makePeter(ann);
    await keep(ann, PETER, 'v_old', null);
    await changePeter(ann);
    const plan = await revertPlan(ann, PETER, 'v_old');
    await assertFails(commit(db('bob'), plan.writes));
    await assertFails(commit(db('ann', {}), plan.writes));
  });

  test('a version is still never updated, even by a revert', async () => {
    const ann = db('ann');
    await makePeter(ann);
    await keep(ann, PETER, 'v_old', null);
    await assertFails(updateDoc(doc(ann, 'muse_projects/p1/versions/v_old'), { name: 'Renamed' }));
  });
});

describe('reverting a class, a schematic and the project', () => {
  test('a class: its name and description back', async () => {
    const ann = db('ann');
    let tree = classes.readTree([], []);
    await commit(
      ann,
      classes.planCreateClassification('p1', 'cf_rank', { type: 'character', name: 'Rank' }, tree)
        .value
    );
    tree = await readTree(ann);
    await commit(
      ann,
      classes.planCreateClass(
        'p1',
        'cl_king',
        { classification: 'cf_rank', parent: null, name: 'King', description: 'Who rules.' },
        tree
      ).value
    );
    const CLASS = 'muse_projects/p1/classes/cl_king';
    await keep(ann, CLASS, 'v_old', null);
    tree = await readTree(ann);
    await commit(
      ann,
      classes.planUpdateClass('p1', tree, 'cl_king', { name: 'Kings', description: 'Rulers.' })
        .value
    );
    const plan = await revertPlan(ann, CLASS, 'v_old', { tree: await readTree(ann) });
    expect(plan.error).toBeUndefined();
    await assertSucceeds(commit(ann, plan.writes));
    expect(await read(ann, CLASS)).toMatchObject({ name: 'King', description: 'Who rules.' });
  });

  test('a schematic: its points back', async () => {
    const ann = db('ann');
    const castle = model.checkElement('location', { name: 'Cair' }, {}).value;
    await commit(ann, model.planCreate('p1', 'el_cair', 'location', castle, model.readIndex([])));
    const SC = 'muse_projects/p1/schematics/sc_keep';
    await commit(
      ann,
      schematics.planCreate(
        'p1',
        'sc_keep',
        { element: 'el_cair', name: 'Keep', image: 'img_a' },
        { elementType: 'location', siblings: [] }
      ).value
    );
    const made = schematics.read('sc_keep', (await getDoc(doc(ann, SC))).data());
    await commit(
      ann,
      schematics.planAddPoint('p1', made, { name: 'Hall', x: 0.2, y: 0.3, link: 'el_cair' }, {})
        .value
    );
    await keep(ann, SC, 'v_old', null);
    const withHall = schematics.read('sc_keep', (await getDoc(doc(ann, SC))).data());
    await commit(ann, schematics.planRemovePoint('p1', withHall, withHall.points[0].id).value);
    const plan = await revertPlan(ann, SC, 'v_old', {
      elementType: (id) => (id === 'el_cair' ? 'location' : null),
    });
    expect(plan.error).toBeUndefined();
    await assertSucceeds(commit(ann, plan.writes));
    const back = await read(ann, SC);
    expect(back.points.map((p) => p.name)).toEqual(['Hall']);
    expect(back.links).toEqual(['el_cair']);
  });

  test('the project: its title, summary and lanes back', async () => {
    const ann = db('ann');
    const P = 'muse_projects/p1';
    await keep(ann, P, 'v_old', 'Before renaming');
    await updateDoc(doc(ann, P), {
      title: 'Narnia!',
      summary: 'A cold land.',
      lanes: [],
      calendar: { months: [{ name: 'One', days: 30 }] },
      updatedAt: serverTimestamp(),
    });
    const plan = await revertPlan(ann, P, 'v_old');
    expect(plan.error).toBeUndefined();
    await assertSucceeds(commit(ann, plan.writes));
    const back = await read(ann, P);
    expect(back).toMatchObject({
      title: 'Narnia',
      summary: 'A land.',
      lanes: [{ id: 'ln_war', name: 'The war', element: null }],
    });
    expect(back.calendar).toBeUndefined();
    await assertFails(commit(db('bob'), plan.writes));
  });
});
