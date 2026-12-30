# The Palaestra — Design Document v0.1

**Status:** P-100 Foundations shipped (P-101, P-102); P-200 The first league shipped 2026-12-07 (P-201 players and invites, P-202 leagues and pairings, P-203 the rating engine, P-204 races, P-205 matches, P-206 standings, home and profiles, P-207 the connector; P-208 checked by hand over the connector); P-300 At the table shipped 2026-12-16, refreshed 2026-12-10 (MA1–MA7) (P-301 who breaks first, P-302 the live scorer, P-303 the games editor, P-304 bad Wi-Fi, P-305 checked by hand; #1014–#1018). P-400 The rolling round-robin shipped 2026-12-18, refreshed 2026-12-16 (CY1–CY7, D7–D12) (P-401 cycles and due pairings, P-402 forfeits and the sweep, P-403 the audit log, P-404 testing the epic by hand; #1028–#1031). Gap sheet answered 2026-12-02 and open questions 2026-12-03 (§0). P-500 Tournaments shipped 2026-12-23, refreshed 2026-12-19 (TO5–TO11, D13–D20) (P-501 brackets, P-502 running a tournament, P-503 withdrawals and corrections, P-504 the bracket view and setup, P-505 checked by hand over the connector, not in the app; #1080–#1084). Epics P-100 to P-500 filed 2026-12-03 (#951–#955).
**Project:** Olympus (`olympus-dfa00`)
**Phase:** The Palaestra, its own app and phase, prefix **P-**, label `palaestra`, milestone #28 The Palaestra.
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
- **RA4** — Races computed from ratings. The base race shrinks for weaker pairs: 500 vs 500 plays 5:5, 300 vs 300 plays 3:3 (§5). _Numbers replaced by RA11._
- **RA5** — The base race is not a fixed number: it comes from the pair's average rating, scaled by league settings. _Replaced by RA11._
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

### Open questions answered (2026-12-03)

- **RA8** — Break-and-runs weigh **1.5 games** in the rating fit (`BR_WEIGHT` in static config), for the runner's win and the opponent's loss. Only live-scored matches record them; a quick result counts every game as 1. Other stats are never weighted. (Q1)
- **RA9** — Decay half-life **365 days**, in static config; changing it is a recompute. (Q5)
- **RA10** — Default seed **400** (Tier 4 Pike); the tier boundaries stay as in §4.3. (Q4)
- **LG9** — Standings rank by **match wins, then points, then game win %**. Points stay as LG6 (2 a win, 1 a hill loss). This replaces LG6's sort. (Q2)
- **LG10** — The sweep's choice per pairing is **suggested by a rule and changed by the admin**: the player more behind forfeits; equally behind, waive. (Q3)
- **LG11** — A player leaving a league: their **unplayed pairings are waived, played results kept**. They leave the standings table and can be added back. (Q6)
- **PL6** — A **platform `roles` claim** map (`{ palaestra: 'admin' }`), set by a new `setUserAppRole` callable in The Pantheon. (Q8)
- **PL7** — **Palaestra admins invite**: `palaestraInvitePlayer` takes an email on a player record, makes the login as `inviteUser` does (Firebase's password-setup email) with the `palaestra` app only, and links the record; an existing Olympus user is given the app and linked. League admins may invite players in their leagues.
- **PL8** — **No notifications**; overdue pairings and tournament matches show in the app. Email or push reminders were decided against 2026-12-26 (#966, closed). (Q7)
- **PL9** — **Pool Powerups stays separate**; a side game in the live scorer was decided against 2026-12-26 (#967, closed). (Q9)
- **PL10** — **The connector grows with each epic**: P-200 ships it with players, leagues, matches and standings; P-300 to P-500 add their tools. The P-600 epic is dropped.
- **PL11** — **App admins only** may connect the connector; league admins use the app.

### Races like a Fargo race grid (answered 2026-12-07)

The average-based base race gave races players don't know (650 vs 300 played 11:2). A local league's Fargo race grid (4/4 up to a 49-point gap, rising to 6/2 past 180; 3/3 to 4/2 when both are at or below 449) is what players are used to, and no one races to fewer than 2 or more than 6.

- **RA11** — **The fairness search stays, within the grid's range.** Two even players race to the league's **race** (`raceBase`, 4), or its **shorter race** (`raceShort`, 3) when both are at or below a rating (`raceShortAtOrBelow`, 449, compared as shown, to the whole point). The search then picks the race closest to 50% for the weaker player, as before, with **every target from `raceMin` (2) to `raceMax` (6)**. All five are league settings, replacing `raceScale`. The race is a grid's in range and feel, without its swings at band edges (the grid's 520 vs 480 at 4/4 gives the weaker 35%; its 440 vs 380 at 3/2 favours the weaker).
- **RA12** — **The shorter race is for every game**, not 8-ball only as the grid has it, so the race is known before the lag (§6.1).

### Players void their live match (answered 2026-12-07)

An admin is not always at the table, and a match started by mistake (the wrong opponent or game) or left unfinished would hold its pairing until one came.

- **LG12** — **Whoever may start a match may void it while it is live**: a user linked to one of its two players, a league admin or an app admin (D6). A recorded (final) match is still voided, and its score edited, by the admins only (LG4), so a result can't be undone by the player who lost it.

### At the table (answered 2026-12-10)

P-300's refresh, before its stories were filed. The lag and the flip settle only who breaks, so nothing about them is kept.

- **MA1** — **The coin flip is a coin on the phone, and nothing is recorded about it or the lag.** The setup screen has a coin to flip for the table to see; a lag needs nothing. There is no `palaestraFlipCoin`, and no lag or flip winner on the match.
- **MA2** — **The setup records who breaks first** (`firstBreak`, one of the two players), picked on the setup screen before Start. The other player chooses the game, which goes without saying and isn't recorded. The game (8, 9 or 10-ball) is still recorded, as today. Start still makes the match `live` at once: there is no `setup` state (§6.3).
- **MA3** — **Who broke each rack is worked out** from `firstBreak` and the league's `breakFormat` (locked on the match at Start, as the race is) and shown on the scorer; the stat sheet can change it for a rack where the table did something else.
- **MA4** — **A match is scored game by game or by its final score, never both.** Once one game is scored, the score comes only from the games and the quick result's steppers are hidden.
- **MA5** — **A games editor:** change any rack's winner and flags, add or remove racks, held to the race. The two players (and the admins) use it while the match is live; once it is final, the admins only (LG4 kept). An admin's edit of a final match scored game by game goes through the editor, its score following the games; the steppers edit only a match entered by its final score. An edit names the version of the games it was made from and is refused if they changed meanwhile.
- **MA6** — **Two phones scoring one match:** each game is keyed by its rack number and the first write for a rack wins; the other phone shows it, dropping its own tap with a short notice. The same tap sent again (a retry) is taken as already done.
- **MA7** — **Offline, only scoring works:** starting a match needs a connection, since the race is locked on the server. Game taps, their undo and Finish wait on the phone and are sent in order when it is back. The games editor needs a connection.

### The rolling round-robin (answered 2026-12-16)

P-400's refresh, before its stories were filed. §7 said how cycles work for a league whose players never change; a player joining late, a pairing many cycles behind, and a forfeit in the middle of a match needed rules of their own.

- **CY1** — **A player added after cycle 1, new or coming back, owes only the current cycle.** Their pairings are brought up to `currentCycle − 1` by waivers (settled, no result), so they start due, not overdue. While a player is out of the league, their pairings are left out of the advance threshold and of everyone's behind count.
- **CY2** — **A sweep row settles every past cycle the pairing owes,** leaving it due in the current cycle only. A forfeit writes one forfeit per cycle owed (a pairing three cycles behind gives three), as the opponent missed that many matches; a waiver raises `played` and `waived` by as many.
- **CY3** — **A forfeit counts as a match won and lost, with no games.** The winner gets a match win and 2 points, the forfeiter a match loss and 0; game W–L and game win % are untouched. A double forfeit is a loss for both. Forfeits also show in their own column (`forfeitsFor`, `forfeitsAgainst`). Never ratings (LG7).
- **CY4** — **Players concede; admins record either side.** A user linked to a player may forfeit only that player, a pairing or their live match; a league admin or an app admin may forfeit either player or both. No player claims a forfeit win.
- **CY5** — **A live match conceded becomes the forfeit.** Its racks stay on it, shown for the record, but count for neither ratings nor game W–L.
- **CY6** — **At the cycle limit the league stays open.** No pairing plays past `cycleLimit` (one ahead stops there too). Once every pairing is settled, the league says "All cycles played"; the admin sweeps what's left and archives it by hand.
- **CY7** — **The audit log is an app screen and a league tab.** App admins get an Audit screen with every entry; a league's admins get an Audit tab with its entries (as the rules already allow, D1). Both filter by action, who and date (the app screen by league too), newest first; a match's per-rack entries fold under it. Read only.

### Decided in design for P-400 (2026-12-16, not asked)

- **D7** — **Owed, due and overdue.** A pairing's `owed` is `currentCycle − played`: 1 is **due**, 2 or more **overdue** (it owes a past cycle), 0 may be played **one ahead**, below 0 can't be played; nothing is playable past `cycleLimit` (CY6). A player's `behind` is their overdue pairings. The sweep lists pairings owing at least `overdueThreshold` past cycles (`owed − 1 ≥ overdueThreshold`). Only pairings between current players count (CY1). The rules are one pure shared file, `cycles.js`, the same bytes on the page and the server (D2).
- **D8** — **Advancing.** After every write that settles or unsettles a pairing (a result, a forfeit, a waiver, a sweep, a void, a change of players or settings), the league advances while at least `advanceThreshold` of its current pairings have `played ≥ currentCycle`, never past `cycleLimit`; one write may advance it more than once, since pairings can be played ahead. By hand, `palaestraAdvanceCycle` moves it one step. A cycle never goes back, even when a void unsettles a pairing. Each advance is audited (`league.cycle`), as the write that caused it.
- **D9** — **Leagues already running** need no migration: the only active league has two players, and the advance check runs on the next write to each league. An archived league never advances.
- **D10** — **A forfeit is a match** with `status: 'forfeit'`, `forfeit{ byIds[], kind(explicit|sweep), cycle }` and no score (a conceded live match keeps its `games`, CY5). The admins void it like a final match, which gives the pairing its count back. A waiver is no match: the pairing's `played` and `waived` go up, audited (`pairing.waive`).
- **D11** — **`behind` is stored on the standings rows,** written whenever the standings are rebuilt and on each advance, so home and the table read it. The pairing's stored `overdue` is dropped: the page works it out from `played` and the league's cycle.
- **D12** — **The audit log is read by the page,** 50 entries at a time, with an index for each filter. An entry shows who (a user's linked player or name, `mcp:` as "Claude, by the connector"), what, the target, when, and the fields that changed between `before` and `after`.

### Tournaments (answered 2026-12-19)

P-500's refresh, before its stories were filed. §8 said how a tournament is set up and played; double elimination's round bonuses, the game, a player leaving, a result corrected after the bracket moved on, and how a tournament match touches the league needed rules of their own.

- **TO5** — **Round bonuses by what a match decides.** Single elimination: the semifinals get the semifinals bonus (+1 by default) and the final the finals bonus (+2). Double elimination: the grand final and its reset get the finals bonus; the winners' final and the losers' final, the two matches that decide who reaches it, get the semifinals bonus; every other match the early bonus (+0). The three numbers are set per tournament.
- **TO6** — **The tournament sets the game.** One game (8, 9 or 10-ball) is chosen at setup and played in every match, shown on the bracket; the match setup doesn't offer it.
- **TO7** — **Forfeit one match, or withdraw.** **Forfeit this match** gives the opponent the win; in double elimination a forfeiter on the winners' side drops to the losers' side and plays on. **Withdraw** forfeits every match the player has left, now and as each comes up (walkovers). A player does either only for themselves; league and app admins for anyone (as CY4).
- **TO8** — **Corrections stop where the bracket has moved on.** A score edit that keeps the same winner is always allowed. A change of winner, or a void, is allowed only while the matches its winner and loser were sent to haven't started; the bracket then puts the right players there. Otherwise it is refused, naming the match to void first.
- **TO9** — **Tournament matches stay out of the league's round-robin.** They count in ratings (TO4) and players' stats, never in a pairing's `played`, the cycle or the standings.
- **TO10** — **Played over weeks, with no due dates; a match waiting long is flagged.** A tournament runs in bracket order at the players' pace (D15). A tournament setting, `waitDays` (default 7, set at setup), labels a ready match unplayed for longer than that `Waiting 9 days`, with an icon (never color alone), on the bracket, both players' home and the tournament's admin view. Nothing settles by itself: the admin forfeits one player or both (TO7), or leaves it. A node's `readyAt` is when its second player arrived. (Answered 2026-12-19, after #1085.)
- **TO11** — **One live match per player across league and tournaments.** A tournament match can't start while either player has a live match, league or tournament, and a league match can't start while either player has a live tournament match; the refusal names the match in the way. League matches with different opponents are as before. Several tournaments may still run at once (D19). (Answered 2026-12-19, after #1085.)

### Decided in design for P-500 (2026-12-19, not asked)

- **D13** — **The bracket is a pure shared plan.** `bracket.js`, the same bytes in `public/apps/palaestra/js/` and `functions/palaestra/` (D2), builds single and double elimination for 2 to 64 entrants from a seed: the shuffle, `2^k − n` byes in round one, the losers' side placed crosswise so round-one opponents don't meet again early, walkovers for byes and withdrawals, each node's round bonus (TO5), the grand final and its reset, and places (D18). The same seed and entrants always give the same bracket.
- **D14** — **Who runs a tournament:** app admins and the league's admins (PL2). Who plays a tournament match: as D6, a user linked to one of its two players, a league admin or an app admin.
- **D15** — **Playing.** Any bracket match whose two players are known and that isn't decided may be started, in any order, from the bracket or from home. It uses the normal setup, scorer, games editor and offline queue; its race is locked at its start from current ratings plus its round's bonus (§8.2). The reset's race uses the grand final's bonus.
- **D16** — **Advancing.** A tournament match's result sends its winner (and in double elimination its loser) on in the same transaction; a node whose other slot is a bye or a withdrawn player is settled at once as a walkover. The last result makes the tournament `done`. Each step is audited (`tournament.advance`).
- **D17** — **Forfeits in a tournament** are matches with `status: 'forfeit'` (D10), never in ratings (LG7). A live match conceded keeps its racks, uncounted (CY5).
- **D18** — **Places.** A done tournament lists 1st and 2nd, then the rest shared by the round they went out in (3rd–4th, 5th–8th in single elimination; by losers' round in double). No third-place match.
- **D19** — **Lifecycle.** `setup → live → done`, plus `cancelled`: a tournament in setup can be deleted; a live one cancelled by its admins, its played matches kept and counted in ratings. A league may run several at once, and a player may be in more than one.
- **D20** — **Where it shows.** The league's Tournaments tab lists its tournaments; a tournament's page is its bracket (§8.3). Home shows a **My next match** pill for a player with a tournament match ready, and Play next lists it first. The audit log gains `tournament.create`, `tournament.entrants`, `tournament.start`, `tournament.advance`, `tournament.forfeit`, `tournament.withdraw` and `tournament.cancel`.

### Decided in design (2026-12-03, not asked)

- **D1** — **Reads.** Any `palaestra` user reads players (names, ratings, stats; no emails are stored). A league, its standings and pairings, its matches and its tournaments are read by its members (`memberUids[]` on the league, the linked players' users), its admins and app admins. The audit log is read by app admins, and by a league's admins for its entries. Every client write is denied.
- **D2** — **Shared plans.** `config.js` and `race.js` are the same bytes in `public/apps/palaestra/js/` and `functions/palaestra/`, and a test fails if they differ, as for the Loom's shared files.
- **D3** — **Corrections come with matches.** Editing and voiding a match, and the audit log's writes, are in P-200; the audit log's screen is in P-400.
- **D4** — **Before cycles,** any pairing in a league may be played; P-400 adds cycles and due pairings.
- **D5** — **Every epic ends with a story testing it by hand,** as the Muse's do. P-100's checks are folded into P-208.
- **D6** — **Who records a match:** a user linked to one of its two players, a league admin of its league, or an app admin.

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
- Notifications. Decided against (PL8, #966).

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

- **Input:** every non-voided, non-forfeit game from every league and tournament. A match scored 5–3 is 5 games won and 3 lost; no per-game detail is required. Where a match's games are recorded (the live scorer), a break-and-run weighs `BR_WEIGHT` = 1.5 games for the runner's win and the opponent's loss (RA8).
- **Whole-history fit:** solve for the ratings that make all observed games most likely (weighted maximum likelihood, MM/Newton iterations). With hundreds of players this takes milliseconds.
- **Recency decay:** a game's weight is `0.5^(ageDays / halfLifeDays)`. Default half-life is 365 days (Fargo uses about 3 years; a local league moves faster). Stored in static config.
- **Prior / anchor:** each player has a weak Gaussian prior centred on their seed (σ = 150). This keeps ratings finite for 0-win players and pins the scale, since Bradley–Terry is otherwise shift-invariant.
- **Trigger:** a Cloud Function recomputes all ratings after every match is finalized, edited, or voided, and on admin request. Results are written to player docs, plus a history entry per match.
- **Built (P-203):** `functions/palaestra/rating.js` (pure) fits by Newton steps one player at a time; `palaestraOnMatchWrite` (trigger) and `palaestraRecompute` (callable) run it. A recorded game's break-and-run flag is `'breakAndRun'` (P-302 writes it). The history entry is `{ ratingBefore, ratingAfter, at }`, the shown rating before and after, at the match's `finalAt`; a voided or deleted match loses its entries. Overlapping recomputes take turns through a lease in `palaestra_meta/ratings`, so the last fit includes the last write.

### 4.2 Seeding and provisional ratings

- Every player has a `seedRating`. The default comes from config (`DEFAULT_SEED = 400`, Tier 4 "Pike"; RA10). Admins can set it higher or lower at creation, or any time before the player is established.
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

The boundaries are on the Fargo scale. Since we don't import real Fargo ratings, they are only roughly comparable until seeds are calibrated (RA10 kept them; revisit once there is play to judge by).

---

## 5. Race calculation

**Requirement:** races feel like a Fargo race grid (RA11). Two even players play 4:4, or 3:3 when both are at or below 449; the rating gap then sets each player's target, from 2 to 6.

### 5.1 Algorithm (server-side, deterministic)

1. **Base race:** `raceShort` (3) when both players are at or below `raceShortAtOrBelow` (449), otherwise `raceBase` (4), kept within `raceMin` (2) and `raceMax` (6); all league settings (RA11). Tournament rounds add a per-round bonus (§8) to the base and to `raceMax`.
2. Single-game odds: `p` = the stronger player's chance from §4.1.
3. Match odds for race `h:l`, where the stronger player needs `h` and the weaker needs `l`:
   `P_strong = Σ_{k=0}^{l-1} C(h-1+k, k) · p^h · (1-p)^k`
4. Search candidates with `base ≤ h ≤ raceMax`, `raceMin ≤ l ≤ base`, and `|h + l − 2·base| ≤ 3`.
5. Pick the race that gives the weaker player odds **closest to 50% without going over 50%**. Break ties by total length closest to `2·base`.
6. If the closest option still leaves the weaker player under 35% (a huge gap at the length cap), show a warning on the match setup screen.

**Built (P-204):** `race.js`, the same bytes in `public/apps/palaestra/js/` and `functions/palaestra/` (D2), works it out: `race(ratingA, ratingB, { settings, roundBonus })` gives the targets, `base` (before the bonus), `short`, `roundBonus` (a whole number 0–5), the ratings, `p`, `oddsWeaker` and `warning`; `forMatch` puts it in the match's shape (§10). The round bonus raises the base and the longest race alike, so a final may run past `raceMax` (6:2 becomes 8:2 with 2). A tie in odds goes to the total closest to twice the length, then the shorter race. `palaestraPreviewRace` previews it from two players' `displayRating`, under a league's settings (for one the caller may read) or the defaults; the league settings screen shows §5.2's pairs live under the settings being typed.

### 5.2 Worked examples (default settings)

| Ratings    | Base | Race (strong:weak) | Weaker player's match odds |
| ---------- | ---- | ------------------ | -------------------------- |
| 500 vs 500 | 4    | 4:4                | 50.0%                      |
| 520 vs 480 | 4    | 5:4                | 47.9%                      |
| 560 vs 480 | 4    | 6:4                | 42.8%                      |
| 600 vs 500 | 4    | 5:3                | 42.9%                      |
| 650 vs 500 | 4    | 5:2                | 49.2%                      |
| 650 vs 300 | 4    | 6:2                | 10.5% ⚠ length cap         |
| 440 vs 410 | 3    | 3:3                | 40.4%                      |
| 440 vs 380 | 3    | 4:3                | 45.0%                      |
| 440 vs 300 | 3    | 4:2                | 41.9%                      |
| 300 vs 300 | 3    | 3:3                | 50.0%                      |

_Odds assume each game is independent; the break advantage is ignored, as in Fargo's race tool._

### 5.3 Locking

The race is computed and **locked when the match is started** (`startMatch` callable). The ratings used, `p`, and the odds are stored on the match so the race stays auditable after later rating changes.

---

## 6. Match flow

### 6.1 Lag or coin flip (NAPA style)

1. Players lag at the table, or flip the setup screen's coin (on the phone; nothing about the lag or the flip is recorded, MA1).
2. The winner picks one of:
   - **Choose the game** (8, 9, or 10-ball): the opponent breaks first.
   - **Break first**: the opponent chooses the game.
3. The setup records the game and who breaks first (`firstBreak`, MA2), not who chose.
4. Who breaks after that follows the league's `breakFormat` setting: `alternate` (default) or `winner`, locked on the match at Start; the scorer works out each rack's breaker from it (MA3).

The game type is per match. Ratings are shared across game types.

### 6.2 Recording

- **Required:** the final score in games (e.g. 5–3). The server validates it against the locked race: the winner hit their target and the loser is below theirs.
- **Optional live scorer:** game-by-game entry with stat flags. If used, the final score comes from it.
- **Stats tracked** (live scorer only): break-and-run, 8/9/10 on the break, scratch on the money ball, and who broke each rack.
- **No opponent confirmation.** Either player in the match can record it, or void it while it is live (LG12). Admins can edit or void any match. Every change goes to the audit log and triggers a rating recompute.

**Built (P-302):** `public/apps/palaestra/js/live.js` and two callables, `palaestraRecordGame` and `palaestraUndoGame` (`functions/palaestra/matches.js`). A tap is held on the phone for five seconds with an undo toast and the rack's stats sheet, then sent whole, so the toast's undo never needs the server and a rack is written once with its flags and who broke. Left alone it is sent when the toast runs out; once the sheet is touched it waits for Done; the next tap, Finish or leaving sends it at once. Each rack is keyed by its number (MA5: the first write of a rack wins) and a request ID, so a retry scores once and a rack the other phone scored first is refused (`already-exists`) and dropped with a notice. The scorer listens to the match, so both phones see each rack. **Undo last rack** takes the last one back later. Every write of `games` raises `gamesVersion`, which P-303's editor will check. `palaestraRecordResult` takes a scored match's score from its racks. The recompute counts break-and-runs and money balls on the break for the rack's winner and scratches on the money ball for its loser (`stats`). The steppers stay as **Quick result** until a rack is scored. A final match's racks are edited by the games editor (P-303).

**Built (P-303):** `palaestraEditGames` (`functions/palaestra/matches.js`), the editor screen (`public/apps/palaestra/js/games.js`) and the connector's `edit_games`. The racks are replaced whole, each checked as scoring one is (so a rack's flags and breaker can't be wrong the editor's way either), and held to the race: no rack after someone reaches their target, and a final match must still end with exactly one player at theirs, its score, winner and ratings following. Players use it while the match is live and the admins once final (MA5, LG4). The edit names the `gamesVersion` it was opened at and is `aborted` if it moved, and the page says so and opens the racks again; a rack left as it was keeps its own record (who scored it and when). `palaestraEditMatch` and `edit_match` refuse a match with racks and point to the editor. The editor needs a connection (MA7): nothing is queued.

**Built (P-304):** `public/apps/palaestra/js/outbox.js`, and a `requestId` on `palaestraRecordResult` (kept as `recordRequestId`), so every call the scorer makes is idempotent: a rack and the finish by their request ID, an undo by its rack number and that rack's request ID (#1079). The scorer's racks, undos and finish are queued on the phone in `localStorage`, survive a reload, and are sent one at a time in order while there is a connection; a network failure is retried with backoff and never dropped, and any other refusal drops that call and the later ones for the same match with a notice in the server's words (kept for the match if no screen heard it). Queued racks show as scored, dimmed and dashed, with what waits said in words. A small sign at the top right says `Syncing (n)` or `Offline`. The page asks for Firestore's offline persistence (tabs in sync) before any read, and keeps the token's claims so a reload offline still opens the app. Start, the games editor, Void, Quick result and Edit score need a connection and say so (MA7). There is no service worker, so a reload with no connection at all shows the browser's offline page; the queue is kept and goes on the next load.

### 6.3 Match states

`live → final`, plus `void` (a live match by its players or an admin, a final one by an admin; LG12) and `forfeit` (explicit or admin sweep). There is no `setup` state: the lag, the coin and who breaks are settled on the setup screen before Start (MA2).

**Built (P-205):** `functions/palaestra/matches.js` with four callables (§11). `palaestraStartMatch` starts a match `live` straight away (no `setup` until the lag comes in P-300), for two players in an active league with a pairing, its race locked by `race.js` from their `displayRating` under the league's settings; the pairing holds it as `liveMatchId`, so it has at most one live match. `palaestraRecordResult` makes it `final` with a score that fits the race (the winner at their target, the loser under theirs, nobody past theirs), and the pairing counts it (`played`, `lastMatchId`, `lastPlayedAt`). `palaestraEditMatch` changes a final score, checked again; `palaestraVoidMatch` voids a live or final match, with an optional reason (at most 200 characters): a final one gives the pairing its count back and points `lastMatchId` at its latest other final match. Start, record and voiding a live match are for a user linked to one of the two players, a league admin or an app admin (D6, LG12); editing a score and voiding a final match for the admins only (LG4). Each is audited (`match.start`, `match.result`, `match.edit`, `match.void`); the ratings follow through `palaestraOnMatchWrite` (P-203). A match doesn't keep its pairing's id, which a merge would leave stale: the pairing is found from the two players. On the page, the Matches tab lists the league's matches newest first; **New match** is the setup (opponent, the race and its odds worked out on the page by `race.js`, with the warning, the game, Start); a match shows its race as `Bob Marsh 6 : 2 Ann Lee` (names, the tiers beside them) with pips; the quick result's two steppers are held to the race, and Finish asks first (§13.1).

---

## 7. Leagues: the rolling round-robin

### 7.1 Pairings and cycles

- Every pair of players in a league is a **pairing** with a `played` count.
- The league has a `currentCycle` (starting at 1). A pairing is **due** when `played < currentCycle`.
- Players can always play any due pairing, plus **one cycle ahead** (`played < currentCycle + 1`). Nobody waits on a slow player.
- The league advances `currentCycle` automatically when `advanceThreshold` (default 75%) of pairings have `played ≥ currentCycle`. Admins can also advance it by hand.
- Optional `cycleLimit`. Leave it empty for an open-ended league. At the limit nothing plays past it, and the admin archives the league by hand (CY6).
- Several advances can come from one write, and a cycle never goes back (D8). A player added late owes only the current cycle (CY1).

**Built (P-403):** `audit.js` reads `palaestra_audit` newest first, 50 at a time with More, for the app admin's **Audit** screen (`#audit`, from home's admin dock) and a league's **Audit** tab (CY7): filters for league (the screen only), action, who (an account's own entries and the connector's for it) and a date range, each a where clause with an index ending in `at` descending, so each combination is served (`firestore.indexes.json`); the rules are as they were (D1). An entry says who (a linked player, You, `mcp:` as "Claude, by the connector"), the action in words, its target linked to its league or match, when, and the fields changed from `before` to `after` (D12); a match's rack entries fold under one line. The connector's `list_audit` takes the same filters and pages by a cursor. Read only throughout: the log's writes stay in the callables' transactions.

**Built (P-402):** `functions/palaestra/forfeits.js` (server only): `palaestraForfeit` writes a match `status: 'forfeit'` with `forfeit { byIds, kind, cycle }` and no score (D10), turning a live match into it with its racks kept and uncounted (CY5); a player forfeits only themselves, admins either or both (CY4). The forfeit counts the pairing without setting `lastMatchId`, and its audit is `match.forfeit`. `palaestraOverdueReport` lists pairings owing `overdueThreshold` or more **past** cycles with LG10's suggestion (the player more behind forfeits, equal waives); `palaestraApplySweep` settles every past cycle a row owes, as that many forfeits (`kind: 'sweep'`) or waivers (`pairing.waive`), each row its own transaction, a moved row refused and the rest applied, then a `league.sweep` audit and the advance check. The standings count a forfeit as a match win with 2 points (`forfeitsFor`) and a match loss (`forfeitsAgainst`), no games; the rating fit ignores forfeits, racks and all (LG7). Voiding a forfeit (admins, `palaestraVoidMatch`) gives the pairing its count back. The page has Forfeit on the setup and the live match, a forfeit's own page and card, and the Maintenance tab; the connector `record_forfeit`, `overdue_report` and `apply_sweep`.

**Built (P-401):** `cycles.js`, the same bytes in `public/apps/palaestra/js/` and `functions/palaestra/` (D2), works out each pairing's state from `currentCycle − played` (overdue, due, one ahead, done), `behind` and the league's progress; `advance.js` moves the league on inside the transaction of every write that settles a pairing (a result in `palaestraRecordResult`, waivers in `palaestraSetLeaguePlayers`, a lower threshold or a reopened league in `palaestraUpdateLeague`), each step a `league.cycle` audit entry. The pairing's stored `overdue` flag is gone: it is worked out. `palaestraStartMatch` refuses a pairing that can't be played; `palaestraAdvanceCycle` moves a league on one cycle by hand; a cycle limit below the current cycle is refused. A late joiner's new pairings start at `currentCycle − 1` played and waived, and a returning player's are topped up the same way (CY1). The standings carry `behind`. On the page: the cycle and its progress on the league, Advance on Settings, overdue first in Play next and the setup, which offers only playable opponents, and Behind on the standings. The connector adds `advance_cycle`, the cycle on `get_league` and the pairing on `preview_race`.

### 7.2 Falling behind

- **Behind count** per player = their pairings with `played < currentCycle − 1` (owing a past cycle; D7), among current players only. These show as **overdue** on the player's home screen, sorted first, with an icon and a label. The more someone is behind, the more of their list is flagged.
- **Admin maintenance sweep** (not automatic): lists pairings owing at least `overdueThreshold` past cycles (default 2; D7). Each row is preselected by a rule (LG10): the player more behind forfeits; if they are equally behind, waive. The admin can change any row to:
  - **Forfeit**: one player or both. One forfeit for each past cycle owed (CY2).
  - **Waive / reset**: settles each past cycle owed, with no result and no points.
  - **Leave**: do nothing.

### 7.3 Forfeits

- Explicit (a player concedes, or an admin records either side or both; CY4) or the result of an admin sweep. A live match conceded becomes the forfeit, its racks kept but not counted (CY5).
- **They affect standings, never ratings.** The forfeit winner gets a match win and 2 points; the forfeiter a match loss and 0; no games either way. A double forfeit is a loss for both (CY3).

### 7.4 Standings

| Result                                         | Points |
| ---------------------------------------------- | ------ |
| Match win                                      | 2      |
| Hill loss (loser one game short of their race) | 1      |
| Other loss                                     | 0      |
| Forfeit win / loss (a match won / lost, CY3)   | 2 / 0  |

Ranked by match wins, then points, then game win % (LG9). Columns: rank, player (tier icon), match wins, points, W–L, game W–L, behind count, rating. Players can see everyone's rating.

Ranking by match wins rewards playing, which fits the rolling format: catching up earns wins. A player who has left the league (LG11) is left off the table.

**Built (P-206):** `functions/palaestra/standings.js` rebuilds a league's table whole from its final matches, so a result, an edit and a void each come out right: the recompute (P-203) rebuilds every league's after each fit, with the new ratings, and `palaestraSetLeaguePlayers` rebuilds its league's after a change of players. Only the league's own final matches count: not a tournament's, nor a live, void or forfeit one (forfeits, `forfeitsFor`, `forfeitsAgainst` and `behind` come with P-400 and are kept as they are). Players level on wins, points and game win % share a rank (1, 2, 2, 4), listed by name; the rank is stored on the row, so home reads one row for a player's place. A departed player's results stay in their opponents' rows. The recompute also writes each player's `stats.matches` and `stats.matchesWon` (from every final match, tournaments' too); the other stats come with the live scorer (P-302, built). On the page: the Standings tab (sticky header; on a phone games and rating fold under each player's More); home's cards with rank and points, and **Play next**, the five opponents played least in each active league with the race and chance and a Play button that opens the setup with them chosen; and a player's profile under Players (tier badge, rating, provisional progress, a 90-day sparkline from `history`, games and stats, recent matches and head-to-head with each league opponent).

---

## 8. Tournaments

### 8.1 Setup (admin)

1. Create a tournament for a league. Every league player is pre-checked.
2. Uncheck anyone to exclude them.
3. Choose the format: **single** or **double elimination**, and the game (8, 9 or 10-ball) every match plays (TO6).
4. Set race bonuses per round (default: +0 early rounds, +1 semifinals, +2 finals). The bonus is added to the base race before the handicap is calculated. In double elimination the winners' and losers' finals take the semifinals bonus and the grand final and its reset the finals bonus (TO5).
5. **Start**: the server shuffles entrants (server-side RNG, seed stored) and assigns round-one matches. **Byes** go to random players, `2^k − n` of them. The field is **locked**.

App admins and the league's admins run tournaments (D14). A tournament in setup can be deleted; a live one cancelled, its played matches kept (D19).

### 8.2 Play

- Each tournament match uses the normal match flow (§6). The race is locked at start from current ratings plus the round bonus. Any match whose two players are known may be played, in any order (D15), over weeks with no due dates; one waiting longer than `waitDays` is flagged for the admin (TO10). A player has one live match at a time across league and tournaments (TO11).
- Tournament games **count toward ratings**, never toward the league's pairings, cycle or standings (TO9).
- A result sends the winner (and in double elimination the loser) on at once; byes and withdrawn players' matches are walkovers (D16).
- **Forfeit** is the only way to remove a player. **Forfeit this match**: the opponent advances, and in double elimination the forfeiter drops to the losers' side. **Withdraw**: the player forfeits every match left (walkovers). Players for themselves, admins for anyone (TO7).
- **Corrections:** a score edit that keeps the winner is always allowed; a new winner or a void only while the matches it fed haven't started (TO8).
- Double-elim grand final: the winners'-side player has to lose twice; a bracket reset is played if needed.
- When it is done, the tournament lists its places (D18).

### 8.3 Bracket view

Horizontally scrolling rounds with snap points, and a "My next match" pill at the top. In double elimination, winners and losers brackets are separate tabs. Each match shows its race and state, and a ready one has Play; one waiting longer than `waitDays` reads `Waiting 9 days`, with an icon (TO10). Home shows the same pill, and Play next lists a ready tournament match first (D20).

---

## 9. Roles and access

Olympus today uses the `admin` (boolean) and `apps[]` claims. Palaestra needs app-level roles:

- **Platform extension (PL6):** a `roles` claim map, e.g. `{ palaestra: "admin" }`, set by a new `setUserAppRole` callable in The Pantheon. Reusable by future apps with roles.
- **App admin** (`roles.palaestra == "admin"`): create leagues, manage all players, run tournaments, edit or void any match, use the MCP.
- **League admin** (uid in `league.admins[]`): the same powers, but only within that league. Stored in Firestore, not in claims.
- **Player** (`apps[]` contains `palaestra`): view leagues they belong to, start, record and (while live) void their own matches, use the live scorer.
- **Players without logins:** admins create player records with `uid: null`. An admin invites a person by email (`palaestraInvitePlayer`, PL7): the login is made with the `palaestra` app and linked to the record, or an existing user is linked.

All writes go through callable Cloud Functions, which is the server-authority rule. Firestore rules allow reads only and deny client writes on `palaestra_*`.

---

## 10. Data model (Firestore, denormalized)

```
palaestra_players/{playerId}
  name, nickname?, uid|null, seedRating, fitRating, displayRating,
  tier, provisional, games, gamesWon,
  stats{ matches, matchesWon, breakAndRuns, breakIns, moneyScratches },
  leagueIds[], createdAt, updatedAt
  /history/{matchId}  ratingBefore, ratingAfter, at   (shown rating; at = the match's finalAt)

palaestra_leagues/{leagueId}
  name, status(active|archived), admins[], playerIds[], memberUids[],
  settings{ raceBase, raceShort, raceShortAtOrBelow, raceMin, raceMax, breakFormat,
            advanceThreshold, overdueThreshold, cycleLimit|null },
  currentCycle, createdAt
  /standings/{playerId}  rank, points, mw, ml, gw, gl, hillLosses, forfeitsFor,
                         forfeitsAgainst, behind, name, tier, displayRating,
                         provisional, games, updatedAt
  /pairings/{aId_bId}    a, b, played, waived, lastMatchId, liveMatchId, lastPlayedAt   (overdue worked out, D11)

palaestra_matches/{matchId}
  leagueId, tournamentId|null, round|null, playerIds[2],
  status(setup|live|final|void|forfeit), gameType(8|9|10),
  lag{ method(lag|coin), winnerId, choice(game|break), coinSeed? },
  race{ [pid]: target, base, roundBonus, ratings{}, p, oddsWeaker },
  score{ [pid]: games }, winnerId,
  games[]?{ winnerId, breakerId, flags[] },
  forfeit?{ byIds[], kind(explicit|sweep), cycle },   (CY3–CY5, D10)
  startedBy, startedAt, recordedBy, finalAt, editedBy?, editedAt?,
  voidedBy?, voidedAt?, voidReason?

palaestra_tournaments/{tid}
  leagueId, name, format(single|double), gameType(8|9|10), status(setup|live|done|cancelled),
  entrantIds[], excludedIds[], withdrawnIds[], roundBonus{ early, semifinals, finals }, waitDays, drawSeed,
  bracket{ nodes[]: id, round, side(winners|losers|final), bonus, slotA, slotB, matchId,
           readyAt?, winnerId, walkover, nextWin, nextLose },
  places[]?{ playerId, place }, createdBy, createdAt, startedAt?, doneAt?

palaestra_audit/{id}  actor, action, leagueId|null, target, before, after, at

palaestra_meta/ratings  requested, done, pending[]{ matchId, playerIds }, lease?{ holder, until }
```

A pairing's `played` counts the cycles it is settled for, by a match or by a waiver (`waived` of them, P-202): a player leaving a league waives their unplayed pairings (LG11), which stay for good, so one added back carries on. A pairing's id is its two players' ids joined by `_`, the smaller first (`pairingId` in `functions/palaestra/players.js`, P-201). A player's `uid` is the Olympus account linked to the record, and a league's `memberUids` hold its linked players' uids (kept by the link and merge callables).

The audit entry names its league (`leagueId`, null outside a league) so the rules can show a league's admins their league's entries (D1; P-102).

Static config (`public/apps/palaestra/js/config.js` and `functions/palaestra/config.js`, the same bytes; D2; P-102): `TIERS` and `tierFor(rating)`, `DEFAULT_SEED` (400), `PROVISIONAL_GAMES` (30), `HALF_LIFE_DAYS` (365), `PRIOR_SIGMA` (150), `BR_WEIGHT` (1.5), `DEFAULT_LEAGUE_SETTINGS` and `DEFAULT_ROUND_BONUSES` (`{ early: 0, semifinals: 1, finals: 2 }`). `LEAGUE_LIMITS` (P-202) holds the settings' ranges, at most 64 players and 20 admins in a league, and the break formats. There is no `pointsScheme` (decided in P-202): LG6 and LG9 fix the points.

---

## 11. Cloud Functions (callable unless noted)

| Function                                                                             | Who                                       | Purpose                                                                           |
| ------------------------------------------------------------------------------------ | ----------------------------------------- | --------------------------------------------------------------------------------- |
| `palaestraCreatePlayer` / `UpdatePlayer` / `MergePlayers` / `LinkPlayerAccount`      | admin                                     | Player management, seeds, claiming                                                |
| `palaestraInvitePlayer`                                                              | admin                                     | A login for a player record, by email (PL7)                                       |
| `palaestraCreateLeague` / `UpdateLeague` / `SetLeaguePlayers` / `AdvanceCycle`       | admin                                     | League setup                                                                      |
| `palaestraPreviewRace`                                                               | any                                       | Race and odds for two players, without locking                                    |
| `palaestraStartMatch`                                                                | player in match                           | Validates the pairing is playable, locks the race, records who breaks first (MA2) |
| `palaestraRecordGame` / `UndoGame` / `RecordResult`                                  | player in match                           | Live scoring, keyed by rack (MA6) / final score                                   |
| `palaestraEditGames`                                                                 | player in match while live; admin         | The games editor (MA5)                                                            |
| `palaestraEditMatch` / `VoidMatch`                                                   | admin; void a live match: player in match | Corrections (audited)                                                             |
| `palaestraForfeit`                                                                   | player conceding; admin either side (CY4) | Explicit forfeit, of a pairing or a live match (CY5)                              |
| `palaestraOverdueReport` / `ApplySweep`                                              | admin                                     | Maintenance sweep                                                                 |
| `palaestraCreateTournament` / `SetEntrants` / `StartTournament` / `CancelTournament` | admin (D14)                               | Tournaments: setup, the draw, cancel or delete (D19)                              |
| `palaestraTournamentForfeit`                                                         | player for themselves; admin (TO7)        | Forfeit one tournament match, or withdraw                                         |
| `palaestraRecompute` (callable) / `palaestraOnMatchWrite` (trigger on match writes)  | system/admin                              | Rating fit, then standings, tiers, history                                        |

All return `{ success, message, data }`, matching the existing Olympus functions.

---

## 12. Admin MCP (`/mcp/palaestra`)

A connector on the existing MCP host (OAuth scope, audit log and rate limits as for the Muse). Requires the Palaestra app-admin role (PL11), checked at consent and on every call. Write tools call the same Cloud Function logic as the UI, so the MCP can never bypass validation. It ships in P-200 with the tools for players, leagues, matches and standings; P-300 to P-500 each add theirs (PL10).

**Read**

- `list_leagues`, `get_league` (settings, cycle, admins)
- `get_standings(leagueId)`
- `list_players(filter: league, tier, provisional)`, `get_player(id)` (rating, history, stats)
- `list_matches(filter: league, player, status, date range)`, `get_match(id)`
- `preview_race(playerA, playerB, roundBonus?)`
- `overdue_report(leagueId)`
- `list_audit(filter: league, actor, action, date range)` (P-403)
- `get_tournament(id)` (bracket, next matches)

**Write**

- `create_player`, `update_player` (seed, name, link account), `merge_players`
- `create_league`, `update_league_settings`, `add_players_to_league`, `remove_player_from_league`, `advance_cycle`
- `record_match`, `edit_match`, `edit_games`, `void_match`, `record_forfeit`, `apply_sweep`
- `create_tournament`, `set_tournament_entrants`, `start_tournament`, `tournament_forfeit` (a match or a withdrawal, TO7), `cancel_tournament`; `record_match` on a bracket match
- `recompute_ratings`

Bulk-friendly: `create_player` and `add_players_to_league` accept arrays, so a league can be set up in one prompt.

**Built (P-207):** `functions/mcp/apps/palaestra/` with the read and write tools above that P-200 needs (not yet `overdue_report`, `advance_cycle`, `record_forfeit`, `apply_sweep` or the tournament tools, which come with P-400 and P-500; `link_player_account` and `invite_player` added). The role is checked by a new `requires` on the registry: at consent, on every refresh and on every request against the user's claims as they are now. Each write calls the callable's service with the caller `{ uid, appAdmin: true, actor: 'mcp:<uid>' }`, so its audit entries name the connector. `record_match` starts and records a match in one call, checking the score against the race first so a bad score writes nothing. Players and leagues are named by id or by a name only one has.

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
3. **Match setup:** opponent → race preview with odds → a coin to flip (or lag at the table; nothing recorded) → who breaks first and the game → Start (MA1, MA2).
4. **Live scorer:** two large halves, one per player, tap to award a rack. Race pips across the top, and who breaks this rack (MA3). A stat-flag sheet slides up after each rack (B&R, break-in, scratch, who broke); it can be skipped. Undo button. "Finish" unlocks only when someone hits their target. **Edit games** opens the games editor (MA5).
5. **Quick result:** two steppers for the final score, validated against the race; hidden once a game is scored (MA4).
6. **Player profile:** tier badge and name, rating with a 90-day sparkline, provisional progress (e.g. 18/30 games), stats, recent matches, head-to-head against any league opponent.
7. **Bracket:** see §8.3.

### 13.3 Admin screens

- **Players:** search, create (with a seed slider showing the tier live), edit, merge, link account, invite.
- **League settings:** race scale, min and max with a live preview table (like §5.2), break format, thresholds, admins.
- **Maintenance:** overdue sweep list with a per-row Forfeit A / Forfeit B / Both / Waive / Leave choice, applied in one batch.
- **Tournament setup:** checklist of entrants, format, game, round bonuses, Start (with a lock warning).
- **Audit log:** filterable list of every change.

---

## 14. Epics (filed 2026-12-03)

The connector grows with each epic (PL10), so the drafted P-600 is dropped.

| Epic                                     | Scope                                                                                                                                                               | Exit criteria                                                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **P-100 Foundations** (#951)             | App scaffold from `_template`, `apps.yaml` entry, `roles` claim + `setUserAppRole`, collections, rules + rules tests, static config                                 | Admin and player roles gate the app correctly; rules tests pass in CI                                                   |
| **P-200 The first league** (#952)        | Players and invites, leagues and pairings, rating engine + recompute, race calc, match start + quick result + corrections, standings, home, profiles, the connector | A league of 8+ players, set up from Claude, records 20 matches; ratings, races, and standings match hand-checked values |
| **P-300 At the table** (#953)            | Coin flip and who breaks, live scorer, stat flags, the games editor, offline queueing                                                                               | A full match scored on a phone with Wi-Fi off mid-match, then synced correctly                                          |
| **P-400 The rolling round-robin** (#954) | Cycles, due/overdue, forfeits, maintenance sweep, audit log screen, their connector tools                                                                           | Cycle auto-advances at threshold; sweep forfeits change standings but not ratings                                       |
| **P-500 Tournaments** (#955)             | Setup, draw, byes, single/double elim, round bonuses, bracket UI, tournament forfeits, their connector tools                                                        | 11-player double-elim runs to completion with byes and one withdrawal                                                   |

---

## 15. Open questions (answered 2026-12-03)

All answered; the decisions are in §0.

1. **Weighted wins:** break-and-runs weigh 1.5 games (RA8).
2. **Points vs. activity:** standings rank by match wins, then points, then game win % (LG9).
3. **Who takes a sweep forfeit:** suggested by a rule, chosen by the admin (LG10).
4. **Seed calibration:** default seed 400; tiers unchanged (RA10).
5. **Decay half-life:** 365 days, in config (RA9).
6. **Leaving a league:** unplayed pairings waived, results kept (LG11).
7. **Notifications:** none (PL8); decided against 2026-12-26 (#966).
8. **`roles` claim:** the platform `roles` map (PL6).
9. **Pool Powerups:** left separate (PL9); a side game decided against 2026-12-26 (#967).

---

## 16. Sub-issues

### P-100 (filed 2026-12-03)

| ID    | Story                             | Issue | Depends on | Model  |
| ----- | --------------------------------- | ----- | ---------- | ------ |
| P-101 | The roles claim                   | #956  | —          | Sonnet |
| P-102 | The app, its config and its rules | #957  | P-101      | Sonnet |

### P-200 (filed 2026-12-03)

| ID    | Story                        | Issue | Depends on   | Model  |
| ----- | ---------------------------- | ----- | ------------ | ------ |
| P-201 | Players and invites          | #958  | P-102        | Sonnet |
| P-202 | Leagues and pairings         | #959  | P-201        | Sonnet |
| P-203 | The rating engine            | #960  | P-201        | Opus   |
| P-204 | Races                        | #961  | P-201, P-202 | Sonnet |
| P-205 | Matches                      | #962  | P-202–P-204  | Opus   |
| P-206 | Standings, home and profiles | #963  | P-205        | Opus   |
| P-207 | The Palaestra connector      | #964  | P-201–P-206  | Opus   |
| P-208 | Testing the epic by hand     | #965  | P-201–P-207  | Sonnet |

### P-300 (filed 2026-12-10)

Refreshed 2026-12-10 (MA1–MA7): the server's coin flip dropped for a coin on the phone and who breaks first, and the games editor added as a story of its own.

| ID    | Story                    | Issue | Depends on  | Model  |
| ----- | ------------------------ | ----- | ----------- | ------ |
| P-301 | Who breaks first         | #1014 | P-200       | Sonnet |
| P-302 | The live scorer          | #1015 | P-301       | Opus   |
| P-303 | The games editor         | #1016 | P-302       | Sonnet |
| P-304 | Bad Wi-Fi                | #1017 | P-302       | Opus   |
| P-305 | Testing the epic by hand | #1018 | P-301–P-304 | Sonnet |

- **P-301:** the setup screen's coin (nothing recorded); who breaks first picked before Start and kept as `firstBreak`, with the league's `breakFormat` locked on the match; a shared helper for who breaks each rack; `record_match` takes `firstBreak`.
- **P-302:** `palaestraRecordGame` and `palaestraUndoGame`, keyed by rack; the two-halves scorer with race pips, the stat-flag sheet (break-and-run, on the break, scratch on the money ball, who broke), undo by toast, Finish at the race; the score follows the games; per-game detail feeds RA8's weight and the profile's stats; `get_match` shows the games.
- **P-303:** `palaestraEditGames`, held to the race and to the games' version; players while live, admins once final; the editor screen; connector `edit_games`.
- **P-304:** Firestore offline persistence for reads; scorer calls queued on the phone and sent in order, idempotent on the server; a "syncing" sign; Start and the editor online only.

### P-400 (filed 2026-12-16)

Refreshed 2026-12-16 (CY1–CY7, D7–D12): late joiners, how deep a sweep settles, how a forfeit counts, who forfeits, a live match conceded, the cycle limit and where the audit log lives.

| ID    | Story                    | Issue | Depends on  | Model  |
| ----- | ------------------------ | ----- | ----------- | ------ |
| P-401 | Cycles and due pairings  | #1028 | P-200       | Opus   |
| P-402 | Forfeits and the sweep   | #1029 | P-401       | Sonnet |
| P-403 | The audit log            | #1030 | P-200       | Sonnet |
| P-404 | Testing the epic by hand | #1031 | P-401–P-403 | Sonnet |

- **P-401:** `cycles.js` shared by page and server (owed, due, overdue, one ahead, the limit, behind, advancing; D7, D8); `palaestraStartMatch` refuses an unplayable pairing; advancing inside the writes that settle pairings, audited; `palaestraAdvanceCycle`; late joiners waived up to the cycle before (CY1); `behind` on the standings (D11); the cycle and its progress on the league, overdue first in Play next, playable opponents only in the setup; connector `advance_cycle`.
- **P-402:** `palaestraForfeit` (CY4, CY5), forfeits as matches (D10) and in the standings (CY3), never the ratings; `palaestraOverdueReport` / `palaestraApplySweep` with LG10's suggestions, each row settling every past cycle owed (CY2); Forfeit on the setup and the scorer; the Maintenance tab; connector `record_forfeit`, `overdue_report`, `apply_sweep`.
- **P-403:** the app's Audit screen and the league's Audit tab (CY7), filterable by league, action, who and date, per-rack entries folded under their match, changed fields shown (D12); their indexes; connector `list_audit`.
- **P-404:** the exit criterion by hand, in the app and from Claude.

### P-500 (filed 2026-12-19)

Refreshed 2026-12-19 (TO5–TO9, D13–D20): double elimination's round bonuses, the tournament's game, forfeits and withdrawals, corrections after the bracket moves on, and tournaments kept apart from the round-robin. Withdrawals and corrections became a story of their own. TO10 and TO11, answered after the stories were filed, add to P-502 and P-504.

| ID    | Story                       | Issue | Depends on   | Model  |
| ----- | --------------------------- | ----- | ------------ | ------ |
| P-501 | Brackets                    | #1080 | P-200        | Opus   |
| P-502 | Running a tournament        | #1081 | P-501        | Opus   |
| P-503 | Withdrawals and corrections | #1082 | P-502        | Opus   |
| P-504 | The bracket view and setup  | #1083 | P-502, P-503 | Sonnet |
| P-505 | Testing the epic by hand    | #1084 | P-501–P-504  | Sonnet |

- **P-501:** `bracket.js` shared by page and server (D13): single and double elimination for 2–64 entrants, the seeded shuffle, random byes, the losers' side placed crosswise, each node's round bonus (TO5), advancing a winner and a loser, walkovers, the grand final and its reset, places (D18).
- **P-502:** `palaestraCreateTournament` / `SetEntrants` / `StartTournament` (the draw on the server, its seed kept, the field locked); the tournament's game (TO6), round bonuses and `waitDays` (TO10); each node's `readyAt`; one live match per player across league and tournaments (TO11); `palaestraStartMatch` on a bracket match with its round's bonus; a result advancing the bracket in its transaction (D16), never a pairing (TO9); done at the last result; audited; connector `create_tournament`, `set_tournament_entrants`, `start_tournament`, `get_tournament` and `record_match` on a bracket match.
- **P-503:** `palaestraTournamentForfeit`, one match or a withdrawal (TO7); editing and voiding a final tournament match under TO8; `palaestraCancelTournament`, deleting one in setup and cancelling a live one (D19); connector `tournament_forfeit`, `cancel_tournament`.
- **P-504:** the Tournaments tab, the setup screen, the bracket view (§8.3) with Play, Forfeit and Withdraw, `Waiting n days` on a match waiting long (TO10), places when done, and My next match on home and in Play next (D20).
- **P-505:** the exit criterion by hand, in the app and from Claude.
