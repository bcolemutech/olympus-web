'use strict';

/**
 * Turning on authenticator apps (S-403 / #1056): scripts/totp.cjs against a
 * stand-in for the Identity Toolkit API (the Auth emulator has no TOTP).
 *
 * Run: cd tests && npx jest totp-config
 */

const http = require('http');
const { buildTotpConfig, matchesTotp, applyTotp } = require('../scripts/totp.cjs');

describe('authenticator apps in the project config (scripts/totp.cjs)', () => {
  let server;
  let base;
  let stored;
  let calls;

  beforeEach(async () => {
    stored = { mfa: { state: 'DISABLED' } };
    calls = [];
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        calls.push({ method: req.method, url: req.url, body: body ? JSON.parse(body) : null });
        // Like the API: only the field the mask names is written.
        if (req.method === 'PATCH')
          stored.mfa.providerConfigs = JSON.parse(body).mfa.providerConfigs;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(stored));
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterEach(() => new Promise((resolve) => server.close(resolve)));

  test('wants TOTP on with one window either side', () => {
    const config = buildTotpConfig();
    expect(config.mfa.providerConfigs).toEqual([
      { state: 'ENABLED', totpProviderConfig: { adjacentIntervals: 1 } },
    ]);
    expect(matchesTotp(config)).toBe(true);
    expect(matchesTotp({})).toBe(false);
    config.mfa.providerConfigs[0].totpProviderConfig.adjacentIntervals = 5;
    expect(matchesTotp(config)).toBe(false);
  });

  test('shows without changing anything', async () => {
    const result = await applyTotp({ project: 'p1', token: 't', base });
    expect(result.changed).toBe(false);
    expect(calls.map((c) => c.method)).toEqual(['GET']);
  });

  test('turns it on, naming only the TOTP setting, and finds it on the next time', async () => {
    expect((await applyTotp({ project: 'p1', token: 't', apply: true, base })).changed).toBe(true);
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(patch.url).toBe('/admin/v2/projects/p1/config?updateMask=mfa.providerConfigs');
    expect(patch.body).toEqual(buildTotpConfig());
    expect(stored.mfa.state).toBe('DISABLED');
    expect((await applyTotp({ project: 'p1', token: 't', apply: true, base })).changed).toBe(false);
  });

  test('says so when the project does not report it back', async () => {
    const ignoring = async () => ({ ok: true, json: async () => ({}) });
    await expect(
      applyTotp({ project: 'p1', token: 't', apply: true, base, fetchImpl: ignoring })
    ).rejects.toThrow(/does not report it back/);
  });
});
