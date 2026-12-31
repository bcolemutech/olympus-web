# The Loom — Quests — Design Document v0.1

**Status:** Decided (2026-12-31). The gap sheet (§3) is answered. Epic filed; its stories (§6) are filed, and this design refreshed, when it is next.
**Project:** Olympus (`olympus-dfa00`)
**Epic:** L-990 (#1148)
**Phase:** 8 — People and trade ([`roadmap.md`](./roadmap.md) §4), last. The quests gap of [`scenarios.md`](./scenarios.md) (G11, QJ1: after the rest of Phase 8).
**Depends on:** L-750 (#528, asking for work), L-770 and L-760 (#530, #529, rewards). Escorting someone needs L-790's companions (#532).
**Related:** [`npc-types.md`](./npc-types.md) (IN4), [`advancement.md`](./advancement.md) (XP1), [`currency.md`](./currency.md), [`the-loom-grading.md`](./the-loom-grading.md). A mystery told in quests is what the Château idea (#1129) needs.

---

## 1. Purpose

The game keeps the quest straight, so the GM doesn't have to remember it.

- **Nothing is lost.** An open quest is still there, unchanged, a hundred turns later.
- **Nothing is invented over it.** The GM can't forget the objective, swap the villain, or promise a second reward.
- **Players see only what they should.** Hidden objectives and the truth stay with the server until found.
- **Any order works.** Clear the ambush, then meet the captain who wanted it cleared, and she knows it's done.
- **It bends.** A quest can be open-ended, and its objectives change when the player's choices call for it.
- **There are always more.** The GM can offer new quests made from the world's real pieces.

It began with L-760's hand test: the player cleared an ambush, asked for the reward, and got no answer (#1146). Part of that was a missing instruction. The rest was that nothing anywhere said there was a job, that it was done, or what it was worth.

---

## 2. What there is today

- **No quest exists in the game state.** "Ask for work" is told in narration only (IN4): no pay, no record.
- **What the GM remembers** is the rolling summary (2,000 characters, rewritten every 10 turns, trimmed of what seems least important), the last 5 turns that name each person present, and dispositions. A job taken 30 turns ago survives only if the summary kept it.
- **Finished work is paid** by an instruction alone since #1146: the GM judges from its memory whether the work was asked for and done.
- **The save already knows many facts** a quest would ask about: foes fought and how they fell (`figures`), people met (`met`), places visited (`visited`, `discovered`), hidden things found (`secrets`), doors and objects, what is carried and what was taken from where (`character.items`, `mapItems`, `carried`), and the clock (`time`).
- **The pattern to follow is there:** `itemChanges` (L-776) and `moneyChanges` (L-763). The model proposes, COMMIT checks each change against the save, and what doesn't fit is dropped.
- **Experience for a quest** has its hook: `earning.awardQuest`, `experience.quest` in both built-in systems, paid once by `earned` (L-842).
- **Lore marked "GM"** holds plots in some worlds (The Corpse Tide's three paths), as prose the GM may or may not be shown.
- **A player can read their own save** straight from Firestore (`loom_saves`, `loom_turns`). Anything hidden kept there can be read.

### 2.1 What others do

- **Models propose, code decides.** An AI game master with function calls for dice and state was rated more consistent than the same model without them, but with state functions alone it called them too often and scored no better ([Labyrinth](https://arxiv.org/abs/2409.06949v1)). In a small pilot, having the model choose from a fixed list of checked changes reduced its mistakes without removing them: it misread which thing was meant, and accepted wrong answers ([world-state transformations](https://arxiv.org/abs/2605.24719)). So here: few changes a turn, by id only, each checked.
- **Conditions instead of steps.** Storylets, small pieces of story, each open when its conditions hold ([Emily Short](https://emshort.blog/2016/04/12/beyond-branching-quality-based-and-salience-based-narrative-structures/)), don't care about order. Skyrim's numbered stages do: skipping one needs guards, and a stage can't be undone ([its wiki](https://en.uesp.net/wiki/Template:Skyrim_Quest_Stages_Notes)).
- **More than one way to find out.** A conclusion the player must reach should have at least three clues ([The Three Clue Rule](https://thealexandrian.net/?p=7985)), so a missed one doesn't end the story.
- **Radiant quests** fill the blanks of a pattern with things that exist, in an order that matters: if one can't be filled, the quest doesn't start ([Creation Kit](https://ck.uesp.net/wiki/Bethesda_Tutorial_Radiant_Quests)).

---

## 3. Gap sheet

Settled with the user through a questionnaire (2026-12-31), after their brief: tracked quests, done in any order, partly run by the GM, random ones, hidden objectives, open-ended or altered by choices. Items marked † took the recommendation without a question of their own.

| ID      | Question                      | Decision                                                                                                                                                                    |
| ------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **QS1** | How one begins                | **Offered, then accepted**, in words or by a button. A discovery (a body found) can start one without an offer. The terms are fixed on accepting                            |
| **QS2** | Who says an objective is done | **The rules for facts, the GM for the rest.** What the server can see counts by itself, even from before the quest was given. The GM must record why                        |
| **QS3** | What the GM may change        | **Objectives, never the truth.** It adds, rewords, drops or replaces them when choices call for it, with a reason kept in the history                                       |
| **QS4** | Random quests                 | **From the world's real pieces.** The server picks a place, person, foe or item that fits, and the GM writes the story around it                                            |
| **QS5** | Undiscovered objectives       | **The journal shows nothing of them** until they are found                                                                                                                  |
| **QS6** | Failing                       | **By the story, or at a deadline the player was told of.** It stays in the journal as failed, with the reason. The player can drop one                                      |
| **QS7** | Rewards                       | **Agreed terms, paid by the rules once**, when it is finished and handed in; they can be haggled over first. Experience by the quest's size                                 |
| **QS8** | Help on the map               | **Mark places they know**, for one tracked quest. Somewhere undiscovered is never marked                                                                                    |
| †       | Where hidden parts are kept   | **In documents only the server reads**, never in the save or its turns (§2: a player can read those)                                                                        |
| †       | What the GM is told           | **Every open quest in a line; those that matter now in full.** The truth only when it bears on the scene: what the GM isn't told, it can't let slip                         |
| †       | How many at once              | **12 open quests** (offers aside), so the prompt stays small. A 13th is refused in the story: "finish something first"                                                      |
| †       | Whose they are                | **The save's.** A quest done in one game is still open in every other. Shared quests wait for multiplayer (L-400)                                                           |
| †       | A module                      | **System-neutral**, with settings per world: GM quests on or off, how many may be open. Checks and experience come from the world's system. Tested on both built-in systems |
| †       | Its place in the order        | **After the rest of Phase 8** (QJ1)                                                                                                                                         |

---

## 4. Design

### 4.1 A quest

Written over MCP for a world (`loom_worlds/{worldId}/quests/{questId}`, read by builders only), or made in play for one save (§4.6). Both have the same shape:

- **What the player may know:** `title`, `giver` (a character, or none), `offer` (what is asked, for the GM to say in the giver's voice), `summary` (the journal's line).
- **`truth`:** what is really going on, as short separate facts, each with an id: `{ id, fact, tellWhen? }`. Never changed in play (QS3), and never sent to the page.
- **`objectives`:** `[{ id, text, done, hidden?, needs?, optional? }]`.
  - `done` is a **check** (§4.2), or `{ judged: "when she trusts you with the name" }` for the GM.
  - `hidden: true` keeps it from the player until it is found: when its own check comes true, or the GM reveals it.
  - `needs: [ids]` holds it back until others are done. Left out, order doesn't matter.
- **`outcomes`:** `[{ id, name, when, reward?, failed? }]`: the ways it can end. `when` is the objectives it takes, or `judged`. The simplest quest has one: all its objectives done.
- **`reward`:** `{ coins?, items?, favour? }`, the terms offered; `favour` is words the GM honours (free mending for life). `haggle: { upTo }` says how far the giver will go.
- **`size`:** `small`, `notable` or `major`, for experience.
- **`deadline`:** a length of game time from accepting, or a time of day on a day.
- **`begins`:** `{ offeredBy }`, or a check for a discovery that starts it; `after` names quests, or their outcomes, that must come first.
- **`openEnded: true`:** a goal rather than a list ("find out who burned Ashford"). It may begin with one judged objective, and the GM adds others as the player goes about it.

### 4.2 Checks

A check is a condition on the save, worked out by the rules (`functions/loom-canon/quest-checks.js`, pure):

- `{ beaten: characterOrGroupId }`: overcome by any of the ways that earn experience (XP1), talked down and driven off among them;
- `{ reached: placeOrMapOrAreaId }`, `{ met: characterId }`, `{ found: hiddenThing }`;
- `{ has: itemId, qty? }`, `{ given: itemId, to: characterId }`;
- `{ opened: doorOrObjectId }`, `{ quest: id, outcome? }`, `{ after: gameTime }`;
- `{ all: [...] }` and `{ any: [...] }` of these.

**Order never matters.** COMMIT works out every check of every open quest from the save as it is after the turn, not from what happened in it. A quest accepted late finds its facts already true. An objective done stays done, but for `has`, which must still hold when the quest is handed in.

What the save lacks today: whom something was given to (`given`), and areas reached on a map. L-992 adds both to the save's records.

### 4.3 In a save

- **What the player knows** is `save.quests[id]`: `{ title, giver, summary, state, objectives: [{ id, text, done }], terms, deadline?, tracked?, log: [{ time, line }] }`, with only the objectives they have found.
- **What they don't** is `loom_saves/{saveId}/gm/quests`: a server-only document (no rule, so denied) with each quest's full state, a made-up quest's whole text and truth, and the GM's changes with their reasons.
- **The turn's record** keeps the visible lines only. The GM's own reasons go in the server-only document.
- **States:** `offered` → `active` → `ready` (an outcome is met; it wants handing in) → `done`; or `failed`, or `dropped`. One with no giver goes from `active` to `done`.
- **Handing in** happens when the player tells the giver, or by a "Hand in" action on them. The rules pay the terms (coins by `purse`, items by the item rules) and the experience, once, and only then is the GM asked to tell it.
- **If the giver is dead or gone**, a finished quest isn't stuck: it can be handed in to anyone the quest names, or ends without pay.

### 4.4 The GM and quests

The same path as things and money: the model proposes, COMMIT checks.

- **INTERPRET** is told the open offers and marks an action that accepts, turns down, haggles over, hands in or drops a quest (`params.quest: { id, act }`), as it marks one that pays. Nothing is accepted without the mark or the button.
- **NARRATE is told:**
  - each open quest in one line: title, state, the next objectives, the terms;
  - in full, those that bear on the scene: the giver is here, an objective names someone or somewhere here, or it changed this turn;
  - of the truth and the hidden objectives, only what bears on the scene, under "THE PLAYER DOES NOT KNOW THIS", with when it may come out;
  - what the rules have just settled ("The ambush is cleared: done"), as hard facts.
- **It answers `questChanges`** (3 a turn at most), each by id and with a reason:
  - `done`, for a judged objective only;
  - `reveal`, for a hidden objective or a fact that has come out;
  - `add`, `reword`, `drop` or `replace` an objective (QS3);
  - `fail`, when it can't be done any more;
  - `offer`, a quest someone here has to give.
- **COMMIT refuses:** an id that isn't there; a judged `done` for an objective the rules can check; a change to the truth or the agreed terms; dropping the last way to finish; a second reward; an added objective that names nothing real. A refused change is logged for the builder, and the turn goes on.
- **Told and not recorded is the danger left.** The model may narrate "you have proved yourself" and send no change. After such a turn nothing has changed, which the journal shows plainly, and the next turn's prompt says so again.
- **Finished work** no longer rests on the GM's memory. The instruction from #1146 stays for favours too small to be quests.

### 4.5 Changing with choices

- **A choice the quest foresaw** is an outcome: spare the bandit chief, or hand them over.
- **One it didn't** is a change: the player joins the bandits, so "Clear the road" is dropped and "Bring the captain's patrol list to Wynn" is added. The journal shows the old objective struck through, with the reason in words fit for the player.
- **The truth holds.** Whoever burned Ashford still did.
- **A quest can turn into another:** one ends, and its outcome opens the next (`after`).

### 4.6 Quests the GM offers

"Ask for work" (IN1) becomes real, and the GM may offer something now and then without being asked.

1. **The server picks the pieces.** A few patterns built in: clear a place, bring something back, deliver something, find someone, bring word, look into something. Each has blanks filled only with what exists and can be reached and played: an open place with foes still standing, an item lying somewhere or carried by someone, a person not yet met. It favours what the player hasn't seen, near enough for their level. If a blank can't be filled, that pattern isn't offered.
2. **One model call writes it** from the pieces: title, offer, objective texts, and for "look into something" its truth. It chooses among pieces and never adds one. Without the model, the pattern's plain words serve.
3. **The rules check it** as they would one written over MCP, and set its terms from its size and the giver's means.
4. **It is kept whole** at once in the server-only document, so its secret is as fixed as an authored one's.

An authored quest the person has to give is always offered before a made-up one. Made-up quests worth keeping show up in the builder's work list, as soft items do (L-776).

### 4.7 The page

- **A Quests tab** in the side panel: offers, open, finished and failed. An open quest shows its giver, objectives, terms, any time left, and its log.
- **Buttons:** Accept and Turn down on an offer; Track and Drop on an open one. Accepting costs no time.
- **Tracked:** one at a time. Its next objective shows under the turn, and the place or person it names is marked on every map that shows them, if the save knows them (QS8).
- **A line in the journal** for each change: "New quest", "Done: …", "Changed: …", with the terms when paid.

### 4.8 Over MCP

- `add_quest`, `update_quest`, `list_quests`; `retire_entity` takes one away. A change to a published world reaches games that haven't begun that quest; one under way keeps the quest as it was accepted.
- **Checked when written:** every id exists, each outcome can be reached, each check can come true, and the giver can pay the terms.
- **`check_quest`** plays it on paper: what begins it, each way to end it, what is hidden, and a warning when something the player must find out has fewer than three ways to be found.

### 4.9 Cost

- **An ordinary turn makes no extra model call.** The open quests add about 40 words each to the two prompts, and a few hundred for one that bears on the scene.
- **One call for a made-up quest**, only when it is offered.

---

## 5. Exit criterion

On The Border March, on a desktop and an iPad:

- the player clears the ambush first, then is offered that job, and it is recognised as done and paid as agreed, once;
- a quest with a hidden objective shows nothing of it until it is found, on screen or in what the page is sent;
- a choice the quest didn't foresee changes its objectives, and the truth behind it stays the same;
- someone asked for work offers a new quest made from real places and people, and it is finished;
- a quest with a deadline fails when it passes;
- twenty turns later and on another device, every quest still reads the same.

---

## 6. Sub-issues

Planned, in build order; filed when this epic is next.

| ID    | Story                                                                                                                                                                              | Depends on           | Model  |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------ |
| L-991 | **A world's quests:** the shape, the checks as pure rules, the MCP tools and `check_quest` (§4.1, §4.2, §4.8). Nothing in play uses them yet                                       | L-770, L-760         | Sonnet |
| L-992 | **Quests in a save:** offering, accepting, checks after every turn, deadlines, handing in, terms and experience paid once; the server-only document (§4.3). By buttons, with no GM | L-991                | Opus   |
| L-993 | **The GM and quests:** what each prompt is told, `questChanges` and their checks, accepting and haggling in words, changing with choices (§4.4, §4.5)                              | L-992                | Opus   |
| L-994 | **The Quests tab:** the panel, tracking, marks on the maps, the journal's lines (§4.7)                                                                                             | L-992                | Sonnet |
| L-995 | **Quests the GM offers:** patterns, picking the pieces, writing one, Ask for work, the work list (§4.6)                                                                            | L-993                | Opus   |
| L-996 | **Quests for the three worlds:** what their people and lore already ask for, written as quests; the grading criteria and weights                                                   | L-993 to L-995, live | Sonnet |
| L-997 | **Testing L-990 by hand:** the exit criterion (§5)                                                                                                                                 | L-996                | Sonnet |

**Order:** L-991, L-992, then L-993 and L-994 in either order, L-995, L-996, L-997.

**Grading** (added in L-996): quests written for the world that can all be finished; for a settlement, a quest that begins there; for a character, a quest to offer, as a bonus.

---

## 7. Later

- **Escorting someone**, once companions travel with the player (L-790).
- **Quests shared by a party** of players (L-400), and a world where one player's finished quest is known to others.
- **Notice boards** to pick work from, and dated events (the calendar epic, G8).
- **Consequences off screen:** what happens to an offer nobody takes (L-200).
- **A player's own goals**, written by them and tracked as open-ended quests.
