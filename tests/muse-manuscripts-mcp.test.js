'use strict';

/**
 * Manuscripts, acts and chapters over the Muse connector (planning/the-muse.md
 * §3 MS1–MS5, "M-500 details": MN1–MN4, ME1, VR5, MC3; M-501 / #1004), driven
 * by a real MCP client through /mcp/muse against the Firestore emulator: a
 * manuscript made with acts and chapters; a chapter written, read by range,
 * edited by range and by passage (and out-of-date edits refused); the edit
 * reverted to the version kept before it; moves, retiring and bringing back;
 * chapters in search, lookup's "mentioned in" and the outline; and what is
 * refused.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest muse-manuscripts-mcp --verbose"
 */

const PROJECT = 'demo-muse-manuscripts-mcp';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;
process.env.MCP_JWT_SECRET = 'test-signing-secret-muse-manuscripts';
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

// A novel in two acts, with three chapters in the first and one in the second,
// and a character the second chapter mentions.
async function novel() {
  const { id: pid } = await call(ann, 'create_project', { title: 'The Long Road' });
  const mara = (
    await call(ann, 'create_element', { projectId: pid, type: 'character', name: 'Mara' })
  ).id;
  const { manuscript } = await call(ann, 'create_manuscript', {
    projectId: pid,
    title: 'The Long Road',
    peek: 'A road, a girl, a **long** walk.',
    acts: ['Leaving', 'Arriving'],
  });
  const add = async (title, input = {}) =>
    (await call(ann, 'add_chapter', { projectId: pid, manuscript: manuscript.id, title, ...input }))
      .chapter;
  const one = await add('The Gate', { act: 'Leaving', text: 'It was cold at the gate.' });
  const two = await add('The Fields', {
    act: 1,
    text: `[Mara](muse:el/${mara}) walked.\n\nThe fields were wide.`,
    status: 'revised',
  });
  const three = await add('The River', { act: 'Leaving' });
  const four = await add('The Town'); // the last act, by default
  return { pid, mid: manuscript.id, mara, ch: { one, two, three, four }, manuscript };
}

const TEXT = [
  '# The Gate',
  '',
  'It was cold at the gate.',
  '',
  'Mara waited.',
  '',
  'The end.',
].join('\n');

describe('manuscripts, acts and chapters', () => {
  test('a manuscript is made with its acts, and chapters go into them in order', async () => {
    const { pid, mid, ch, manuscript } = await novel();
    expect(manuscript).toMatchObject({ title: 'The Long Road', acts: 2, chapters: 0 });
    expect(manuscript.page).toBe(`https://bcoletech.com/apps/muse/#/p/${pid}/ms/${mid}`);
    expect(ch.four).toMatchObject({ number: 4, act: { title: 'Arriving' } });
    expect(ch.four.page).toBe(`https://bcoletech.com/apps/muse/#/p/${pid}/ms/${mid}/${ch.four.id}`);

    const got = await call(ann, 'get_manuscript', { projectId: pid, manuscript: 'the long road' });
    expect(got.contents.map((g) => g.act && g.act.title)).toEqual(['Leaving', 'Arriving']);
    expect(got.contents[0].chapters.map((c) => [c.number, c.title, c.status])).toEqual([
      [1, 'The Gate', 'draft'],
      [2, 'The Fields', 'revised'],
      [3, 'The River', 'draft'],
    ]);
    expect(got.contents[1].chapters.map((c) => c.number)).toEqual([4]);
    expect(got).toMatchObject({ chapters: 4, words: 6 + 6 });
    expect(got.contents[0].words).toBe(12);

    const list = await call(ann, 'list_manuscripts', { projectId: pid });
    expect(list.manuscripts).toEqual([
      expect.objectContaining({ id: mid, title: 'The Long Road', chapters: 4, words: 12 }),
    ]);

    // The chapter's line agrees with the chapter, and the chapter has no act of its own.
    const m = await doc(`muse_projects/${pid}/manuscripts/${mid}`);
    expect(m.words).toBeUndefined();
    expect(m.contents[ch.two.id]).toMatchObject({
      title: 'The Fields',
      status: 'revised',
      words: 6,
    });
    const c = await doc(`muse_projects/${pid}/chapters/${ch.two.id}`);
    expect(c).toMatchObject({ manuscript: mid, words: 6, retired: false });
    expect(c.act).toBeUndefined();
  });

  test('chapters move within and across acts; an act holding chapters is not deleted', async () => {
    const { pid, mid, ch } = await novel();
    await call(ann, 'update_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: 'The River',
      position: 1,
    });
    await call(ann, 'update_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: ch.one.id,
      act: 'Arriving',
    });
    let got = await call(ann, 'get_manuscript', { projectId: pid, manuscript: mid });
    expect(got.contents.map((g) => g.chapters.map((c) => c.title))).toEqual([
      ['The River', 'The Fields'],
      ['The Town', 'The Gate'],
    ]);

    await expect(
      call(ann, 'update_manuscript', { projectId: pid, manuscript: mid, acts: ['Leaving'] })
    ).rejects.toThrow(/holds|chapters/i);

    // Renaming an act keeps it (by its id); a new one is added.
    const actId = (await doc(`muse_projects/${pid}/manuscripts/${mid}`)).acts[1].id;
    await call(ann, 'update_manuscript', {
      projectId: pid,
      manuscript: mid,
      acts: ['Leaving', { id: actId, title: 'Home' }, { title: 'After' }],
    });
    got = await call(ann, 'get_manuscript', { projectId: pid, manuscript: mid });
    expect(got.contents.map((g) => g.act.title)).toEqual(['Leaving', 'Home', 'After']);
    expect(got.contents[1].chapters.map((c) => c.title)).toEqual(['The Town', 'The Gate']);
  });

  test('a chapter is written, read by range, and edited by range and by passage', async () => {
    const { pid, mid, ch } = await novel();
    const written = await call(ann, 'write_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: 1,
      text: TEXT,
    });
    expect(written.chapter).toMatchObject({ title: 'The Gate', words: 12 });

    const read = await call(ann, 'read_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: 'The Gate',
      from: 3,
      to: 5,
    });
    expect(read).toMatchObject({ from: 3, to: 5, total: 7 });
    expect(read.lines).toEqual([
      { n: 3, text: 'It was cold at the gate.' },
      { n: 4, text: '' },
      { n: 5, text: 'Mara waited.' },
    ]);
    expect(read.more).toMatch(/6–7/);

    // By range, with what those lines hold now.
    const edited = await call(ann, 'edit_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: ch.one.id,
      from: 5,
      to: 5,
      expected: 'Mara waited.',
      text: 'Mara waited by the wall.\n\nNobody came.',
    });
    expect(edited.lines).toMatchObject({ from: 5, to: 7, total: 9 });
    expect(edited.version).toBeTruthy();

    // A stale range is refused, and nothing changes.
    await expect(
      call(ann, 'edit_chapter', {
        projectId: pid,
        manuscript: mid,
        chapter: ch.one.id,
        from: 5,
        to: 5,
        expected: 'Mara waited.',
        text: 'x',
      })
    ).rejects.toThrow(/changed|read it again/i);

    // By passage: found once.
    await call(ann, 'edit_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: ch.one.id,
      find: 'Nobody came.',
      replace: 'Nobody came, all night.',
    });
    await expect(
      call(ann, 'edit_chapter', {
        projectId: pid,
        manuscript: mid,
        chapter: ch.one.id,
        find: 'not in it',
        replace: 'x',
      })
    ).rejects.toThrow(/isn’t in the chapter/);
    await expect(
      call(ann, 'edit_chapter', {
        projectId: pid,
        manuscript: mid,
        chapter: ch.one.id,
        find: 'the',
        replace: 'x',
      })
    ).rejects.toThrow(/times/);

    const c = await doc(`muse_projects/${pid}/chapters/${ch.one.id}`);
    expect(c.text).toBe(
      '# The Gate\n\nIt was cold at the gate.\n\nMara waited by the wall.\n\nNobody came, all night.\n\nThe end.'
    );
    const m = await doc(`muse_projects/${pid}/manuscripts/${mid}`);
    expect(m.contents[ch.one.id].words).toBe(c.words);
  });

  test('an edit is reverted to the version kept before it', async () => {
    const { pid, mid, ch } = await novel();
    await call(ann, 'write_chapter', { projectId: pid, manuscript: mid, chapter: 1, text: TEXT });
    const of = `muse_projects/${pid}/chapters/${ch.one.id}`;
    const before = (await versionsOf(pid, of)).length;
    const edited = await call(ann, 'edit_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: 1,
      find: 'Mara waited.',
      replace: 'Mara left.',
    });
    expect(await versionsOf(pid, of)).toHaveLength(before + 1);

    const listed = await call(ann, 'list_versions', {
      projectId: pid,
      manuscriptId: mid,
      chapter: 1,
    });
    expect(listed.versions[0]).toMatchObject({
      id: edited.version.id,
      by: expect.stringMatching(/Claude/),
    });

    const shown = await call(ann, 'get_version', { projectId: pid, versionId: edited.version.id });
    expect(JSON.stringify(shown)).toMatch(/waited/);

    await call(ann, 'revert', { projectId: pid, versionId: edited.version.id });
    const c = await doc(of);
    expect(c.text).toBe(TEXT);
    const m = await doc(`muse_projects/${pid}/manuscripts/${mid}`);
    expect(m.contents[ch.one.id]).toMatchObject({ words: c.words, title: 'The Gate' });

    // A named version of the manuscript, by title.
    const kept = await call(ann, 'save_version', {
      projectId: pid,
      manuscriptId: 'The Long Road',
      name: 'before acts',
    });
    expect(kept.version.id).toEqual(expect.any(String));
  });

  test('a retired chapter leaves the contents and counts, and comes back at the end', async () => {
    const { pid, mid, ch } = await novel();
    const retired = await call(ann, 'retire_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: 'The Fields',
    });
    expect(retired.chapter.retired).toBe(true);
    let got = await call(ann, 'get_manuscript', { projectId: pid, manuscript: mid });
    expect(got).toMatchObject({ chapters: 3, words: 6 });
    expect(got.retired).toEqual([expect.objectContaining({ id: ch.two.id, title: 'The Fields' })]);
    expect(got.contents[1].chapters[0].number).toBe(3);

    // Read still, by its id or title.
    const read = await call(ann, 'read_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: 'The Fields',
    });
    expect(read.chapter.retired).toBe(true);

    await call(ann, 'retire_chapter', {
      projectId: pid,
      manuscript: mid,
      chapter: ch.two.id,
      restore: true,
    });
    got = await call(ann, 'get_manuscript', { projectId: pid, manuscript: mid });
    expect(got.retired).toEqual([]);
    expect(got.contents[1].chapters.map((c) => c.title)).toEqual(['The Town', 'The Fields']);
  });

  test('chapters are searched, listed where they mention, and in the outline', async () => {
    const { pid, mid, mara, ch } = await novel();
    const found = await call(ann, 'search', { projectId: pid, query: 'fields wide' });
    expect(found.results[0]).toMatchObject({
      id: ch.two.id,
      type: 'chapter',
      manuscript: { id: mid, title: 'The Long Road' },
    });

    const seen = await call(ann, 'lookup', { projectId: pid, name: 'Mara' });
    expect(seen.element.id).toBe(mara);
    expect(seen.element.mentionedIn).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: ch.two.id, type: 'chapter', number: 2 }),
      ])
    );

    const outline = await call(ann, 'outline', { projectId: pid });
    expect(outline.manuscripts).toEqual([
      { id: mid, title: 'The Long Road', chapters: 4, words: 12 },
    ]);
  });

  test('a chapter’s links must lead somewhere; one already there blocks nothing (#1024)', async () => {
    const { pid, mid, mara, ch } = await novel();
    const at = { projectId: pid, manuscript: mid };
    await expect(
      call(ann, 'add_chapter', { ...at, title: 'The Ford', text: 'At [the ford](muse:el/noford).' })
    ).rejects.toThrow('[the ford](muse:el/noford): no element has the id "noford"');
    await expect(
      call(ann, 'add_chapter', { ...at, title: 'The Ford', notes: 'See [Tom](muse:el/notom).' })
    ).rejects.toThrow('no element has the id "notom"');
    expect((await call(ann, 'get_manuscript', at)).chapters).toBe(4);
    await expect(
      call(ann, 'write_chapter', { ...at, chapter: ch.one.id, text: '[Who](muse:el/who) waited.' })
    ).rejects.toThrow('no element has the id "who"');
    await expect(
      call(ann, 'edit_chapter', {
        ...at,
        chapter: ch.two.id,
        find: 'The fields were wide.',
        replace: 'The fields were [wide](muse:el/wide).',
      })
    ).rejects.toThrow('no element has the id "wide"');
    await expect(
      call(ann, 'update_chapter', { ...at, chapter: ch.two.id, notes: '[N](muse:cl/none)' })
    ).rejects.toThrow('no class has the id "none"');
    await expect(
      call(ann, 'update_manuscript', { ...at, peek: 'With [a ghost](muse:el/ghost).' })
    ).rejects.toThrow('no element has the id "ghost"');
    expect((await doc(`muse_projects/${pid}/chapters/${ch.one.id}`)).text).toBe(
      'It was cold at the gate.'
    );

    // A broken link already in a chapter doesn't block an edit elsewhere in it.
    await db
      .doc(`muse_projects/${pid}/chapters/${ch.two.id}`)
      .update({
        text: `[Mara](muse:el/${mara}) walked with [a ghost](muse:el/ghost).\n\nThe fields were wide.`,
      });
    const done = await call(ann, 'edit_chapter', {
      ...at,
      chapter: ch.two.id,
      find: 'The fields were wide.',
      replace: 'The fields were very wide.',
    });
    expect(done.lines.around.map((l) => l.text)).toContain('The fields were very wide.');
  });

  test('what is refused', async () => {
    const { pid, mid } = await novel();
    await expect(
      call(ann, 'delete_manuscript', { projectId: pid, manuscript: mid })
    ).rejects.toThrow(/chapters/);
    await expect(call(bob, 'get_manuscript', { projectId: pid, manuscript: mid })).rejects.toThrow(
      /not found|permission/i
    );
    await expect(
      call(ann, 'update_chapter', { projectId: pid, manuscript: mid, chapter: 9 })
    ).rejects.toThrow(/Say what to change/);
    await expect(
      call(ann, 'read_chapter', { projectId: pid, manuscript: mid, chapter: 9 })
    ).rejects.toThrow(/not found|no chapter/i);

    // An empty manuscript is deleted.
    const { manuscript } = await call(ann, 'create_manuscript', { projectId: pid, title: 'Notes' });
    const gone = await call(ann, 'delete_manuscript', { projectId: pid, manuscript: 'Notes' });
    expect(gone).toEqual({ deleted: manuscript.id, title: 'Notes' });
  });
});
