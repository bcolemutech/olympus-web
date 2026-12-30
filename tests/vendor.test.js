'use strict';

/**
 * The third-party files in public/vendor/ (S-401, S-403) are what their
 * manifests say: each the recorded file, and upstream's but for the one change
 * a manifest notes, with nothing else in the folders.
 *
 * Run: cd tests && npx jest vendor
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const VENDOR = path.join(__dirname, '../public/vendor');
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

describe.each(fs.readdirSync(VENDOR))('public/vendor/%s', (folder) => {
  const dir = path.join(VENDOR, folder);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));

  test.each(Object.entries(manifest.files))('%s is the recorded file', (name, entry) => {
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    expect(sha(text)).toBe(entry.sha256);
    const upstream = entry.replace ? text.split(entry.with).join(entry.replace) : text;
    expect(sha(upstream)).toBe(entry.upstreamSha256);
  });

  test('nothing else is in the folder', () => {
    expect(fs.readdirSync(dir).sort()).toEqual(
      [...Object.keys(manifest.files), 'manifest.json'].sort()
    );
  });
});
