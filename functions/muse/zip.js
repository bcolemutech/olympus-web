'use strict';

const zlib = require('zlib');

/**
 * A zip file written as it goes (planning/the-muse.md §3 MU3, MU4; M-403 /
 * #994): each file is added whole, in turn, and written straight to `out` (a
 * Node writable stream, such as a Storage file's), so only one file is held at
 * a time however big the zip grows. Text is deflated; images, already
 * squeezed, are stored. Names are UTF-8 (flag 11), the date one fixed time.
 *
 *   const zip = createZip(out, { now: Date.now() });
 *   await zip.add('README.md', Buffer.from(text));
 *   await zip.add('images/a.webp', bytes, { store: true });
 *   await zip.end();          // writes the directory, ends `out`, resolves when it finished
 *
 * Plain zip, no zip64: at most 65,535 files and 4 GB, which no project nears.
 */

const MAX_ENTRIES = 0xffff;
const MAX_BYTES = 0xffffffff;
const UTF8 = 0x0800;
const VERSION = 20;

function dosTime(ms) {
  const d = new Date(ms);
  const year = Math.max(d.getUTCFullYear(), 1980);
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

function createZip(out, { now = Date.now() } = {}) {
  const { time, date } = dosTime(now);
  const central = [];
  const names = new Set();
  let offset = 0;
  let failed = null;
  let ended = false;
  out.on('error', (err) => {
    failed = failed || err;
  });

  function write(buf) {
    if (failed) return Promise.reject(failed);
    offset += buf.length;
    if (offset > MAX_BYTES) return Promise.reject(new Error('The export is too big for a zip.'));
    return new Promise((resolve, reject) => {
      const onError = (err) => reject(err);
      out.once('error', onError);
      const done = () => {
        out.removeListener('error', onError);
        resolve();
      };
      if (out.write(buf)) done();
      else out.once('drain', done);
    });
  }

  /** Adds one file. `options.store` keeps its bytes as they are (no deflate). */
  async function add(name, bytes, { store = false } = {}) {
    if (ended) throw new Error('The zip is closed.');
    if (typeof name !== 'string' || !name || name.startsWith('/') || name.includes('\\')) {
      throw new Error(`A bad name in the zip: ${name}`);
    }
    if (names.has(name)) throw new Error(`Two files called ${name} in the zip.`);
    if (central.length >= MAX_ENTRIES) throw new Error('Too many files for a zip.');
    names.add(name);
    const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    const crc = zlib.crc32(data) >>> 0;
    const deflated = store ? null : zlib.deflateRawSync(data);
    // Deflate only when it helps.
    const method = deflated && deflated.length < data.length ? 8 : 0;
    const body = method === 8 ? deflated : data;
    const nameBytes = Buffer.from(name, 'utf8');
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(VERSION, 4);
    head.writeUInt16LE(UTF8, 6);
    head.writeUInt16LE(method, 8);
    head.writeUInt16LE(time, 10);
    head.writeUInt16LE(date, 12);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(body.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBytes.length, 26);
    head.writeUInt16LE(0, 28);
    const at = offset;
    central.push({ nameBytes, method, crc, size: data.length, packed: body.length, at });
    await write(Buffer.concat([head, nameBytes]));
    await write(body);
  }

  /** Writes the central directory and ends `out`; resolves once `out` has finished. */
  async function end() {
    if (ended) throw new Error('The zip is closed.');
    ended = true;
    const start = offset;
    for (const e of central) {
      const rec = Buffer.alloc(46);
      rec.writeUInt32LE(0x02014b50, 0);
      rec.writeUInt16LE(VERSION, 4);
      rec.writeUInt16LE(VERSION, 6);
      rec.writeUInt16LE(UTF8, 8);
      rec.writeUInt16LE(e.method, 10);
      rec.writeUInt16LE(time, 12);
      rec.writeUInt16LE(date, 14);
      rec.writeUInt32LE(e.crc, 16);
      rec.writeUInt32LE(e.packed, 20);
      rec.writeUInt32LE(e.size, 24);
      rec.writeUInt16LE(e.nameBytes.length, 28);
      // extra, comment, disk, internal attributes: 0; external: 0; offset.
      rec.writeUInt32LE(e.at, 42);
      await write(Buffer.concat([rec, e.nameBytes]));
    }
    const tail = Buffer.alloc(22);
    tail.writeUInt32LE(0x06054b50, 0);
    tail.writeUInt16LE(central.length, 8);
    tail.writeUInt16LE(central.length, 10);
    tail.writeUInt32LE(offset - start, 12);
    tail.writeUInt32LE(start, 16);
    await write(tail);
    await new Promise((resolve, reject) => {
      if (failed) return reject(failed);
      out.once('error', reject);
      out.once('finish', resolve);
      out.end();
    });
  }

  return { add, end, count: () => central.length, bytes: () => offset };
}

/**
 * Reads a zip whole, for tests and checks: [{ name, bytes }] in order. Only
 * what createZip writes (stored or deflated, no zip64) is read.
 */
function readZip(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('Not a zip.');
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const files = [];
  for (let i = 0; i < count; i += 1) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('A broken zip directory.');
    const method = buf.readUInt16LE(at + 10);
    const crc = buf.readUInt32LE(at + 16);
    const packed = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30);
    const comment = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.slice(at + 46, at + 46 + nameLength).toString('utf8');
    const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.slice(dataAt, dataAt + packed);
    const bytes = method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw);
    if (zlib.crc32(bytes) >>> 0 !== crc) throw new Error(`A bad checksum for ${name}.`);
    files.push({ name, bytes });
    at += 46 + nameLength + extra + comment;
  }
  return files;
}

module.exports = { createZip, readZip };
