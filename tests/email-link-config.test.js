'use strict';

/**
 * Allowing sign-in links by email (S-405 / #1058): scripts/email-link.cjs
 * against a stand-in for the Identity Toolkit API.
 *
 * Run: cd tests && npx jest email-link-config
 */

const {
  buildEmailLinkConfig,
  matchesEmailLink,
  applyEmailLink,
} = require('../scripts/email-link.cjs');

describe('sign-in links in the project config (scripts/email-link.cjs)', () => {
  let stored;
  let calls;
  // Like the API: a false field is left out of the answer.
  const fetchImpl = async (url, { method, body }) => {
    calls.push({ method, url, body: body && JSON.parse(body) });
    if (method === 'PATCH' && !JSON.parse(body).signIn.email.passwordRequired)
      delete stored.signIn.email.passwordRequired;
    return { ok: true, json: async () => JSON.parse(JSON.stringify(stored)) };
  };
  const run = (options) =>
    applyEmailLink({ project: 'p1', token: 't', base: 'https://api.test', fetchImpl, ...options });

  beforeEach(() => {
    stored = { signIn: { email: { enabled: true, passwordRequired: true } } };
    calls = [];
  });

  test('knows when they are allowed', () => {
    expect(matchesEmailLink(stored)).toBe(false);
    expect(matchesEmailLink({ signIn: { email: { enabled: true } } })).toBe(true);
    expect(matchesEmailLink({ signIn: { email: {} } })).toBe(false);
    expect(matchesEmailLink({})).toBe(false);
  });

  test('shows without changing anything', async () => {
    expect((await run()).changed).toBe(false);
    expect(calls.map((c) => c.method)).toEqual(['GET']);
  });

  test('allows them, naming only that setting, and finds it so the next time', async () => {
    expect((await run({ apply: true })).changed).toBe(true);
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(patch.url).toBe(
      'https://api.test/admin/v2/projects/p1/config?updateMask=signIn.email.passwordRequired'
    );
    expect(patch.body).toEqual(buildEmailLinkConfig());
    expect(stored.signIn.email.enabled).toBe(true);
    expect((await run({ apply: true })).changed).toBe(false);
  });
});
