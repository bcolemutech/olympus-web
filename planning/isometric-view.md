# The Loom — The Isometric View — Design Document v0.1

**Status:** L-950 shipped (2026-11-22): L-951 to L-957 built, L-958 played by the user, and the bugs it found fixed (#874, #875, #879, #880). Decided 2026-11-15; the spike (§5) is reported in [`isometric-spike-report.md`](./isometric-spike-report.md) and its checkpoint answered (§3). **Revised 2026-11-22 (AW1–AW3):** artwork battle maps are shown flat until there are more assets, L-960 gives the worlds artwork maps, and the worlds stay published. L-960's stories are filed as #908–#911 (§6); L-961 shipped 2026-11-22 (§4.7), L-962 2026-11-25 (§6); L-963 2026-11-28 (§6); L-964's artwork checked and marked 2026-11-28, awaiting the owner's play-through (§6).
**Project:** Olympus (`olympus-dfa00`)
**Epics:** L-950 the isometric view (#852), L-960 reworking the worlds (#853); Phase 10 — Levels and Vehicles (milestone #26).
**Replaces:** the three-quarter view on grid maps ([`game-art.md`](./game-art.md), L-941). Town and region maps keep it.
**Depends on:** L-920 (maps drawn from their data), L-940 (the painter, art sets, the pipeline), L-930 (standing tokens).
**Related:** [`game-art.md`](./game-art.md), [`art-spike-report.md`](./art-spike-report.md), [`maps-from-data.md`](./maps-from-data.md), [`tokens.md`](./tokens.md), [`the-loom-grading.md`](./the-loom-grading.md)

---

## 1. Purpose

Grid maps (battle maps, interiors, dungeons, decks, wilderness event maps) are where players use objects, walls and doors. The three-quarter view (L-941) draws them awkwardly. The floor plan is seen straight on, and walls rise up the screen:

- east-west walls show a face;
- **north-south walls show only their top, a thin vertical line;**
- doors in them are hard to see and to click.

The user found this in play (2026-11-15).

An **isometric view** turns the map 45° and looks down at an angle. Walls in both directions show a face, doors in both stand upright, and 2D art gives a 3D feel, as in classic isometric RPGs.

**The rules don't change.** Movement, sight, fog and the geometry stay in feet on the flat map. Only drawing and clicking change, so worlds' data, saves and the server need no migration.

---

## 2. What there is today

- **The painter** (`paint.js`, L-924, L-941–L-943) draws every map from its geometry, in an oblique three-quarter view:
  - ground laid flat;
  - walls with faces rising 0.6 of their height up the screen;
  - doors and windows standing in east-west walls;
  - objects standing on their feet;
  - all of these sorted by how far down the screen they stand, with the drawer's tokens;
  - contact shadows, soft floor edges, variants and culling (L-943);
  - things over a token or the pointer fade (L-942).
- **The art set** `classic` (L-946): 119 pictures in three-quarter view. These are 65 materials (floors, wall faces, door and window fronts, lines) and 45 catalog objects and decor.
- **A grid map can have its own painting** (EX2), drawn in place of its floor and walls. Nisia has 43. They are top-down paintings.
- **A world's own art:** pictures for its object kinds, its own materials and single objects.
- **Grading** (L-947) counts a map's look; a map with its own art earns a small bonus.
- **`view_image`** draws maps top-down for Claude.
- **Worlds:** Nisia, The Border March (the combat test world) and The Corpse Tide are published. There is no way to unpublish a world.

---

## 3. Decisions (the user, 2026-11-15)

Settled through a questionnaire. AR2 was then refined by a follow-up question.

### The view

| ID      | Question            | Decision                                                                                                                                 |
| ------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **IS1** | Which maps          | **Grid maps only:** battle maps, building interiors, dungeons, decks and wilderness event maps. Region and town maps keep today's look   |
| **IS2** | The angle           | **Classic 2:1 game isometric:** a square becomes a diamond twice as wide as tall                                                         |
| **IS3** | Turning the camera  | **A fixed camera;** each prop drawn in two facings, mirrored to give all four, so a turned chest shows its side                          |
| **IS4** | Seeing behind walls | **Walls between the camera and a token, the pointer or the path fade** (as L-942), **plus a button that drops every wall to a low stub** |
| **IS5** | Wall thickness      | **Walls drawn with a thickness** (about a foot, by material) and a top cap. The geometry stays a line                                    |

### The art

| ID      | Question                | Decision                                                                                                                                                                                                                                                                                                  |
| ------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AR1** | What gets painted again | **Only standing props:** the 45 catalog objects and decor, in isometric, in two facings (about 90 pictures, about $10). Floors, wall faces, doors and windows are reused, laid onto the isometric planes by the painter                                                                                   |
| **AR2** | Painted battle maps     | **Today's top-down paintings are retired at the grid level:** grid maps draw from their geometry and the art set; paintings stay on region and town maps. **An isometric painting of a grid map** (the user's note on PL3) is tried in the spike, and how it is drawn is decided at its checkpoint (§5.3) |
| **AR3** | A world's own art       | **A clean break:** library images get a view (isometric or not); the isometric painter ignores art not made for it and uses the set's instead, until the rework (L-960) replaces it                                                                                                                       |
| **AR4** | Review of the new props | **As L-946:** Claude rejects what fails the checks (angle, facing, key colour); the user approves each batch from a board                                                                                                                                                                                 |

### Clicking

| ID      | Question           | Decision                                                                                                                                                                                                          |
| ------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **IN1** | What a click picks | **The front-most thing under the pointer by its drawn shape** (a token, a door, a prop, a wall), else the floor there; a hover outline shows what a click will pick, and a door's target covers its whole doorway |
| **IN2** | The 5 ft grid      | **A faint diamond grid shown while moving or aiming,** hidden otherwise                                                                                                                                           |
| **IN3** | What Claude sees   | **`view_image` stays top-down:** exact for building and checking geometry. An isometric preview can come later                                                                                                    |

### The worlds and the plan

| ID      | Question                       | Decision                                                                                                                                                                                                                                                               |
| ------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **WD1** | Publishing during the overhaul | **All three worlds are unpublished when the new view lands,** with no compatibility work; L-960 republishes each as it's done. A small unpublish tool (MCP and the page) is added _(Revised 2026-11-22, AW3: the worlds stay published.)_                              |
| **WD2** | The rework's order             | **The Border March first** (small, the test bed), **then The Corpse Tide, then Nisia** (the largest)                                                                                                                                                                   |
| **PL1** | A spike first                  | **Yes:** a prototype on a branch, with isometric props from the studio, on a preview the user plays before the epic is filed (§5). The user: "with the spike we should be able to identify any issues with the rendering art"                                          |
| **PL2** | Where it goes                  | **L-950 next, then L-960 reworking the worlds, then the dungeon epic**                                                                                                                                                                                                 |
| **PL3** | Grading                        | **Unchanged:** a map's own art keeps its bonus. The user: "Gemini-generated images will always look better. It just needs to be generated in the same isometric perspective in order to support map data." Own art counts when it is made for the isometric view (AR3) |
| **PL4** | Exit criterion                 | **As proposed** (§7)                                                                                                                                                                                                                                                   |

### The checkpoint (the user, 2026-11-15, after playing the preview)

| ID     | Question                         | Decision                                                                                                                                                                                                                                                                                      |
| ------ | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **C1** | Go ahead?                        | **Yes**                                                                                                                                                                                                                                                                                       |
| **C2** | How tall walls look              | **The true 2:1 height:** a foot of height rises 1.22 floor units up the screen                                                                                                                                                                                                                |
| **C3** | The props' look                  | **Approved** for the whole set                                                                                                                                                                                                                                                                |
| **C4** | Isometric paintings of grid maps | **Floor only:** a grid's own painting is its floor, under walls, doors and props standing from its data                                                                                                                                                                                       |
| **C5** | Anything wrong in play           | **Props looked small and rooms empty.** Scaling floors, doors or props didn't help (tried on the preview); the user: "we probably just need to fill the rooms more so they don't seem so empty. Not a problem I want to deal with now." Left to the rework (L-960), with `dress_room` (L-945) |

### After the play-test (the user, 2026-11-22)

With L-950 shipped, the user found the art set covers only very basic buildings: many more assets are needed for the range of maps worlds call for, and a "scenes" alternative to battle maps is to be proposed as an idea. Until then, a good-looking battle map needs artwork.

| ID      | Question             | Decision                                                                                                                                                                                                                 |
| ------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **AW1** | Artwork battle maps  | **Top-down art, shown flat:** a grid whose own art is a whole top-down painting is shown from above as that painting, its geometry ruling play but not drawn (§4.7). Revises AR2 and C4, which retired such art on grids |
| **AW2** | What L-960 does      | **Artwork maps:** each world's battle maps get artwork and are played through; dressing grids from data waits for the asset library and the dungeon epic                                                                 |
| **AW3** | The worlds meanwhile | **They stay published** (revises WD1)                                                                                                                                                                                    |

---

## 4. Design

### 4.1 The projection (IS1, IS2)

- **Grid maps only** are drawn isometric. A grid opened from a town zooms in as today and is drawn in its own projection.
- **2:1 dimetric:** a point `(x, y)` in feet at height `z` is drawn at `sx = (x − y) · k`, `sy = (x + y) · k / 2 − z · k · r`.
  - `k` sets the zoom; a 5 ft square is a diamond twice as wide as tall.
  - `r` sets how tall a foot of height looks: 1.22, the true 2:1 height (C2).
  - The map's north points to the top right of the screen.
- **Clicks on the floor** are worked back from the screen (`x`, `y` at the floor's height under the pointer).
- **The camera** pans and zooms as now, over the map's diamond. A margin leaves room for walls and props rising at its top edge.
- **Walls at 45°** on the map appear as vertical lines in isometric. This is the old awkwardness, moved to diagonals. The generators build square-on walls, and the rework favours them.

### 4.2 The painter (IS3, IS5, AR1)

- **Floors:** each ground picture laid onto the isometric floor plane (an affine transform of the top-down texture), with L-943's soft edges and variants.
- **Walls** are prisms: the geometry's line given a thickness by material (about a foot) and its height. Each side face is drawn with the material's face picture laid onto it, shaded by its direction. The top cap uses the material's top texture.
- **Doors and windows** stand in walls in both directions as panels laid onto the wall's plane. An open door swings into the room.
- **Props** stand on their feet at their size in feet. Their picture is chosen by facing: the object's `turn` picks one of two painted facings, mirrored for the other two.
- **Depth order:** everything standing (walls, doors, props, tokens) is drawn back to front. One depth number per piece mis-orders a prop beside a wall (the spike's desk showed through a wall near its end), so pieces whose drawn shapes overlap are ordered by which side of a wall each stands on, the way isometric engines sort, and tokens are placed in that order as they move. Walls are cut into pieces of at most a tile and a half (7.5 ft).
  - **Built in L-954 (2026-11-16):** the 45 props are in `classic` in the saved style "Loom painted isometric" (references: the spike's two sheets). The spike's 12 fronts and 6 backs are reused; 33 fronts came from 4 new sheets and 6 backs from 2 (a retry: a console and a flight of stairs came back turned a quarter instead of a half, so their long side lay along the wrong diagonal; the retry named the diagonal), 6 sheets and $0.86 in all against the $3 expected. Twelve props have a back (altar, bed, bookshelf, cart, chair, chest, console, desk, sarcophagus, stairs, tent, wardrobe); the others stand as their front for both facings. The user approved all 45 from the boards (2026-11-16), natural props too, so none keep their three-quarter art. A prop's foot is `[w / (w + d), 1]` from its footprint (measuring the picture's lowest pixel misled for round and legged props), and the manifest's `long` names the axis each is painted along. See [`docs/reference/loom-client.md`](../docs/reference/loom-client.md).
  - **Decided in L-952 (the user, 2026-11-16), replacing half a tile:** ordered by footprint, the cut no longer decides the order. Pieces of up to a tile and a half order every overlapping pair right on the large fixture and 60 generated maps; at two tiles a few pairs in rings go wrong. Speed on the large fixture, CPU slowed 4×: half a tile 1.3–1.5× three-quarter (over the story's 1.2×), a tile 1.05–1.17×, a tile and a half about 0.9×. L-952 cuts walls at a tile and a half; fading (L-953) fades a stretch that long.
- **Contact shadows** sit under props and tokens and along walls' feet, laid on the floor plane. **Culling works on isometric screen boxes:** the spike drew 15–50% slower without it.
- **Fog** darkens the floor diamonds not seen, and dims what stands on them.

### 4.3 Seeing behind walls and clicking (IS4, IN1, IN2)

- **Fading:** anything standing in front of a token, the pointer or the path preview fades to 30%, as L-942 does, with "in front" judged on the isometric screen.
- **Walls low:** a button on the grid view drops every wall to a stub (about 2 ft) until pressed again.
- **Picking:** the front-most thing whose drawn shape is under the pointer, else the floor point.
  - A door's target is its whole doorway prism, so a door is easy to hit in either wall.
  - A hover outline shows what a click will pick.
- **The grid:** faint 5 ft diamonds while a move or an aim is being chosen.

### 4.4 Art by view (AR1–AR3)

- **The art set** gains isometric props: each catalog object and decor kind in two facings, made with the studio in a new saved style ("Loom painted isometric"). They are reviewed by board per batch (AR4) and packed into atlases within the size budget (L-944). The three-quarter props stay for town maps.
- **The manifest** gives each object an `iso: { facings: [picture, picture], foot }` beside its three-quarter picture.
- **Library images** get a `view`: `iso`, `three-quarter` or `top-down`, set by `studio_generate`, `studio_import` and `studio_update`. Assigning art to a grid map, an object kind, a world material or an object checks it. On grid maps the painter draws only `iso` art, else the set's.
- **Built in L-955 (2026-11-16):** `view` is `iso`, `floor`, `three-quarter` or `top-down`, or none (a library image not marked), fixed while a world uses the image and carried on a world's reference to it, so the page needs no lookup. On a grid (the isometric painter), a world's own art for an object, an object kind or a material is drawn only if it is `iso` (**a material's may also be `floor`**, a flat texture being the only thing a ground can use), else the set's, and town maps and the three-quarter view draw it as before. Assigning art to a battle map needs a `floor` image, refused with the reason (art already held there is refreshed, not checked again, so older paintings stay in the world, undrawn, until replaced); assigning to an object, an object kind or a material allows any view and warns when it won't stand on grids. `studio_generate` takes `floor: true` with `from` a battle map: the map's floors drawn from its geometry go to the model as the last reference, floors only asked for; `view_image` takes `floor: true` to show the same guide. `get_battle_map` and `list_battle_maps` say `floorPainting`. See [`docs/reference/loom-client.md`](../docs/reference/loom-client.md).
- **Grid paintings (AR2, C4):** today's top-down paintings, which show walls and furniture, are no longer drawn on grid maps. A grid's own painting is a **floor painting** (`view: 'floor'`): its floors only, painted from a guide of the map's floor geometry (`view_image` with `floor: true`). The painter lays it under everything standing, as the isometric floor, exactly as it lays a floor picture. Walls, doors and props always stand from the data, so fading, walls-low and doors' states keep working.

### 4.5 Grading (PL3)

Unchanged in its criteria: a map's look counts (L-947), and a map's own art keeps its bonus. On a grid map, only art made for the isometric view counts toward the look, and a floor painting earns the own-art bonus.

**Built in L-956 (2026-11-16):** the rubric is version 16. `look.js` counts, on a grid, an object painted when `materials.isoFor` finds a picture for it (its own or its kind's art marked `iso`, else its set's `iso`) and a material when its set or a world's own ground made for a grid paints it, so art made for another view paints nothing and is named as ignored in the work list's message. A floor painting skips a map's ground and lines but not its walls, which stand from the data (L-955); the own-art bonus (`battleMap.art`, `place.mapArt`) is earned only by a floor painting (`art.js` `floorPainting`), and a top-down painting counts for nothing. The `drawn` criterion is unchanged: a map with any painting still counts as drawn, which a top-down painting no longer is on a grid (see [`the-loom-grading.md`](./the-loom-grading.md)). Tests: `tests/loom-grading-score.test.js`.

### 4.6 Unpublishing (WD1)

- **`unpublish_world`** (MCP) and an Unpublish button on the Cartographer page set a world back to draft, kept whole.
- The Loom's world list hides it. A save in it says the world is being reworked and can't be played until it is published again. Nothing in the save is lost.

**Built in L-957 (2026-11-16):** `cartographerUnpublish` (`service.js` `unpublishWorld`), behind the MCP tool `unpublish_world` and an Unpublish… button (with a confirm) on a published world's card. It sets `status: 'draft'` and raises `canonVersion`, recording `unpublishedAtMs` and `unpublishedBy`; every entity is kept. The Loom's list and `loomWorldRatings` already read published worlds only, so they drop it. `loomPlayTurn` and `loomGetMap` refuse a save in it with `failed-precondition` and `REWORKED_MESSAGE` (`loom-canon` `isReworked`), the save untouched; the play view shows the message. `publish_world` publishes it again as before, and the same save plays on. While it is a draft, `retire_entity` deletes outright, so a save can lose what it points at: retire before unpublishing. Tests: `tests/loom-unpublish.test.js`.

---

### 4.7 Artwork battle maps (AW1; L-961)

- **Which maps:** a grid whose own art is `view: 'top-down'`, or not marked (today's paintings, such as Nisia's 43). A `floor` painting stays the isometric floor (C4).
- **The view:** the grid view switches the isometric projection off for that map when it's entered (the three-quarter engine's flat mode, as `?view=tq`), and back on for a map that isn't artwork. The art is stretched to the grid, as `view_image` shows it.
- **Not drawn:** walls, windows, props and decor, since the art shows them. Their geometry still rules movement, sight and cover.
- **Drawn over the art:** fog and the dimming of what isn't in sight, tokens, reach and the path, the grid while choosing, labels and foes' cards.
- **Doors and usable objects:** picked by their doorway or footprint with the hover outline. A door shows its state by a small marker, since the art can't change.
- **Assigning:** a battle map takes `top-down` art again as well as `floor`; an unmarked image assigned there is marked `top-down`. `get_battle_map` and `list_battle_maps` say which (`artwork`).
- **Making it:** `studio_generate` from a battle map, without `floor: true`, sends the top-down guide and asks for every wall, door and object kept in place.
- **Grading:** top-down artwork counts as a map's own art, as a floor painting does.

**Built in L-961 (2026-11-22):** `battle.js` keeps the view asked for apart from the one a map is drawn in, and turns the projection off for artwork on entering it (`artwork`, `applyView`). The painter draws only its light and each door's mark by its state (a disc, a ring, a red disc with a bar), standing so it shows over the fog's edge; a door is picked within 0.3 of a square of its line, an object by its footprint, each lit on hover. `art.js artworkOf` says `top-down`, `floor` or null, reported as `artwork` by `get_battle_map` and `list_battle_maps` (in place of `floorPainting`). A battle map takes `floor` or `top-down` art, marking an unmarked image `top-down`; uploads and `set_art` make artwork unless `view: 'floor'`. `studio_generate`'s guide is the map's layout (`images.layoutGuide`: floors, walls, doors, windows and objects in flat colour, as players see it, no grid or markers). Grading (rubric 17) gives artwork the art bonus and its look in full. See [`docs/reference/loom-client.md`](../docs/reference/loom-client.md). Tests: `tests/loom-artwork.test.js`.

## 5. The spike (PL1)

### 5.1 What it answers

1. **Does the isometric view fix the feel in play?** That means doors in both directions easy to see and click, walls with faces, props reading clearly, and tokens behind walls.
2. **Can the studio paint isometric props** in two consistent facings, in the painted style, as reliably as three-quarter (18 of 18 in the last spike)?
3. **Do the reused flat surfaces look right** (floors, wall faces, doors and windows laid onto the planes)?
4. **What does the painter cost:** draw time on the large fixture with the CPU slowed four times, against the 2 s budget?
5. **Isometric paintings of a grid map** (AR2): can the studio paint one from an isometric guide of the map's geometry so that it lines up? Is it better drawn:
   - **whole,** with the painting's own walls redrawn over tokens behind them (cut out by the geometry); or
   - **as the floor only,** under walls, doors and props standing from the geometry?

### 5.2 How

- **On a branch** (`spike/isometric`): the painter's isometric mode, switched on for grid maps by `?view=iso`. It covers:
  - projection and floor picking;
  - walls as prisms in both directions, doors and windows both ways;
  - props by facing, depth order;
  - fading and the stub button.
- **About 12 props** in two facings from the studio: chest, barrel, crate, table, chair, bookshelf, bed, wardrobe, altar, brazier, statue and a pillar. They're made as sheets in a new style, through `scripts/art/`.
- **One isometric painting** of the test dungeon, made from an isometric layout guide of its geometry, drawn both ways (§5.1, question 5).
- **A playable preview:** the branch's preview channel serves the page against the live worlds. The user plays The Border March with `?view=iso` (walk, open doors in both directions, open chests, walk behind walls), since the view needs no server change.
- **Screenshots** of the test dungeon, a generated interior and a wilderness map, three-quarter and isometric side by side.

### 5.3 The checkpoint

The user plays the preview and rates the view, the props and the two ways of drawing a painting, then picks one of:

- whole with walls cut out;
- floor only;
- no isometric paintings.

The stories of §6 are then filed, updated for what the spike found.

### 5.4 Limits

- **Budget:** up to $10 of image generation; expected about $3.
- **The user's time:** one checkpoint, playing the preview (about 20 minutes).
- **Merged:** the report (`planning/isometric-spike-report.md`) and anything of the pipeline worth keeping; the prototype stays on the branch.

---

## 6. Epics and sub-issues

### L-950 The isometric view

| ID           | Story                                                                                                                                                                                | Depends on     | Model  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------- | ------ |
| L-951 (#857) | **The projection and camera:** isometric grid maps in the engine, floor picking, pan and zoom, the margin, the 5 ft diamonds                                                         | —              | Opus   |
| L-952 (#858) | **The painter in isometric:** floors laid on the plane, walls as prisms with faces and caps, doors and windows both ways, props by facing, depth order, shadows, culling, fog        | L-951          | Opus   |
| L-953 (#859) | **Seeing and picking:** fading in isometric, the walls-low button, front-most picking with the hover outline, doorway targets                                                        | L-952          | Opus   |
| L-954 (#860) | **The isometric props:** the style, 45 objects and decor in two facings, boards per batch, the manifest's facings, atlases in the budget                                             | —              | Sonnet |
| L-955 (#861) | **Art by view, and floor paintings:** images' `view`, a world's own art filtered on grids, top-down grid paintings retired, floor paintings (C4)                                     | L-952          | Sonnet |
| L-956 (#862) | **Grading:** the look and the own-art bonus counting isometric art on grids                                                                                                          | L-955          | Sonnet |
| L-957 (#863) | **Unpublishing worlds:** `unpublish_world`, the page's button, saves paused                                                                                                          | —              | Sonnet |
| L-958 (#870) | **Testing the isometric view:** the user's play-test of the whole epic on a phone and a desktop, in twelve groups of scenarios; bugs found filed under the epic and fixed one per PR | L-951 to L-957 | —      |

**Order:** L-951, L-954 and L-957 can start at once. L-952 follows L-951. L-953 and L-955 follow L-952. L-956 follows L-955. L-958 follows them all: the user plays, bugs are filed under the epic, and when it's ticked with no bug open, the epic closes and the three worlds are unpublished (WD1).

### L-960 Reworking the worlds (revised 2026-11-22)

| ID           | Story                                                                                                                                                                          | Depends on | Model |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- | ----- |
| L-961 (#908) | **Artwork battle maps shown flat** (§4.7, AW1)                                                                                                                                 | L-950      | Opus  |
| L-962 (#909) | **The Border March:** every battle map given artwork (its painting checked against its geometry, or a new one from its guide), played through; published throughout (AW2, AW3) | L-961      | Opus  |
| L-963 (#910) | **The Corpse Tide:** the same                                                                                                                                                  | L-962      | Opus  |
| L-964 (#911) | **Nisia:** the same, its 43 paintings first, marked and checked, then the rest by region as the work list shows                                                                | L-963      | Opus  |

**L-962 shipped (2026-11-25):** all 13 of The Border March's battle maps already held a top-down painting made from their layouts (2026-10-29). Each was laid over its geometry with `view_image`, found to line up within half a square, and assigned to its map again, which marked it `top-down`. No new images, so $0. Every grid now grades 100 with nothing missing; the world has no other grids. The maps with walls, doors or blocking terrain were walked from their entries over MCP (`sightFrom`), and the owner played the world through on the live site. The cost and the work list's remaining gaps (realms and tokens for 23 characters, terrain, brief, world lore, the towns' regions) are on #853.

**L-963 shipped (2026-11-28):** The Corpse Tide has 36 grids, and every one now shows top-down artwork. Three already held paintings (Lyra's Warded Study, The Mural Hall, The Ritual Chamber); the Mural Hall's walls were traced again to fit its painting. The other 33 (the play-test's Market Hall and Thornwall interiors first, then the generic maps, the dungeons and the two templates) were painted with `studio_generate` from their guides at the final tier. Each was laid over its geometry with `view_image`. Where they didn't line up, the painting was made again (7 times) or edited (3), or the data was moved to the painting: walls, doors, features and figures on the Harbour Docks, Shrine, Thalion's Tower, Pens and others. Lessons for L-964: say "every wall in the guide is a solid wall, rooms are never merged" and "no padlock symbols or text"; for a warren of rooms in rock, say the dark is solid rock with no central hall; ask for "strictly orthographic, never a perspective view" for caves and villages. Expect the image model's busy limit (429): keep about 4 jobs in flight and resubmit the ones that fail (failures aren't charged). Cost: $6.07 for 43 images, about $1.13 of them rejected. Every grid's look and art criteria are now met; the only grid gap left is named features on 19 maps. Walked from entries over MCP (`sightFrom`, hidden off): sight agrees with the paintings. The owner played it through on the live site. The cost and the work list's gaps are on #853.

**L-964 artwork done (2026-11-28; the owner's play-through to come):** Nisia has 43 grids, every one already painted (2026-10-17 to 10-23) but none marked. Each was laid over its geometry with `view_image` and assigned to its map again, which marked it `top-down`; the work list has no other battle maps to give art to (its 56 points of interest have none yet, and building them is world work, not art). Most lined up. Where they didn't, the data was moved to the painting: the Mill's wheel, the Underbridge pier, the Lantern Orchard's trees and basket, the Moonwell's pool and coral, the tavern's kitchen wall, the great hall's high table and pillars, the Midder Bridge's parapets, stalls and river, the North Gate's wall and towers, the Salt Crown's kitchen wall, the Sea Minster's Register chapel (now the painted side annex) and pillars, and obstacles added for painted things the data lacked (hedges, shrine, milestone, cairn, a bitt). Four edits, at the final tier: a standing stone painted into the Town green, a gap opened in the Customs House counter, and the King's Bridge toll pole moved to the bridge's end (twice: the first edit put it at the wrong end). **A trap found:** eight characters were "in a wall" because six maps' outer wall was one closed ring, which `maps.js` `blockerAt` reads as a solid shape (a pool's rail) covering the whole map; each ring was opened. New wall ids must not start `layer-`: `set_map_layers` drops them. Cost: $0.56 for 4 edits, $0.14 of it the misplaced pole. Walked from entries over MCP (`sightFrom`, hidden off) on the changed interiors: sight agrees with the paintings. The cost is on #853.


---

## 7. Exit criterion

On a phone and a desktop, the test dungeon and a generated interior play in isometric:

- walls in both directions with faces and thickness;
- doors in both directions easy to see and click;
- props standing in isometric art in their facings;
- walls fading behind tokens, and the stub button;
- clicks picking the right thing;
- drawn in under 2 s on a slow phone.

After L-960, every battle map in the three worlds shows artwork, shown flat, and each world has been played through.
