'use strict';

/**
 * Words a day and bookmarks over the Muse connector (planning/the-muse.md §4,
 * "M-500 details": ST1, MS3, MS4; M-503 / #1006), driven by a real MCP client
 * through /mcp/muse against the Firestore emulator: `word_counts` after
 * `write_chapter` shows the day's words, on the project's day in its time zone
 * and net of what is cut; a bookmark set over MCP is the document the page
 * lists, found again by its words when the text moves; and what is refused.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest muse-words-mcp --verbose"
 */

const PROJECT = 'demo-muse-words-mcp';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;
process.env.MCP_JWT_SECRET = 'test-signing-secret-muse-words';
delete process.env.FUNCTIONS_EMULATOR;
delete process.env.OLYMPUS_ORIGIN;

const path = require('path');
const express = require('express');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const {
  StreamableHTTPClientTransport,
} = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const functionsDir = path.resolve(__dirname, '../functions');
const { getFirestore, FieldValue } = require(
  require.resolve('firebase-admin/firestore', { paths: [functionsDir] })
);
const { initializeApp, getApps } = require(
  require.resolve('firebase-admin/app', { paths: [functionsDir] })
);
if (!getApps().length) initializeApp({ projectId: PROJECT });
const { createMuseStore, studioImages } = require('../functions/muse/store');
const { museApp } = require('../functions/mcp/apps/muse');
const { createRegistry } = require('../functions/mcp/registry');
const { handleAppRequest } = require('../functions/mcp/app-server');
const { signAccessToken } = require('../functions/mcp/oauth/tokens');
const { createInMemoryStore } = require('../functions/mcp/oauth/store');

jest.setTimeout(30000);

const CANONICAL = 'https://bcoletech.com';
const AUD = `${CANONICAL}/mcp/muse`;

const db = getFirestore();

// The studio, faked: what the studio tools call, recorded.
const started = [];
const studio = {
  library: () => ({
    getImage: async (id) => ({
      id,
      title: 'x',
      versions: [{ n: 1, path: `studio/${id}/v1.png`, format: 'png' }],
      current: 1,
    }),
    search: async () => ({ images: [], total: 0 }),
    labels: async () => [],
  }),
  costs: () => ({
    line: async () => ({ thisCall: 0, month: 0, warning: null }),
    totals: async () => ({ total: 0 }),
  }),
  jobs: () => ({
    start: async (uid, args, via) => {
      started.push({ uid, args, via });
      return { id: 'job_0123456789abcdef', state: 'queued', request: args, createdBy: uid, via };
    },
    list: async () => [],
  }),
  styles: () => ({ list: async () => [], get: async () => null, set: async () => null }),
  load: async () => Buffer.alloc(0),
};

const registry = createRegistry();
registry.registerApp(
  'muse',
  museApp({ store: createMuseStore({ db, FieldValue, images: studioImages(db) }), studio })
);

const oauthStore = createInMemoryStore();
function tokenFor(uid, { scope = 'mcp:muse', audience = AUD } = {}) {
  const grantId = `grant-${uid}-${scope}`;
  oauthStore._debug.grants.set(grantId, { grantId, uid, appId: 'muse', revoked: false });
  return signAccessToken({ uid, audience, scope, issuer: CANONICAL, grantId });
}

let server;
let base;
let ann;
let bob;

async function connect(uid) {
  const client = new Client({ name: 'muse-test', version: '0.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp/muse`), {
      requestInit: { headers: { Authorization: `Bearer ${tokenFor(uid)}` } },
    })
  );
  return client;
}

// A tool's result as data; a tool error throws with its message.
async function call(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content.find((c) => c.type === 'text').text;
  if (result.isError) throw new Error(text);
  return JSON.parse(text);
}

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.all('/mcp/:appId', (req, res) =>
    handleAppRequest(req, res, {
      registry,
      appId: req.params.appId,
      getGrant: (grantId) => oauthStore.getGrant(grantId),
    })
  );
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
  ann = await connect('ann');
  bob = await connect('bob');
});

afterAll(async () => {
  await ann.close();
  await bob.close();
  await new Promise((resolve) => server.close(resolve));
  await db.recursiveDelete(db.collection('muse_projects'));
  await db.recursiveDelete(db.collection('studio_images'));
});

beforeEach(async () => {
  started.length = 0;
  await db.recursiveDelete(db.collection('muse_projects'));
  await db.recursiveDelete(db.collection('studio_images'));
});

const doc = async (p) => (await db.doc(p).get()).data();
const versionsOf = async (projectId, of) =>
  (await db.collection(`muse_projects/${projectId}/versions`).where('of', '==', of).get()).docs.map(
    (d) => d.data()
  );

const days = require('../functions/muse/days');

// A manuscript with two chapters, the first of `text`.
async function book(text = 'One two three four five.', zone) {
  const { id: pid } = await call(ann, 'create_project', { title: 'The Long Road' });
  if (zone) await db.doc(`muse_projects/${pid}`).update({ timeZone: zone });
  const { manuscript } = await call(ann, 'create_manuscript', {
    projectId: pid,
    title: 'The Long Road',
  });
  const mid = manuscript.id;
  const gate = (
    await call(ann, 'add_chapter', { projectId: pid, manuscript: mid, title: 'The Gate', text })
  ).chapter;
  const river = (
    await call(ann, 'add_chapter', { projectId: pid, manuscript: mid, title: 'The River' })
  ).chapter;
  return { pid, mid, gate, river };
}

const words = (n) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');

describe('words a day', () => {
  test('word_counts after write_chapter shows the day’s words, on the project’s day', async () => {
    const { pid, mid, gate } = await book('One two three four five.', 'Pacific/Auckland');
    const today = days.dayKey(Date.now(), 'Pacific/Auckland');

    // A chapter made with five words began the day at 0.
    let counts = await call(ann, 'word_counts', { projectId: pid });
    expect(counts).toMatchObject({
      words: 5,
      timeZone: 'Pacific/Auckland',
      today: { date: today, words: 5, start: 0 },
    });
    expect(counts.manuscripts[0]).toMatchObject({ id: mid, chapters: 2, words: 5 });
    expect(counts.days).toHaveLength(30);
    expect(counts.days[29]).toEqual({ key: today, words: 5 });

    await call(ann, 'write_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: gate.id,
      text: words(40),
    });
    counts = await call(ann, 'word_counts', { projectId: pid });
    expect(counts).toMatchObject({ words: 40, today: { date: today, words: 40, start: 0 } });
    expect(await doc(`muse_projects/${pid}/days/${today}`)).toEqual({ start: 0, words: 40 });

    // Cut back to 3: the day shows 3 net of the cut, and the start stays.
    await call(ann, 'write_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: gate.id,
      text: 'a b c',
    });
    counts = await call(ann, 'word_counts', { projectId: pid, days: 3 });
    expect(counts.today).toMatchObject({ words: 3, start: 0 });
    expect(counts.days).toHaveLength(3);
  });

  test('a day keeps its start, and a day with more cut than written shows 0', async () => {
    const { pid, mid, gate } = await book(words(100));
    const today = days.dayKey(Date.now(), 'UTC');
    // Yesterday's words stand as this morning's start.
    await db.doc(`muse_projects/${pid}/days/${today}`).delete();
    await db.doc(`muse_projects/${pid}/days/${today}`).set({ start: 100, words: 100 });
    await call(ann, 'write_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: gate.id,
      text: words(20),
    });
    expect(await doc(`muse_projects/${pid}/days/${today}`)).toEqual({ start: 100, words: 20 });
    const counts = await call(ann, 'word_counts', { projectId: pid });
    expect(counts.today).toMatchObject({ words: 0, start: 100 });
  });

  test('edits, retiring and a change that moves no words write the day right', async () => {
    const { pid, mid, gate } = await book('One two three.');
    const today = days.dayKey(Date.now(), 'UTC');
    await call(ann, 'edit_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: gate.id,
      after: 1,
      text: 'Four five six seven.',
    });
    expect((await doc(`muse_projects/${pid}/days/${today}`)).words).toBe(7);

    await call(ann, 'update_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: gate.id,
      title: 'The Great Gate',
    });
    expect((await doc(`muse_projects/${pid}/days/${today}`)).words).toBe(7);

    await call(ann, 'retire_chapter', { projectId: pid, manuscript: mid, chapter: gate.id });
    expect((await doc(`muse_projects/${pid}/days/${today}`)).words).toBe(0);
    await call(ann, 'retire_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: gate.id,
      restore: true,
    });
    expect((await doc(`muse_projects/${pid}/days/${today}`)).words).toBe(7);
    const counts = await call(ann, 'word_counts', { projectId: pid, manuscript: 'The Long Road' });
    expect(counts.manuscripts).toHaveLength(1);
    expect(counts.words).toBe(7);
  });

  test('another user’s project, and a days count out of range, are refused', async () => {
    const { pid } = await book();
    await expect(call(bob, 'word_counts', { projectId: pid })).rejects.toThrow(/not found/i);
    await expect(call(ann, 'word_counts', { projectId: pid, days: 0 })).rejects.toThrow();
    await expect(call(ann, 'word_counts', { projectId: pid, days: 400 })).rejects.toThrow();
  });
});

describe('bookmarks', () => {
  const TEXT = ['# The Gate', '', 'It was cold at the gate.', '', 'Mara waited.'].join('\n');

  test('a bookmark set over MCP is the page’s document, listed with a link that opens there', async () => {
    const { pid, mid, gate } = await book(TEXT);
    const { bookmark } = await call(ann, 'set_bookmark', {
      projectId: pid,
      manuscript: mid,
      chapter: 'The Gate',
      line: 5,
      name: 'Mara waits',
    });
    expect(bookmark).toMatchObject({
      name: 'Mara waits',
      line: 5,
      text: 'Mara waited.',
      chapter: { id: gate.id, title: 'The Gate', number: 1 },
    });
    expect(bookmark.page).toBe(`https://bcoletech.com/apps/muse/#/p/${pid}/ms/${mid}/${gate.id}/5`);
    // Exactly the fields the page's rules expect.
    expect(await doc(`muse_projects/${pid}/bookmarks/${bookmark.id}`)).toEqual({
      manuscript: mid,
      chapter: gate.id,
      line: 5,
      name: 'Mara waits',
      text: 'Mara waited.',
    });
    const listed = await call(ann, 'list_bookmarks', { projectId: pid });
    expect(listed.bookmarks).toHaveLength(1);
    expect(listed.bookmarks[0]).toMatchObject({ id: bookmark.id, line: 5 });
    expect(listed.bookmarks[0].moved).toBeUndefined();
  });

  test('a bookmark whose line has moved is found by its words, or kept where the words are gone', async () => {
    const { pid, mid, gate } = await book(TEXT);
    const { bookmark } = await call(ann, 'set_bookmark', {
      projectId: pid,
      manuscript: mid,
      chapter: gate.id,
      line: 5,
      name: 'Mara waits',
    });
    await call(ann, 'edit_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: gate.id,
      after: 1,
      text: 'A new first paragraph.\n',
    });
    let listed = (await call(ann, 'list_bookmarks', { projectId: pid, manuscript: mid })).bookmarks;
    expect(listed[0]).toMatchObject({ id: bookmark.id, line: 7, moved: true });
    expect(listed[0].lost).toBeUndefined();

    await call(ann, 'write_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: gate.id,
      text: 'Nothing the same.\n\nNothing at all.',
    });
    listed = (await call(ann, 'list_bookmarks', { projectId: pid })).bookmarks;
    expect(listed[0]).toMatchObject({ id: bookmark.id, line: 3, lost: true });
  });

  test('a bookmark is moved or renamed by its id, and removed', async () => {
    const { pid, mid, gate, river } = await book(TEXT);
    const { bookmark } = await call(ann, 'set_bookmark', {
      projectId: pid,
      manuscript: mid,
      chapter: gate.id,
      line: 3,
    });
    expect(bookmark.name).toBe('The Gate · line 3');
    const renamed = await call(ann, 'set_bookmark', {
      projectId: pid,
      manuscript: mid,
      chapter: gate.id,
      line: 5,
      bookmarkId: bookmark.id,
    });
    expect(renamed.bookmark).toMatchObject({ id: bookmark.id, line: 5, name: 'The Gate · line 3' });
    await call(ann, 'write_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: river.id,
      text: 'Water.',
    });
    const moved = await call(ann, 'set_bookmark', {
      projectId: pid,
      manuscript: mid,
      chapter: 2,
      line: 1,
      name: 'The water',
      bookmarkId: bookmark.id,
    });
    expect(moved.bookmark).toMatchObject({ name: 'The water', chapter: { id: river.id } });
    expect((await call(ann, 'list_bookmarks', { projectId: pid })).bookmarks).toHaveLength(1);

    const gone = await call(ann, 'remove_bookmark', { projectId: pid, bookmarkId: bookmark.id });
    expect(gone).toMatchObject({ removed: bookmark.id, name: 'The water' });
    expect((await call(ann, 'list_bookmarks', { projectId: pid })).bookmarks).toEqual([]);
    await expect(
      call(ann, 'remove_bookmark', { projectId: pid, bookmarkId: bookmark.id })
    ).rejects.toThrow(/not found/i);
  });

  test('a retired chapter’s bookmarks are not listed; a line past the end, and strangers, are refused', async () => {
    const { pid, mid, gate } = await book(TEXT);
    await call(ann, 'set_bookmark', { projectId: pid, manuscript: mid, chapter: gate.id, line: 3 });
    await expect(
      call(ann, 'set_bookmark', { projectId: pid, manuscript: mid, chapter: gate.id, line: 99 })
    ).rejects.toThrow(/5 lines/);
    await expect(
      call(ann, 'set_bookmark', { projectId: pid, manuscript: mid, chapter: gate.id, line: 0 })
    ).rejects.toThrow();
    await expect(
      call(bob, 'set_bookmark', { projectId: pid, manuscript: mid, chapter: gate.id })
    ).rejects.toThrow(/not found/i);
    await expect(call(bob, 'list_bookmarks', { projectId: pid })).rejects.toThrow(/not found/i);
    await call(ann, 'retire_chapter', { projectId: pid, manuscript: mid, chapter: gate.id });
    expect((await call(ann, 'list_bookmarks', { projectId: pid })).bookmarks).toEqual([]);
  });
});
