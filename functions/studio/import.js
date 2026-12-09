'use strict';

/**
 * Bringing one image into the library from a link or its data: the work of
 * the connectors' studio_import (functions/mcp/apps/cartographer/studio-
 * tools.js) and of the Muse editor's "Image by link" (the museImportImage
 * callable, through ./service.js; planning/the-muse.md ED5, MN4; M-502 /
 * #1005), so both check a link and a file the same way.
 *
 *   importImage(library, { uid, url | data, title, kind, view, labels,
 *     prompt, skipExisting = true, fetchImage }) → { record, existing }
 *
 * A link is held to the public web and fetched (./fetch.js); the file is
 * judged by its bytes (./formats.js readImage), never its name or type, and
 * held to the library's limits. A link imported before gives that image
 * (existing: true) unless skipExisting is false. A refusal is an ImportError,
 * a FetchError or the library's LibraryError, each with a `code`.
 */

const { readImage } = require('./formats');
const fetcher = require('./fetch');

const MAX_DATA_BYTES = 5 * 1024 * 1024;

class ImportError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ImportError';
    this.code = 'invalid-argument';
  }
}

async function importImage(library, item) {
  const { uid, url, data } = item;
  const skipExisting = item.skipExisting !== false;
  const fetchImage = item.fetchImage || ((link) => fetcher.fetchImage(link));
  if (!url === !data) throw new ImportError('Give each image a url or its data, not both.');
  let source = null;
  let bytes;
  if (url) {
    fetcher.checkUrl(url);
    source = { url: fetcher.sourceOf(url) };
    if (skipExisting) {
      const found = await library.findBySource(source.url);
      if (found) return { record: found, existing: true };
    }
    bytes = await fetchImage(url);
  } else {
    bytes = Buffer.from(String(data), 'base64');
    if (!bytes.length || bytes.length > MAX_DATA_BYTES) {
      throw new ImportError('The data must be base64, up to 5 MB.');
    }
  }
  let file;
  try {
    file = readImage(bytes);
  } catch (err) {
    throw new ImportError(`The image can’t be used: ${err.message}.`);
  }
  const record = await library.addImage({
    title: item.title,
    kind: item.kind,
    view: item.view || null,
    labels: item.labels,
    prompt: item.prompt || null,
    file,
    createdBy: uid,
    via: 'import',
    source,
  });
  return { record, existing: false };
}

module.exports = { importImage, ImportError, MAX_DATA_BYTES };
