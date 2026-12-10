'use strict';

/**
 * The Muse's words a day and bookmarks under the Firestore rules
 * (planning/the-muse.md §4, "M-500 details"; M-503 / #1006): a day is named by
 * its date and holds a start and the words, the start kept once written; a
 * bookmark names a chapter's line; the project's time zone is a short name;
 * badly shaped documents are refused; and no one else reads or writes them.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest muse-days-rules --verbose"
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
  serverTimestamp,
  Timestamp,
} = require('firebase/firestore');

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

const dayAt = (firestore, key) => doc(firestore, 'muse_projects/p1/days/' + key);
const bmAt = (firestore, id) => doc(firestore, 'muse_projects/p1/bookmarks/' + id);

const bookmark = (extra = {}) => ({
  manuscript: 'ms_a',
  chapter: 'ch_gate',
  line: 12,
  name: 'The lamp goes out',
  text: 'The lamp went out',
  ...extra,
});

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: firestoreConfig(),
  });
});

afterAll(async () => {
  await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await seedProject('p1', 'ann');
});

describe('the project time zone', () => {
  test('an IANA name is kept; an empty, long or non-string one is refused', async () => {
    const ann = db('ann');
    const p = doc(ann, 'muse_projects/p1');
    await assertSucceeds(
      updateDoc(p, { timeZone: 'Pacific/Auckland', updatedAt: serverTimestamp() })
    );
    await assertFails(updateDoc(p, { timeZone: '', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(p, { timeZone: 'x'.repeat(65), updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(p, { timeZone: 5, updatedAt: serverTimestamp() }));
  });
});

describe('days', () => {
  test('the owner makes a day, raises its words and cannot move its start', async () => {
    const ann = db('ann');
    await assertSucceeds(setDoc(dayAt(ann, '2026-12-09'), { start: 1200, words: 1300 }));
    await assertSucceeds(updateDoc(dayAt(ann, '2026-12-09'), { words: 1500 }));
    await assertSucceeds(updateDoc(dayAt(ann, '2026-12-09'), { words: 1100 }));
    await assertFails(updateDoc(dayAt(ann, '2026-12-09'), { start: 0 }));
    expect((await getDoc(dayAt(ann, '2026-12-09'))).data()).toEqual({ start: 1200, words: 1100 });
    await assertSucceeds(getDocs(collection(ann, 'muse_projects/p1/days')));
    await assertSucceeds(deleteDoc(dayAt(ann, '2026-12-09')));
  });

  test('a day is named by a date and holds only a start and words, whole and not below 0', async () => {
    const ann = db('ann');
    await assertFails(setDoc(dayAt(ann, 'today'), { start: 0, words: 1 }));
    await assertFails(setDoc(dayAt(ann, '2026-12-9'), { start: 0, words: 1 }));
    await assertFails(setDoc(dayAt(ann, '2026-12-09'), { start: 0 }));
    await assertFails(setDoc(dayAt(ann, '2026-12-09'), { words: 1 }));
    await assertFails(setDoc(dayAt(ann, '2026-12-09'), { start: 0, words: 1, goal: 500 }));
    await assertFails(setDoc(dayAt(ann, '2026-12-09'), { start: -1, words: 1 }));
    await assertFails(setDoc(dayAt(ann, '2026-12-09'), { start: 0, words: -1 }));
    await assertFails(setDoc(dayAt(ann, '2026-12-09'), { start: 0, words: 1.5 }));
    await assertFails(setDoc(dayAt(ann, '2026-12-09'), { start: '0', words: 1 }));
    await assertSucceeds(setDoc(dayAt(ann, '2026-12-09'), { start: 0, words: 0 }));
  });

  test('another user, or the owner without the claim', async () => {
    await testEnv.withSecurityRulesDisabled((ctx) =>
      setDoc(dayAt(ctx.firestore(), '2026-12-09'), { start: 5, words: 9 })
    );
    const bob = db('bob');
    await assertFails(getDoc(dayAt(bob, '2026-12-09')));
    await assertFails(getDocs(collection(bob, 'muse_projects/p1/days')));
    await assertFails(setDoc(dayAt(bob, '2026-12-10'), { start: 0, words: 1 }));
    await assertFails(updateDoc(dayAt(bob, '2026-12-09'), { words: 10 }));
    await assertFails(deleteDoc(dayAt(bob, '2026-12-09')));
    await assertFails(getDoc(dayAt(db('ann', {}), '2026-12-09')));
    await assertFails(setDoc(dayAt(db('ann', {}), '2026-12-10'), { start: 0, words: 1 }));
  });
});

describe('bookmarks', () => {
  test('the owner makes, renames, reads and removes a bookmark', async () => {
    const ann = db('ann');
    await assertSucceeds(setDoc(bmAt(ann, 'bm1'), bookmark()));
    await assertSucceeds(updateDoc(bmAt(ann, 'bm1'), { name: 'Renamed' }));
    await assertSucceeds(updateDoc(bmAt(ann, 'bm1'), { line: 40, text: 'Later words' }));
    expect((await getDoc(bmAt(ann, 'bm1'))).data().name).toBe('Renamed');
    await assertSucceeds(getDocs(collection(ann, 'muse_projects/p1/bookmarks')));
    await assertSucceeds(deleteDoc(bmAt(ann, 'bm1')));
  });

  test('a bookmark has exactly its fields, with a name, a line from 1 and short words', async () => {
    const ann = db('ann');
    await assertFails(setDoc(bmAt(ann, 'bm1'), bookmark({ extra: true })));
    const noText = bookmark();
    delete noText.text;
    await assertFails(setDoc(bmAt(ann, 'bm1'), noText));
    await assertFails(setDoc(bmAt(ann, 'bm1'), bookmark({ name: '' })));
    await assertFails(setDoc(bmAt(ann, 'bm1'), bookmark({ name: 'n'.repeat(101) })));
    await assertFails(setDoc(bmAt(ann, 'bm1'), bookmark({ line: 0 })));
    await assertFails(setDoc(bmAt(ann, 'bm1'), bookmark({ line: 2.5 })));
    await assertFails(setDoc(bmAt(ann, 'bm1'), bookmark({ line: '3' })));
    await assertFails(setDoc(bmAt(ann, 'bm1'), bookmark({ text: 't'.repeat(101) })));
    await assertFails(setDoc(bmAt(ann, 'bm1'), bookmark({ chapter: '' })));
    await assertFails(setDoc(bmAt(ann, 'bm1'), bookmark({ manuscript: 7 })));
    await assertSucceeds(setDoc(bmAt(ann, 'bm1'), bookmark({ text: '' })));
  });

  test('another user, or the owner without the claim', async () => {
    await testEnv.withSecurityRulesDisabled((ctx) =>
      setDoc(bmAt(ctx.firestore(), 'bm1'), bookmark())
    );
    const bob = db('bob');
    await assertFails(getDoc(bmAt(bob, 'bm1')));
    await assertFails(getDocs(collection(bob, 'muse_projects/p1/bookmarks')));
    await assertFails(setDoc(bmAt(bob, 'bm2'), bookmark()));
    await assertFails(updateDoc(bmAt(bob, 'bm1'), { name: 'Mine' }));
    await assertFails(deleteDoc(bmAt(bob, 'bm1')));
    await assertFails(getDoc(bmAt(db('ann', {}), 'bm1')));
  });
});
