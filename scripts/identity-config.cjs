'use strict';

/**
 * Read and set one part of Identity Platform's project config, for the scripts
 * the owner runs (password-policy.cjs, S-402; totp.cjs, S-403).
 */

const BASE = 'https://identitytoolkit.googleapis.com';

async function call(fetchImpl, method, url, token, body) {
  const res = await fetchImpl(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = (json.error && json.error.message) || JSON.stringify(json);
    throw new Error(`Identity Toolkit ${method} failed (${res.status}): ${message}`);
  }
  return json;
}

/**
 * Read the project's config, and with `apply` set the part of it the script
 * wants, then read it back and check it took. Returns { before, after, changed }.
 *   project     Firebase project ID   token  an access token for it
 *   updateMask  the only field set    body   the config with that field
 *   matches     config => whether it has what is wanted
 *   base        API origin (a stub, in tests)
 */
async function applyConfig({
  project,
  token,
  apply = false,
  updateMask,
  body,
  matches,
  base = BASE,
  fetchImpl = fetch,
}) {
  const url = `${base}/admin/v2/projects/${project}/config`;
  const before = await call(fetchImpl, 'GET', url, token);
  if (!apply) return { before, after: before, changed: false };

  await call(fetchImpl, 'PATCH', `${url}?updateMask=${updateMask}`, token, body);
  const after = await call(fetchImpl, 'GET', url, token);
  if (!matches(after)) {
    throw new Error(`${updateMask} was sent, but the project does not report it back as set.`);
  }
  return { before, after, changed: !matches(before) };
}

module.exports = { applyConfig };
