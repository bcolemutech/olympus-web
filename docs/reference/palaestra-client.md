# The Palaestra page and tests

What the Palaestra's page does, its tests, and the files shared with the server, in full. [`CLAUDE.md`](../../CLAUDE.md) keeps one line. Design: [`planning/the-palaestra-design.md`](../../planning/the-palaestra-design.md).

## The page (`public/apps/palaestra/`)

Vanilla JavaScript in the `window.Palaestra` namespace, no build: `index.html` loads, in order, `js/config.js`, `js/state.js` (the namespace, state and DOM helpers), `js/home.js` and `js/app.js` (always last). `palaestra.css` is the app's look on the shared dark stylesheet: a teal accent, one column, phone first (§13.1).

- **Getting in** (`app.js`): signed out, or a token whose `apps` lacks `palaestra`, goes back to the Grand Hall (`/`). The `palaestra` claim opens the app (`apps.yaml` entry `palaestra`, so The Pantheon can grant it); an app admin is a token whose `roles.palaestra` is `'admin'` (P-101). The rules enforce every read; the page only shapes what it shows.
- **Roles on the page** (`state.roles`, `home.js`): app admin from the token; a league admin is one named in a league's `admins`, which the leagues the user reads say (`League admin`); a player has the claim. A league's card says which, in words.
- **Home** (`home.js`): "Your leagues", the leagues a user is in or runs: an app admin lists every league, anyone else the two queries `where('memberUids', 'array-contains', uid)` and `where('admins', 'array-contains', uid)`, merged, by name, at most 100 each. With none, an empty state that says what a league will bring (§13.1). An app admin also sees the **Admin** entry points, Players and Leagues, marked "Coming soon" (`aria-disabled`) until P-201 and P-202 add their screens; on a phone they sit in a bar stuck to the bottom of the screen, 48 px tall.
- **Nothing is written by the page.** Every write is a callable's (§9); P-201 onwards add them.

## Static config (`config.js`)

The tiers (`TIERS`, `tierFor(rating)`: 299 is Minnow, 300 Guppy, 649 Great White, 650 Megalodon; no floor or ceiling; not a number gives null), `DEFAULT_SEED` 400, `PROVISIONAL_GAMES` 30, `HALF_LIFE_DAYS` 365, `PRIOR_SIGMA` 150, `BR_WEIGHT` 1.5, `DEFAULT_LEAGUE_SETTINGS` (`raceScale` 1.0, `raceMin` 2, `raceMax` 9, `breakFormat` `alternate`, `advanceThreshold` 0.75, `overdueThreshold` 2, `cycleLimit` null) and `DEFAULT_ROUND_BONUSES` (`{ early: 0, semifinals: 1, finals: 2 }`), all frozen. It is the same bytes in `public/apps/palaestra/js/` and `functions/palaestra/` (D2), since `functions/` deploys on its own: edit both.

## Tests

- `tests/palaestra-config.test.js`: `tierFor` at every boundary, the constants and defaults, the config frozen, the two copies identical, and the page's copy loading in a browser-like `window`.
- `tests/palaestra-rules.test.js` (Firestore emulator): each collection read allowed and refused by claim, role and membership (members, league admins, app admins, other leagues' players, a role without the claim, signed out), the list queries a page makes, the audit log by app admin and by a league's admins for their league only, and every client write (set, update, delete, add) refused for a player, a league admin, an app admin and a platform admin.
- `tests/palaestra-page.test.js` (headless Chrome, Firebase stubbed): a user without the claim, with another app's claim, with only the role, or signed out is sent to the Grand Hall; a player's empty state and their leagues (roles, archived, each once, a failed read), no admin entry points for a player; an app admin's every league and entry points; on a phone no sideways scroll, 48 px buttons, the entry points at the bottom.
