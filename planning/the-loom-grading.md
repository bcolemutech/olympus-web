# The Loom — Grading That Asks for More — Design Document v0.1

**Status:** Shipped (decided 2026-10-10; built 2026-10-11 to 2026-10-12): L-691 to L-694. The score was calibrated on Nisia at rubric version 4 (§4.3) and is now version 18. New content epics add their criteria (§4.6).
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
| **Settlement**               | Residents for size 15 · lore for size 10 · town art 15 · description long enough 20 · lore that links 5 · town ground 10 · inside a painted region, a bonus of 5 (L-718; rubric 14)                                                            | NPC types spread 10 (L-750) · businesses for size 10 (L-780) · residents' portraits 10 (L-730)                                   |
| **Point of interest, place** | Own battle map, drawn 15 (half when it isn't) · map art, a bonus of 5 (L-947) · people there 15 (2 wanted) · lore 30 (2 entries wanted) · description long enough 10 · foes placed at a dangerous place 10 (L-824; rubric 9)                   | Items to find 10 (L-770) · a business where its kind suggests one 10 (L-780) · Something to do there (a custom action) 5 (L-740) |
| **Character**                | Description long enough 25 · lore about them 15 · a faction 10 · a sheet that fits the world's system 20 (L-813; rubric 7) · a fighter's attacks 15, for those on a side (L-822; rubric 8) · a token picture, a bonus of 10 (L-934; rubric 13) | NPC types 15 (L-750) · carries or sells 10 (L-770, L-780) · voice 5, goals 5, a behaviour 5 (L-790)                              |
| **Battle map**               | Drawn 30 (L-929) · look 30 (L-947) · features 20 · exits placed 20 · art, a bonus of 5 (L-947)                                                                                                                                                 | Items on the map (L-770) · Features with actions 10 (L-740)                                                                      |
| **Region map**               | Terrain covering its land 60 · every region on it shaped 40 (L-718; rubric 14)                                                                                                                                                                 |                                                                                                                                  |
| **Realm, region**            | Description long enough 30 · lore for its size 30 · notable people 20 · a realm's land, a region with a shape, 20 (L-718; rubric 14) · a region's danger level 5 and events that fit its terrain 10 (L-368; rubric 15) | |
| **World**                    | Map art 20 · world-wide lore 20 · opening hook and tagline 10 · cover image 15 (L-704, rubric version 5) · token pictures for the stat blocks placed on maps 10 (L-934; rubric 13) · a brief 20 (L-718; rubric 14) · a generic map for each terrain on its land, a bonus of 10 (L-368; rubric 15) | Item catalog 15 (L-770) · Catalog items with art 5 (L-770) |

- **Generic NPCs** (L-790): figures placed from templates are exempt from character criteria and don't count as residents; their types count toward a settlement's spread of types.
- **Size counts rise (C1):** a village wants 2 residents and 2 lore entries, a town 4 and 3, a city 8 and 5, a great city 12 and 8. A capital counts one size up, as now.
- **Quality (C6):**
  - **Lengths:** at least 60 words for a place's description, 40 for a character's, 80 for a realm's or region's, and 60 for a lore entry to count anywhere.
  - **Variety:** a settlement's lore counts fully only if it touches more than one of its places or people. Once L-750 ships, its residents must span types.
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
  - **Large maps:** nothing in the score depends on size or art, so a map of 64 × 64 squares or more drawn from data reaches Legendary on its data alone (a test checks one).
- **The painted land (L-718; [`worlds-without-azgaar.md`](./worlds-without-azgaar.md) §4.8, GR1; rubric version 14):**
  - **`world.brief`** (weight 20): the share of its four fields (genre, tone, era, art direction) written.
  - **A region map** is graded on its own now, by two criteria: **`regionMap.terrain`** (60), the share of its area under ground, water counting, full at 95%; **`regionMap.regions`** (40), every region on it with a zone naming it. A region is on the maps its places name it on and the maps its zones are on; one nothing has placed belongs on the top map; a map with no regions isn't graded on the second. The map's score is 80% its places' (as in this section) and 20% its own, so the roll-up to the world carries it. A map with art is graded on terrain too: the data under the image is what travel will read (L-360).
  - **`settlement.region`** (`bonus: true`, weight 5): in a live region that has a shape, the region set by hand or taken from the settlement's zone. A bonus like a token picture, so settlements built before the land was painted aren't marked down and the Nisia calibration stands. **`realm.land`** (20): one of its regions has a shape. A region's own score is unchanged: its shape is its map's criterion.
  - The work list asks for `set_ground` (`need` `terrain`), `set_zones` (`shapes`, whose `lacking` names the regions; `land`), `update_world` (`brief`) and `update_location` (`region`); the maps tree lists what each region map lacks.
- **People's pictures (L-934; [`tokens.md`](./tokens.md) §4.5; rubric version 13):**
  - **`character.token`** (`bonus: true`, weight 10): a character has a token picture, their own or, as the Loom draws it (TK1), their stat block's. Like map art it adds points over the rest, so a character built without one is not marked down and the Nisia calibration stands; one with it gets closer to the top.
  - **`world.tokens`** (weight 10): every named stat block that a group of figures on a live battle map stands for has a token picture; partial progress is the share that do. A world that places none isn't graded on it.
  - The work list asks for what's missing with `set_token` (`need` `token` for a character, `tokens` for the world, whose `lacking` names the stat blocks), and the Cartographer page's Tokens section previews each one ([`cloud-functions.md`](../docs/reference/cloud-functions.md) `cartographerCompletion`).
- **The wilds (L-368; [`off-road-travel.md`](./off-road-travel.md) §4.8, X1; rubric version 15):**
  - **`region.danger`** (5): the region has a danger level set (`update_region`, 0.5 to 2), not left to the default of 1.
  - **`region.encounters`** (10): a table of events on the region or on a region map it has a zone on (`set_encounters`), with a row for the ground under it. The ground under a region is sampled inside its zones, as the game finds a camp's region (`land.regionGrounds`); a ground counts when it holds a tenth of the land (`QUALITY.wildsTerrainShare`), and water and ground that can't be crossed need no row. A row fits a ground when it names none, or names that material by its id (a world's own `blackwood` is not `forest`, as in the game's choice of an event). Partial progress: the share of those grounds with a row, the rest in `lacking`. A region with no shape has no ground to disagree with, so any row that says something can happen counts. The world's table and the built-in events are the fallback and don't count.
  - **`world.wildMaps`** (`bonus: true`, 10): a generic battle map for each terrain on its land. The terrains are the passable ground on the world's region maps, each as the generator knows it (a world's own ground is the terrain it is `like`); a terrain has one when a live world map tagged `generic.terrain` for it, or for any ground of it on the land, has a way out, as the game chooses a map for an event (`loom-modules/wilds/arrive.js` `genericFor`). Partial progress by terrain, the rest in `lacking`. Like map art and token pictures it adds points over the rest and never takes any away, since the generator makes a map on the spot where there is none.
  - **Off.** A world whose system or rules turn off-road travel off (`modules.wilds: false`, `rules.wilds: false`) isn't graded on any of them.
  - **Open country counts as drawn.** A battle map's `drawn` is met by floors and walls, or now by floors with lines or objects and no walls, so a wilds map is fully drawn (`layer-geometry.drawnOf`; floors alone, or walls alone, are still half).
  - The work list asks for `update_region` (`need` `danger`), `set_encounters` (`encounters`, whose `lacking` names the grounds) and `generate_map` (`wildMaps`, `lacking` the terrains).
- **Templates (L-906; TM3):** a place using a template counts as Playable, scored on its own criteria only (its description, lore, people); what the template holds adds nothing, and its instance isn't in the tree. The world criterion `world.templates` (weight 10; rubric 10): the share of the places on its large region maps (25 places or more) that are open, by hand or from a template; a world with no large map isn't graded on it.
- **Its band is shown to players** on the Loom's world list (E4) as the band name.
  - **As built (L-694):** the `loomWorldRatings` callable returns each published world's band name, and nothing more about grading. The world list asks it once for its worlds and shows the band as a pill on each card; a world without one shows none.

### 4.5 The work list and reads

- **`list_work` order (E3):** closed frontier places, then other closed places, as now. Then every unmet criterion, ordered by **score gained for the world** (its weight × the entity's place weight in §4.4). Items doing the same work are grouped ("12 residents have no portrait · 9 points · `studio_assign`"). Each item names its tool.
  - **As built (L-692):** a closed place lists only what opens it; its score's work waits until it is open. A closed place in an open town counts as frontier.
  - **Points:** the weight still missing × the place weight of where the entity is. A place in town or a character takes its settlement's; a battle map, the nearest of the places using it; a realm or region, the nearest of its settlements; the world's own criteria, 3.
  - **Groups:** one per criterion and tool, so realms and regions are apart. Each shows its first 10 entities, with `more` for the rest, and a one-line `summary`.
  - **Filters:** `grade` (the gate) and `band` are separate on `list_work` and `find_locations`; `kind` covers characters, battle maps and the world too.
- **Reads:** `get_world`, `get_location`, `get_faction`, `get_region`, `get_character` and `get_battle_map` show score, band and checklist with each criterion's weight. `find_locations` can filter by band.
  - **As built (L-692):** `missing` is what to do, most score first, and `checklist` is every criterion with its weight, progress and, if unmet, its tool. Rows (`find_locations`, a region's settlements) carry score and band too.
- **The Cartographer page** shows each world's score and band, counts by band per kind, and its five biggest gaps (`cartographerCompletion`).
  - **As built (L-693):** each world's card shows its band and score, the open share of its places, a line of counts by band for each kind, and a "Biggest gaps" toggle. The gaps are the first five groups of `list_work`'s score work, each with its count, points and tool.
  - **As built (L-905):** a "Maps" toggle shows the world's maps as a tree, each with its band and kind and, while closed, what it lacks. `list_work` lists each map made with `add_map` that is still closed (`kind: 'map'`), with what it lacks; maps carried over from today's world are covered by their places' items.

### 4.6 The rule for new features

- **Planning (E1):** written into [`roadmap.md`](./roadmap.md) §7 and `CLAUDE.md`. An epic that adds content lists its criteria and weights in its design doc's gap sheet. One of its stories adds them to the registry, with tests.
- **Shipping:** an epic isn't closed until its criteria are in the registry.

---

## 5. Exit criterion

On Nisia, the Cartographer page shows the world's score and band, and Hatham's score with its gaps. Over MCP, `list_work` lists the work after the closed places by score gained, grouped across places with the tool for each. Places that were Rich under rubric 2 score about 40 (Rich), and reaching Vivid takes visibly more content. The Loom's world list shows Nisia's band.

---

## 6. Sub-issues

| ID           | Story                                                                                                                                                                                                | Depends on | Model  |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------ |
| L-691 (#552) | **The score:** the criteria registry, today's criteria and weights (§4.3), quality checks, rollup, bands, the world's score; `grade` gains `score` and `band`; rubric version 4; calibrated on Nisia | —          | Opus   |
| L-692 (#553) | **Reads and the work list:** score, band and weighted checklists in the MCP reads; `list_work` by score gained, grouped, with tools; `find_locations` by band                                        | L-691      | Sonnet |
| L-693 (#554) | **The Cartographer page:** world score and band, counts by band per kind, biggest gaps                                                                                                               | L-691      | Sonnet |
| L-694 (#555) | **Players see the rating:** a world's band on the Loom's world list                                                                                                                                  | L-691      | Sonnet |

**Order:** L-691 first; the other three can run side by side after it.

Tests: pure-module tests for every criterion, the rollup, bands and the world's score (and the calibration against a copy of Nisia); a real MCP client for the reads and `list_work`; headless Chrome for the two pages.

---

## 7. Later

- **An AI review of writing quality** (C6, not chosen): a model rating a place's text, kept until it changes.
- **Score history**, to see building progress over time.
