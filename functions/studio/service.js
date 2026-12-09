'use strict';

const { HttpsError } = require('firebase-functions/v2/https');
const { readImage } = require('./formats');
const { createLibrary, summary, LibraryError } = require('./library');
const { createCosts, CostError } = require('./costs');
const { JobError } = require('./jobs');
const { importImage, ImportError } = require('./import');
const { FetchError } = require('./fetch');

/**
 * The image studio's callables (planning/the-image-studio.md §4.1; L-701 /
 * #537). Anyone with the `cartographer` claim uses the studio (S1), and so does
 * anyone with the `muse` claim (M-104).
 *
 * upload(uid, { uploadId, title, kind, labels, prompt })
 *   Adds an uploaded image to the library (S5). The page puts the file in the
 *   editor's upload folder first, as studio.png, studio.jpg, studio.webp or
 *   studio.svg (storage.rules); the file is read by its bytes, never its
 *   name, and an SVG is cleaned as set_art cleans it. The upload is removed
 *   once it is in the library.
 *
 * importUrl(uid, { url, title, kind, labels })
 *   Brings the image at an https link into the library, as studio_import does
 *   (./import.js; the Muse editor's "Image by link", ED5): the link held to
 *   the public web, the file judged by its bytes. A link brought in before
 *   gives that image (existing: true).
 */

const UPLOAD_ID = /^[A-Za-z0-9_-]{8,64}$/;
const UPLOAD_FILES = ['studio.png', 'studio.jpg', 'studio.webp', 'studio.svg'];
const MAX_PROMPT = 4000;

// The library's refusals, as the callables' errors.
function asHttps(err) {
  if (
    err instanceof LibraryError ||
    err instanceof CostError ||
    err instanceof JobError ||
    err instanceof ImportError ||
    err instanceof FetchError
  ) {
    return new HttpsError(err.code, err.message);
  }
  return err;
}

function createStudioService({
  db,
  bucket,
  FieldValue,
  auth,
  jobs,
  fetchImage,
  now = () => Date.now(),
}) {
  const library = createLibrary({ db, bucket, now });
  const ledger = FieldValue ? createCosts({ db, FieldValue, now }) : null;

  async function upload(uid, { uploadId, title, kind, view, labels, prompt } = {}) {
    if (typeof uploadId !== 'string' || !UPLOAD_ID.test(uploadId)) {
      throw new HttpsError('invalid-argument', 'uploadId is required.');
    }
    if (prompt !== undefined && (typeof prompt !== 'string' || prompt.length > MAX_PROMPT)) {
      throw new HttpsError('invalid-argument', `A prompt is text, up to ${MAX_PROMPT} characters.`);
    }
    const files = UPLOAD_FILES.map((name) =>
      bucket.file(`cartographer/${uid}/${uploadId}/${name}`)
    );
    let found = null;
    for (const file of files) {
      if ((await file.exists())[0]) {
        found = file;
        break;
      }
    }
    if (!found) throw new HttpsError('not-found', 'Upload the image first.');
    const [bytes] = await found.download();
    let image;
    try {
      image = readImage(bytes);
    } catch (err) {
      throw new HttpsError('invalid-argument', `The image can't be used: ${err.message}.`);
    }
    let record;
    try {
      record = await library.addImage({
        title,
        kind,
        view: view || null,
        labels,
        prompt: prompt || null,
        file: image,
        createdBy: uid,
        via: 'upload',
        source: { upload: found.name.split('/').pop() },
      });
    } catch (err) {
      throw asHttps(err);
    }
    await Promise.all(files.map((file) => file.delete({ ignoreNotFound: true })));
    return { image: summary(record.id, record) };
  }

  async function importUrl(uid, { url, title, kind, labels } = {}) {
    if (typeof url !== 'string' || !url.trim()) {
      throw new HttpsError('invalid-argument', 'Give the image’s https link.');
    }
    try {
      const { record, existing } = await importImage(library, {
        uid,
        url: url.trim(),
        title,
        kind,
        labels,
        fetchImage,
      });
      return { image: summary(record.id, record), existing };
    } catch (err) {
      throw asHttps(err);
    }
  }

  async function costs(uid, { month } = {}) {
    if (month !== undefined && typeof month !== 'string') {
      throw new HttpsError('invalid-argument', 'A month is written yyyy-mm.');
    }
    let totals;
    try {
      totals = await ledger.totals({ month, recent: 20 });
    } catch (err) {
      throw asHttps(err);
    }
    // Editors' names for the panel ("by who"), where Auth knows them.
    const names = {};
    const uids = totals.who.map((w) => w.uid).filter((id) => id !== uid);
    if (auth && uids.length) {
      try {
        const found = await auth.getUsers(uids.slice(0, 100).map((id) => ({ uid: id })));
        for (const user of found.users) {
          names[user.uid] = user.displayName || user.email || user.uid;
        }
      } catch {
        // Names are a nicety: the uids stand in.
      }
    }
    return { ...totals, names };
  }

  async function generate(uid, data = {}) {
    if (!jobs) throw new HttpsError('unavailable', 'Generation isn’t set up.');
    try {
      const job = await jobs().start(uid, data, 'page');
      return { job: { id: job.id, state: job.state, request: job.request } };
    } catch (err) {
      throw asHttps(err);
    }
  }

  return { upload, importUrl, costs, generate, library, ledger };
}

module.exports = { createStudioService, asHttps, UPLOAD_FILES };
