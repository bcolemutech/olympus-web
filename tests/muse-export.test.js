'use strict';

/**
 * The Markdown export (planning/the-muse.md §3 MU3, MU4, MU5; M-403 / #994),
 * against the Firestore and Storage emulators: a project made over the Muse
 * connector, exported by its `export` tool, fetched by the link it gives and
 * unzipped: the files and images expected, every link going to a file in the
 * zip. Another user's project is refused, by the tool and by the museExport
 * callable; the zip is at its owner's own path (read by them only:
 * storage-rules.test.js), set to be deleted an hour on, and gone after.
 *
 * Run: firebase emulators:exec --only firestore,storage --project demo-olympus-rules-test \
 *        "cd tests && npx jest muse-export --verbose"
 */

const PROJECT = 'demo-muse-export';
const BUCKET = `${PROJECT}.appspot.com`;
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.FIREBASE_STORAGE_EMULATOR_HOST =
  process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';
process.env.GCLOUD_PROJECT = PROJECT;
process.env.MCP_JWT_SECRET = 'test-signing-secret-muse-export';
delete process.env.FUNCTIONS_EMULATOR;
delete process.env.OLYMPUS_ORIGIN;

require('firebase-functions-test')({ projectId: PROJECT, storageBucket: BUCKET }, null);
const { museExport } = require('../functions/index');
const path = require('path');
const yaml = require('js-yaml');
const express = require('express');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const {
  StreamableHTTPClientTransport,
} = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const functionsDir = path.resolve(__dirname, '../functions');
const { getFirestore, FieldValue } = require(
  require.resolve('firebase-admin/firestore', { paths: [functionsDir] })
);
const { getStorage } = require(
  require.resolve('firebase-admin/storage', { paths: [functionsDir] })
);
const { createMuseStore, studioImages } = require('../functions/muse/store');
const { createMuseExporter } = require('../functions/muse/exporter');
const { readZip } = require('../functions/muse/zip');
const { museApp } = require('../functions/mcp/apps/muse');
const { createRegistry } = require('../functions/mcp/registry');
const { handleAppRequest } = require('../functions/mcp/app-server');
const { signAccessToken } = require('../functions/mcp/oauth/tokens');
const { createInMemoryStore } = require('../functions/mcp/oauth/store');

jest.setTimeout(60000);

const CANONICAL = 'https://bcoletech.com';
const AUD = `${CANONICAL}/mcp/muse`;
const IMG = 'img_0123456789abcdef'; // a small PNG: its screen link serves it
const BIG = 'img_bigbigbigbigbig0'; // a big one: its screen copy is WebP
const LOST = 'img_lostlostlostlost'; // in the library, its files gone
const sharp = require(require.resolve('sharp', { paths: [functionsDir] }));
let PNG_BYTES; // a real PNG, so the schematic's pins can be drawn on it
const WEBP_BYTES = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.alloc(4),
  Buffer.from('WEBPVP8X'),
  Buffer.alloc(14, 1),
]);

const db = getFirestore();
const bucket = getStorage().bucket(BUCKET);

// The expiry queue, faked: what would be deleted, and when.
const expiring = [];
let expireFails = false;
const exporter = createMuseExporter({
  db,
  bucket,
  expire: async (data, delaySeconds) => {
    if (expireFails) throw new Error('The queue is away.');
    expiring.push({ data, delaySeconds });
  },
});

const registry = createRegistry();
registry.registerApp(
  'muse',
  museApp({
    store: createMuseStore({ db, FieldValue, images: studioImages(db) }),
    exporter: () => exporter,
  })
);

const oauthStore = createInMemoryStore();
function tokenFor(uid) {
  const scope = 'mcp:muse';
  const grantId = `grant-${uid}-${scope}`;
  oauthStore._debug.grants.set(grantId, { grantId, uid, appId: 'muse', revoked: false });
  return signAccessToken({ uid, audience: AUD, scope, issuer: CANONICAL, grantId });
}

let server;
let base;
let ann;
let bob;

async function connect(uid) {
  const client = new Client({ name: 'muse-export-test', version: '0.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp/muse`), {
      requestInit: { headers: { Authorization: `Bearer ${tokenFor(uid)}` } },
    })
  );
  return client;
}

async function call(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content.find((c) => c.type === 'text').text;
  if (result.isError) throw new Error(text);
  return JSON.parse(text);
}

async function clear() {
  await db.recursiveDelete(db.collection('muse_projects'));
  await db.recursiveDelete(db.collection('studio_images'));
  await bucket.deleteFiles({ prefix: 'muse_exports/' }).catch(() => {});
  await bucket.deleteFiles({ prefix: 'studio/' }).catch(() => {});
}

beforeAll(async () => {
  PNG_BYTES = await sharp({
    create: { width: 64, height: 32, channels: 3, background: '#336' },
  })
    .png()
    .toBuffer();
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
  await clear();
});

beforeEach(async () => {
  expiring.length = 0;
  expireFails = false;
  await clear();
  const record = (title, version) => ({
    title,
    kind: 'portrait',
    link: 'x',
    current: 1,
    versions: [version],
  });
  await db.doc(`studio_images/${IMG}`).set(record('King Peter: young', { n: 1, format: 'png' }));
  await db
    .doc(`studio_images/${BIG}`)
    .set(record('The Sunken City', { n: 1, format: 'png', screen: { format: 'webp' } }));
  await db.doc(`studio_images/${LOST}`).set(record('Lost', { n: 1, format: 'jpeg' }));
  await bucket.file(`studio/${IMG}/screen`).save(PNG_BYTES, { contentType: 'image/png' });
  await bucket.file(`studio/${BIG}/screen`).save(WEBP_BYTES, { contentType: 'image/webp' });
});

// A court made over the connector: every group, a retired element, two with
// one name, classes, a schematic, photos, relationships and a timeline.
async function court() {
  const project = await call(ann, 'create_project', { title: 'The Drowned Court', short: 'Tides' });
  const pid = project.id;
  await call(ann, 'set_fields', {
    projectId: pid,
    type: 'character',
    fields: [
      { label: 'Born', kind: 'date' },
      { label: 'Title', kind: 'text' },
    ],
  });
  const make = (type, name, more = {}) =>
    call(ann, 'create_element', { projectId: pid, type, name, ...more });
  const sea = await make('location', 'The Sunken City', { photos: [BIG] });
  const tom = await make('character', 'Old Tom', { bio: 'A knight once.' });
  const marta = await make('character', 'Marta', { bio: 'Keeps the court.' });
  const peter = await make('character', 'King Peter', {
    aliases: ['The Drowned King'],
    bio: `Rules from [Old Brass](muse:el/${sea.id}). Squire to [Old Tom](muse:el/${tom.id}).`,
    appearance: 'A crown of coral.',
    residence: sea.id,
    fields: { Born: { year: 1180 }, Title: 'King of the Deep' },
    photos: [IMG],
  });
  // A link that leads nowhere, stored as one from before #1024 would be (the
  // connector now refuses to write it).
  await db.doc(`muse_projects/${pid}/elements/${peter.id}`).update({
    bio:
      `Rules from [Old Brass](muse:el/${sea.id}). Squire to [Old Tom](muse:el/${tom.id}), ` +
      'and to [a ghost](muse:el/el_gone).',
    mentions: FieldValue.arrayUnion('el_gone'),
  });
  const twin = await make('character', 'King: Peter?');
  await make('faction', 'The Crows');
  await make('concept', 'The Tide');
  const war = await make('epoch', 'The Border War', { when: '1190 – 1210', significance: 5 });
  const ford = await make('event', 'Battle of the Ford', {
    when: '1195',
    significance: 4,
    partOf: war.id,
  });
  await call(ann, 'create_classification', { projectId: pid, type: 'object', name: 'Weapons' });
  const sword = await call(ann, 'create_class', {
    projectId: pid,
    classificationId: 'Weapons',
    name: 'Sword',
    description: `Like [King Peter](muse:el/${peter.id})’s.`,
  });
  const brand = await make('object', 'Brand', { photos: [LOST] });
  await call(ann, 'classify', { projectId: pid, elementId: brand.id, add: ['Sword'] });
  await call(ann, 'set_relationship', {
    projectId: pid,
    a: marta.id,
    b: peter.id,
    aToB: 'mother of',
    bToA: 'son of',
    when: '1180',
  });
  await call(ann, 'set_relationship', {
    projectId: pid,
    a: peter.id,
    b: ford.id,
    aToB: 'fought in',
    bToA: 'fought by',
  });
  await call(ann, 'set_relationship', {
    projectId: pid,
    a: peter.id,
    b: tom.id,
    aToB: 'squire of',
    bToA: 'knight of',
  });
  const { schematic } = await call(ann, 'add_schematic', {
    projectId: pid,
    elementId: sea.id,
    name: 'Ground floor',
    imageId: IMG,
  });
  await call(ann, 'set_point', {
    projectId: pid,
    schematicId: schematic.id,
    name: 'Throne',
    x: 0.5,
    y: 0.5,
    link: peter.id,
  });
  await call(ann, 'update_project', {
    projectId: pid,
    summary: `Ruled by [the king](muse:el/${peter.id}); its [swords](muse:cl/${sword.id}).`,
    cover: BIG,
  });
  await call(ann, 'retire_element', { projectId: pid, elementId: tom.id });
  return { pid, sea, tom, marta, peter, twin, war, ford, brand, sword };
}

// Every relative link in a page, resolved against its folder and decoded.
function targets(from, page) {
  const out = [];
  const re = /!?\[(?:[^\]\\]|\\.)*\]\(([^)\s]+)\)/g;
  let m;
  while ((m = re.exec(page))) {
    if (/^[a-z]+:/i.test(m[1])) continue;
    const parts = from.split('/').slice(0, -1);
    decodeURIComponent(m[1])
      .split('/')
      .forEach((seg) => (seg === '..' ? parts.pop() : parts.push(seg)));
    out.push(parts.join('/'));
  }
  return out;
}

const frontOf = (text) => yaml.load(/^---\n([\s\S]*?)\n---\n/.exec(text)[1]);

describe('the export', () => {
  test('the zip, fetched by its link, holds every page and photo, its links all in it', async () => {
    const c = await court();
    const done = await call(ann, 'export', { projectId: c.pid });
    expect(done).toMatchObject({ name: 'The Drowned Court.zip', images: 2 });
    expect(Date.parse(done.expiresAt) - Date.now()).toBeGreaterThan(59 * 60 * 1000);
    expect(Date.parse(done.expiresAt) - Date.now()).toBeLessThanOrEqual(60 * 60 * 1000);

    // The link works, and gives the zip.
    const res = await fetch(done.link);
    expect(res.status).toBe(200);
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.length).toBe(done.bytes);
    const files = readZip(buf);
    const byName = new Map(files.map((f) => [f.name, f.bytes]));
    expect(files.map((f) => f.name).sort()).toEqual(
      [
        'README.md',
        'Characters/King Peter.md',
        'Characters/King Peter 2.md',
        'Characters/Marta.md',
        'Factions/The Crows.md',
        'Locations/The Sunken City.md',
        'Objects/Brand.md',
        'Concepts/The Tide.md',
        'Events/Battle of the Ford.md',
        'Epochs/The Border War.md',
        'Retired/Old Tom.md',
        'Classes/Weapons.md',
        'Classes/Weapons/Sword.md',
        'Schematics/The Sunken City - Ground floor.md',
        'Timeline.md',
        'images/King Peter young.png',
        'images/The Sunken City.webp',
        'images/The Sunken City - Ground floor.jpg',
      ].sort()
    );
    expect(done.files).toBe(files.length);
    // Each photo's screen copy, byte for byte.
    expect(byName.get('images/King Peter young.png')).toEqual(PNG_BYTES);
    expect(byName.get('images/The Sunken City.webp')).toEqual(WEBP_BYTES);
    // The schematic's picture with its pins drawn on, as a JPEG.
    const pinned = await sharp(byName.get('images/The Sunken City - Ground floor.jpg')).metadata();
    expect(pinned).toMatchObject({ format: 'jpeg', width: 64, height: 32 });
    const plan = byName.get('Schematics/The Sunken City - Ground floor.md').toString('utf8');
    expect(plan).toContain(
      '![Ground floor, its points numbered](../images/The%20Sunken%20City%20-%20Ground%20floor.jpg)\n\n[The picture without its pins](../images/King%20Peter%20young.png)'
    );
    expect(plan).toContain(
      '## Points\n\n1. **Throne** — [King Peter](../Characters/King%20Peter.md)'
    );

    // Every link in every page goes to a file in the zip.
    let links = 0;
    files
      .filter((f) => f.name.endsWith('.md'))
      .forEach((f) => {
        const text = f.bytes.toString('utf8');
        expect(text).not.toMatch(/muse:(el|cl)\//);
        targets(f.name, text).forEach((to) => {
          links += 1;
          expect({ from: f.name, to, there: byName.has(to) }).toEqual({
            from: f.name,
            to,
            there: true,
          });
        });
      });
    expect(links).toBeGreaterThan(30);

    // A page as it reads, under its front matter.
    const peter = byName.get('Characters/King Peter.md').toString('utf8');
    expect(frontOf(peter)).toEqual({
      type: 'character',
      aliases: ['The Drowned King'],
      residence: 'The Sunken City',
      Born: '1180 CE',
      Title: 'King of the Deep',
    });
    expect(peter).toContain('![King Peter: young](../images/King%20Peter%20young.png)');
    expect(peter).toContain(
      'Rules from [Old Brass](../Locations/The%20Sunken%20City.md). Squire to [Old Tom](../Retired/Old%20Tom.md), and to a ghost.'
    );
    expect(peter).toContain('- son of [Marta](Marta.md) (1180 CE)');
    expect(peter).toContain(
      '## Events\n\n- [Battle of the Ford](../Events/Battle%20of%20the%20Ford.md) — 1195 CE'
    );
    expect(frontOf(byName.get('Retired/Old Tom.md').toString('utf8'))).toEqual({
      type: 'character',
      retired: true,
    });
    // A photo whose files are gone is left out, as the page leaves it out.
    expect(byName.get('Objects/Brand.md').toString('utf8')).not.toContain('![');
    expect(byName.get('Classes/Weapons/Sword.md').toString('utf8')).toContain(
      'Like [King Peter](../../Characters/King%20Peter.md)’s.'
    );
    expect(byName.get('Timeline.md').toString('utf8')).toContain(
      '- **1195 CE** — [Battle of the Ford](Events/Battle%20of%20the%20Ford.md) · 4 of 5 (Major)'
    );
    const readme = byName.get('README.md').toString('utf8');
    expect(readme).toContain('![The Sunken City](images/The%20Sunken%20City.webp)');
    expect(readme).toContain(
      'Ruled by [the king](Characters/King%20Peter.md); its [swords](Classes/Weapons/Sword.md).'
    );

    // At the owner's own path, sent as a download, and set to go in an hour.
    expect(expiring).toHaveLength(1);
    expect(expiring[0].delaySeconds).toBe(3600);
    expect(expiring[0].data.path).toMatch(/^muse_exports\/ann\/[0-9a-f]{24}\.zip$/);
    expect(done.link).toContain(encodeURIComponent(expiring[0].data.path));
    const [meta] = await bucket.file(expiring[0].data.path).getMetadata();
    expect(meta.contentType).toBe('application/zip');
    expect(meta.contentDisposition).toBe(
      'attachment; filename="The Drowned Court.zip"; filename*=UTF-8\'\'The%20Drowned%20Court.zip'
    );
    expect(meta.metadata.expires).toBe(done.expiresAt);
  });

  test('a manuscript’s folder holds its README, a page per live chapter by act, and their images (M-504)', async () => {
    const { id: pid } = await call(ann, 'create_project', { title: 'The Long Road' });
    const mara = (
      await call(ann, 'create_element', { projectId: pid, type: 'character', name: 'Mara' })
    ).id;
    const { manuscript } = await call(ann, 'create_manuscript', {
      projectId: pid,
      title: 'The Long Road',
      peek: `A road, and [Mara](muse:el/${mara}).`,
      acts: ['Leaving', 'Arriving'],
    });
    const add = async (title, input) =>
      (
        await call(ann, 'add_chapter', {
          projectId: pid,
          manuscript: manuscript.id,
          title,
          ...input,
        })
      ).chapter;
    const gate = await add('The Gate', {
      act: 'Leaving',
      status: 'revised',
      text: `[Mara](muse:el/${mara}) at the gate.\n\n![The king](muse:im/${IMG})\n\n![Gone](muse:im/${LOST})`,
      notes: 'Check the "lamp".',
    });
    await add('The Town', { act: 'Arriving', text: 'The town was loud.' });
    const cut = await add('The Cut', { act: 'Leaving', text: 'Not in the book.' });
    await call(ann, 'retire_chapter', {
      projectId: pid,
      manuscript: manuscript.id,
      chapter: cut.id,
    });

    const done = await call(ann, 'export', { projectId: pid });
    const files = readZip(Buffer.from(await (await fetch(done.link)).arrayBuffer()));
    const byName = new Map(files.map((f) => [f.name, f.bytes]));
    expect(files.map((f) => f.name).sort()).toEqual(
      [
        'README.md',
        'Characters/Mara.md',
        'Timeline.md',
        'Manuscripts/The Long Road/README.md',
        'Manuscripts/The Long Road/Act 1 - Leaving/01 The Gate.md',
        'Manuscripts/The Long Road/Act 2 - Arriving/02 The Town.md',
        'images/King Peter young.png',
      ].sort()
    );
    expect(done.files).toBe(files.length);
    const text = (name) => byName.get(name).toString('utf8');

    // The chapter: its front matter, then only its text; links and images
    // rewritten to files that are in the zip; an image that is gone, its caption.
    const page = text('Manuscripts/The Long Road/Act 1 - Leaving/01 The Gate.md');
    expect(frontOf(page)).toEqual({
      title: 'The Gate',
      manuscript: 'The Long Road',
      act: 'Leaving',
      chapter: 1,
      status: 'revised',
      words: expect.any(Number),
      notes: 'Check the "lamp".',
    });
    expect(page).toContain('[Mara](../../../Characters/Mara.md) at the gate.');
    expect(page).toContain('![The king](../../../images/King%20Peter%20young.png)');
    expect(page).toContain('Gone');
    expect(page).not.toMatch(/muse:/);
    expect(page).not.toContain('Not in the book');

    // Its README and the project's.
    const readme = text('Manuscripts/The Long Road/README.md');
    expect(readme).toContain('A road, and [Mara](../../Characters/Mara.md).');
    expect(readme).toContain('### Act 1 · Leaving');
    expect(readme).toContain('[1. The Gate](Act%201%20-%20Leaving/01%20The%20Gate.md)');
    expect(readme).toContain('[2. The Town](Act%202%20-%20Arriving/02%20The%20Town.md)');
    expect(readme).not.toContain('The Cut');
    expect(text('README.md')).toContain(
      '- [The Long Road](Manuscripts/The%20Long%20Road/README.md) · 2 chapters'
    );

    // Every link in every page is to a file in the zip.
    files
      .filter((f) => f.name.endsWith('.md'))
      .forEach((f) => {
        targets(f.name, f.bytes.toString('utf8')).forEach((to) =>
          expect({ from: f.name, to, there: byName.has(to) }).toEqual({
            from: f.name,
            to,
            there: true,
          })
        );
      });
  });

  test('a schematic whose pins cannot be drawn shows its plain picture', async () => {
    const c = await court();
    // The Sunken City's photo is not a picture sharp can read.
    const { schematic } = await call(ann, 'add_schematic', {
      projectId: c.pid,
      elementId: c.sea.id,
      name: 'Upper floor',
      imageId: BIG,
    });
    await call(ann, 'set_point', {
      projectId: c.pid,
      schematicId: schematic.id,
      name: 'Bell',
      x: 0.5,
      y: 0.5,
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const done = await call(ann, 'export', { projectId: c.pid });
    warn.mockRestore();
    const files = readZip(Buffer.from(await (await fetch(done.link)).arrayBuffer()));
    const byName = new Map(files.map((f) => [f.name, f.bytes]));
    expect(byName.has('images/The Sunken City - Upper floor.jpg')).toBe(false);
    expect(byName.has('images/The Sunken City - Ground floor.jpg')).toBe(true);
    const plan = byName.get('Schematics/The Sunken City - Upper floor.md').toString('utf8');
    expect(plan).toContain('![The Sunken City](../images/The%20Sunken%20City.webp)');
    expect(plan).not.toContain('without its pins');
    expect(plan).toContain('1. **Bell**');
  });

  test('another user’s project is refused, by the tool and the callable', async () => {
    const { pid } = await court();
    await expect(call(bob, 'export', { projectId: pid })).rejects.toThrow(/Project not found/);
    await expect(
      museExport.run({ data: { projectId: pid }, auth: { uid: 'bob', token: { apps: ['muse'] } } })
    ).rejects.toMatchObject({ code: 'not-found' });
    await expect(
      museExport.run({ data: { projectId: pid }, auth: { uid: 'ann', token: { apps: ['loom'] } } })
    ).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(museExport.run({ data: { projectId: pid } })).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    await expect(
      museExport.run({
        data: { projectId: '../x' },
        auth: { uid: 'ann', token: { apps: ['muse'] } },
      })
    ).rejects.toMatchObject({ code: 'not-found' });
    const [left] = await bucket.getFiles({ prefix: 'muse_exports/' });
    expect(left).toHaveLength(0);
  });

  test('after its hour the zip is deleted, and its link no longer works', async () => {
    const project = await call(ann, 'create_project', { title: 'Small' });
    const done = await call(ann, 'export', { projectId: project.id });
    expect(done).toMatchObject({ files: 2, images: 0 }); // README.md and Timeline.md
    expect((await fetch(done.link)).status).toBe(200);
    expect(await exporter.expireExport(expiring[0].data.path)).toBe(true);
    expect((await fetch(done.link)).status).toBe(404);
    // Only an export's path is deleted.
    expect(await exporter.expireExport('studio/img_x/current')).toBe(false);
    expect(await exporter.expireExport('muse_exports/ann/../x.zip')).toBe(false);
  });

  test('an export clears its owner’s past their hour, and no one else’s', async () => {
    const project = await call(ann, 'create_project', { title: 'Small' });
    const past = new Date(Date.now() - 1000).toISOString();
    const later = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const put = (p, expires) =>
      bucket.file(p).save(Buffer.from('zip'), { metadata: { metadata: { expires } } });
    await put('muse_exports/ann/old.zip', past);
    await put('muse_exports/ann/recent.zip', later);
    await put('muse_exports/bob/old.zip', past);
    await call(ann, 'export', { projectId: project.id });
    const [files] = await bucket.getFiles({ prefix: 'muse_exports/' });
    const names = files.map((f) => f.name);
    expect(names).not.toContain('muse_exports/ann/old.zip');
    expect(names).toContain('muse_exports/ann/recent.zip');
    expect(names).toContain('muse_exports/bob/old.zip');
    expect(names.filter((n) => n.startsWith('muse_exports/ann/'))).toHaveLength(2);
  });

  test('when it can’t be set to expire, the zip is deleted and no link given', async () => {
    const project = await call(ann, 'create_project', { title: 'Small' });
    expireFails = true;
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    await expect(call(ann, 'export', { projectId: project.id })).rejects.toThrow(
      /couldn’t be finished/
    );
    expect(quiet).toHaveBeenCalledWith(expect.stringMatching(/couldn't set .* to expire/));
    quiet.mockRestore();
    const [files] = await bucket.getFiles({ prefix: 'muse_exports/' });
    expect(files).toHaveLength(0);
  });
});
