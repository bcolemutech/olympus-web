# The Palaestra — Design Document v0.1

**Status:** Draft. Gap sheet answered 2026-12-02 (§0); open questions in §15 still to be put to the owner. No epics filed yet.
**Project:** Olympus (`olympus-dfa00`)
**Phase:** The Palaestra, its own app and phase, prefix **P-**, label `palaestra` (milestone to be created).
**App:** `public/apps/palaestra/`, opened by a `palaestra` claim. **MCP connector:** `/mcp/palaestra`.
**Depends on:** the MCP host (MCP Initiative 1, [`initiative-1-mcp-foundation.md`](./initiative-1-mcp-foundation.md)).

The Palaestra runs handicapped pool leagues: everyone plays everyone on a rolling basis, races are set from a rating each player carries across all leagues, and each league can run handicapped tournaments.

---

## 0. Gap sheet

### What there is today

- `pool_handicap/{userId}` (self read/write) and the JSX applet `pool-powerups.jsx` (a handicap-card side game) exist. Neither has players, leagues or ratings. The Palaestra uses its own `palaestra_*` collections.
- Claims are `admin` and `apps[]`. No app has roles of its own yet.
- The MCP host runs connectors at `/mcp/<name>`, each with its own OAuth scope, audit log and rate limits.

### Decisions (answered 2026-12-02)

**Ratings and races**

- **RA1** — One rating per player across all leagues and game types (8, 9, 10-ball), like FargoRate.
- **RA2** — Fargo-style whole-history fit on the base-2 scale (§4).
- **RA3** — Shown as a rating plus a 1–9 tier with an animal name (sea creatures; §4.3).
- **RA4** — Races computed from ratings. The base race shrinks for weaker pairs: 500 vs 500 plays 5:5, 300 vs 300 plays 3:3 (§5).
- **RA5** — The base race is not a fixed number: it comes from the pair's average rating, scaled by league settings.
- **RA6** — Seeds are starter ratings that fade out over the first 30 games (provisional until then).
- **RA7** — A race is locked when the match starts.

**League play**

- **LG1** — Rolling round-robin: no waiting on a cycle. Players can fall behind; an admin maintenance sweep can forfeit or waive overdue pairings (not automatic).
- **LG2** — Play anytime from the list of due pairings.
- **LG3** — The final game score is required; game-by-game live scoring is optional.
- **LG4** — No opponent confirmation. Admins correct results.
- **LG5** — Stats: break-and-runs, break-ins, scratch on the money ball.
- **LG6** — Standings: 2 points per match win, 1 per hill loss, then game win %.
- **LG7** — Forfeits (explicit or from a sweep) affect standings, never ratings.
- **LG8** — NAPA-style start: lag, or an optional server-side coin flip. The winner picks the game or the break; the opponent gets the other.

**Tournaments**

- **TO1** — Single or double elimination, chosen per tournament.
- **TO2** — Random draw and random byes.
- **TO3** — Race bonus per round, longer for the finals.
- **TO4** — Tournament games count toward ratings.

**Platform**

- **PL1** — Players need no login; admins create player records, and people can claim them later.
- **PL2** — App admins plus per-league admins.
- **PL3** — Every player sees every rating in their leagues.
- **PL4** — The admin MCP can read and write.
- **PL5** — Named The Palaestra; MCP connector `palaestra`.

---

## 1. Goals and non-goals

**Goals**

- Fair, competitive matches between any two players, set by a **race** (games each player must win) computed from their ratings.
- One **rating per player** across every league they play in. All games count, whether league or tournament.
- **Rolling round-robin leagues** that never wait on the slowest player.
- **Per-league tournaments** (single or double elimination) with a random draw and handicapped races.
- A phone-first UI that works at a dim bar table, plus an **admin MCP** for setup and queries from Claude.

**Non-goals (v1)**

- Reporting to FargoRate or APA, or importing their ratings. Seeds can be typed in by hand.
- Team play, money, or payouts.
- Push notifications. Deferred; see Open questions.

---

## 2. Research summary: rating and handicap systems

| System            | How it rates                                                                                                                                                                                                                                                                                              | How it handicaps                                                                                                          | Takeaway for us                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **FargoRate**     | Elo-family on a base-2 scale: a 100-point gap = 2:1 odds in a single game. Fits the **whole game history** at once and rebuilds daily. Older games decay (a 3-year-old game counts half). A rating is "established" at 200 games; before that, the shown rating blends a **starter rating** with results. | Computes races from the rating gap and picks the race nearest the requested length that doesn't favour the weaker player. | **Adopted** as the rating model and race method.                                                                                        |
| **APA Equalizer** | Skill levels 2–7 (8-ball) and 1–9 (9-ball), set from scoresheet stats. New players start at SL3.                                                                                                                                                                                                          | A fixed chart: your SL × opponent's SL → games each must win.                                                             | We borrow the **friendly tier label** and the "race shrinks for weaker players" feel (e.g. 3:3 vs 5:5). The chart itself is too coarse. |
| **Elo (FIDE)**    | Updates after each result with a K factor (high K for new players).                                                                                                                                                                                                                                       | None built in.                                                                                                            | Simple, but a player's starting guess can linger. Rejected.                                                                             |
| **Glicko-2**      | Rating, plus a deviation (confidence) and a volatility. Works best in batches of 10+ games per period.                                                                                                                                                                                                    | None built in.                                                                                                            | Good model, but too sparse for weekly league play. Rejected.                                                                            |

**Note on weighted wins (break-and-runs):** as far as I know, FargoRate counts every game won or lost equally and does not weight break-and-runs. We do the same by default. B&Rs are tracked as stats only, and a weighting option is listed under Open questions.

---

## 3. Core concepts

| Term        | Meaning                                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Player**  | A person with one global rating. May or may not have an Olympus login. Can belong to many leagues.                                    |
| **League**  | A set of players, their pairings, matches, and standings. Has its own settings and admins.                                            |
| **Match**   | Two players, one race, one game type (8, 9, or 10-ball), and a final game score. Belongs to a league, and optionally to a tournament. |
| **Game**    | A single rack. The unit the rating engine counts.                                                                                     |
| **Rating**  | A Fargo-scale number (about 200–800). Drives every race.                                                                              |
| **Tier**    | A friendly skill level (1–9) with a sea-creature name, derived from the rating. "Fish" and "shark" are already pool slang.            |
| **Race**    | `a:b`, the number of games each player must win. Locked when the match starts.                                                        |
| **Pairing** | An unordered pair of players inside a league. Tracks how many times they've played.                                                   |

---

## 4. Rating engine

### 4.1 Model

Bradley–Terry on the Fargo scale. For players A and B:

```
P(A wins a game) = 1 / (1 + 2^(-(R_A - R_B) / 100))
```

- **Input:** every non-voided, non-forfeit game from every league and tournament. A match scored 5–3 is 5 games won and 3 lost; no per-game detail is required.
- **Whole-history fit:** solve for the ratings that make all observed games most likely (weighted maximum likelihood, MM/Newton iterations). With hundreds of players this takes milliseconds.
- **Recency decay:** a game's weight is `0.5^(ageDays / halfLifeDays)`. Default half-life is 365 days (Fargo uses about 3 years; a local league moves faster). Stored in static config.
- **Prior / anchor:** each player has a weak Gaussian prior centred on their seed (σ = 150). This keeps ratings finite for 0-win players and pins the scale, since Bradley–Terry is otherwise shift-invariant.
- **Trigger:** a Cloud Function recomputes all ratings after every match is finalized, edited, or voided, and on admin request. Results are written to player docs, plus a history entry per match.

### 4.2 Seeding and provisional ratings

- Every player has a `seedRating`. The default comes from config (`DEFAULT_SEED = 450`, Tier 5 "Barracuda"). Admins can set it higher or lower at creation, or any time before the player is established.
- **Displayed rating** blends the seed and the fit until the player has 30 games:
  ```
  w = max(0, 1 - games / 30)
  displayRating = w * seedRating + (1 - w) * fitRating
  ```
- Under 30 games a player is **provisional** and shows a badge. Races always use `displayRating`.
- `games` counts all-time games (Fargo's "robustness"). It is shown on the profile.

### 4.3 Tiers (static config, admin-editable later)

| Tier | Name        | Rating  | Tagline                   |
| ---- | ----------- | ------- | ------------------------- |
| 1    | Minnow      | < 300   | Just got in the water     |
| 2    | Guppy       | 300–349 | Finding the pocket        |
| 3    | Perch       | 350–399 | Making the easy ones      |
| 4    | Pike        | 400–449 | Starting to bite          |
| 5    | Barracuda   | 450–499 | Runs out the easy racks   |
| 6    | Marlin      | 500–549 | Plays position on purpose |
| 7    | Hammerhead  | 550–599 | Dangerous from anywhere   |
| 8    | Great White | 600–649 | Don't leave them a shot   |
| 9    | Megalodon   | 650+    | Ancient, apex, unbeatable |

The boundaries are on the Fargo scale. Since we don't import real Fargo ratings, they are only roughly comparable until seeds are calibrated (Open question 4).

---

## 5. Race calculation

**Requirement:** races scale down for weaker pairs. Two 500s play 5:5; two 300s play 3:3. The rating gap then sets each player's target.

### 5.1 Algorithm (server-side, deterministic)

1. **Base race** from the pair's average rating:
   `base = clamp(round(avg / 100 × raceScale), raceMin, raceMax)`
   League settings: `raceScale` (default 1.0), `raceMin` (2), `raceMax` (9). Tournament rounds add a per-round bonus (§8).
2. Single-game odds: `p` = the stronger player's chance from §4.1.
3. Match odds for race `h:l`, where the stronger player needs `h` and the weaker needs `l`:
   `P_strong = Σ_{k=0}^{l-1} C(h-1+k, k) · p^h · (1-p)^k`
4. Search candidates with `h ≥ base`, `2 ≤ l ≤ base`, and `|h + l − 2·base| ≤ 3`.
5. Pick the race that gives the weaker player odds **closest to 50% without going over 50%**. Break ties by total length closest to `2·base`.
6. If the closest option still leaves the weaker player under 35% (a huge gap at the length cap), show a warning on the match setup screen.

### 5.2 Worked examples (default settings)

| Ratings    | Base | Race (strong:weak) | Weaker player's match odds |
| ---------- | ---- | ------------------ | -------------------------- |
| 500 vs 500 | 5    | 5:5                | 50.0%                      |
| 300 vs 300 | 3    | 3:3                | 50.0%                      |
| 380 vs 330 | 4    | 4:3                | 48.5%                      |
| 500 vs 400 | 5    | 7:4                | 44.1%                      |
| 600 vs 400 | 5    | 7:2                | 49.7%                      |
| 700 vs 450 | 6    | 9:2                | 45.7%                      |
| 650 vs 300 | 5    | 11:2               | 25.4% ⚠ length cap         |

_Odds assume each game is independent; the break advantage is ignored, as in Fargo's race tool._

### 5.3 Locking

The race is computed and **locked when the match is started** (`startMatch` callable). The ratings used, `p`, and the odds are stored on the match so the race stays auditable after later rating changes.

---

## 6. Match flow

### 6.1 Lag or coin flip (NAPA style)

1. Players lag at the table, or tap **Flip coin** (nice-to-have). The flip runs server-side and is stored on the match.
2. The winner picks one of:
   - **Choose the game** (8, 9, or 10-ball): the opponent breaks first.
   - **Break first**: the opponent chooses the game.
3. Who breaks after that follows the league's `breakFormat` setting: `alternate` (default) or `winner`.

The game type is per match. Ratings are shared across game types.

### 6.2 Recording

- **Required:** the final score in games (e.g. 5–3). The server validates it against the locked race: the winner hit their target and the loser is below theirs.
- **Optional live scorer:** game-by-game entry with stat flags. If used, the final score comes from it.
- **Stats tracked** (live scorer only): break-and-run, 8/9/10 on the break, scratch on the money ball, and who broke each rack.
- **No opponent confirmation.** Either player in the match can record it. Admins can edit or void any match. Every change goes to the audit log and triggers a rating recompute.

### 6.3 Match states

`setup → live → final`, plus `void` (admin) and `forfeit` (explicit or admin sweep).

---

## 7. Leagues: the rolling round-robin

### 7.1 Pairings and cycles

- Every pair of players in a league is a **pairing** with a `played` count.
- The league has a `currentCycle` (starting at 1). A pairing is **due** when `played < currentCycle`.
- Players can always play any due pairing, plus **one cycle ahead** (`played < currentCycle + 1`). Nobody waits on a slow player.
- The league advances `currentCycle` automatically when `advanceThreshold` (default 75%) of pairings have `played ≥ currentCycle`. Admins can also advance it by hand.
- Optional `cycleLimit`. Leave it empty for an open-ended league.

### 7.2 Falling behind

- **Behind count** per player = their pairings with `played < currentCycle − 1`. These show as **overdue** on the player's home screen, sorted first. The more someone is behind, the more of their list is flagged.
- **Admin maintenance sweep** (not automatic): lists overdue pairings past `overdueThreshold` (default 2 cycles behind). For each one, the admin picks:
  - **Forfeit**: one player or both. The pairing counts as played.
  - **Waive / reset**: counts as played, with no result and no points.
  - **Leave**: do nothing.

### 7.3 Forfeits

- Explicit (a player or admin records one) or the result of an admin sweep.
- **They affect standings, never ratings.** The forfeit winner gets match-win points; the forfeiter gets 0. A double forfeit gives 0 to both.

### 7.4 Standings

| Result                                         | Points |
| ---------------------------------------------- | ------ |
| Match win                                      | 2      |
| Hill loss (loser one game short of their race) | 1      |
| Other loss                                     | 0      |
| Forfeit win / loss                             | 2 / 0  |

Sorted by points, then match win %, then game win %. Columns: rank, player (tier icon), points, W–L, game W–L, behind count, rating. Players can see everyone's rating.

Points totals reward playing, which fits the rolling format: catching up earns points. See Open question 2.

---

## 8. Tournaments

### 8.1 Setup (admin)

1. Create a tournament for a league. Every league player is pre-checked.
2. Uncheck anyone to exclude them.
3. Choose the format: **single** or **double elimination**.
4. Set race bonuses per round (default: +0 early rounds, +1 semifinals, +2 finals). The bonus is added to the base race before the handicap is calculated.
5. **Start**: the server shuffles entrants (server-side RNG, seed stored) and assigns round-one matches. **Byes** go to random players, `2^k − n` of them. The field is **locked**.

### 8.2 Play

- Each tournament match uses the normal match flow (§6). The race is locked at start from current ratings plus the round bonus.
- Tournament games **count toward ratings**.
- **Forfeit** is the only way to remove a player. The opponent advances. In double elimination, a withdrawn player forfeits all remaining matches (walkovers).
- Double-elim grand final: the winners'-side player has to lose twice; a bracket reset is played if needed.

### 8.3 Bracket view

Horizontally scrolling rounds with snap points, and a "My next match" pill at the top. In double elimination, winners and losers brackets are separate tabs.

---

## 9. Roles and access

Olympus today uses the `admin` (boolean) and `apps[]` claims. Palaestra needs app-level roles:

- **Proposed platform extension:** a `roles` claim map, e.g. `{ palaestra: "admin" }`, set by a new `setUserAppRole` callable in The Pantheon. Reusable by future apps with roles.
- **App admin** (`roles.palaestra == "admin"`): create leagues, manage all players, run tournaments, edit or void any match, use the MCP.
- **League admin** (uid in `league.admins[]`): the same powers, but only within that league. Stored in Firestore, not in claims.
- **Player** (`apps[]` contains `palaestra`): view leagues they belong to, record their own matches, use the live scorer.
- **Players without logins:** admins create player records with `uid: null`. An invite link lets a person claim one; Olympus's `inviteUser` adds the `palaestra` app.

All writes go through callable Cloud Functions, which is the server-authority rule. Firestore rules allow reads only and deny client writes on `palaestra_*`.

---

## 10. Data model (Firestore, denormalized)

```
palaestra_players/{playerId}
  name, nickname?, uid|null, seedRating, fitRating, displayRating,
  tier, provisional, games, gamesWon,
  stats{ matches, matchesWon, breakAndRuns, breakIns, moneyScratches },
  leagueIds[], createdAt, updatedAt
  /history/{matchId}  ratingBefore, ratingAfter, at

palaestra_leagues/{leagueId}
  name, status(active|archived), admins[], playerIds[],
  settings{ raceScale, raceMin, raceMax, breakFormat,
            advanceThreshold, overdueThreshold, cycleLimit|null, pointsScheme },
  currentCycle, createdAt
  /standings/{playerId}  points, mw, ml, gw, gl, hillLosses, forfeitsFor,
                         forfeitsAgainst, behind, name, tier, displayRating
  /pairings/{aId_bId}    a, b, played, lastMatchId, lastPlayedAt, overdue

palaestra_matches/{matchId}
  leagueId, tournamentId|null, round|null, playerIds[2],
  status(setup|live|final|void|forfeit), gameType(8|9|10),
  lag{ method(lag|coin), winnerId, choice(game|break), coinSeed? },
  race{ [pid]: target, base, roundBonus, ratings{}, p, oddsWeaker },
  score{ [pid]: games }, winnerId,
  games[]?{ winnerId, breakerId, flags[] },
  forfeit?{ byIds[], kind(explicit|sweep) },
  recordedBy, startedAt, finalAt, editedBy?, editedAt?

palaestra_tournaments/{tid}
  leagueId, name, format(single|double), status(setup|live|done),
  entrantIds[], excludedIds[], roundBonus[], drawSeed,
  bracket{ nodes[]: id, round, side, slotA, slotB, matchId, nextWin, nextLose }

palaestra_audit/{id}  actor, action, target, before, after, at
```

Static config (`/apps/palaestra/config.js` and `functions/palaestra/config.js`): tiers, `DEFAULT_SEED`, `PROVISIONAL_GAMES`, `HALF_LIFE_DAYS`, `PRIOR_SIGMA`, default league settings, round bonuses.

---

## 11. Cloud Functions (callable unless noted)

| Function                                                                              | Who             | Purpose                                           |
| ------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------- |
| `palaestraCreatePlayer` / `UpdatePlayer` / `MergePlayers` / `LinkPlayerAccount`       | admin           | Player management, seeds, claiming                |
| `palaestraCreateLeague` / `UpdateLeague` / `SetLeaguePlayers` / `AdvanceCycle`        | admin           | League setup                                      |
| `palaestraPreviewRace`                                                                | any             | Race and odds for two players, without locking    |
| `palaestraFlipCoin`                                                                   | player in match | Server-side coin flip                             |
| `palaestraStartMatch`                                                                 | player in match | Validates the pairing is playable, locks the race |
| `palaestraRecordGame` / `RecordResult`                                                | player in match | Live scoring / final score                        |
| `palaestraEditMatch` / `VoidMatch`                                                    | admin           | Corrections (audited)                             |
| `palaestraForfeit`                                                                    | player or admin | Explicit forfeit                                  |
| `palaestraOverdueReport` / `ApplySweep`                                               | admin           | Maintenance sweep                                 |
| `palaestraCreateTournament` / `SetEntrants` / `StartTournament` / `TournamentForfeit` | admin           | Tournaments                                       |
| `palaestraRecompute` (trigger on `palaestra_matches` write, plus callable)            | system/admin    | Rating fit, then standings, tiers, history        |

All return `{ success, message, data }`, matching the existing Olympus functions.

---

## 12. Admin MCP (`/mcp/palaestra`)

A connector on the existing MCP host (OAuth scope, audit log and rate limits as for the Muse). Requires the Palaestra admin role. Write tools call the same Cloud Function logic as the UI, so the MCP can never bypass validation.

**Read**

- `list_leagues`, `get_league` (settings, cycle, admins)
- `get_standings(leagueId)`
- `list_players(filter: league, tier, provisional)`, `get_player(id)` (rating, history, stats)
- `list_matches(filter: league, player, status, date range)`, `get_match(id)`
- `preview_race(playerA, playerB, roundBonus?)`
- `overdue_report(leagueId)`
- `get_tournament(id)` (bracket, next matches)

**Write**

- `create_player`, `update_player` (seed, name, link account), `merge_players`
- `create_league`, `update_league_settings`, `add_players_to_league`, `remove_player_from_league`, `advance_cycle`
- `record_match`, `edit_match`, `void_match`, `record_forfeit`, `apply_sweep`
- `create_tournament`, `set_tournament_entrants`, `start_tournament`, `tournament_forfeit`
- `recompute_ratings`

Bulk-friendly: `create_player` and `add_players_to_league` accept arrays, so a league can be set up in one prompt.

---

## 13. GUI design

### 13.1 Principles

- **Phone-first, one-handed, at the table.** Primary actions sit in the bottom third of the screen. Tap targets are at least 48px, and the scorer's buttons are much bigger.
- **Dark theme by default** (bars are dim). Uses the shared Olympus dark stylesheet with WCAG AA contrast; score digits at 7:1.
- **Show the race everywhere a match appears:** `Marlin 7 : 4 Pike`, with progress pips toward each target.
- **Undo instead of confirmation dialogs** for scoring, with a 5-second toast. Confirmation is required only for finishing a match, forfeits, voids, and starting tournaments.
- **Works on bad bar Wi-Fi:** Firestore offline persistence for reads. Scorer taps queue locally and are retried, with a "syncing" indicator.
- **Empty states that teach:** e.g. "No matches yet. Pick an opponent from Due."
- **Status is never shown by color alone:** the provisional badge has text, and overdue items have an icon plus a label.
- Respect `prefers-reduced-motion`. Only one animation: a ball dropping on game win.

### 13.2 Player screens

1. **Home:** my leagues as cards (rank, points, behind count); a "Play next" list of due and overdue opponents, each showing the race preview.
2. **League:** tabs for Standings · Matches · Players · Tournaments. Standings is a sticky-header table. On phones, the rating and game W–L columns collapse into an expandable row.
3. **Match setup:** opponent → race preview with odds → **Lag / Flip coin** → winner chooses game or break → Start.
4. **Live scorer:** two large halves, one per player, tap to award a rack. Race pips across the top. A stat-flag sheet slides up after each rack (B&R, break-in, scratch); it can be skipped. Undo button. "Finish" unlocks only when someone hits their target.
5. **Quick result:** two steppers for the final score, validated against the race.
6. **Player profile:** tier badge and name, rating with a 90-day sparkline, provisional progress (e.g. 18/30 games), stats, recent matches, head-to-head against any league opponent.
7. **Bracket:** see §8.3.

### 13.3 Admin screens

- **Players:** search, create (with a seed slider showing the tier live), edit, merge, link account, invite.
- **League settings:** race scale, min and max with a live preview table (like §5.2), break format, thresholds, admins.
- **Maintenance:** overdue sweep list with a per-row Forfeit A / Forfeit B / Both / Waive / Leave choice, applied in one batch.
- **Tournament setup:** checklist of entrants, format, round bonuses, Start (with a lock warning).
- **Audit log:** filterable list of every change.

---

## 14. Epics (filed once §15 is answered)

| Epic                          | Scope                                                                                                                               | Exit criteria                                                                                      |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| **P-100 Foundations**         | App scaffold from `_template`, `apps.yaml` entry, `roles` claim + `setUserAppRole`, collections, rules + rules tests, static config | Admin and player roles gate the app correctly; rules tests pass in CI                              |
| **P-200 MVP league**          | Player and league admin, rating engine + recompute, race calc, match start + quick result, standings, profiles                      | A league of 8+ players records 20 matches; ratings, races, and standings match hand-checked values |
| **P-300 At the table**        | Live scorer, stat flags, lag/coin flip, game choice, offline queueing                                                               | A full match scored on a phone with Wi-Fi off mid-match, then synced correctly                     |
| **P-400 Rolling round-robin** | Cycles, due/overdue, forfeits, maintenance sweep, audit log                                                                         | Cycle auto-advances at threshold; sweep forfeits change standings but not ratings                  |
| **P-500 Tournaments**         | Setup, draw, byes, single/double elim, round bonuses, bracket UI, tournament forfeits                                               | 11-player double-elim runs to completion with byes and one withdrawal                              |
| **P-600 Admin MCP**           | `/mcp/palaestra` read tools, then write tools                                                                                       | A league can be created, populated, and queried entirely from Claude                               |

The MCP's read tools could move up to P-200 if Claude-driven setup is wanted sooner.

---

## 15. Open questions

1. **Weighted wins:** should break-and-runs (or 9-ball/10-ball breaks) count as more than one game in the rating fit? Default is no, matching Fargo. If yes, the weight becomes a static config value.
2. **Points vs. activity:** total points favour players who play more. Should standings also show (or sort by) points per match?
3. **Who takes a sweep forfeit:** admin choice per pairing (current design), or a rule such as "the player more behind forfeits"?
4. **Seed calibration:** is the default seed of 450 and the tier boundaries right for this player pool? Revisit after the first 100 matches.
5. **Decay half-life:** 365 days, or longer for a small, infrequent league?
6. **Leaving a league:** keep the player's pairings as waived, or remove them? (Ratings are unaffected either way.)
7. **Notifications:** remind players about overdue pairings and tournament calls, by email (existing infra) or push?
8. **`roles` claim:** confirm the platform-level `roles` map, versus Palaestra-only roles stored in Firestore.
9. **Pool Powerups:** should the existing `pool-powerups.jsx` handicap-card applet plug into Palaestra matches as an optional side game?
