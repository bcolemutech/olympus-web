# The Loom — Grading That Asks for More — Design Document v0.1

**Status:** Shipped (decided 2026-10-10; built 2026-10-11 to 2026-10-12): L-691 to L-694. The score was calibrated on Nisia at rubric version 4 (§4.3) and is now version 21. New content epics add their criteria (§4.6).
**Project:** Olympus (`olympus-dfa00`)
**Epic:** L-690 (#551)
**Runs:** right after Phase 3c, before L-700 and L-720, so every new content feature adds to it from the start (Build order in [`roadmap.md`](./roadmap.md))
**Replaces:** the Rich grade in [`the-loom-layered-worlds.md`](./the-loom-layered-worlds.md) §4. The gate (Unbuilt, Stub, Playable) is unchanged.

---

## 1. Purpose

Grading says how built a world is. Its lower grades are the gate: players can only enter Playable places. Its top grade, Rich, is meant to show that a place is fully built, but it asks for so little that places reach it quickly, and nothing asks for more. Art, portraits, town ground and everything Phases 6 to 8 add don't count at all.

This rework keeps the gate as it is and replaces Rich with a **score from 0 to 100**, made of weighted criteria. A top score takes real content, and the score grows as the game does: **every feature that adds content to the game adds its criteria to the score** (the user's note: "We have to make sure new features add to the grading if they add to the game content"). When a feature ships, scores drop and the work list points at the new work, which is how new features get used.

---

## 2. What there is today

- **`functions/loom-canon/grading.js`** (rubric version 3) is the one definition of "built". The gate (ADJUDICATE, `loomCreateSave`, publish), the MCP tools (`list_work`, the read tools) and the Cartographer page (`cartographerCompletion`) all use it. Grades are computed, never stored.
- **Grades:** Unbuilt (a required layer is missing), Stub (description is still the import text), Playable (players may enter), Rich.
- **Rich today:**
  - **Settlements:** residents and lore by size. A village needs 1 resident and 1 lore entry, a town 2 and 1, a city 4 and 2, a great city 6 and 3; a capital counts one size up. Their town needs ground too (L-655, rubric version 3; decided 2026-10-11, so L-650 carries its criterion before L-691's registry exists).
  - **Points of interest:** 1 lore entry and their own battle map with walls, doors or obstacles.
  - **Places in town:** someone there or 1 lore entry, plus their own battle map.
  - **Realms and regions:** a description and 1 lore entry. They are never gated.
- **Not graded:** characters, battle maps on their own, lore entries, towns as a whole, the world.
- **Content:** a description counts as written when it came from MCP, however short. Lore entries name the entities they concern (`entityRefs`).

---

## 3. Gap sheet

Settled with the user through a questionnaire (2026-10-10). Items marked † were left to Claude ("You choose") or took the recommendation without a question of their own.

### The scale

| ID     | Question                   | Decision                                                                                                                                                                                         |
| ------ | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **G1** | What sits above Playable?  | **A score from 0 to 100, with named bands.** Playable stays the gate                                                                                                                             |
| **G2** | Does the gate change?      | **No. Only the top grows.** A new feature never closes an open place                                                                                                                             |
| **G3** | How are points shared out? | **Weighted criteria.** Big content (art, a map, a business) is worth more than small                                                                                                             |
| **G4** | Band names †               | **Playable** (under 40), **Rich** (40), **Vivid** (70), **Legendary** (90). Rich at 40 keeps today's meaning: the weights are calibrated so a place that met today's Rich bar lands there (§4.3) |

### What gets graded

| ID     | Question                           | Decision                                                                                                                                              |
| ------ | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **S1** | What has a score?                  | **Places (settlements, points of interest, places in town), realms and regions, characters, battle maps, towns as a whole, and the world**            |
| **S2** | Does a score include what's in it? | **Yes, in part:** a settlement's score counts its own criteria plus its town's places and its people, so a city can't top out with a thin town (§4.2) |
| **S3** | The world's score?                 | **An average weighted toward where play happens:** the start, open places and their frontier count most; distant unbuilt places least (§4.4)          |

### Criteria for the top

The user ticked these (C1 to C5). Criteria from features not built yet switch on when the feature ships (E2). Weights are in §4.3.

| ID     | Kind                                  | Criteria                                                                                                                                                                                                        |
| ------ | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **C1** | Settlements                           | Residents and lore for its size (higher counts) · town ground (L-650) · town art · a spread of NPC types (L-750) · businesses for its size (L-780) · residents' portraits (L-730) · in a painted region (L-710) |
| **C2** | Points of interest and places in town | Its own battle map with walls · battle-map art · someone there · lore about it · items to find (L-770) · a business where its kind suggests one (L-780)                                                         |
| **C3** | Characters                            | A written description · lore about them · a faction · a portrait (L-730) · NPC types (L-750) · what they carry or sell (L-770, L-780) · a voice and goals (L-790)                                               |
| **C4** | Realms and regions                    | A written description · lore, more for larger realms · notable people · a painted shape (L-710)                                                                                                                 |
| **C5** | The world                             | A world brief (L-710) · a cover image (L-704) · map art · the region layer covers the land (L-710) · an item catalog (L-770) · world-wide lore                                                                  |
| **C6** | Quality                               | **Minimum lengths** (short text doesn't count), **variety** (not every resident the same type; lore of more than one kind), **links** (lore that names other entities; people with a faction). No AI review     |

Not ticked, so not criteria: more than one exit or doors on a map, relations between realms, a world's default style, a world's currency. A later epic can still propose them (E1).

### Encouraging new features

| ID     | Question                           | Decision                                                                                                                                                                                                                    |
| ------ | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **E1** | How does a feature join the grade? | **A rule:** every epic that adds content to the game adds its criteria, as part of the epic. A content epic isn't done until its criteria are in the rubric. Written into the roadmap's "How work is split" and `CLAUDE.md` |
| **E2** | When do new criteria count?        | **At once**, when the feature ships. Only the top moves, never the gate                                                                                                                                                     |
| **E3** | How does `list_work` push them?    | **Closed places first, as now; then by score gained per piece of work. Each item names the tool that fills it, and the same work is grouped across places** ("12 residents have no portrait")                               |
| **E4** | Where is the score shown?          | **The Cartographer page** (score and band by kind, biggest gaps), **MCP reads**, and **players see a world's rating on the Loom's world list**                                                                              |
| **E5** | A minimum score to publish?        | **No.** The gate per place is enough                                                                                                                                                                                        |
| **P1** | When is it built?                  | **Now**, before L-700's content features, so they add to it from the start                                                                                                                                                  |
| **P2** | The Phase 6–8 epics?               | **Each gets a "Grading" line now**, from the ticks above                                                                                                                                                                    |

---

## 4. Design

### 4.1 Criteria

A criterion is data in one registry inside the grading module:

```js
{ id: 'settlement.townArt', kind: 'settlement', weight: 10, feature: 'L-704',
  label: 'Town art', need: 'townArt', tool: 'studio_assign',
  check: (world, entity) => ({ met, have?, want? }) }
```

- **`kind`** is one of `settlement`, `poi`, `place`, `character`, `battleMap`, `realm`, `region`, `world`.
- **`check`** is pure, like the rest of the module. It can report progress (`have` 2 of `want` 4), and partial progress earns that share of the weight.
- **A feature adds its criteria in the PR that ships it** (E1). A criterion for a feature that hasn't shipped isn't in the registry, so it never counts or shows.
- **Weights and quality thresholds live in one table** in the module, so tuning is a one-line change, and every change bumps `RUBRIC_VERSION`.

### 4.2 Scores

- **An entity's own score** is the weight of its met criteria (with partial progress) over the weight of all its criteria, from 0 to 100.
- **Rollup (S2):** a settlement's score is 60% its own, plus 40% the average of its town's places and its residents. A point of interest's or a place's score is 70% its own, plus 30% its battle map and the people there. A realm's is 70% its own, plus 30% its regions. Characters, battle maps and regions score only themselves.
- **The gate comes first.** A place below Playable is shown as Unbuilt or Stub, as now, and scores 0 wherever it is averaged. A score's band applies once a place is Playable.
- **Bands (G4):** Playable under 40, Rich from 40, Vivid from 70, Legendary from 90. The `grade` field keeps `unbuilt`, `stub` and `playable`, and gains `score` and `band`. Code that asked for `'rich'` (the work list) moves to `band`.

### 4.3 The first criteria and weights

Criteria that today's content can meet go in with this epic. The rest are listed with the epic that adds them; their weights are a starting point that epic can change.

| Kind                         | Now (L-690)                                                                                                                                                                                                                                    | Added later                                                                                                                      |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **Settlement**               | Residents for size 15 · lore for size 10 · town art 15 · description long enough 20 · lore that links 5 · town ground 10 · inside a painted region, a bonus of 5 (L-718; rubric 14) · people of the types its size wants 10 (L-751; rubric 19) · traders for its size 10 (L-781; rubric 21)                                                            | residents' portraits 10 (L-730)                                   |
| **Point of interest, place** | Own battle map, drawn 15 (half when it isn't) · map art, a bonus of 5 (L-947) · items to find on its map or in its containers 10 (L-773; rubric 20) · people there 15 (2 wanted) · lore 30 (2 entries wanted) · description long enough 10 · foes placed at a dangerous place 10 (L-824; rubric 9) · a trader where its kind suggests one 10 (L-781; rubric 21)                   | Something to do there (a custom action) 5 (L-740) |
| **Character**                | Description long enough 25 · lore about them 15 · a faction 10 · a sheet that fits the world's system 20 (L-813; rubric 7) · a fighter's attacks 15, for those on a side (L-822; rubric 8) · a token picture, a bonus of 10 (L-934; rubric 13) · a type 15 (L-751; rubric 19) · carries or sells something 10 (L-773, L-781; rubric 21) | voice 5, goals 5, a behaviour 5 (L-790)                              |
| **Battle map**               | Drawn 30 (L-929) · look 30 (L-947) · features 20 · exits placed 20 · items or filled containers 10 (L-773; rubric 20) · art, a bonus of 5 (L-947)                                                                                                                                                 | Features with actions 10 (L-740)                                                                      |
| **Region map**               | Terrain covering its land 60 · every region on it shaped 40 (L-718; rubric 14)                                                                                                                                                                 |                                                                                                                                  |
| **Realm, region**            | Description long enough 30 · lore for its size 30 · notable people 20 · a realm's land, a region with a shape, 20 (L-718; rubric 14) · a region's danger level 5 and events that fit its terrain 10 (L-368; rubric 15) | |
| **World**                    | Map art 20 · world-wide lore 20 · opening hook and tagline 10 · cover image 15 (L-704, rubric version 5) · token pictures for the stat blocks placed on maps 10 (L-934; rubric 13) · a brief 20 (L-718; rubric 14) · a generic map for each terrain on its land, a bonus of 10 (L-368; rubric 15) · a catalog of items 15 · its items with art 5 (L-773; rubric 20) | |

- **Generic NPCs** (L-790): figures placed from templates are exempt from character criteria and don't count as residents; their types count toward a settlement's spread of types.
- **Size counts rise (C1):** a village wants 2 residents and 2 lore entries, a town 4 and 3, a city 8 and 5, a great city 12 and 8. A capital counts one size up, as now.
- **Quality (C6):**
  - **Lengths:** at least 60 words for a place's description, 40 for a character's, 80 for a realm's or region's, and 60 for a lore entry to count anywhere.
  - **Variety:** a settlement's lore counts fully only if it touches more than one of its places or people. Since L-751 (rubric 19) its people span types: that is `settlement.types`, not a penalty on residents.
  - **Links:** "lore that links" means an entry naming two or more entities.
- **Counts** (L-691): a realm or region wants 1 lore entry and 1 notable person, plus 1 of each per 25 settlements, up to 4. A battle map wants 2 named features. The world wants 3 lore entries about its realms and regions.
- **Calibration** (L-691, 2026-10-11): the weights were tuned on a copy of Nisia's built content (`tests/fixtures/nisia-built.json`: its 12 written-up towns, 83 places, 44 people and 19 lore entries, read over MCP), so that a place that met rubric 2's Rich bar lands at Rich. The table above shows the tuned weights.
  - **Settlements:** all 12 met rubric 2's bar, and they score 40 to 68. Hatham is highest because it has ground. Every one lacks town art.
  - **Places in town:** the 18 that met the bar score 54 to 67. Each has its own map with art, someone there and a written description. Under the first weights they reached Vivid (74 to 89): today's criteria ask for little that a well-built place lacks.
  - **What changed in tuning:** places now want 2 people and 2 lore entries, and lore weighs most. No Nisia place has lore of its own yet, so lore is what each place's checklist shows first on the way to Vivid.
  - **Places that didn't meet the bar** (generic maps, nobody there) score 0 to 61, averaging 15.

### 4.4 The world's score

- **Weights by distance from play (S3):** each place's score is weighted by how near it is to play. The start, open places and the frontier next to them weigh 3. Other places weigh 1 at two travel steps beyond the frontier, falling to 0.25 beyond that.
- **The formula:** the world's score is 80% that weighted average of its places, plus 20% its own criteria (C5).
- **Maps at any depth (L-905; [`map-levels.md`](./map-levels.md) §4.8):** every map is graded by its kind with today's criteria (`grading.js` `gradeMaps`).
  - A **region map** is graded as the world map: its places' scores averaged with the weights above, in that map's own frame. A place that opens a region map counts half its own score and half that map's, so the world's score rolls up its tree, weighted toward the maps players reach through the weight of the place that opens each. A region map is open when any place on it is.
  - An **area map** takes the grade of the settlement it is the town of. A **grid** is graded as a battle map.
  - A world with region maps below its top scores its places by that roll-up; one without them scores as before. Places in the new shape with no doc of today's shape open when written (MP6), a place opening a region map only once that map has a way in.
- **A map's data is enough to draw it (L-929; [`maps-from-data.md`](./maps-from-data.md) PL2, rubric version 11):** a battle map's `layers` criterion (walls or obstacles) became `drawn`, with the same weight (30), and a place's own map follows it. A grid is **drawn** when it has art, or its geometry has **both floors (ground) and walls**; **half** when it has one of them (so a map of only walls, as the grid tools make them, is half until it has floors); none with neither. Doors, windows and objects stand in walls and on floors, so they add nothing alone. The checklist says which is missing and the tool that gives it (`set_ground` or `set_walls`). It is the same test for a place's own map. Region and area maps keep grading through their places and settlement (a town's `ground` and `townArt` already score drawing) until L-710's region layer gives coasts and terrain a tool; then they take this criterion too.
- **A map's look, and art a bonus (L-947; [`game-art.md`](./game-art.md) GR1, GR2; rubric version 12):** a battle map's old `art` criterion (30) became `look` (30) and art became a bonus.
  - **Look** (`battleMap.look`, `functions/loom-canon/look.js`): the share of the distinct materials (`wall/stone`) and object kinds on the map that are painted: in the world's art set (its `art.set`, else `classic`), or with art of their own (an object's, or its kind's in the world's `objectKinds`). An object is painted when its set draws it standing or from above; the built-in SVG and the "?" box are not. A map with art of its own is drawn from that in place of its ground, lines and walls, so only its doors, windows and objects are looked at. A map with nothing drawn earns no look yet (it asks for the drawing first). Partial: the painted share. The unmet item and the criterion carry `lacking`, the names, and `list_work` shows them on each map's entry (need `look`, tool `set_object_art`).
  - **On a grid, in the isometric view (L-956; [`isometric-view.md`](./isometric-view.md) §4.5, PL3; rubric version 16):** a battle map is a grid, drawn as the painter draws it (L-955), so the look counts what the painter draws from art made for that view:
    - a material is painted by its set (floors, wall faces, doors and windows are laid on the isometric planes), or by a world's own ground marked `iso` or `floor`;
    - an object is painted by its own or its kind's art marked `iso`, or by its set's isometric pictures (`iso`; `classic` has all 45). Art made for another view is not drawn on a grid, so it paints nothing: the object counts as missing unless its set paints it, and one the set leaves in three-quarter view only counts as missing too;
    - a grid dressed in the set's isometric art grades as before;
    - a **floor painting** (`view` floor) is drawn for the floors, so a map with one skips its ground and lines, but its **walls** now stand from the data and are looked at (they were skipped under any painting before); a **top-down painting** isn't drawn and counts for nothing, so the map is looked at as if it had none.
    - The unmet look names what lacks art and, in its message, which have art of their own made for another view (`look.js` `ignored`), so the work list and the Cartographer page say which art is missing for the isometric view.
  - **Art** (`battleMap.art`, `place.mapArt`) now asks for a **floor painting** and earns its bonus only with one (`art.js` `floorPainting`); an older painting's message says it is no longer drawn and how to make a floor painting. It is `bonus: true` in the registry: not in the total the score divides by, but its weight (5) added to the score in points, capped at 100. So a map drawn from data earns 100 with no art, and a map short of the top gets 5 points more for having it.
  - **Artwork (L-961; [`isometric-view.md`](./isometric-view.md) §4.7, AW1; rubric version 17):** a battle map whose own art is a whole top-down painting (`view` top-down, or not marked) is shown flat in play as that painting, so it is the map's own art as a floor painting is: it earns the art bonus (`battleMap.art`, `place.mapArt`, `art.js` `artworkOf`), and its **look** is met in full, since nothing is drawn from the art set over it. Art made for another view (`iso`, `three-quarter`) still counts for nothing, and its message asks for artwork.
  - **Something to do (L-743; [`click-actions.md`](./click-actions.md) §4.7, CK4; rubric version 18):** two bonus criteria (`bonus: true`, as art is: not in the total the score divides by, their weight added in points, capped at 100), both asking for the tool `set_actions`. **`battleMap.actions` (10):** a battle map has a feature with custom actions (`QUALITY.featureActions` = 1; `grading.js` `featuresWithActions`). **`place.actions` (5):** a place in a town, or a point of interest, has something to do there: the place carries `actions`, or a feature of its own battle map does, or an object of its own non-generic map's geometry does (`somethingToDo`). They are bonuses, not weights in the total, so no existing world drops a band for lacking them.
  - **NPC types (L-751; [`npc-types.md`](./npc-types.md) §4.3, AS1–AS3; rubric version 19):** two weighted criteria, both asking for `update_character` and grouped in `list_work` under the need `types`. **`character.types`** (15) is met by a type the world uses (not hidden); its message names the type the kind of place they are at suggests (a tavern's keeper an innkeeper; `npc-types.js` `HINTS`). **`settlement.types`** (10) asks a settlement's named residents and the groups of figures on its places' own maps to span types for its size (`SPREAD`: a village 2, any; a town 4 with a guard and a merchant; a city and a great city 6 and 8 with priests and crafters too; a capital one size up): progress is half the count of types and half those it needs, `lacking` names them, and its message names places whose kind suggests a type nobody there has. Hidden types are never asked for. Untyped, Nisia's twelve Rich settlements lose 6 to 9 points and five fall to Playable; typed as a town's people are (a guard, a merchant, the rest commoners), all twelve stay Rich (`loom-grading-score.test.js`).
  - **Items (L-773; [`inventory.md`](./inventory.md) §4.8; rubric version 20):** five weighted criteria, none asked of a world whose system leaves the items module off.
    - **`place.items`** (10): a point of interest or a place in town has an item lying on its own battle map, or in a container there. A generic map is shared, so what is on it doesn't count, and neither does a container's text alone.
    - **`battleMap.items`** (10): the same, for the map itself.
    - **`character.carries`** (10): they carry something, by their own list or their stat block's. What they sell joined it with L-781.
    - **`world.items`** (15): a third each for having items at all, for weapons and armour that all fit the system, and for a new character's starting gear.
    - **`world.itemArt`** (5): the share of the catalog with a picture; not asked while it is empty.
    - Nisia, with no items, loses 1 to 3 points on each of its twelve Rich settlements and 5 to 6 on each of its Rich places; none changes band.
  - **Traders (L-781; [`businesses.md`](./businesses.md) §4.6; rubric version 21):** two weighted criteria under the need `traders`, both asking for `set_business`, and none asked of a world with no money or whose system leaves the trade module off. Only a shop with something to sell counts; a group of figures is one trader, and counts only on a place's own map.
    - **`settlement.traders`** (10): a village wants 1, a tavern or a market; a town 3, with both; a city 5, with a smithy and a temple too; a great city 7 (`business.js` `SPREAD`; a capital one size up). Half for how many, half for the kinds; `lacking` names the kinds, and the message the places whose kind suggests a trader and have none.
    - **`place.trader`** (10): asked only of a place whose kind suggests a shop (`business.js` `kindFor`), met by anyone there who sells something.
    - **`character.carries`** is met by selling something too.
    - Nisia's twelve Rich settlements lose 3 to 6 points each until their traders are written (L-787), and one of them, Sudbuse, falls below the Rich bar until then.
