# Claude Code — Project Memory

## After Making Changes

Always run lint and format before committing or finishing work:

```bash
npm run lint:fix
npm run format
```

## Output Style

- Do not wrap URLs/links in asterisks (`**`). Asterisks become part of the URL and break clickable links.
  - Bad: `**https://example.com**`
  - Good: `https://example.com`

## Planning and Roadmap

- **Start at [`planning/roadmap.md`](planning/roadmap.md).** It says what has shipped, what is in progress and what comes next, with the issue numbers. Asked "what's next?", read it first, then the issue it points to.
- **Each phase has a design doc** in `planning/` (listed in the roadmap) with dated **Decisions** and an **Epics and sub-issues** table. The doc and the issue are the spec: follow their decisions, and ask before departing from them.
- **Ideas are staged as issues.** An idea issue (any open issue of type Idea, or older ones labelled `idea`, whatever its title; the Idea template starts it "Idea: ") is an inbox entry, not a plan. Asked to go through the ideas, read the open ones and, with the user, fold each into the roadmap ("Not yet placed", an existing epic's design, or a new design with its gap sheet); then close it with a comment saying where it went. Bugs use the Bug template (type Bug). Epics and stories are of type Epic and Story. Epics and stories are still filed from their design docs; the Epic and Story templates only record their format.
- **New work is designed before it is built.** A phase or epic not yet broken out gets a draft design doc first, with a **gap sheet**: the open questions, each with options and a recommendation, put to the user to answer (by asking them, not left in a file). Sub-issues are filed only once it's answered.
- **Issues follow the existing format.** Epics are titled `L-x00 — [Epic] …` and stories `L-xxx · …`, with the `loom` label, the phase milestone, and the story attached to its epic as a sub-issue. The Muse's are `M-x00` and `M-xxx`, with the `muse` label and milestone #27. The body has Overview, then design doc / Depends on / Suggested model lines, then Scope, Acceptance criteria, and a `Part of #… (L-…)` footer.
- **Content features add to grading.** An epic that adds content to the game (art, people, items, places, layers) adds its criteria and weights to the grading rubric (`functions/loom-canon/grading.js`, design in `planning/the-loom-grading.md`) in one of its stories, and isn't closed until they are in.
- **Mechanics are modules; systems are data.** Each world has one game system, written as data over MCP (design in `planning/game-systems.md`). A mechanic (combat, ship battle, powers) is built once as a module that declares its settings, and is tested with at least two systems' settings from its first story. A system never needs new code: a difference that would becomes a module option every system can use. There is no single house system: each module lists its assumptions as settings, can be left off, and is tested with two systems that differ in kind (the d20 and the dice-pool built-ins).
- **One story, one PR**, titled `feat(loom): … (L-xxx, #issue)` (or `feat(cartographer)`, or `feat(muse): … (M-xxx, #issue)`), with the tests its acceptance criteria name.
- **When an epic ships:** close it, tick its sub-issue checklist, and update its row in `roadmap.md` and the status line of its design doc, in the same PR or a small docs PR.
- **Keep this file short.** Every session loads it, so its cost is paid on every turn. A story records what it adds in the full reference under `docs/reference/` (`firestore.md`, `cloud-functions.md`, `loom-client.md`) and changes this file only when a one-line summary or a rule changes. Use lists, not tables: Prettier pads every table cell to the widest row.

---

## Project Overview

**olympus-web** is a multi-app Firebase platform hosting several web applications under a single unified authentication system called **The Grand Hall**. It is a zero-build-step static hosting architecture with Firestore for data storage and Cloud Functions for privileged operations.

**Firebase Project ID:** `olympus-dfa00`

### Applications

- **The Grand Hall** — `public/index.html`: Central launcher and auth portal; its gate and the MCP consent page share one sign-in, `public/js/sign-in.js`, on the modular Firebase SDK vendored in `public/vendor/firebase/` (S-401; the apps keep the compat SDK; owner steps in [`docs/reference/security-owner-steps.md`](docs/reference/security-owner-steps.md)); the Account page at `/account/` and the email action page at `/account/action` (S-402, `public/account/`, `public/js/password.js`: 12-character policy, breach check; authenticator app as a second step from S-403, `authenticator.js`; passkeys from S-404, `public/js/passkeys.js`, on bcoletech.com only; [`docs/reference/account.md`](docs/reference/account.md))
- **The Symposium** — `public/apps/symposium/`: Cocktail inventory management
- **The Pantheon** — `public/apps/admin/`: Admin panel for user management
- **JSX Runner** — `public/apps/jsx-runner/`: Dynamic React applet executor
- **The Loom** — `public/apps/loom/`: AI-narrated game system; plays worlds with Gemini
- **The Cartographer** — `public/apps/cartographer/`: Turns Azgaar maps into Loom worlds; MCP connector at `/mcp/cartographer`
- **The Muse** — `public/apps/muse/`: World bibles and manuscripts (M-100 shipped: projects from M-101, elements and custom fields from M-102, relationships, @-links and search from M-103, photo libraries from M-104, versions from M-105, the connector and full-text search from M-106; M-200 shipped: classifications from M-201, schematics from M-202; M-300 shipped: the calendar from M-301, events and epochs from M-302, the timeline view from M-303; M-600 shipped: every page reads first, with one Edit, from M-601, `editing.js`; a quiet project home with stats and tiles, a Settings page and a trail on every page from M-602; lists as rows with a thumbnail and first line, element, class and schematic pages in reading order with empty sections hidden and long ones folded on a phone from M-603; M-400 shipped: versions listed, compared and reverted from M-401, `revert.js`; pages print as they read, and the project's PDF and the timeline's list, from M-402, `print.js`, `print.css`; the project exported as linked Markdown in a zip from M-403, `museExport`; M-500 shipped: manuscripts, acts and chapters from M-501, `manuscripts.js`, `words.js`; the chapter editor, CodeMirror 6 by an import map, saving itself, from M-502, `editor.js`, `editor-marks.js`; bookmarks, where you left off and words a day from M-503, `bookmarks.js`, `days.js`; the manuscript's book layout for PDF, with A5 or 6 × 9, and its chapters in the export from M-504, `print.js` `buildBook`, `export.js` `chapterPage`; M-700 in progress: the full-screen paged reader from M-702, `reader.js`, `reader-strip.js`); opened by the `muse` claim; MCP connector at `/mcp/muse`; page reference in [`docs/reference/muse-client.md`](docs/reference/muse-client.md)
- **The Image Studio** — `public/apps/studio/`: The library of art for worlds: browse, search, look at, upload and download images. Opened by the `cartographer` or `muse` claim (`claim:` in `apps.yaml`); its MCP tools are in the Cartographer connector, and without worlds in the Muse's
- **The Palaestra** — `public/apps/palaestra/`: Handicapped pool leagues (P-102: the page's home screen, its static config and its rules; P-201: the Players screen and its callables; P-202: the Leagues screen, a league's page and its callables; P-203: the rating engine and its recompute; P-204: races, `race.js`, and their preview; P-205: matches, `matches.js`, on the Matches tab; P-206: standings (`standings.js` on both sides), home's Play next and player profiles (`profile.js`); P-207: the connector at `/mcp/palaestra`, for app admins only; P-301: a coin and who breaks first on the match setup, `breaks.js`; P-302: the live scorer, rack by rack, `live.js`; P-303: the games editor, `games.js`; P-304: bad Wi-Fi, the scorer's calls queued on the phone, `outbox.js`, and offline reads; P-401: cycles, due and overdue pairings, `cycles.js`; P-402: forfeits and the sweep, `maintenance.js`; P-403: the audit log on screen, `audit.js`, and the connector's `list_audit`; P-501: brackets, `bracket.js`; P-502: tournaments set up, started and moved on by results, `tournaments.js` on the server, and the connector's tournament tools; P-503: forfeits, withdrawals, corrections that put the bracket right, `bracket.js` `retract`, and cancelling; P-504: the Tournaments tab, setup and bracket view, `tournaments.js`, and My next match on home); opened by the `palaestra` claim, its admin by the `palaestra` role of `admin` (P-101). Details: [`docs/reference/palaestra-client.md`](docs/reference/palaestra-client.md)
- **Scriptorium** — _(MCP connector only)_: Notes managed from Claude at `/mcp/scriptorium`

---

## Technology Stack

### Frontend

- **Vanilla JavaScript** — IIFE namespace pattern (no bundler, no build step)
- **React 18.3.1** — CDN via unpkg.com (used in JSX Runner applets only)
- **Preact 10.29.8 + htm 3.1.1** — CDN via unpkg.com, no build: the Loom's play view (components in `window.Loom`, one store; `ui.js`, `shell.js`, `journal.js`, `character.js`, `inventory.js`, `trade.js`, `creation.js`, `token-picker.js`, `levelup.js`, `map.js`, `rules.js`, `badges.js`, `fall.js`; look in `loom.css`, accents in `theme.js`). Details: [`docs/reference/loom-client.md`](docs/reference/loom-client.md)
- **PixiJS 8.21.0** — CDN via unpkg.com: the Loom's map engine (`engine.js`; `world.js`, `town.js`, `battle.js`, `draw.js`), every map drawn from its geometry by one painter, `paint.js`, in three-quarter view (L-941–L-946); every map's click menu and double-click from one registry of actions, `actions.js` (L-741). Details: [`docs/reference/loom-client.md`](docs/reference/loom-client.md)
- **Babel Standalone 7.26.10** — In-browser JSX transpilation (JSX Runner only)
- **Firebase SDK v12.9** — CDN, compat mode (`firebase/compat/app`, etc.)
- **js-yaml 4.1.0** — YAML manifest parsing (CDN)
- **CSS3** — Custom dark theme, no CSS framework

### Backend

- **Firebase Hosting** — Static, `public/` directory
- **Firestore** — `us-central1`, schema enforced by security rules
- **Cloud Functions v2** — Node.js 22, CommonJS; entry point `functions/index.js`
- **Cloud Storage** — `olympus-dfa00.firebasestorage.app`, rules in `storage.rules` (Cartographer map uploads, world images, players' own tokens at `loom_tokens/{uid}/`, read by their owner only, L-933, and the Muse's Markdown exports at `muse_exports/{uid}/`, read by their owner only, deleted after an hour, M-403); its CORS policy in `storage-cors.json` (GET from any origin, so WebGL and canvas can use its images as textures), applied by the Set Storage CORS workflow
- **MCP server** — `@modelcontextprotocol/sdk`, Streamable HTTP with its own OAuth 2.1 authorization server, in `functions/mcp/`
- **Firebase Auth** — Email/password + Google Sign-in

### Dev Tooling

- **ESLint 9** — `eslint.config.js` with separate configs per zone
- **Prettier 3** — `.prettierrc`, semi:true, singleQuote:true, printWidth:100
- **Jest 29** — Rules, Cloud Functions, Loom, Cartographer and MCP tests against the Firestore and Storage emulators; headless Chrome through Playwright for the painter, the object menu and the art swatches (`UPDATE_PAINT=1` remakes the painter's screenshot)
- **GitHub Actions** — 13 workflows for CI, preview deploys, production deploys and admin tasks

---

## Repository Structure

```
olympus-web/
├── public/                        # Firebase Hosting root (all frontend)
│   ├── index.html                 # The Grand Hall (launcher + auth)
│   ├── apps.yaml                  # App registry manifest
│   ├── styles/app.css             # Shared dark-theme stylesheet
│   ├── js/components/
│   │   └── app-header.js          # Shared navigation header component
│   └── apps/
│       ├── _template/             # Boilerplate for creating new apps
│       ├── symposium/             # Cocktail inventory app (~6,500 lines JS)
│       ├── admin/                 # Admin panel
│       ├── jsx-runner/            # React applet executor
│       ├── loom/                  # The Loom game client
│       ├── cartographer/          # The Cartographer: map upload, worlds, publish
│       ├── studio/                # The Image Studio: the image library
│       ├── muse/                  # The Muse: world bibles (projects, elements)
│       └── palaestra/             # The Palaestra: handicapped pool leagues
├── functions/
│   ├── index.js                   # All Cloud Function exports (admin, Loom, Cartographer, MCP)
│   ├── gemini.js                  # Gemini/Vertex AI callGemini helper (extracted for testability)
│   ├── loom-canon/                # World canon: static worlds + Firestore worlds (loadWorld)
│   ├── loom-turn/                 # Turn pipeline: intake → interpret → adjudicate → narrate → commit
│   ├── loom-models.js             # Loom save and turn document shapes
│   ├── loom-modules/              # Game-system modules (Phase 9): combat/ (settings, fights, attacks, strikes, play), wilds/ (off-road travel's settings, navigation, events)
│   ├── admin/                     # The Pantheon on the server: the audit, ended sessions, factors (S-407)
│   ├── cartographer/              # Azgaar parse → map → load, import and publish service
│   ├── palaestra/                 # The Palaestra on the server: config.js, shared with the page (P-102)
│   ├── passkeys/                  # Passkeys: adding one and signing in with it, by WebAuthn (S-404)
│   ├── muse/                      # The Muse on the server: the page's plans (shared), versions, store and search (M-105, M-106)
│   └── mcp/                       # MCP host, OAuth server, registry, apps/ (scriptorium, cartographer, muse, palaestra)
├── tests/                         # Jest suites (rules, Loom, Cartographer, MCP) + fixtures/
├── scripts/                       # Admin scripts the workflows run (set-admin, seed-categories, studio-generate, migrate-map-levels, convert-map-layers), build-art (the Loom's built-in art, run by hand), azgaar/ (an Azgaar full JSON export → a world's terrain, rivers and province zones, run by Claude; L-717) and art/ (the game art pipeline: fetch, slice, key, seamless, fit, check, and for art sets webp, atlas and budget, with the size budget in art/budget.cjs; L-944)
├── planning/                      # Design docs per phase; roadmap.md orders the work
├── .github/workflows/             # CI/CD pipelines
├── firebase.json                  # Firebase configuration
├── firestore.rules                # Firestore security rules
├── firestore.indexes.json         # Firestore index definitions
├── storage.rules                  # Cloud Storage security rules
├── .firebaserc                    # Firebase project alias + Storage deploy target
├── eslint.config.js               # ESLint configuration
└── .prettierrc                    # Prettier configuration
```

---

## Code Architecture & Conventions

### IIFE Namespace Pattern

All vanilla JS files use an Immediately Invoked Function Expression that attaches to a global namespace. Each app owns its namespace (e.g., `window.Symposium`, `window.Loom`).

```js
// State file — defines namespace and exports constants
window.AppName = window.AppName || {};
window.AppName.SOME_CONSTANT = 'value';

// Feature file — extends namespace
(function () {
  const { db, SOME_CONSTANT } = window.AppName;

  function doSomething() { ... }

  window.AppName.doSomething = doSomething;
})();
```

### Script Loading Order

Within each app's `index.html`, scripts must be loaded in dependency order:

1. `state.js` — namespace, constants, shared state
2. Feature modules (e.g., `firestore.js`, domain logic files)
3. `app.js` — initialization, routing, event wiring (always last)

### Firebase Auth Guard

Every app (except The Grand Hall) guards its content with `onAuthStateChanged`. The pattern is:

```js
firebase.auth().onAuthStateChanged((user) => {
  if (!user) {
    window.location.href = '/';
    return;
  }
  // init app
});
```

### App Access Control

Access is controlled via Firebase custom claims. Users have an `apps[]` array and an `admin` boolean in their token. An app in `apps.yaml` may name another app's `claim` (or a list of them) that opens it (the Image Studio opens with `cartographer` or `muse`); the Grand Hall shows it to users with that claim, and The Pantheon doesn't offer it as a grant of its own.

- `hasAdmin()` — checks `request.auth.token.admin == true`
- `hasApp('symposium')` — checks if `'symposium'` is in the user's apps claim
- `hasRole('palaestra', 'admin')` — checks the `roles` claim, a map of app to role (P-101); pair it with `hasApp`
- `strongSession()` — signed in with a passkey or a second step (S-406). **Anything an admin role allows needs it too**: in rules, in callables (`requireAdmin`, or `isStrongSession` in `functions/admin/strong.js`) and on pages (`public/js/strong-session.js`)

The Cloud Functions in `functions/index.js` manage these claims via `setAdminRole`, `removeAdminRole`, `manageAccess` and `setUserAppRole` (roles, from The Pantheon; the roles each app allows are in `functions/app-roles.js`).

### Shared Components

- **`public/js/components/app-header.js`** — Navigation header with back button, user menu, logout. All apps include this via `<script>`.
- **`public/styles/app.css`** — Base stylesheet. All apps link this in addition to their own CSS.
- **Shared with the server** — `town-paths.js`, `map-geometry.js`, `materials.js` (with each art set's manifest copied to `functions/loom-canon/art-sets/<set>.json`), `map-paths.js` and `wild-paths.js` live in both `functions/loom-canon/` and `public/apps/loom/js/` with identical bytes, since `functions/` deploys on its own. A test fails if the copies differ: edit both.
- **The Palaestra's `config.js`, `race.js`, `breaks.js`, `cycles.js` and `bracket.js`** are likewise the same bytes in `public/apps/palaestra/js/` and `functions/palaestra/` (P-102, P-204, P-301, P-401, P-501); a test fails if they differ: edit both

---

## Common NPM Scripts

```bash
# Code quality (run before every commit)
npm run lint:fix          # Auto-fix ESLint issues
npm run format            # Prettier format all files
npm run lint              # Lint check only (no fix)
npm run format:check      # Prettier check only (no write)

# Local development
npm run emulator          # Start all emulators (Functions + Firestore + Hosting)
npm run emulator:hosting  # Hosting emulator only

# Testing
npm run test:install      # Install test dependencies (first time)
npm test                  # Run Firestore rules tests with Jest

# Deployment
npm run deploy:preview    # Deploy to Firebase preview channel
npm run deploy            # Deploy hosting only (production)
```

---

## Firestore Collections

- `symposium_ingredients/{id}` — `hasApp('symposium')`. Ingredient inventory
- `symposium_equipment/{id}` — `hasApp('symposium')`. Equipment inventory
- `symposium_recipes/{id}` — `hasApp('symposium')`. Recipes
- `symposium_shopping_list/{id}` — `hasApp('symposium')`. Shopping list items
- `symposium_categories/{id}` — `hasApp('symposium')`. Categories/subcategories
- `apps/{appId}` — `hasApp(appId)` or admin. App registry
- `pool_handicap/{userId}` — Self read/write only. Billiards handicap data
- `palaestra_players/{id}` (+ `history`) — `hasApp('palaestra')`, read only. Players and their ratings (P-102 rules; written by P-201 onwards; leagues and pairings by P-202)
- `palaestra_leagues/{id}` (+ `standings`, `pairings`), `palaestra_matches/{id}`, `palaestra_tournaments/{id}` — Members (`memberUids`), admins (`admins`) and app admins, read only. Leagues, their standings and pairings, matches and tournaments
- `palaestra_audit/{id}` — App admins, and a league's admins for its entries (`leagueId`), read only. The Palaestra's change log
- `palaestra_meta/ratings` — Deny (server only). The rating recompute's turn-taking: requests, pending history, its lease (P-203)
- `loom_worlds/{worldId}` — `hasApp('cartographer')`; `hasApp('loom')` for published only. Worlds (with a `brief`, L-711; NPC types and laws, L-751; its coins, `currency`, L-761; its traders, `business` on a person, L-781), Cartographer drafts and published, with subcollections (`locations`, `factions`, `regions`, `characters`, `lore`, `places`, `battleMaps`, `statBlocks`, `items` (its catalog, L-771), `maps`); maps' geometry, materials, art sets, decor, usable objects, items, hidden things and spawns
- `loom_saves/{saveId}` (+ `loom_turns`) — Owner with `hasApp('loom')`, read only. Game saves and turn history: clock, character sheet, what they carry (`character.items`, L-772), what they've taken and left (`mapItems`, `carried`, L-773) and whom they've searched (`searched`, L-774), its traders' stock, tills and haggling (`businesses`, L-782, L-784), its bed for the night (`bed`, L-785), where it stands (`at`; in the wilds, a point), a journey across country, turn and AP, fight, figures, secrets, spawns, level offers, types set aside (L-752)
- `loom_world_state/{worldId}` — `hasApp('loom')`, read only. Shared world state
- `loom_creation_rolls/{rollId}` — Deny (server only). Scores rolled for a new character (L-812): the player, the world and the values, used once by `loomCreateSave`
- `loom_systems/{systemId}` — Deny (server only). Game systems as data (L-801, `functions/loom-canon/systems.js`), written over MCP; built-ins `d20-fantasy` and `pool-scifi`
- `loom_softcanon/{entityId}` — `hasApp('loom')`, read only. Play-invented entities, and soft items the GM made up (`type: 'item'`, for the work list, L-776)
- `studio_images/{imageId}` — `hasApp('cartographer')` or `hasApp('muse')`, read only. The image studio's library: one record per image, with its kind, labels, versions and link; a version bigger than a screen also has a copy at most 2048 px long, served by its screen link (files in Storage at `studio/{imageId}/`)
- `studio_jobs/{jobId}` — `hasApp('cartographer')` or `hasApp('muse')`, read only. The image studio's jobs (make or edit an image): request, state, result, cost or error; busy 429s retried up to 5 tries (L-396)
- `studio_styles/{styleId}` — `hasApp('cartographer')` or `hasApp('muse')`, read only. The image studio's named styles: a name, prompt text and up to 3 reference images, named in a generation or edit; a world's default is `world.studio.styleId`
- `studio_costs/{entryId}`, `studio_costs_month/{yyyy-mm}` — Deny (server only). The image studio's costs: one entry per charged job, and each month's totals by day, model and who (read through `studioCosts`)
- `muse_projects/{projectId}` — Owner with `hasApp('muse')`, read and write (the page writes directly, shapes checked by the rules; M-101). The Muse's projects: title, short, Markdown summary, cover, custom fields per type; `elements` (characters, factions, locations, objects, concepts, events and epochs) and their `index`, written together in one batch (the rules check each against the other; M-102); `relationships`, `versions` (the last 50 of a project, element, class or schematic, never updated; M-105; the connector keeps one, by `mcp`, before each of its writes, M-106); `classifications` and `classes` (trees per element type, at most 6 deep; an element's `classes` on its index line; M-201); `schematics` (pictures of locations and objects with up to 200 numbered points each, linking to elements; M-202); `calendar` on the project (months, weekdays, seasons, eras over one running count of years, a date pattern; dates `{ year, month?, day?, hour?, minute?, circa? }`; M-301, `calendar.js`); `lanes` on the project (the timeline's rows, optionally linked to an element) and, on an event or epoch, `when` (a date or a range), `significance`, `lane` and `partOf`, with each element's `timeline` (what it puts there, copied to its index line; a relationship has a `when` too; M-302, `timeline.js`); `manuscripts` (title, sneak peek, acts, and `contents`: each live chapter's act, place, title, status and words) and `chapters` (text, notes, words, mentions), a chapter written with its line (M-501); `bookmarks` and `days` (a day's words, start kept; the project's `timeZone`; M-503); later subcollections added by their stories
- `scriptorium_notes/{id}` — Deny (server only). Scriptorium notes, via MCP (`list_notes` pages titles and dates without bodies by a cursor; `get_note` reads one; L-397)
- `auth_passkeys/{id}`, `auth_challenges/{id}` — Deny (server only). Passkeys (public key, counter, name, last used) and the single-use challenges they answer (S-404)
- `admin_audit/{id}` — Admins, read only. The Pantheon's change log (S-407)
- `mcp_*` (`oauth_clients`, `oauth_codes`, `oauth_tokens`, `oauth_grants`, `audit`, `rate_limits`) — Deny (server only). MCP OAuth state, audit log, rate limits

Full descriptions: [`docs/reference/firestore.md`](docs/reference/firestore.md).

Client writes to Loom and Cartographer data are denied; the Cloud Functions write through the Admin SDK. Default: all other paths deny read/write.

---

## Cloud Functions

Functions v2, all exported from `functions/index.js`. Everything is a Callable except `studioRunJob` and `museExportExpire`, Cloud Tasks queue functions, `palaestraOnMatchWrite`, a Firestore trigger, and `mcpServer`, an HTTP function behind the Hosting rewrites for `/mcp/**`, `/authorize`, `/token`, `/register`, `/revoke` and the `.well-known` discovery docs.

- `setAdminRole` — Admin only. Grant admin custom claim
- `removeAdminRole` — Admin only. Revoke admin custom claim
- `listUsers` — Admin only. List all Auth users
- `inviteUser` — Admin only. Create new user account
- `manageAccess` — Admin only. Add/remove app from user's claims
- `setUserAppRole` — Admin only. Set or remove a user's role in one app (the `roles` claim; P-101)
- `setUserDisabled` — Admin only. Enable/disable a user
- `resetUserFactors` — Admin only. For a locked-out user: removes their authenticator and passkeys, ends their sessions, emails a link to set a password (S-407). Admin changes are recorded in `admin_audit`; taking access away ends the user's sessions, which every callable checks (`functions/admin/`)
- `loomCreateSave` / `loomDeleteSave` — `loom` claim (own saves). Start or delete a game; a new game's character is made from the player's choices by the world's system's method (`creation`, checked by `functions/loom-canon/creation.js`), or is the world's premade one (`rules.startingSheet`)
- `loomCreationRules` — `loom` claim. How a new character is made in a world, for the new-game form: the method and its settings, each score's modifier, the skills and traits to choose; or that it's premade; and the world's player portraits (L-933)
- `loomUploadToken` — `loom` claim (own saves). A player's own picture for their token (L-933): checked, squared at its crop to 512 px WebP with no metadata, stored at `loom_tokens/{uid}/{saveId}.webp` for its owner only
- `loomRollCharacter` — `loom` claim. Rolls a new character's scores with the server's dice, for a system that makes characters by rolling; kept in `loom_creation_rolls` for `loomCreateSave` to use once
- `loomPlayTurn` — `loom` claim (own saves). Runs one turn of the Loom pipeline: typed actions, moves, objects, searching, fights and reactions, rests, levelling up, travel at any depth and across country in day legs, with events on the way (L-363, L-364), Look at anything and Enter a place's map (L-742), custom actions on people, places and features (L-743), some with a price in money (L-762), guards who see a crime challenging or fighting (L-753), asking people things by their types (L-754), picking up, wearing, stowing and dropping things and searching the fallen (L-774), the GM giving and taking things (L-776) and money (L-763) by changes COMMIT checks, using a consumable, with worn and wielded things counting in rolls and fights (L-777), and deals with traders, settled whole by the rules (L-783), in words too, with haggling once a day (L-784) and services: rooms, which a long rest in town needs, healing and small jobs (L-785), and passage by sea, asked for on a card wherever it is sold (L-786)
- `loomWorldRatings` — `loom` claim. Each published world's band (Playable, Rich, Vivid or Legendary) for the Loom's world list; the band's name only
- `loomGetMap` — `loom` claim (own saves). What a save may see: its map and places, routes and journeys, time, turn and prices, sheet, fight, level offer, and on a battle map its geometry as far as seen
- `cartographerImport` — `cartographer` claim. Uploaded Azgaar map → draft world
- `cartographerCreateWorld` / `cartographerSetBrief` — `cartographer` claim. New world from scratch (a name, an optional studio map image, the scale, a brief) and a world's brief (genre, tone, era, art direction; L-711)
- `cartographerPublish` — `cartographer` claim. Publish a draft world to the Loom
- `cartographerUnpublish` — `cartographer` claim. Take a published world back to draft, kept whole; its saves wait with a message that it is being reworked (L-957)
- `cartographerCompletion` — `cartographer` claim. How built each world is, for the Cartographer page: open places, its score and band, counts by band per kind, its biggest gaps, and its maps as a tree, each graded by its kind with what it lacks (`maps`; L-905, `grading.js` `gradeMaps`)
- `cartographerTownImage` — `cartographer` claim. Attach, replace or remove a town's art (an uploaded PNG or SVG drawn behind the town view), through the image studio's library
- `cartographerMapImage` — `cartographer` claim. Attach, replace or remove a battle map's art through the studio's library; `fit` crops, pads or stretches it to the grid (L-396)
- `studioUpload` — `cartographer` or `muse` claim. Add an uploaded image (PNG, JPEG, WebP or SVG) to the image studio's library, with its title, kind and labels
- `studioCosts` — `cartographer` or `muse` claim. The image studio's spending for a month, for its page: the total against the $50 warning figure, by day, model and who, and the latest charges
- `studioGenerate` — `cartographer` or `muse` claim. Start making an image from the studio page's form (prompt, kind, tier, shape, references, title, labels); returns the job at once
- `studioRunJob` — Cloud Tasks queue only. Runs one studio job, at most 8 at once: a new image, or an edit that becomes an image's next version, made with a Gemini image model on Vertex, its cost recorded; a busy model's 429 queues it again after a wait (L-396)
- `palaestraCreatePlayer` / `palaestraUpdatePlayer` / `palaestraMergePlayers` / `palaestraLinkPlayerAccount` / `palaestraInvitePlayer` — `palaestra` claim; app admins, and league admins for the players in their leagues (P-201). Players, their seeds, merges, account links and invites, each audited in `palaestra_audit`
- `palaestraCreateLeague` / `palaestraUpdateLeague` / `palaestraSetLeaguePlayers` / `palaestraAdvanceCycle` — `palaestra` claim; app admins make leagues, and a league's admins change theirs (P-202). Name, status, settings, admins and players; a player added gets its pairings (a late joiner's waived up to the cycle before), one leaving waives their unplayed ones; the cycle moved on by hand (P-401); each audited
- `palaestraForfeit` / `palaestraOverdueReport` / `palaestraApplySweep` — `palaestra` claim (P-402). A pairing or its live match forfeited by a player (themselves only) or an admin (either or both), written as a `forfeit` match counted in the standings and never the ratings; league admins' report of pairings owing past cycles with a suggested choice, and the sweep that settles each row by forfeits or waivers
- `palaestraCreateTournament` / `palaestraSetEntrants` / `palaestraStartTournament` — `palaestra` claim; league admins and app admins (P-502). A tournament set up with the league's players, its field set, then started: the bracket drawn from a kept seed and the field locked; each audited
- `palaestraTournamentForfeit` / `palaestraCancelTournament` — `palaestra` claim (P-503). A tournament match forfeited, or a withdrawal (every match left a walkover), by a player for themselves or an admin for anyone; a tournament deleted in setup or cancelled while live, its live matches voided; each audited
- `palaestraPreviewRace` — `palaestra` claim. Two players' race and odds from their shown ratings, under a league's settings they may read or the defaults, with a round bonus; locks nothing (`palaestra/race.js`, P-204)
- `palaestraStartMatch` / `palaestraRecordGame` / `palaestraUndoGame` / `palaestraEditGames` / `palaestraRecordResult` / `palaestraEditMatch` / `palaestraVoidMatch` — `palaestra` claim; start, score rack by rack (each rack once, by its number and a request ID, its flags and who broke; the last one undone; P-302; the racks replaced whole by the games editor, held to the race and to their version, P-303), record and void a live match for a player of the two, a league admin or an app admin; edit and void a final one for the admins (P-205). A match's race, who breaks first and the break format locked at its start (P-301), its final score held to the race, a corrected score, a void that gives the pairing its count back; a bracket match started on its node with its round's bonus, its result moving the bracket on, and one live match per player across league and tournaments (P-502), a new winner or a void putting the bracket right while what it fed hasn't started (P-503); each audited
- `palaestraRecompute` / `palaestraOnMatchWrite` — App admins (callable); a Firestore trigger on `palaestra_matches` writes. Fits every rating from every final match (Bradley–Terry, base 2, a prior on the seed, decay, break-and-runs 1.5; `palaestra/rating.js`) and writes players, their history, match counts and rack stats (P-302), and every league's standings (`palaestra/standings.js`, P-206); overlapping runs take turns by a lease (P-203)
- `mcpListConnections` / `mcpRevokeConnection` — Signed-in user (own connections). Grand Hall "Manage connections"
- `museSearch` — `muse` claim (own projects). Full-text search of a project, for the page's "Search all text"; the connector's `search` code (M-106)
- `museImportImage` — `muse` claim. An image by its https link into the studio's library, for the chapter editor; the connectors' `studio_import` code (M-502, `functions/studio/import.js`)
- `museExport` / `museExportExpire` — `muse` claim (own projects); the queue. A project as a zip of linked Markdown pages and its photos in Storage, with a link that lasts an hour, then deleted (M-403; `functions/muse/exporter.js`, `export.js`, `zip.js`)
- `passkeyRegisterBegin` / `passkeyRegisterFinish` / `passkeySignInBegin` / `passkeySignInFinish` / `passkeyList` / `passkeyRename` / `passkeyRemove` — Signed-in user (own passkeys; adding and removing after a recent sign-in); signing in is open to anyone, limited by address. Passkeys checked with WebAuthn; a sign-in returns a custom token with `passkey: true` (S-404; `functions/passkeys/service.js`)
- `mcpServer` — OAuth bearer token per connector. MCP connectors (Scriptorium, Cartographer, Muse, Palaestra) and the OAuth server; a connector may ask more than its claim (`requires`, checked at consent, refresh and every request: the Palaestra's admin role, P-207)

Full descriptions: [`docs/reference/cloud-functions.md`](docs/reference/cloud-functions.md).

Functions preserve existing custom claims when modifying them (merge pattern, not overwrite).

---

## GitHub Actions Workflows

- `code-quality.yml` — Push/PR to main. ESLint + Prettier check
- `firebase-hosting-pull-request.yml` — Pull Request. Deploy preview channel (lives 1 hour; first deletes channels older than that and the oldest past 10), comment URL on PR
- `firebase-hosting-pr-cleanup.yml` — Pull Request closed. Delete the PR's preview channel, so the channel quota doesn't run out
- `firebase-hosting-merge.yml` — Push to main. Deploy hosting + Firestore rules/indexes + Storage rules + Cloud Functions
- `firestore-rules.yml` — Push/PR to main. Run the Jest suite against the Firestore and Storage emulators, with Playwright's Chromium installed for the headless tests, in 4 shards at once balanced by `tests/suite-times.json` (`tests/helpers/sequencer.js`; refresh the times with `tests/helpers/suite-times.js`); the `test-rules` check passes when every shard does
- `set-admin.yml` — Manual dispatch. Grant or revoke admin claim
- `seed-categories.yml` — Manual dispatch. Populate Symposium categories
- `set-storage-cors.yml` — Manual dispatch. Apply `storage-cors.json` to the Storage bucket, so the Loom's map engine can draw art from it (dry run, then apply)
- `migrate-map-levels.yml` — Manual dispatch. Write every world's world map, towns, town places and battle maps into maps and places (L-902; `scripts/migrate-map-levels.js`): a dry run reports what it would write, then apply with confirm "migrate"; running it again writes nothing
- `convert-map-layers.yml` — Manual dispatch. Store battle maps' walls, doors and obstacles as geometry and delete the layers (L-928): dry run, then apply
- `set-password-policy.yml` — Manual dispatch. Show or set Identity Platform's password policy (S-402; `scripts/set-password-policy.js`)
- `set-totp.yml` — Manual dispatch. Show or turn on authenticator apps in Identity Platform (S-403; `scripts/set-totp.js`)
- `studio-generate.yml` — Manual dispatch. Make images with the real model by hand: one image, or the big-map trial; spends money, so it asks for confirm "spend"

**Required secret:** `FIREBASE_SERVICE_ACCOUNT_OLYMPUS_DFA00`

---

## Local Development Setup

### Prerequisites

- Node.js 22+
- Java (required for Firestore emulator)
- Firebase CLI: `npm install -g firebase-tools`
- Firebase login: `firebase login`

### Initial Setup

```bash
npm install                 # Root dev dependencies (ESLint, Prettier)
cd functions && npm install # Functions dependencies
cd tests && npm ci          # Test dependencies
```

### Running Locally

```bash
npm run emulator            # Starts at localhost:5000 (hosting), 5001 (functions), 8080 (firestore)
```

No build step required. Edit files in `public/` and refresh the browser.

---

## Adding a New App

1. Copy `public/apps/_template/` to `public/apps/your-app-name/`
2. Add an entry to `public/apps.yaml`
3. Add Firestore rules for new collections in `firestore.rules`
4. Add the app ID to user claims via The Pantheon admin panel or `manageAccess` function
5. Follow the IIFE namespace pattern for JS modules

---

## Commit Style

Follow Conventional Commits with scopes matching the app or area changed:

```
feat(symposium): add batch delete for shopping list items
fix(loom): correct soft-canon promotion threshold
docs(admin): update user management instructions
chore(ci): update Firebase deploy action version
```

---

## JSX Runner — In-Browser React

JSX Runner loads applets defined in `public/apps/jsx-runner/applets.yaml`. Each applet is a `.jsx` file that exports a default React component. Babel Standalone transpiles JSX at runtime — there is no compile step. React and ReactDOM are loaded from CDN.

To add a new applet:

1. Create `public/apps/jsx-runner/applets/your-applet.jsx`
2. Add it to `public/apps/jsx-runner/applets.yaml`
