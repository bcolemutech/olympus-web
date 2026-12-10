'use strict';

/**
 * Firebase, stubbed, for the Muse's headless page checks
 * (tests/muse-page.test.js, tests/muse-timeline-page.test.js): passed to
 * page.addInitScript, so it runs in the page and must stand alone.
 */

// Firebase, stubbed: a signed-in user with the given apps, and an in-memory
// Firestore holding `docs` ({ 'muse_projects/p1': {...} }), with the compat
// calls the page makes.
function stub({ apps, docs }) {
  const store = new Map(Object.entries(docs));
  window.__store = store;
  let clock = 1000;
  let next = 0;
  const SERVER_TIME = { __serverTime: true };
  const DELETE = { __delete: true };
  const plain = (v) => v && typeof v === 'object' && !Array.isArray(v) && !v.toMillis;
  // set(…, { merge: true }): maps merged, lists replaced, DELETE takes a key away.
  const merge = (into, data) => {
    const out = { ...(into || {}) };
    Object.keys(data).forEach((k) => {
      if (data[k] === DELETE) delete out[k];
      else if (plain(data[k]) && plain(out[k])) out[k] = merge(out[k], data[k]);
      else if (plain(data[k])) out[k] = merge({}, data[k]);
      else out[k] = data[k];
    });
    return out;
  };
  const stamp = (data) => {
    const out = {};
    Object.keys(data).forEach((k) => {
      const at = ++clock;
      out[k] = data[k] === SERVER_TIME ? { toMillis: () => at } : data[k];
    });
    return out;
  };
  // Listeners on documents (onSnapshot), told of every write to theirs; a
  // write "from elsewhere" (another device, Claude) is window.__write.
  const listeners = new Map();
  const tell = (path) => {
    (listeners.get(path) || []).forEach((fn) => setTimeout(() => fn(snap(path)), 0));
  };
  window.__write = (path, data) => {
    store.set(path, { ...(store.get(path) || {}), ...data });
    tell(path);
  };
  const snap = (path) => ({
    id: path.split('/').pop(),
    exists: store.has(path),
    data: () => (store.has(path) ? { ...store.get(path) } : undefined),
    ref: ref(path),
  });
  function ref(path) {
    return {
      id: path.split('/').pop(),
      get: () => Promise.resolve(snap(path)),
      set: (data, options) => {
        store.set(
          path,
          options && options.merge ? merge(store.get(path), stamp(data)) : stamp(data)
        );
        tell(path);
        return Promise.resolve();
      },
      update: (data) => {
        if (!store.has(path)) return Promise.reject(new Error('No document to update'));
        store.set(path, { ...store.get(path), ...stamp(data) });
        tell(path);
        return Promise.resolve();
      },
      delete: () => {
        store.delete(path);
        tell(path);
        return Promise.resolve();
      },
      onSnapshot: (next) => {
        const list = listeners.get(path) || [];
        list.push(next);
        listeners.set(path, list);
        return () => {
          listeners.set(
            path,
            (listeners.get(path) || []).filter((fn) => fn !== next)
          );
        };
      },
      collection: (name) => collection(path + '/' + name),
    };
  }
  const millis = (v) => (v && v.toMillis ? v.toMillis() : typeof v === 'number' ? v : 0);
  function collection(base, filters = [], max = Infinity, order = null) {
    return {
      doc: (id) => ref(base + '/' + (id || 'auto' + ++next)),
      where: (field, op, value) =>
        collection(base, filters.concat([[field, value, op]]), max, order),
      limit: (n) => collection(base, filters, n, order),
      orderBy: (field, dir) => collection(base, filters, max, [field, dir]),
      get: () => {
        const depth = base.split('/').length + 1;
        const match = (p, [f, v, op]) =>
          op === 'array-contains'
            ? Array.isArray(store.get(p)[f]) && store.get(p)[f].includes(v)
            : store.get(p)[f] === v;
        const docs = [...store.keys()]
          .filter((p) => p.startsWith(base + '/') && p.split('/').length === depth)
          .filter((p) => filters.every((filter) => match(p, filter)))
          .sort((a, b) =>
            order
              ? (millis(store.get(b)[order[0]]) - millis(store.get(a)[order[0]])) *
                (order[1] === 'asc' ? -1 : 1)
              : 0
          )
          .slice(0, max)
          .map(snap);
        return Promise.resolve({ empty: !docs.length, docs, size: docs.length });
      },
    };
  }
  const user = {
    uid: 'ann',
    displayName: 'Ann',
    email: 'ann@example.com',
    getIdTokenResult: () => Promise.resolve({ claims: { apps } }),
  };
  // A batch does its writes in order once committed (all or none is not
  // needed here: the stub never refuses a write that the page checked).
  const batch = () => {
    const writes = [];
    return {
      set: (r, data, options) => writes.push(() => r.set(data, options)),
      update: (r, data) => writes.push(() => r.update(data)),
      delete: (r) => writes.push(() => r.delete()),
      commit: () => {
        window.__batches = (window.__batches || 0) + 1;
        return writes.reduce((p, w) => p.then(w), Promise.resolve());
      },
    };
  };
  const firestore = () => ({ collection: (name) => collection(name), batch });
  firestore.FieldValue = { serverTimestamp: () => SERVER_TIME, delete: () => DELETE };
  // Storage and the studioUpload callable (M-104): a file put in the upload
  // folder, then an image in the studio's library for the caller to use. As
  // the real callable does, it refuses a caller with neither claim.
  window.__puts = [];
  window.__calls = [];
  let uploaded = 0;
  const storage = () => ({
    ref: (path) => ({
      put: (file, meta) => {
        window.__puts.push({ path, type: meta && meta.contentType, name: file.name });
        return Promise.resolve({});
      },
    }),
  });
  const functions = () => ({
    httpsCallable: (name) => (data) => {
      window.__calls.push({ name, data });
      // The Markdown export (M-403): a link to the zip, or the server's refusal.
      if (name === 'museExport') {
        if (window.__exportFails) return Promise.reject(new Error('The export failed.'));
        return Promise.resolve({
          data: {
            // An empty zip, so the browser downloads it.
            link: 'data:application/zip;base64,UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==',
            name: 'Export.zip',
            expiresAt: '2026-12-07T13:00:00.000Z',
            files: 12,
            bytes: 3456,
            images: 1,
          },
        });
      }
      // The full-text search (M-106): what the server would find for "bells".
      if (name === 'museSearch') {
        if (data.query === 'fail') return Promise.reject(new Error('The server is away.'));
        const text = 'The Drowned King holds court here, under the bells.';
        return Promise.resolve({
          data:
            data.query === 'bells'
              ? {
                  terms: ['bells'],
                  total: 1,
                  results: [
                    {
                      id: 'el_sea',
                      type: 'location',
                      name: 'The Sunken City',
                      aliases: ['Old Brass'],
                      primary: null,
                      where: ['bio'],
                      snippet: {
                        in: 'bio',
                        text,
                        marks: [[text.indexOf('bells'), text.length - 1]],
                      },
                    },
                  ],
                }
              : { terms: [data.query], total: 0, results: [] },
        });
      }
      // An image by link (M-502): into the studio, as the real callable does
      // for a `muse` user; a link ending "missing" answers 404.
      if (name === 'museImportImage') {
        if (!apps.includes('muse')) {
          return Promise.reject(new Error('You do not have access to the Muse.'));
        }
        if (/missing$/.test(data.url)) {
          return Promise.reject(new Error('The link answered 404.'));
        }
        uploaded += 1;
        const id = 'img_link' + uploaded;
        const record = {
          id,
          title: data.title,
          kind: data.kind,
          labels: data.labels,
          link:
            'data:image/svg+xml,' +
            encodeURIComponent(
              '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="teal"/></svg>'
            ),
          source: { url: data.url },
          createdAt: 100 + uploaded,
        };
        store.set('studio_images/' + id, record);
        return Promise.resolve({ data: { image: record, existing: false } });
      }
      if (name !== 'studioUpload') return Promise.reject(new Error('No such callable'));
      if (!apps.includes('cartographer') && !apps.includes('muse')) {
        return Promise.reject(new Error('You do not have access to the Image Studio.'));
      }
      const put = window.__puts.find((p) => p.path.split('/')[2] === data.uploadId);
      if (!put) return Promise.reject(new Error('Upload the image first.'));
      uploaded += 1;
      const id = 'img_up' + uploaded;
      const link =
        'data:image/svg+xml,' +
        encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="hsl(' +
            uploaded * 60 +
            ',60%,50%)"/></svg>'
        );
      const record = {
        id,
        title: data.title,
        kind: data.kind,
        labels: data.labels,
        link,
        createdAt: 100 + uploaded,
      };
      store.set('studio_images/' + id, record);
      return Promise.resolve({ data: { image: record } });
    },
  });
  window.firebase = {
    auth: () => ({ onAuthStateChanged: (cb) => cb(user), signOut: () => Promise.resolve() }),
    firestore,
    storage,
    functions,
  };
}

module.exports = { stub };
