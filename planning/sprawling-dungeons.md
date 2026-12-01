# Sprawling Dungeons — Design Document v0.1

**Status:** Decided 2026-12-01 (§3). Epic L-980 (#934) filed; built **after Phase 7 is finished, Phase 8, and combat, experience and levelling up made solid** (TW1; the owner, 2026-12-01), so its stories (§6) are filed, and this design refreshed, when it is next.
**Project:** Olympus (`olympus-dfa00`)
**Epic:** L-980, Phase 10 — Levels and Vehicles (milestone #26). The dungeon epic of [`scenarios.md`](./scenarios.md) (G6, DG1).
**Depends on:** Phase 8: L-750 NPC types, L-770 inventory, L-760 currency, L-780 businesses (their designs: [`npc-types.md`](./npc-types.md), [`inventory.md`](./inventory.md), [`currency.md`](./currency.md), [`businesses.md`](./businesses.md)); L-920 maps drawn from their data ([`maps-from-data.md`](./maps-from-data.md)); L-950 the isometric view; L-961 artwork maps shown flat ([`isometric-view.md`](./isometric-view.md)); bug #931.
**Related:** L-970 local images ([`studio-uploader.md`](./studio-uploader.md)), for the assets.

---

## 1. Purpose

A Diablo-like evening below a town: dungeon levels so large a party can spend the whole night exploring one, drawn from data and painted as they are explored, since no artwork is big enough to cover them. The levels are dark, trapped and full of foes, joined by stairs and shafts that branch and hide, with waypoints back to a town whose shops and services keep the player going.

The first reference game is sword and sorcery, so the dungeon comes first among the scenarios' gaps (G6). Every mechanic here is a module with settings, tested on both built-in systems (d20 fantasy: torches and darkvision; dice-pool sci-fi: flashlights and low-light optics).

---

## 2. What there is today

- **L-920 built much of G6 already:**
  - secret doors and searching: hidden things found per save by a passive check or Search (L-927);
  - hidden traps: hazards hidden until found or sprung (L-927);
  - tools to build floors: the patch tools and `generate_map` (rooms and corridors, caves, interiors, decks; L-929).
- **Light is drawing only.** A map's geometry has `lights` (sources `{ at, radius, dim? }` and dark areas); the painter shades and glows, and sight, noticing and combat ignore it.
- **A trap is a hazard** (L-815, EF8): an area, a condition with a save, set off by walking into it. Conditions can hurt each turn; nothing hurts on the spot (builders'-tools gap 19).
- **The systems have no senses.**
- **A grid map is at most 64 × 64 squares** (320 ft), and its geometry at most 20,000 points, in one document. The page is sent all that has been seen of it and paints it at once.
- **What a save has seen** is one bit a square in `loom_saves/{id}/seen/{mapId}`, which scales to large maps.
- **A walk** goes as far as the turn's action points allow, by the rules alone, without narration (`functions/loom-turn/steps.js`), and its rest is the plan `continue` picks up.
- **An exit** already leads onto another map (`to: { map, entry }`, "a floor, a wing"), as well as out (`to: 'out'`).
- **The classic art set** has 65 materials and 45 objects, isometric and top-down, with some dungeon pieces (stone and rock walls, braziers, bones, cobwebs, a sarcophagus, a trapdoor, a lever).
- **Phase 8 is designed, not built:** no inventory, coins or shops yet.

---

## 3. Gap sheet

Asked in two parts, answered 2026-12-01: the first on scope, light, traps and building; the owner's notes then made very large levels the heart of the epic, and a second part settled them.

### Decisions

**Scope**

- **SP1** — All four: darkness that matters, traps that hurt, sprawling dungeons, and the assets they need.
- **SP2** _(from the notes)_ — **The primary goal is excessively large, sprawling maps**, handled end to end: painted and loaded as the player explores, never covered by artwork, with assets for everything the generator places.

**Very large levels**

- **SZ1** — A level is up to **256 × 256 squares** (about a quarter of a mile a side), built so the limit can rise later.
- **SZ2** — Out of a fight, **one click walks the whole way**, stopping on anything new: a foe in sight, a trap found or sprung, a door, a keyed room. No narration until something happens. **Turn order still holds** (the owner's note): a walker who spends a turn's action points waits for the NPCs' turns, and later other players', before going on; the walk goes on by itself after them.
- **SZ3** — **An automap:** the level as explored, opened over the view, with the player, the access points and what was found marked.
- **SZ4** — **Waypoints:** some access points, once found, take the player back to the town and down again to any found before.

**Levels and access points**

- **AC1** — **Access points** are exits between grid maps (stairs, a ladder, a shaft, a portal), from any level to any other, each way or one way; any can be hidden (found by noticing or Search) or locked (a key, a lever, a check). Level 5 may have a way to the top, hidden until unlocked. _(The note: the mechanics mostly exist, as an exit's `{ map, entry }`; they were never tried this way.)_
- **AC2** — **`generate_map` makes one big level at a time** in a theme, with rooms, corridors, light, traps, secrets and spawns placed by a difficulty, and its access points; Claude joins the levels and keys the rooms that matter. _(BD1 had chosen "one floor at a time; Claude joins them", which this keeps.)_
- **AC3** — **Themes:** a ruin, catacombs and crypts, and caves. The test world goes down through them in that order (the note).

**Light and darkness**

- **LT1** — Three levels on each spot: **bright, dim and dark.** Dark can't be seen into; dim makes seeing and noticing harder by the system's settings.
- **LT2** — **Each map says its light:** bright, dim or dark, with its lights and dark areas on top. Maps already built stay bright.
- **LT3** — **Outdoors follows the clock:** day bright, dusk and dawn dim, night dark, or dim under a moon the map sets.
- **LT4** — **Carried light waits for inventory** (L-770): a torch or a lantern is an item. _(Departed from the recommended stopgap on the sheet; with Phase 8 built first, TW1, the item exists by then.)_
- **LT5** — **Lights never burn out.** _(Departed from the recommended world setting.)_
- **LT6** — **Senses are system data:** a trait, a species or an effect gives "sees in the dark to 60 ft" (as dim); each system names its own (darkvision; low-light optics). Stat blocks take them too.
- **LT7** — You see what's lit in your line of sight however far, and dark spots only within your own light or senses. A goblin carrying a torch is seen from across the cave.
- **LT8** — **Braziers, sconces and lamps** are lit and put out as an object's action, and a lever can switch lights; their state is kept per save (as doors and containers are, L-926).
- **LT9** — **Foes play by the same rules:** one with darkvision sees you in the dark; carrying a light gives you away; the system says what darkness does to hiding and attacking.
- **TW2** — **Levels are lit by their own lights** (sconces, braziers, glowing fungus) and by senses; truly dark stretches are for carried light. _(Answered before TW1 put Phase 8 first; it holds for how levels are dressed.)_

**Traps**

- **TR1** — **Damage on the spot** (a formula and a type, by the system), with a save for half or none, and a condition too if wanted. Closes builders'-tools gap 19.
- **TR2** — **Set off by stepping into its area,** as now, **or by opening or using an object or a door** (a needle in a lock, a trapped chest). _(Tripwires and linked triggers were not chosen.)_
- **TR3** — **A found trap is disarmed** with the system's check against its difficulty, at an AP price; a bad miss sets it off. Or it is walked around.
- **TR4** — **Each trap says** whether it springs once, every time, or again after a while (game time).
- **TR5** — **A built-in catalog** to start from: pit, darts, poison needle, falling block, scything blade, gas, glyph; each with its art and defaults for both systems.
- **TR6** — **A pit** does falling damage by its depth, and can drop you to the level below: "you land in the cellar".

**Building, assets and the town**

- **BD2** — **Keyed rooms:** a room (a zone) carries what is read aloud on entering and notes for the GM, as in printed adventures; the GM is told on entering.
- **BD3** — **Darkness and light are drawn over artwork** as over a drawn map; found traps are marked on it.
- **BD4** — **Grading gains "lit":** a dark map has light somewhere, or says it is meant dark. _(Dangers and keyed were not chosen.)_
- **AS1** — **Assets are made as the art set was:** sheets from the studio (Gemini, or ComfyUI on the owner's PC once L-970 is in), cut and checked by `scripts/art/`, shown on boards for the owner to pass.
- **AS2** — **Rich variety:** each theme gets floors and walls with several variants (a long corridor doesn't repeat), doors, 20–30 props, marks on the ground (cracks, moss, blood, water) and its lights; the generator picks variants by the seed.
- **AS3** — **Each theme's art loads only when a map uses it,** so the Loom stays quick to open.
- **TW1** — **Phase 8 first** (inventory, currency, businesses), then this epic with all of it. _(Departed from the recommended split.)_ The owner's note: nothing is built for the test world until this epic; Phase 8 builds onto the existing worlds.
- **TW3** — **Foes fill each area of a level as the player comes near** (from its stat blocks and the level's difficulty), not all at once; what is cleared stays cleared for that save.

**The plan**

- **PL1** — **A test world:** a town with artwork, its shops and services from Phase 8, and a way down: a large ruin, then catacombs, then caves, drawn from data; and at the bottom **a small infernal level made from artwork, with a final boss** (the notes on AC3 and PL4), to give a player something to drive for.
- **PL2** — The exit criterion as rewritten from the notes (§5).

### Decided in design (not asked)

- **D1 — A level is stored in chunks.** A map over 64 squares a side keeps its geometry in square chunks of 32 × 32 squares (`maps/{mapId}/chunks/{cx_cy}`), each within today's per-document limits, with the map's own document holding its size, light, access points, zones and keys. Shapes are cut at chunk edges when written; the patch tools and the generator write chunks; a map of 64 or less stays as it is.
- **D2 — The page streams chunks.** `loomGetMap` sends the chunks a save has seen into, and the page asks for more as the view or the walk nears them; the painter (`paint.js`) builds and drops chunks by distance from the view, so memory and draw time stay flat however big the level.
- **D3 — The server reads only the chunks a turn needs:** those around the save, its path and its sight (which darkness bounds, LT7).
- **D4 — Paths across a level are planned in two passes:** square by square across chunks first, then on the fine grid (`map-paths.js`, 1.25 ft) within a window around each stretch, so a 200-square walk plans in well under a second.
- **D5 — A long walk runs several turns in one request** (SZ2): while nothing new happens, the server ends the turn, runs the others' turns (the NPCs in play on the level; later, other players yield it), and walks on, up to a cap of turns or time; it returns at once when something happens. Game time passes turn by turn.
- **D6 — Access points extend exits** (AC1): an exit's `to: { map, entry }` gains `oneWay`, `hidden` (as L-927's), `lock` (as an object's, L-926) and `waypoint`. A save keeps its found waypoints; travelling between them, or to the town's, takes a minute of game time.
- **D7 — Carried lights are inventory items** (L-770) with a `light` property, lit and put out from the item; a lit one goes where its bearer goes.
- **D8 — Areas fill by zone** (TW3): a zone of a level carries its spawns and difficulty; it fills when a save first comes within sight range of it, and `save.cleared[mapId][zoneId]` keeps what's cleared.
- **D9 — Built after Phase 8, refreshed when next.** Phase 8's epics are built on the existing worlds; this design and its stories are checked against what they built before the stories are filed.

---

## 4. Design

### 4.1 Very large levels (SZ1, D1–D4)

- Grid maps up to 256 × 256, in 32-square chunks past 64.
- The page loads and paints by chunk, by distance from the view and the walk; the server reads by chunk.
- Sight is computed over the loaded chunks within what light and senses allow.
- Paths are planned square by square, then finely near walls.
- Targets: a 200 × 200 level opens in under 2 s on an iPad and pans with no frame over 50 ms; a 200-square walk plans in under a second on the server.

### 4.2 Walking far, and the automap (SZ2, SZ3, D5)

- One click walks the whole way through turns, stopping on anything new; turn order holds.
- The automap: what the save has seen of the level, drawn small over the view, with the player, access points, found traps and keyed rooms marked; opened and closed from the view.

### 4.3 Light and darkness (LT1–LT9, TW2, BD3, D7)

- A light module with settings (what dim costs to seeing, noticing, hiding and attacking), tested on both systems.
- Each map's light; outdoors by the clock; lights as objects with state per save; senses as system data; carried lights as items.
- Sight, noticing (L-927), targeting and hiding read the light at each spot.
- Darkness drawn over drawn maps and artwork alike.
- Grading: "lit".

### 4.4 Traps (TR1–TR6)

- Hazards gain damage on the spot, object and door triggers, disarming, resetting, and pits that drop to the level below.
- A catalog of seven kinds with art and defaults for both systems.

### 4.5 Access points and waypoints (AC1, SZ4, D6)

- Exits between grid maps, one way or both, hidden or locked, branching to any level; waypoints back to the town.

### 4.6 Generating levels, keyed rooms and foes (AC2, AC3, BD2, TW3, D8)

- `generate_map` makes a big level by theme (ruin, catacombs, caves) and difficulty: rooms, corridors, lights, traps, secrets, spawn areas and access points, with variants by seed.
- Keyed rooms: read-aloud text and GM notes on a zone, given to the GM on entering.
- Foes fill areas as the player nears them; cleared areas stay cleared.

### 4.7 Assets (AS1–AS3)

- Three themes, each with floor and wall variants, doors, 20–30 props, ground marks and lights, plus the trap catalog's art; isometric and top-down; through the pipeline and the owner's boards; loaded per theme.

---

## 5. Exit criterion

A test world with a town drawn from artwork, its shops and services from Phase 8, and a way down:

1. A large ruin, then catacombs, then caves: three levels drawn from data, each about 200 × 200 squares, made with the generator and joined over MCP, one by a hidden access point found by Search and unlocked by a lever.
2. Walking a level paints it as it's explored with no pause; one click walks through turns, waiting on the foes' turns; the automap shows what's explored; a waypoint takes the player back to town and down again.
3. A dark level is seen by its own lights, a carried torch and darkvision; a foe with darkvision attacks from the dark.
4. A trap that does damage is found and disarmed, a trapped chest springs, and a pit drops a character to the level below.
5. At the bottom, a small infernal level made from artwork, with a final boss.
6. Played through on both built-in systems.

---

## 6. Stories (planned; filed when next)

| ID    | Story                                       | Depends on         | Model  |
| ----- | ------------------------------------------- | ------------------ | ------ |
| L-981 | Very large levels: chunks, streaming, paths | #931               | Opus   |
| L-982 | Walking far through turns, and the automap  | L-981              | Opus   |
| L-983 | Light and darkness in the rules             | L-770              | Opus   |
| L-984 | Traps that hurt, and pits                   | —                  | Sonnet |
| L-985 | Access points and waypoints                 | L-981              | Sonnet |
| L-986 | The level generator, keyed rooms and foes   | L-981, L-984       | Opus   |
| L-987 | The three themes' assets                    | —                  | Opus   |
| L-988 | The test world, played through              | L-981–L-987, L-780 | Sonnet |
