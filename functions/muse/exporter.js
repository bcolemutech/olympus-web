'use strict';

const crypto = require('crypto');
const { FieldPath } = require('firebase-admin/firestore');
const calendar = require('./calendar');
const classes = require('./classes');
const model = require('./model');
const schematics = require('./schematics');
const manuscripts = require('./manuscripts');
const pages = require('./export');
const { createZip } = require('./zip');
const { viewSchematic } = require('./schematic-view');
const { FORMATS } = require('../studio/formats');
const { linkBase, currentPath } = require('../studio/library');
const { screenCurrentPath } = require('../studio/screen');
const { MuseError } = require('./store');

/**
 * The Markdown export (planning/the-muse.md §3 MU3, MU4, MU5; M-403 / #994):
 * a project read and written as a zip of Markdown pages (./export.js), with
 * each photo's screen copy, straight into Storage at
 * muse_exports/{uid}/{exportId}.zip, which only its owner may read
 * (storage.rules). The link it gives carries a download token and lasts an
 * hour: `expire` asks for the zip to be deleted then (a Cloud Tasks queue,
 * museExportExpire), and each export also clears its owner's older ones.
 *
 * Memory stays bounded: elements are read a page at a time and each file is
 * written to the zip and let go before the next (./zip.js); only the index,
 * the classes, the relationships and the schematics are held whole.
 *
 *   const exporter = createMuseExporter({ db, bucket, expire });
 *   await exporter.exportProject(uid, projectId)
 *     → { link, expiresAt, name, files, bytes, images }
 */

const LIFETIME_MS = 60 * 60 * 1000;
const PAGE = 200;
const CHAPTER_PAGE = 25; // chapters are long: read a few at a time
const IMAGE_READ = 25;
const PATH = /^muse_exports\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]{1,64}\.zip$/;
const ID = /^[A-Za-z0-9_-]{1,128}$/;

const exportPath = (uid, id) => `muse_exports/${uid}/${id}.zip`;

// A file name for the download, and its header (RFC 6266, with UTF-8).
function disposition(title) {
  const name = `${pages.safeName(title, 'Project')}.zip`;
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return {
    name,
    header: `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
  };
}

// An image's extension, from its studio record: its screen copy's when it
// has one (WebP), else its own.
function extOf(record) {
  const version = (record.versions || []).find((v) => v.n === record.current) || {};
  if (version.screen) return 'webp';
  return (FORMATS[version.format] || FORMATS.png).ext;
}

function createMuseExporter({ db, bucket, expire, now = () => Date.now() }) {
  const projectRef = (id) => db.collection('muse_projects').doc(id);

  async function project(uid, projectId) {
    if (typeof projectId !== 'string' || !ID.test(projectId)) {
      throw new MuseError('not-found', 'Project not found.');
    }
    const snap = await projectRef(projectId).get();
    if (!snap.exists || snap.get('owner') !== uid) {
      throw new MuseError('not-found', 'Project not found.');
    }
    const data = snap.data();
    return { id: snap.id, ...data, fields: data.fields || {}, lanes: data.lanes || [] };
  }

  const docs = (snap) => snap.docs.map((doc) => ({ id: doc.id, data: doc.data() }));

  // Where a photo's bytes are: its screen copy, or the image itself when it
  // has none (made before L-727); null when neither is there.
  async function fileOf(id) {
    for (const path of [screenCurrentPath(id), currentPath(id)]) {
      const [there] = await bucket.file(path).exists();
      if (there) return path;
    }
    return null;
  }

  // The photos named that are in the studio, with their files: Map id →
  // { title, ext, file }. One whose record or files are gone is left out, as
  // the page leaves it out.
  async function imageRecords(ids) {
    const out = new Map();
    const wanted = [...new Set(ids)].filter((id) => typeof id === 'string' && ID.test(id));
    for (let i = 0; i < wanted.length; i += IMAGE_READ) {
      const refs = wanted
        .slice(i, i + IMAGE_READ)
        .map((id) => db.collection('studio_images').doc(id));
      const snaps = (await db.getAll(...refs)).filter((snap) => snap.exists);
      const files = await Promise.all(snaps.map((snap) => fileOf(snap.id)));
      snaps.forEach((snap, n) => {
        if (!files[n]) return;
        const data = snap.data();
        out.set(snap.id, { title: data.title || snap.id, ext: extOf(data), file: files[n] });
      });
    }
    return out;
  }

  // Deletes the owner's exports past their hour (a failed expiry's left-overs).
  async function sweep(uid) {
    try {
      const [files] = await bucket.getFiles({ prefix: `muse_exports/${uid}/` });
      await Promise.all(
        files
          .filter((f) => {
            const expires = Date.parse(((f.metadata || {}).metadata || {}).expires || '');
            return !isFinite(expires) || expires <= now();
          })
          .map((f) => f.delete({ ignoreNotFound: true }))
      );
    } catch (err) {
      console.warn(`Export: sweeping ${uid}'s exports: ${err.message}`);
    }
  }

  async function exportProject(uid, projectId) {
    const p = await project(uid, projectId);
    await sweep(uid);
    const ref = projectRef(projectId);
    const [indexSnap, kindsSnap, classSnap, lightSnap, relSnap, scSnap, msSnap, chImgSnap] =
      await Promise.all([
        ref.collection('index').get(),
        ref.collection('classifications').get(),
        ref.collection('classes').get(),
        ref.collection('elements').select('type', 'name', 'retired', 'images').get(),
        ref.collection('relationships').get(),
        ref.collection('schematics').get(),
        ref.collection('manuscripts').get(),
        ref.collection('chapters').where('retired', '==', false).select('images').get(),
      ]);
    const index = model.readIndex(docs(indexSnap));
    const tree = classes.readTree(docs(kindsSnap), docs(classSnap));
    const light = lightSnap.docs.map((doc) => ({
      id: doc.id,
      type: doc.get('type'),
      name: doc.get('name') || '',
      retired: doc.get('retired') === true,
      images: doc.get('images') || [],
    }));
    const named = new Map(
      light.map((e) => [e.id, { name: e.name, type: e.type, retired: e.retired }])
    );
    const rels = relSnap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    const relsBy = new Map();
    rels.forEach((rel) =>
      [rel.a, rel.b].forEach((end) => {
        if (!relsBy.has(end)) relsBy.set(end, []);
        relsBy.get(end).push(rel);
      })
    );
    const plans = schematics.inOrder(scSnap.docs.map((doc) => schematics.read(doc.id, doc.data())));
    const plansBy = new Map();
    plans.forEach((s) => {
      if (!plansBy.has(s.element)) plansBy.set(s.element, []);
      plansBy.get(s.element).push(s);
    });

    const books = manuscripts.inOrder(
      msSnap.docs.map((doc) => manuscripts.read(doc.id, doc.data()))
    );
    const booksById = new Map(books.map((m) => [m.id, m]));
    const images = await imageRecords(
      []
        .concat(p.cover ? [p.cover] : [])
        .concat(...chImgSnap.docs.map((doc) => doc.get('images') || []))
        .concat(...light.map((e) => e.images))
        .concat(...Object.values(tree.classes).map((c) => c.images))
        .concat(plans.map((s) => s.image).filter(Boolean))
    );
    const paths = pages.planPaths({
      elements: light,
      tree,
      schematics: plans,
      images: [...images].map(([id, r]) => ({ id, title: r.title, ext: r.ext })),
      manuscripts: books,
    });
    const ctx = {
      project: p,
      cal: calendar.of(p),
      entries: index.entries,
      named,
      tree,
      paths,
      images,
      manuscripts: books,
      relsOf: (id) => relsBy.get(id) || [],
      schematicsOf: (id) => plansBy.get(id) || [],
    };

    const started = now();
    const id = crypto.randomBytes(12).toString('hex');
    const path = exportPath(uid, id);
    const token = crypto.randomUUID();
    const expiresAt = new Date(started + LIFETIME_MS).toISOString();
    const { name, header } = disposition(p.title);
    const file = bucket.file(path);
    const out = file.createWriteStream({
      resumable: false,
      contentType: 'application/zip',
      metadata: {
        contentDisposition: header,
        cacheControl: 'private, max-age=0, no-store',
        metadata: { firebaseStorageDownloadTokens: token, expires: expiresAt, project: projectId },
      },
    });
    const zip = createZip(out, { now: started });
    const text = (body) => Buffer.from(body, 'utf8');
    try {
      await zip.add(
        'README.md',
        text(pages.readmePage(ctx, { exportedAt: new Date(started).toISOString().slice(0, 10) }))
      );
      // Every element, a page at a time, in the order of their ids.
      let last = null;
      for (;;) {
        let query = ref.collection('elements').orderBy(FieldPath.documentId()).limit(PAGE);
        if (last) query = query.startAfter(last);
        const snap = await query.get();
        for (const doc of snap.docs) {
          const el = { id: doc.id, ...doc.data() };
          if (paths.el.has(el.id))
            await zip.add(paths.el.get(el.id), text(pages.elementPage(el, ctx)));
        }
        if (snap.size < PAGE) break;
        last = snap.docs[snap.docs.length - 1].id;
      }
      for (const kind of classes.classificationsOf(tree)) {
        await zip.add(paths.cf.get(kind.id), text(pages.classificationPage(kind.id, ctx)));
        for (const c of classes.flatten(tree, kind.id)) {
          await zip.add(paths.cl.get(c.id), text(pages.classPage(c.id, ctx)));
        }
      }
      // Each schematic with points, its picture drawn with the numbered pins
      // (the connector's view, without the grid); the plain one if it can't be.
      for (const s of plans) {
        let view = null;
        if (paths.pins.has(s.id)) {
          try {
            const [bytes] = await bucket.file(images.get(s.image).file).download();
            view = await viewSchematic(bytes, s.points, { grid: false });
          } catch (err) {
            console.warn(`Export: schematic ${s.id}'s pins: ${err.message}`);
          }
        }
        const pinned = !!view;
        if (pinned) await zip.add(paths.pins.get(s.id), view.data, { store: true });
        await zip.add(paths.sc.get(s.id), text(pages.schematicPage(s, ctx, { pinned })));
      }
      await zip.add('Timeline.md', text(pages.timelinePage(ctx)));
      // Each manuscript's README, then its live chapters a few at a time (M-504).
      for (const m of books) {
        await zip.add(paths.ms.get(m.id).readme, text(pages.manuscriptPage(m, ctx)));
      }
      if (books.length) {
        let after = null;
        for (;;) {
          let query = ref
            .collection('chapters')
            .where('retired', '==', false)
            .orderBy(FieldPath.documentId())
            .limit(CHAPTER_PAGE);
          if (after) query = query.startAfter(after);
          const snap = await query.get();
          for (const doc of snap.docs) {
            const chapter = manuscripts.readChapter(doc.id, doc.data());
            const m = booksById.get(chapter.manuscript);
            if (m && paths.ch.has(chapter.id)) {
              await zip.add(paths.ch.get(chapter.id), text(pages.chapterPage(m, chapter, ctx)));
            }
          }
          if (snap.size < CHAPTER_PAGE) break;
          after = snap.docs[snap.docs.length - 1].id;
        }
      }
      for (const [imageId, imagePath] of paths.img) {
        const [bytes] = await bucket.file(images.get(imageId).file).download();
        await zip.add(imagePath, bytes, { store: !imagePath.endsWith('.svg') });
      }
      await zip.end();
    } catch (err) {
      out.destroy();
      await file.delete({ ignoreNotFound: true }).catch(() => {});
      throw err;
    }

    try {
      await expire({ path }, Math.round(LIFETIME_MS / 1000));
    } catch (err) {
      // A link that might outlive its hour isn't given.
      await file.delete({ ignoreNotFound: true }).catch(() => {});
      console.error(`Export: couldn't set ${path} to expire: ${err.message}`);
      throw new MuseError('unavailable', 'The export couldn’t be finished. Try again.');
    }

    return {
      link: `${linkBase()}/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`,
      expiresAt,
      name,
      files: zip.count(),
      bytes: zip.bytes(),
      images: paths.img.size,
    };
  }

  // The expiry task's work: deletes one export, named by its path.
  async function expireExport(path) {
    if (typeof path !== 'string' || !PATH.test(path)) return false;
    await bucket.file(path).delete({ ignoreNotFound: true });
    return true;
  }

  return { exportProject, expireExport };
}

// The exporter as deployed, built once: Firestore, the default bucket, and
// the museExportExpire queue (functions/index.js). The callable's and the
// connector's.
let built;
function productionExporter() {
  if (!built) {
    const { getFirestore } = require('firebase-admin/firestore');
    const { getStorage } = require('firebase-admin/storage');
    built = createMuseExporter({
      db: getFirestore(),
      bucket: getStorage().bucket(),
      expire: (data, delaySeconds) => {
        const { getFunctions } = require('firebase-admin/functions');
        return getFunctions()
          .taskQueue('museExportExpire')
          .enqueue(data, { scheduleDelaySeconds: delaySeconds });
      },
    });
  }
  return built;
}

module.exports = { createMuseExporter, productionExporter, LIFETIME_MS, exportPath };
