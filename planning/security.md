# Olympus Security — Design Document v0.1

**Status:** Gap sheet (§0) answered 2026-12-17 (SE1–SE7). Epics S-100 to S-600 filed 2026-12-17; stories for S-100 to S-300 filed (§4), the rest filed when next.
**Project:** Olympus (`olympus-dfa00`)
**Phase:** Olympus — Security, platform-wide, prefix **S-**, label `security`, milestone #29 Olympus — Security.
**Depends on:** nothing; each epic stands alone.

Olympus has grown from one app to eight, with an MCP OAuth server, paid image and text models, user uploads and a public sign-up path. Its code is careful (rules tested against the emulators, PKCE S256 only, hashed refresh tokens, audited MCP calls), but the layers around the code have not kept up: the browser is told nothing about how to protect pages, nothing proves a call comes from our own pages, dependencies are not watched, and CI deploys with a long-lived key. This phase hardens those layers without changing how any app works.

---

## 0. Gap sheet

### What there is today (surveyed 2026-12-17)

Strong already:

- Firestore and Storage rules deny by default, are checked by app claim and role, and are tested in CI against the emulators (125 size checks in `firestore.rules`).
- The MCP OAuth server: public clients with PKCE S256 only (`functions/mcp/oauth/pkce.js`, constant-time compare), 1-hour HS256 access tokens, 30-day refresh tokens hashed and rotated on use, single-use 5-minute codes, rate limits on `/register`, `/token`, `/revoke`, an audit log (`mcp_audit`) that keeps no tokens or arguments, and the signing key in Secret Manager (`MCP_JWT_SECRET`). The emulator-only dev bypass denies in any deployed environment.
- Every client write to Loom and Cartographer data goes through Cloud Functions; callables check claims on the server.
- Workflows declare `permissions:`; PR previews use `pull_request`, not `pull_request_target`.
- The Muse's Markdown renderer escapes first and allow-lists tags; the Pantheon escapes what it renders.

Gaps found:

- **No security headers.** `firebase.json` sets only `Cache-Control`: no Content-Security-Policy, HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` or framing protection, so any page can be framed (clickjacking) and an injected script would run unchecked.
- **Partial Subresource Integrity.** 13 CDN `<script>` tags; the Grand Hall, Loom, JSX Runner and Pantheon carry `integrity`, the rest (Symposium, Cartographer, Studio, Muse import map, Palaestra) do not. A compromised unpkg package would run inside a signed-in Olympus page.
- **No App Check.** No callable sets `enforceAppCheck`, and Firestore and Storage don't require it, so anyone with a token (or a scraped API key for sign-up) can script the paid callables (`loomPlayTurn`, `studioGenerate`) directly.
- **No limits on scale or spend.** No `setGlobalOptions` or `maxInstances`; no per-user rate limit on the Gemini callables; the studio's $50 a month is a warning, not a cap.
- **Vulnerable dependencies, unwatched.** `npm audit --omit=dev` in `functions/` reports 4 critical (`protobufjs`, `websocket-driver`, `proxy-addr`, `cross-spawn`) and 15 high, including `@modelcontextprotocol/sdk`, `node-forge`, `path-to-regexp` and `ws`; `scripts/` has 2 critical. All have fixes. There is no Dependabot, CodeQL or secret scanning config.
- **CI holds a long-lived key.** Deploys use the JSON key `FIREBASE_SERVICE_ACCOUNT_OLYMPUS_DFA00`; actions are pinned to tags (`@v4`, `@v1.0.0`, `@v0`), not commit SHAs, including the third-party `w9jds/setup-firebase`.
- **Auth is password-only.** No MFA, even for admins who can grant claims; no recorded password policy or email-enumeration protection; Pantheon claim changes are not audited, and removing an app doesn't revoke the user's live sessions (their ID token keeps the old claims up to an hour).
- **User SVGs in Storage.** Town art and studio uploads accept `image/svg+xml` as uploaded; an SVG with script runs if opened directly from its Storage link.
- **No disaster recovery written down.** No Firestore point-in-time recovery or scheduled export is configured in the repo, and no `SECURITY.md` or incident runbook exists.

### Decisions (answered 2026-12-17: the recommendation on all seven)

- **SE1 — Prefix and label.** (a) `S-x00` epics, `S-xxx` stories, label `security`; (b) fold into each app's own prefix. **Decided (a)**: the work is platform-wide.
- **SE2 — Order.** Which epics, and which first. **Decided:** S-100 supply chain first (fixes known critical CVEs this week, small), then S-200 browser hardening, S-300 App Check and limits, S-400 accounts, S-500 uploads and rendering, S-600 recovery and monitoring.
- **SE3 — CDN libraries.** (a) Keep unpkg, add SRI to every tag and a lint test that fails without it; (b) vendor the pinned files into `public/vendor/` and serve them ourselves. **Decided (b)**: no third party at run time, a CSP of `'self'` for scripts, and no build step is added. Unpkg is the only third-party script origin (the Firebase SDK already comes from Hosting's `/__/firebase/`). S-201 changes CLAUDE.md's "CDN via unpkg" lines.
- **SE4 — MFA.** Needs the Identity Platform upgrade (free up to 50,000 monthly users; TOTP costs nothing, SMS costs per message). (a) TOTP required for admins, optional for everyone else; (b) required for everyone; (c) not now. **Decided (a).**
- **SE5 — App Check.** reCAPTCHA Enterprise (free to 10,000 assessments a month). (a) Monitor two weeks, then enforce on callables, Firestore and Storage; (b) callables only; (c) not now. **Decided (a).** The MCP endpoints stay on OAuth; App Check doesn't apply to Claude.
- **SE6 — CI credentials.** (a) Workload Identity Federation (GitHub OIDC, no stored key), least-privilege deploy account, actions pinned to SHAs with Dependabot bumping them; (b) keep the key, rotate it yearly. **Decided (a).**
- **SE7 — Spend caps.** (a) Hard monthly cap on the studio (refuse jobs past it) plus a per-user daily turn limit on `loomPlayTurn` and GCP budget alerts; (b) alerts only. **Decided (a).** The figures are settings with defaults (the studio cap at today's $50 warning figure), changed by the owner without code.

---

## 1. Goals and non-goals

Goals:

- A page served by Olympus runs only scripts we chose, can't be framed, and leaks nothing in referrers.
- Only our own pages, or Claude over OAuth, can call the backend; scripted abuse is bounded in rate and in money.
- A known-vulnerable dependency or leaked secret is flagged within a day, and CI holds no long-lived key.
- An admin account can't be taken with a password alone, and every claim change is recorded.
- Any day's data can be restored; there is a written path from "something is wrong" to "it's contained".

Non-goals: a third-party audit or penetration test (later, once this phase is done); changes to how any app looks or plays; multi-tenant isolation beyond today's claims.

---

## 2. Proposed epics

Numbers follow the decided order (SE2).

### S-100 Supply chain and CI

- `npm audit fix` in `functions/`, `scripts/`, `tests/` and the root, with the suites green; a test or CI step that fails on new high or critical production advisories.
- `.github/dependabot.yml` for each npm directory and for GitHub Actions, grouped weekly.
- CodeQL (JavaScript) on pushes and PRs; secret scanning and push protection turned on.
- Workload Identity Federation for the deploy and admin workflows, the JSON key deleted; the deploy account narrowed to the roles it uses.
- Every action pinned to a full commit SHA, with its tag in a comment.
- Branch protection on `main`: PR required, `test-rules` and `code-quality` required.
- `SECURITY.md`: how to report a vulnerability.

### S-200 Browser hardening

- Headers for every page in `firebase.json`: `Strict-Transport-Security` (with `includeSubDomains`, preload later), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` denying camera, microphone, geolocation and payment, `Cross-Origin-Opener-Policy: same-origin-allow-popups` (Google sign-in's popup), and `frame-ancestors 'none'`.
- A Content-Security-Policy per app, shipped first as `Content-Security-Policy-Report-Only` with a report endpoint, then enforced. JSX Runner alone allows `'unsafe-eval'` for Babel; inline scripts and handlers moved to files or hashed.
- SE3's choice for CDN scripts; a test that fails on a third-party `<script>` without `integrity` (or, with vendoring, on any third-party script).
- The OAuth consent page (`/authorize`) gets its own strict CSP.
- An ESLint rule (`eslint-plugin-no-unsanitized`) on `innerHTML`, `outerHTML` and `insertAdjacentHTML`, with today's safe uses marked.

### S-300 App Check and abuse limits

- App Check with reCAPTCHA Enterprise in every app's page; the debug provider for the emulators and tests.
- Metrics watched for two weeks, then `enforceAppCheck: true` on every callable and enforcement on Firestore and Storage.
- `setGlobalOptions({ maxInstances })` with per-function overrides for the heavy ones.
- Per-user rate limits on the model callables (`loomPlayTurn`, `studioGenerate`, `museImportImage`), reusing `functions/mcp/rate-limit.js`.
- The studio's monthly figure becomes a hard cap; GCP budget alerts at 50, 90 and 100 per cent.
- Input size limits checked on every callable's payload.

### S-400 Accounts and admin

- Identity Platform upgrade; TOTP MFA required for anyone with `admin` or an app's admin role (SE4), enrolled from the Grand Hall.
- Password policy (length 12+) and email-enumeration protection on.
- The browser API key restricted in GCP to Olympus's referrers and the APIs it calls; authorized domains trimmed to production and preview channels.
- `manageAccess`, `setAdminRole`, `removeAdminRole`, `setUserAppRole` and `setUserDisabled` write an `admin_audit` entry, shown in the Pantheon; removing access or disabling a user calls `revokeRefreshTokens` so the change takes effect at once.

### S-500 Uploads and rendering

- SVG uploads sanitized on the server (scripts, event handlers, external references and `foreignObject` stripped) or rasterized to PNG; Storage objects served with `Content-Disposition: attachment` where they aren't images.
- A test of the Muse's Markdown renderer and the chapter editor's preview against an XSS corpus.
- An audit of every `innerHTML` with data from Firestore or a model (Loom narration, studio titles, Cartographer names), each fixed or proved escaped.
- Model output treated as untrusted text everywhere it is shown.

### S-600 Recovery, monitoring and response

- Firestore point-in-time recovery on, and a scheduled daily export to a locked bucket with a retention policy.
- Alerts (Cloud Monitoring) on: an admin claim granted, a spike in failed sign-ins or 401s at `/token`, a function's error rate, spend.
- An incident runbook in `docs/`: rotate `MCP_JWT_SECRET` (which signs out every connector), revoke a user, roll back a deploy, restore from PITR; one restore rehearsed.

---

## 3. Grading

These epics add no content to the Loom, so the grading rubric is unchanged.

---

## 4. Epics and sub-issues

Filed 2026-12-17. Stories for S-400 to S-600 are filed when each is next.

| Epic                                    | Issue | Stories                                                                                                                                      | State      |
| --------------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| S-100 Supply chain and CI               | #1034 | S-101 dependencies (#1040), S-102 scanning and branch protection (#1041), S-103 deploys without a key (#1042), S-104 pinned actions (#1043)  | 📋 Next    |
| S-200 Browser hardening                 | #1035 | S-201 vendored libraries (#1044), S-202 headers (#1045), S-203 CSP report-only (#1046), S-204 CSP enforced (#1047), S-205 HTML sinks (#1048) | 📋 Planned |
| S-300 App Check and abuse limits        | #1036 | S-301 App Check (#1049), S-302 rate limits (#1050), S-303 spending caps (#1051), S-304 App Check enforced (#1052)                            | 📋 Planned |
| S-400 Accounts and admin                | #1037 | Filed when next                                                                                                                              | 📋 Planned |
| S-500 Uploads and rendering             | #1038 | Filed when next                                                                                                                              | 📋 Planned |
| S-600 Recovery, monitoring and response | #1039 | Filed when next                                                                                                                              | 📋 Planned |
