'use strict';

/**
 * An image by its link, for the Muse editor (planning/the-muse.md ED5, MN4;
 * M-502 / #1005): the museImportImage callable brings the image at an https
 * link into the studio's library for a `muse` user, by the code the
 * connectors' studio_import uses (functions/studio/import.js). A file that
 * isn't an image, one too large, and a caller without the claim are refused.
 * Runs against the Firestore and Storage emulators; the web is faked at the
 * request, so the link checks and the size limit are the real ones.
 *
 * Run: firebase emulators:exec --only firestore,storage --project demo-olympus-rules-test \
 *        "cd tests && npx jest muse-image-import --verbose"
 */

const PROJECT = 'demo-muse-image-import';
const BUCKET = `${PROJECT}.appspot.com`;
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || 'localhost:8080';
process.env.FIREBASE_STORAGE_EMULATOR_HOST =
  process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';
process.env.GCLOUD_PROJECT = PROJECT;

jest.mock('../functions/gemini', () => ({ callGemini: jest.fn() }));

// The web, as answers by link: the real fetchImage, with its request faked.
const mockWeb = {};
jest.mock('../functions/studio/fetch', () => {
  const actual = jest.requireActual('../functions/studio/fetch');
  const { EventEmitter: Emitter } = require('events');
  const { PassThrough: Pass } = require('stream');
  const request = (url, options, onResponse) => {
    const req = new Emitter();
    req.end = () => {
      const answer = mockWeb[String(url)] || { status: 404 };
      const res = new Pass();
      res.statusCode = answer.status || 200;
      res.headers = answer.headers || {};
      setImmediate(() => {
        onResponse(res);
        res.end(answer.body || Buffer.alloc(0));
      });
    };
    req.destroy = (err) => err && req.emit('error', err);
    return req;
  };
  return { ...actual, fetchImage: (link) => actual.fetchImage(link, { request }) };
});

require('firebase-functions-test')({ projectId: PROJECT, storageBucket: BUCKET }, null);
const { museImportImage } = require('../functions/index');
const { MAX_BYTES } = require('../functions/studio/formats');
const path = require('path');
const functionsDir = path.resolve(__dirname, '../functions');
const { getFirestore } = require(
  require.resolve('firebase-admin/firestore', { paths: [functionsDir] })
);
const { getStorage } = require(
  require.resolve('firebase-admin/storage', { paths: [functionsDir] })
);

const db = getFirestore();
const bucket = getStorage().bucket(BUCKET);

const WRITER = { uid: 'writer-001', token: { apps: ['muse'] } };
const BUILDER = { uid: 'builder-001', token: { apps: ['cartographer'] } };
const PLAYER = { uid: 'player-001', token: { apps: ['loom'] } };

// The smallest PNG the studio takes: its header with a size.
function png(width, height) {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr]);
}

const LINK = 'https://images.example.com/ford.png?sig=abc';
const call = (data, auth = WRITER) => museImportImage.run({ data, auth });

beforeEach(async () => {
  for (const key of Object.keys(mockWeb)) delete mockWeb[key];
  await db.recursiveDelete(db.collection('studio_images'));
  await bucket.deleteFiles({ force: true }).catch(() => {});
});

afterAll(async () => {
  await db.terminate();
});

describe('a Muse writer', () => {
  test('brings a PNG at a link into the studio, titled and labelled by the page', async () => {
    mockWeb[LINK] = { body: png(800, 600), headers: { 'content-type': 'image/png' } };
    const { image, existing } = await call({
      url: LINK,
      title: 'The Ford: image',
      kind: 'scene',
      labels: ['The Long Road'],
    });
    expect(existing).toBe(false);
    expect(image).toMatchObject({
      id: expect.stringMatching(/^img_[0-9a-f]{16}$/),
      title: 'The Ford: image',
      kind: 'scene',
      labels: ['the long road'],
      via: 'import',
      createdBy: WRITER.uid,
      width: 800,
      height: 600,
      format: 'png',
    });
    const stored = (await db.collection('studio_images').doc(image.id).get()).data();
    // The link is kept without its query, which may hold a key.
    expect(stored.source).toEqual({ url: 'https://images.example.com/ford.png' });
    const [files] = await bucket.getFiles({ prefix: `studio/${image.id}/` });
    expect(files.length).toBeGreaterThan(0);
  });

  test('the same link again gives the same image', async () => {
    mockWeb[LINK] = { body: png(80, 60) };
    const first = await call({ url: LINK, title: 'Once', kind: 'scene' });
    const again = await call({ url: LINK, title: 'Twice', kind: 'scene' });
    expect(again.existing).toBe(true);
    expect(again.image.id).toBe(first.image.id);
    expect((await db.collection('studio_images').get()).size).toBe(1);
  });

  test('a file that isn’t an image is refused, and nothing is kept', async () => {
    mockWeb[LINK] = { body: Buffer.from('<html>not a picture</html>') };
    await expect(call({ url: LINK, title: 'Page', kind: 'scene' })).rejects.toMatchObject({
      code: 'invalid-argument',
      message: expect.stringMatching(/can’t be used/),
    });
    expect((await db.collection('studio_images').get()).size).toBe(0);
  });

  test('a file too large is refused', async () => {
    mockWeb[LINK] = { headers: { 'content-length': String(MAX_BYTES + 1) } };
    await expect(call({ url: LINK, title: 'Huge', kind: 'scene' })).rejects.toMatchObject({
      code: 'invalid-argument',
      message: expect.stringMatching(/over 30 MB/),
    });
    mockWeb[LINK] = { body: Buffer.alloc(MAX_BYTES + 1) };
    await expect(call({ url: LINK, title: 'Huge', kind: 'scene' })).rejects.toMatchObject({
      code: 'invalid-argument',
    });
    expect((await db.collection('studio_images').get()).size).toBe(0);
  });

  test('a link that isn’t https to the public web, or none, is refused', async () => {
    for (const url of ['http://images.example.com/a.png', 'https://10.0.0.5/a.png', '', 'x']) {
      await expect(call({ url, title: 'Bad', kind: 'scene' })).rejects.toMatchObject({
        code: 'invalid-argument',
      });
    }
    await expect(call({ title: 'None', kind: 'scene' })).rejects.toMatchObject({
      code: 'invalid-argument',
    });
  });

  test('a link that doesn’t answer says so', async () => {
    await expect(call({ url: LINK, title: 'Gone', kind: 'scene' })).rejects.toMatchObject({
      code: 'invalid-argument',
      message: expect.stringMatching(/answered 404/),
    });
  });
});

describe('without the muse claim', () => {
  test('a Cartographer editor and a player are refused', async () => {
    mockWeb[LINK] = { body: png(80, 60) };
    for (const auth of [BUILDER, PLAYER, { uid: 'none-001', token: {} }]) {
      await expect(call({ url: LINK, title: 'x', kind: 'scene' }, auth)).rejects.toMatchObject({
        code: 'permission-denied',
      });
    }
    expect((await db.collection('studio_images').get()).size).toBe(0);
  });

  test('the signed-out are refused', async () => {
    await expect(
      museImportImage.run({ data: { url: LINK, title: 'x', kind: 'scene' }, auth: null })
    ).rejects.toMatchObject({ code: 'unauthenticated' });
  });
});
