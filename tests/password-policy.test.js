'use strict';

/**
 * The password policy (S-402 / #1055, LG2): the page's checks
 * (public/js/password.js) and the script that sets Identity Platform's side
 * (scripts/password-policy.cjs), run against a stand-in for the Identity
 * Toolkit API, since the Auth emulator has no password policy to set.
 *
 * Run: cd tests && npx jest password-policy --verbose
 */

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const vm = require('vm');
const { buildPolicyConfig, matchesPolicy, applyPolicy } = require('../scripts/password-policy.cjs');

// public/js/password.js in a window of its own, with a stand-in breach list.
function loadPasswordModule(fetchImpl) {
  const sandbox = {
    window: {},
    crypto: crypto.webcrypto,
    TextEncoder,
    Set,
    fetch: fetchImpl || (async () => ({ ok: false })),
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '../public/js/password.js'), 'utf8'),
    sandbox
  );
  return sandbox.window.OlympusPassword;
}

const sha1 = (text) => crypto.createHash('sha1').update(text).digest('hex').toUpperCase();

// A breach list that knows one password, asked the way the page asks.
function breachList(leaked) {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    const prefix = url.split('/').pop();
    const hash = sha1(leaked);
    const lines = ['0018A45C4D1DEF81644B54AB7F969B88D65:1', '00D4F6E8FA6EECAD2A3AA415EEC418D38EC:2'];
    if (hash.startsWith(prefix)) lines.push(`${hash.slice(5)}:9001`);
    return { ok: true, text: async () => lines.join('\r\n') };
  };
  return { fetchImpl, requests };
}

describe('the page checks (public/js/password.js)', () => {
  test('11 characters are refused, 12 pass, 4097 are too long', () => {
    const p = loadPasswordModule();
    expect(p.check('a'.repeat(11))).toMatchObject({ ok: false, reason: 'short' });
    expect(p.check('a'.repeat(12)).ok).toBe(true);
    expect(p.check('a'.repeat(4096)).ok).toBe(true);
    expect(p.check('a'.repeat(4097))).toMatchObject({ ok: false, reason: 'long' });
  });

  test('no rules on character types: a long lower-case password passes', () => {
    const p = loadPasswordModule();
    expect(p.check('correct horse battery staple').ok).toBe(true);
  });

  test('strength follows length, and a few repeated characters count for less', () => {
    const p = loadPasswordModule();
    expect(p.strength('').score).toBe(0);
    expect(p.strength('short').score).toBe(0);
    expect(p.strength('abcdefghijkl').score).toBe(1);
    expect(p.strength('abcdefghijklmnop').score).toBe(2);
    expect(p.strength('abcdefghijklmnopqrst').score).toBe(3);
    expect(p.strength('aaaaaaaaaaaaaaaaaaaa').score).toBe(2);
  });

  test('a breached password is refused, and only 5 characters of its hash are sent', async () => {
    const leaked = 'password1234';
    const { fetchImpl, requests } = breachList(leaked);
    const p = loadPasswordModule(fetchImpl);
    expect(await p.validate(leaked)).toMatchObject({ ok: false, reason: 'breached' });
    expect(requests).toHaveLength(1);
    const sent = requests[0].url;
    expect(sent).toBe(`https://api.pwnedpasswords.com/range/${sha1(leaked).slice(0, 5)}`);
    expect(requests[0].options.headers['Add-Padding']).toBe('true');
    expect(JSON.stringify(requests[0])).not.toContain(leaked);
  });

  test('a password not in the list passes, and a length failure never asks the list', async () => {
    const { fetchImpl, requests } = breachList('password1234');
    const p = loadPasswordModule(fetchImpl);
    expect(await p.validate('a long way from the list')).toMatchObject({ ok: true, checked: true });
    requests.length = 0;
    expect((await p.validate('short')).reason).toBe('short');
    expect(requests).toHaveLength(0);
  });

  test('a breach list that cannot be reached does not stop a long enough password', async () => {
    const p = loadPasswordModule(async () => {
      throw new Error('offline');
    });
    expect(await p.validate('a long enough password')).toMatchObject({ ok: true, checked: false });
  });
});

describe('the policy script (scripts/password-policy.cjs)', () => {
  test('wants at least 12 and at most 4096, no composition rules, enforced, forced upgrade', () => {
    const config = buildPolicyConfig();
    expect(config.passwordPolicyEnforcementState).toBe('ENFORCE');
    expect(config.forceUpgradeOnSignin).toBe(true);
    expect(config.passwordPolicyVersions).toHaveLength(1);
    expect(config.passwordPolicyVersions[0].customStrengthOptions).toEqual({
      minPasswordLength: 12,
      maxPasswordLength: 4096,
      containsLowercaseCharacter: false,
      containsUppercaseCharacter: false,
      containsNumericCharacter: false,
      containsNonAlphanumericCharacter: false,
    });
    expect(matchesPolicy({ passwordPolicyConfig: config })).toBe(true);
    expect(matchesPolicy({})).toBe(false);
    const upper = JSON.parse(JSON.stringify(config));
    upper.passwordPolicyVersions[0].customStrengthOptions.containsUppercaseCharacter = true;
    expect(matchesPolicy({ passwordPolicyConfig: upper })).toBe(false);
  });

  describe('against a stand-in Identity Toolkit', () => {
    let server;
    let base;
    let stored;
    let calls;

    beforeEach(async () => {
      stored = {};
      calls = [];
      server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          calls.push({
            method: req.method,
            url: req.url,
            auth: req.headers.authorization,
            body: body ? JSON.parse(body) : null,
          });
          if (req.method === 'PATCH') stored = { ...stored, ...JSON.parse(body) };
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(stored));
        });
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      base = `http://127.0.0.1:${server.address().port}`;
    });
    afterEach(() => new Promise((resolve) => server.close(resolve)));

    test('shows without changing anything', async () => {
      const result = await applyPolicy({ project: 'p1', token: 't', base });
      expect(result.changed).toBe(false);
      expect(calls.map((c) => c.method)).toEqual(['GET']);
      expect(calls[0].url).toBe('/admin/v2/projects/p1/config');
      expect(calls[0].auth).toBe('Bearer t');
    });

    test('sets the policy with an update mask on the policy only, and reads it back', async () => {
      const result = await applyPolicy({ project: 'p1', token: 't', apply: true, base });
      expect(result.changed).toBe(true);
      const patch = calls.find((c) => c.method === 'PATCH');
      expect(patch.url).toBe('/admin/v2/projects/p1/config?updateMask=passwordPolicyConfig');
      expect(Object.keys(patch.body)).toEqual(['passwordPolicyConfig']);
      expect(patch.body.passwordPolicyConfig).toEqual(buildPolicyConfig());
      expect(matchesPolicy(result.after)).toBe(true);
    });

    test('run again, it finds the policy already there', async () => {
      await applyPolicy({ project: 'p1', token: 't', apply: true, base });
      const again = await applyPolicy({ project: 'p1', token: 't', apply: true, base });
      expect(again.changed).toBe(false);
    });

    test('an API error stops it with the API\'s words', async () => {
      const failing = async () => ({
        ok: false,
        status: 400,
        json: async () => ({ error: { message: 'CONFIGURATION_NOT_FOUND' } }),
      });
      await expect(
        applyPolicy({ project: 'p1', token: 't', apply: true, base, fetchImpl: failing })
      ).rejects.toThrow(/400.*CONFIGURATION_NOT_FOUND/);
    });
  });
});
