'use strict';

/**
 * Cloud Storage security rules (C-1 / #368): Cartographer map uploads and
 * world map images. Runs against the Storage emulator.
 *
 * Run: firebase emulators:exec --only firestore,storage --project demo-olympus-rules-test \
 *        "cd tests && npx jest storage-rules --verbose"
 */

const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require('@firebase/rules-unit-testing');
const { readFileSync } = require('fs');
const { resolve } = require('path');

const PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || 'demo-olympus-rules-test';

const BUILDER = 'builder-001';
const UPLOAD = 'upload-0001';
const JSON_TYPE = { contentType: 'application/json' };
const PNG_TYPE = { contentType: 'image/png' };
const bytes = (n) => new Uint8Array(n);

let testEnv;

beforeAll(async () => {
  const [host, port] = (process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199').split(':');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    storage: {
      rules: readFileSync(resolve(__dirname, '../storage.rules'), 'utf8'),
      host,
      port: parseInt(port, 10),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearStorage();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.storage().ref('worlds/nisia-000001/map.png').put(bytes(16), PNG_TYPE);
    await ctx.storage().ref('worlds/nisia-000001/town-loc_1-abc123.png').put(bytes(16), PNG_TYPE);
    await ctx.storage().ref(`cartographer/${BUILDER}/${UPLOAD}/map.json`).put(bytes(16), JSON_TYPE);
  });
});

afterAll(async () => {
  await testEnv.cleanup();
});

const storageAs = (uid, apps) => testEnv.authenticatedContext(uid, { apps }).storage();
const builder = () => storageAs(BUILDER, ['cartographer']);
const uploadPath = (file, uid = BUILDER, uploadId = UPLOAD) =>
  `cartographer/${uid}/${uploadId}/${file}`;

describe('Cartographer uploads', () => {
  test('a world builder can upload an Azgaar JSON export and a PNG to their own folder', async () => {
    await assertSucceeds(builder().ref(uploadPath('map.json')).put(bytes(1024), JSON_TYPE));
    await assertSucceeds(builder().ref(uploadPath('map.png')).put(bytes(1024), PNG_TYPE));
  });

  test("a town's art (town.png) uploads to the same folder, as a PNG only (L-347)", async () => {
    await assertSucceeds(builder().ref(uploadPath('town.png')).put(bytes(1024), PNG_TYPE));
    // A battle map's art (L-355) the same way.
    await assertSucceeds(builder().ref(uploadPath('battlemap.png')).put(bytes(1024), PNG_TYPE));
    await assertFails(builder().ref(uploadPath('battlemap.png')).put(bytes(64), JSON_TYPE));
    // SVG art (L-356): as image/svg+xml, up to 1 MB.
    const SVG_TYPE = { contentType: 'image/svg+xml' };
    await assertSucceeds(builder().ref(uploadPath('town.svg')).put(bytes(1024), SVG_TYPE));
    await assertSucceeds(builder().ref(uploadPath('battlemap.svg')).put(bytes(1024), SVG_TYPE));
    await assertFails(builder().ref(uploadPath('battlemap.svg')).put(bytes(64), PNG_TYPE));
    await assertFails(builder().ref(uploadPath('map.svg')).put(bytes(64), SVG_TYPE));
    await assertFails(
      builder()
        .ref(uploadPath('town.svg'))
        .put(bytes(1024 * 1024 + 1), SVG_TYPE)
    );
    await assertFails(builder().ref(uploadPath('town.png')).put(bytes(64), JSON_TYPE));
    await assertFails(
      storageAs('someone-else', ['cartographer'])
        .ref(uploadPath('town.png'))
        .put(bytes(64), PNG_TYPE)
    );
    await assertFails(
      builder()
        .ref(uploadPath('town.png'))
        .put(bytes(30 * 1024 * 1024 + 1), PNG_TYPE)
    );
  });

  test('…and read and delete their own uploads', async () => {
    await assertSucceeds(builder().ref(uploadPath('map.json')).getMetadata());
    await assertSucceeds(builder().ref(uploadPath('map.json')).delete());
  });

  test("nobody can write into or read another user's upload folder", async () => {
    const other = storageAs('builder-002', ['cartographer']);
    await assertFails(other.ref(uploadPath('map.json')).put(bytes(8), JSON_TYPE));
    await assertFails(other.ref(uploadPath('map.json')).getMetadata());
    await assertFails(other.ref(uploadPath('map.json')).delete());
  });

  test('uploading needs the cartographer claim', async () => {
    const player = storageAs(BUILDER, ['loom']);
    await assertFails(player.ref(uploadPath('map.json')).put(bytes(8), JSON_TYPE));
    const anonymous = testEnv.unauthenticatedContext().storage();
    await assertFails(anonymous.ref(uploadPath('map.json')).put(bytes(8), JSON_TYPE));
  });

  test.each([
    ['a file name other than map.json / map.png', 'notes.txt', { contentType: 'text/plain' }],
    ['JSON uploaded as map.png', 'map.png', JSON_TYPE],
    ['a PNG uploaded as map.json', 'map.json', PNG_TYPE],
    ['an SVG image', 'map.png', { contentType: 'image/svg+xml' }],
  ])('rejects %s', async (_label, file, metadata) => {
    await assertFails(builder().ref(uploadPath(file)).put(bytes(64), metadata));
  });

  test('rejects an upload id that is too short or has odd characters', async () => {
    await assertFails(
      builder()
        .ref(uploadPath('map.json', BUILDER, 'short'))
        .put(bytes(8), JSON_TYPE)
    );
    await assertFails(
      builder()
        .ref(uploadPath('map.json', BUILDER, 'bad.id.!!!'))
        .put(bytes(8), JSON_TYPE)
    );
  });

  test('rejects a PNG over 30 MB', async () => {
    await assertFails(
      builder()
        .ref(uploadPath('map.png'))
        .put(bytes(30 * 1024 * 1024 + 1), PNG_TYPE)
    );
  });
});

describe('world map images', () => {
  test('players and world builders can read them', async () => {
    await assertSucceeds(
      storageAs('player-001', ['loom']).ref('worlds/nisia-000001/map.png').getMetadata()
    );
    await assertSucceeds(builder().ref('worlds/nisia-000001/map.png').getMetadata());
  });

  test("so can towns' art, which no client can write", async () => {
    const art = 'worlds/nisia-000001/town-loc_1-abc123.png';
    await assertSucceeds(storageAs('player-001', ['loom']).ref(art).getMetadata());
    await assertFails(storageAs('someone', ['symposium']).ref(art).getMetadata());
    await assertFails(builder().ref(art).put(bytes(8), PNG_TYPE));
  });

  test('others cannot, and no client can write them', async () => {
    await assertFails(
      storageAs('someone', ['symposium']).ref('worlds/nisia-000001/map.png').getMetadata()
    );
    await assertFails(builder().ref('worlds/nisia-000001/map.png').put(bytes(8), PNG_TYPE));
    await assertFails(builder().ref('worlds/nisia-000001/map.png').delete());
  });
});

describe("the image studio's library (L-701)", () => {
  const IMAGE = 'studio/img_0123456789abcdef/v1.png';
  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.storage().ref(IMAGE).put(bytes(16), PNG_TYPE);
    });
  });

  test('an editor uploads an image for studioUpload, in each format', async () => {
    await assertSucceeds(builder().ref(uploadPath('studio.png')).put(bytes(1024), PNG_TYPE));
    await assertSucceeds(
      builder().ref(uploadPath('studio.jpg')).put(bytes(1024), { contentType: 'image/jpeg' })
    );
    await assertSucceeds(
      builder().ref(uploadPath('studio.webp')).put(bytes(1024), { contentType: 'image/webp' })
    );
    const SVG_TYPE = { contentType: 'image/svg+xml' };
    await assertSucceeds(builder().ref(uploadPath('studio.svg')).put(bytes(1024), SVG_TYPE));
    // Each name with its own type only, and the size limits.
    await assertFails(builder().ref(uploadPath('studio.jpg')).put(bytes(64), PNG_TYPE));
    await assertFails(
      builder()
        .ref(uploadPath('studio.webp'))
        .put(bytes(30 * 1024 * 1024 + 1), { contentType: 'image/webp' })
    );
    await assertFails(
      builder()
        .ref(uploadPath('studio.svg'))
        .put(bytes(1024 * 1024 + 1), SVG_TYPE)
    );
    await assertFails(
      storageAs(BUILDER, ['loom']).ref(uploadPath('studio.png')).put(bytes(64), PNG_TYPE)
    );
  });

  test('a Muse writer (the muse claim alone) uploads studio images, and nothing else (M-104)', async () => {
    const writer = () => storageAs(BUILDER, ['muse']);
    await assertSucceeds(writer().ref(uploadPath('studio.png')).put(bytes(1024), PNG_TYPE));
    await assertSucceeds(
      writer().ref(uploadPath('studio.jpg')).put(bytes(1024), { contentType: 'image/jpeg' })
    );
    await assertSucceeds(
      writer().ref(uploadPath('studio.webp')).put(bytes(1024), { contentType: 'image/webp' })
    );
    await assertSucceeds(
      writer().ref(uploadPath('studio.svg')).put(bytes(1024), { contentType: 'image/svg+xml' })
    );
    // The same limits and types as an editor's.
    await assertFails(writer().ref(uploadPath('studio.jpg')).put(bytes(64), PNG_TYPE));
    await assertFails(
      writer()
        .ref(uploadPath('studio.webp'))
        .put(bytes(30 * 1024 * 1024 + 1), { contentType: 'image/webp' })
    );
    // Their own folder only, and not the Cartographer's uploads.
    await assertFails(
      writer().ref(uploadPath('studio.png', 'someone-else')).put(bytes(64), PNG_TYPE)
    );
    await assertFails(writer().ref(uploadPath('map.json')).put(bytes(64), JSON_TYPE));
    await assertFails(writer().ref(uploadPath('map.png')).put(bytes(64), PNG_TYPE));
    await assertFails(writer().ref(uploadPath('town.png')).put(bytes(64), PNG_TYPE));
    await assertFails(writer().ref(uploadPath('battlemap.png')).put(bytes(64), PNG_TYPE));
    // And can't read an upload that isn't a studio one.
    await assertFails(writer().ref(uploadPath('map.json')).getMetadata());
    await assertSucceeds(writer().ref(uploadPath('studio.png')).getMetadata());
    // Neither claim, no upload.
    await assertFails(
      storageAs(BUILDER, ['symposium']).ref(uploadPath('studio.png')).put(bytes(64), PNG_TYPE)
    );
    await assertFails(
      storageAs(BUILDER, []).ref(uploadPath('studio.png')).put(bytes(64), PNG_TYPE)
    );
  });

  test('a Muse writer reads the library’s files too (M-104)', async () => {
    await assertSucceeds(storageAs('writer-001', ['muse']).ref(IMAGE).getMetadata());
  });

  test('editors read the library; players, others and the signed-out cannot', async () => {
    await assertSucceeds(builder().ref(IMAGE).getMetadata());
    await assertFails(storageAs('player-001', ['loom']).ref(IMAGE).getMetadata());
    await assertFails(storageAs('someone', []).ref(IMAGE).getMetadata());
    await assertFails(testEnv.unauthenticatedContext().storage().ref(IMAGE).getMetadata());
  });

  test('nobody writes or deletes it directly, editors included', async () => {
    await assertFails(builder().ref(IMAGE).put(bytes(8), PNG_TYPE));
    await assertFails(builder().ref('studio/img_new/v1.png').put(bytes(8), PNG_TYPE));
    await assertFails(builder().ref(IMAGE).delete());
  });
});

test('everything else is denied', async () => {
  await assertFails(
    builder().ref('anything/else.txt').put(bytes(8), { contentType: 'text/plain' })
  );
  await assertFails(builder().ref('anything/else.txt').getMetadata());
});

describe("players' own tokens (L-933)", () => {
  const PLAYER = 'player-001';
  const tokenPath = (uid = PLAYER, save = 'save-0001') => `loom_tokens/${uid}/${save}.webp`;
  const WEBP = { contentType: 'image/webp' };
  const player = () => storageAs(PLAYER, ['loom']);

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.storage().ref(tokenPath()).put(bytes(64), WEBP);
    });
  });

  test('its owner reads their token file', async () => {
    await assertSucceeds(player().ref(tokenPath()).getMetadata());
    await assertSucceeds(player().ref(tokenPath()).getDownloadURL());
  });

  test('nobody else can: another player, an editor, or the signed-out', async () => {
    await assertFails(storageAs('player-002', ['loom']).ref(tokenPath()).getMetadata());
    await assertFails(builder().ref(tokenPath()).getMetadata());
    await assertFails(testEnv.unauthenticatedContext().storage().ref(tokenPath()).getMetadata());
    // Without the loom claim, not even its owner.
    await assertFails(storageAs(PLAYER, []).ref(tokenPath()).getMetadata());
  });

  test('no client writes or deletes one, its owner included (loomUploadToken writes it)', async () => {
    await assertFails(player().ref(tokenPath()).put(bytes(64), WEBP));
    await assertFails(player().ref(tokenPath(PLAYER, 'save-0002')).put(bytes(64), WEBP));
    await assertFails(player().ref(tokenPath()).delete());
    await assertFails(storageAs('player-002', ['loom']).ref(tokenPath()).put(bytes(64), WEBP));
  });
});

describe("the Muse's Markdown exports (M-403)", () => {
  const WRITER = 'writer-001';
  const zipPath = (uid = WRITER, id = 'abc123') => `muse_exports/${uid}/${id}.zip`;
  const ZIP = { contentType: 'application/zip' };
  const writer = () => storageAs(WRITER, ['muse']);

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.storage().ref(zipPath()).put(bytes(64), ZIP);
    });
  });

  test('its owner reads their export', async () => {
    await assertSucceeds(writer().ref(zipPath()).getMetadata());
    await assertSucceeds(writer().ref(zipPath()).getDownloadURL());
  });

  test('nobody else can: another writer, an editor, or the signed-out', async () => {
    await assertFails(storageAs('writer-002', ['muse']).ref(zipPath()).getMetadata());
    await assertFails(builder().ref(zipPath()).getMetadata());
    await assertFails(testEnv.unauthenticatedContext().storage().ref(zipPath()).getMetadata());
    // Without the muse claim, not even its owner.
    await assertFails(storageAs(WRITER, ['loom']).ref(zipPath()).getMetadata());
  });

  test('no client writes or deletes one, its owner included (museExport writes it)', async () => {
    await assertFails(writer().ref(zipPath()).put(bytes(64), ZIP));
    await assertFails(writer().ref(zipPath(WRITER, 'other')).put(bytes(64), ZIP));
    await assertFails(writer().ref(zipPath()).delete());
    await assertFails(storageAs('writer-002', ['muse']).ref(zipPath()).delete());
  });
});
