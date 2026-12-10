'use strict';

/**
 * The Muse's manuscripts and chapters under the Firestore rules
 * (planning/the-muse.md §3 MS1–MS5, "M-500 details": MN1–MN4, §4; M-501 /
 * #1004): the owner makes a manuscript, its acts and chapters through the
 * page's plans, a chapter always with its line in the contents; a line that
 * disagrees with its chapter, a chapter made without its line, an oversized
 * text and badly shaped documents are refused; versions of chapters and
 * manuscripts are kept; and no one else reads or writes them.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest muse-manuscripts-rules --verbose"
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
const versions = require('../public/apps/muse/js/versions.js');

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
  if (versions.isNow(value)) return serverTimestamp();
  if (value === model.DELETE || (value && value.__muse === 'delete')) return deleteField();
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
    else if (op === 'delete') batch.delete(ref);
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

const M = require('../public/apps/muse/js/manuscripts.js');

const msAt = (firestore, id = 'ms_a') => doc(firestore, 'muse_projects/p1/manuscripts/' + id);
const chAt = (firestore, id) => doc(firestore, 'muse_projects/p1/chapters/' + id);

async function manuscriptNow(firestore, id = 'ms_a') {
  const snap = await getDoc(msAt(firestore, id));
  return M.read(snap.id, snap.data());
}

async function chapterNow(firestore, id) {
  const snap = await getDoc(chAt(firestore, id));
  return M.readChapter(snap.id, snap.data());
}

// A manuscript with two acts and a chapter in the first.
async function book(firestore) {
  await assertSucceeds(
    commit(firestore, M.planCreate('p1', 'ms_a', { title: 'The Long Road' }, []).value)
  );
  let m = await manuscriptNow(firestore);
  const acts = M.planSetActs(
    'p1',
    m,
    [{ title: 'Leaving' }, { title: 'Arriving' }],
    () => 'x' + Math.random().toString(36).slice(2, 6)
  );
  await assertSucceeds(commit(firestore, acts.value));
  m = await manuscriptNow(firestore);
  const made = M.planCreateChapter('p1', m, 'ch_gate', {
    title: 'The Gate',
    text: 'It was cold at the gate.',
    act: m.acts[0].id,
  });
  await assertSucceeds(commit(firestore, made.value));
  return manuscriptNow(firestore);
}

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

describe('the owner, through the plans', () => {
  beforeEach(async () => {
    await seedProject('p1', 'ann');
  });

  test('makes a manuscript, acts and chapters, each chapter with its line', async () => {
    const ann = db('ann');
    let m = await book(ann);
    expect(m.contents.ch_gate).toMatchObject({ title: 'The Gate', words: 6, place: 0 });
    // A second chapter, in the second act.
    await assertSucceeds(
      commit(
        ann,
        M.planCreateChapter('p1', m, 'ch_town', { title: 'The Town', act: m.acts[1].id }).value
      )
    );
    m = await manuscriptNow(ann);
    // Written, its line follows.
    const gate = await chapterNow(ann, 'ch_gate');
    await assertSucceeds(
      commit(ann, M.planUpdateChapter('p1', m, gate, { text: 'Cold.', status: 'revised' }).value)
    );
    // Moved, retired, brought back.
    m = await manuscriptNow(ann);
    await assertSucceeds(
      commit(ann, M.planMoveChapter('p1', m, 'ch_gate', { act: m.acts[1].id }).value)
    );
    m = await manuscriptNow(ann);
    let town = await chapterNow(ann, 'ch_town');
    await assertSucceeds(commit(ann, M.planRetireChapter('p1', m, town).value));
    m = await manuscriptNow(ann);
    expect(m.contents.ch_town).toBeUndefined();
    town = await chapterNow(ann, 'ch_town');
    await assertSucceeds(commit(ann, M.planRestoreChapter('p1', m, town).value));
    // Retired again, then deleted for good.
    m = await manuscriptNow(ann);
    town = await chapterNow(ann, 'ch_town');
    await assertSucceeds(commit(ann, M.planRetireChapter('p1', m, town).value));
    town = await chapterNow(ann, 'ch_town');
    await assertSucceeds(commit(ann, M.planDeleteChapter('p1', town, []).value));
    m = await manuscriptNow(ann);
    expect(Object.keys(m.contents)).toEqual(['ch_gate']);
    expect(m.contents.ch_gate).toMatchObject({ status: 'revised', words: 1 });
  });

  test('keeps versions of chapters and manuscripts', async () => {
    const ann = db('ann');
    await book(ann);
    for (const [collection, id] of [
      ['chapters', 'ch_gate'],
      ['manuscripts', 'ms_a'],
    ]) {
      const snap = (await getDoc(doc(ann, `muse_projects/p1/${collection}/${id}`))).data();
      const kept = versions.planSave({
        projectId: 'p1',
        id: 'v_' + id,
        of: versions.ofPath('p1', collection, id),
        data: snap,
        existing: [],
        by: 'page',
      });
      await assertSucceeds(commit(ann, kept.writes));
    }
  });
});

describe('what is refused', () => {
  beforeEach(async () => {
    await seedProject('p1', 'ann');
  });

  test('a line that disagrees with its chapter', async () => {
    const ann = db('ann');
    const m = await book(ann);
    const gate = await chapterNow(ann, 'ch_gate');
    const plan = M.planUpdateChapter('p1', m, gate, { title: 'The Gate, Again' }).value;
    // The chapter without its line.
    await assertFails(commit(ann, plan.slice(0, 1)));
    // The line with other words than the chapter's.
    const wrong = JSON.parse(JSON.stringify(plan));
    wrong[1].data.contents.ch_gate.words = 99;
    wrong[1].data.updatedAt = plan[1].data.updatedAt;
    wrong[0].data.updatedAt = plan[0].data.updatedAt;
    await assertFails(commit(ann, wrong));
    // (A line changed on its own, with no chapter write, isn't caught: rules
    // can't walk a map, so agreement is checked from the chapter's side. The
    // page and the connector always write both.)
    // Together, as the plan makes it.
    await assertSucceeds(commit(ann, plan));
  });

  test('a chapter made without its line, or retired with it still there', async () => {
    const ann = db('ann');
    const m = await book(ann);
    const made = M.planCreateChapter('p1', m, 'ch_new', { title: 'New' }).value;
    await assertFails(commit(ann, made.slice(0, 1)));
    const gate = await chapterNow(ann, 'ch_gate');
    const retire = M.planRetireChapter('p1', m, gate).value;
    await assertFails(commit(ann, retire.slice(0, 1)));
  });

  test('an oversized text, and badly shaped documents', async () => {
    const ann = db('ann');
    const m = await book(ann);
    const gate = await chapterNow(ann, 'ch_gate');
    // The plan refuses it; so do the rules, when written by hand.
    expect(M.planUpdateChapter('p1', m, gate, { text: 'x'.repeat(400001) }).error).toBeTruthy();
    const plan = M.planUpdateChapter('p1', m, gate, { text: 'Fine.' }).value;
    const big = JSON.parse(JSON.stringify(plan));
    big[0].data.text = 'x'.repeat(400001);
    big[0].data.updatedAt = plan[0].data.updatedAt;
    big[1].data.updatedAt = plan[1].data.updatedAt;
    await assertFails(commit(ann, big));
    // Another field, a status not in the list, the manuscript changed.
    await assertFails(
      updateDoc(chAt(ann, 'ch_gate'), { colour: 'red', updatedAt: serverTimestamp() })
    );
    await assertFails(
      updateDoc(chAt(ann, 'ch_gate'), { manuscript: 'ms_b', updatedAt: serverTimestamp() })
    );
    await assertFails(
      setDoc(msAt(ann, 'ms_b'), {
        title: 'B',
        peek: 'x'.repeat(5001),
        order: 1,
        acts: [],
        contents: {},
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  test('another user, or the owner without the claim', async () => {
    const ann = db('ann');
    await book(ann);
    const bob = db('bob');
    await assertFails(getDoc(msAt(bob)));
    await assertFails(getDoc(chAt(bob, 'ch_gate')));
    await assertFails(getDocs(collection(bob, 'muse_projects/p1/chapters')));
    await assertFails(
      updateDoc(chAt(bob, 'ch_gate'), { notes: 'Mine now', updatedAt: serverTimestamp() })
    );
    await assertFails(getDoc(chAt(db('ann', {}), 'ch_gate')));
  });
});
