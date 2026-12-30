# The Loom — Inventory — Design Document v0.1

**Status:** **Shipped (2026-12-30)**; decided 2026-10-11, **refreshed 2026-12-27** (§3.1), since combat, sheets, effects, action points, usable objects and types have all shipped since. Sub-issues L-771 to L-779 filed (§6). **L-771 built 2026-12-27:** each world's catalog, over MCP. **L-772 built 2026-12-27:** a save's items, starting gear, and what they weigh; the page draws none of it until L-775, and nothing can be picked up until L-774. **L-773 built 2026-12-27:** items on maps, in containers and on people, what a save takes and leaves, and the grading criteria (rubric 20). **L-774 built 2026-12-28:** pick up, take, put in, search the fallen, wear, wield, stow, drop and read, from the map's menu. **L-775 built 2026-12-28:** the Inventory panel, with dragging, cards and the open chest or someone searched beside the pack. **L-776 built 2026-12-28:** the GM told of the player's things and what lies in sight, `itemChanges` checked by COMMIT, and soft items on the work list. **L-777 built 2026-12-28:** wielded weapons' attacks, worn things' modifiers, ammunition and Use; the systems' starting attacks retired, and starting gear set in the three published worlds. **L-778 passed 2026-12-30:** played on The Border March; it added picking up at 1 AP and everything at once (RI17), gear left where a player falls, the fall card and slower foes' turns (combat DF9, UI4), rests on the Character panel, and bodies that don't stop a walk. **L-779 done 2026-12-30:** full catalogs in The Corpse Tide and Nisia (§4.9).
**Project:** Olympus (`olympus-dfa00`)
**Epic:** L-770 (#530)
**Phase:** 8 — People and trade ([`roadmap.md`](./roadmap.md) §4). **First of the trade epics:** inventory, then currency (L-760, whose coins are items), then businesses (L-780).
**Depends on:** L-740 (#527, the click menu and structured actions); L-720 (#525, the panel and menu bar); L-700 (#523, item art); L-820 combat, L-830 action points, L-815 effects, L-926 usable objects and L-753 guards, all shipped.
**Related:** [`currency.md`](./currency.md), [`businesses.md`](./businesses.md), [`the-loom-grading.md`](./the-loom-grading.md)

---

## 1. Purpose

Items become canon.

- **Catalog and instances:** each world has an item catalog, defined over MCP. Saves hold instances of catalog items, or items the GM made up in play.
- **Carrying:** items stack and have weight. Past the carrying limit you slow down.
- **Equipment and containers:** you wear and wield things in slots, and carry bags.
- **Items in the world:** they lie on battle-map squares, sit in chests, and are carried by characters.
- **The panel:** a Baldur's Gate-style grid with a weight bar, slots beside a figure, and containers in tabs.

Coins (L-760) are items too, so this epic comes first.

---

## 2. What there is today

Refreshed 2026-12-27:

- `save.character.inventory` is a list of names, **empty in every new game**. Nothing in play adds to it and the page never shows it; being robbed (L-827) empties it.
- So **a key can't be had in play.** A door or chest names its `key` (L-626, L-926), and a custom action may require an item (L-743), but today a lock is only picked, forced or opened by a lever.
- **Attacks aren't items:** a sheet or stat block lists its own, and a player whose sheet lists none has the system's starting ones (`modules.combat.attacks`: a sword and a bow, a knife and a pistol). Ammunition is a sheet resource (AT5).
- **Armour isn't an item:** the d20's is `10 + mod(DEX)`, waiting for this epic.
- **A chest or shelf** is an object with a `container` (L-926): it opens, locks and is searched, but what it holds is a line of text.
- **AP** (L-830) already prices picking up, handing over or using an object (`object`, 5), and replaced `speed`.
- No weight, value or slots exist. The GM mentions items freely in narration, and nothing records them.

---

## 3. Gap sheet

Settled with the user through the trade questionnaire (2026-10-11), with a follow-up on order. Items marked † took the recommendation without a question of their own.

| ID       | Question                | Decision                                                                                                                               |
| -------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **IV1**  | Item kinds              | **Weapon, armour and clothing, tool, consumable, key, document, treasure, trade goods, other.** A world can add kinds. L-760 adds coin |
| **IV2**  | Over the carrying limit | **Half speed up to twice the limit; nothing more can be picked up beyond that**                                                        |
| **IV3**  | Limit and units         | **A limit set per world, in the world's unit (lb or kg).** A character can have their own                                              |
| **IV4**  | Slots                   | **Main hand, off hand, body, head, feet, cloak, neck, two rings, belt**                                                                |
| **IV5**  | What equipping does     | **The GM is told what you wear and wield**, and narrates with it. Numbers come with combat (L-202)                                     |
| **IV6**  | Containers              | **One level** (no bags in bags), each with a capacity. In the world they can be locked                                                 |
| **IV7**  | Items in the world      | **On battle-map squares** (markers once seen), **in containers on maps**, and **carried by characters**                                |
| **IV8**  | Items the GM invents    | **Freely, at any value**, as soft items on the save                                                                                    |
| **IV9**  | Item art                | **Catalog items can have a studio image** (kind `item`), shown as their icon. Counts toward grading                                    |
| **IV10** | The panel               | **A grid of icons with a weight bar, slots beside a figure, containers in tabs**                                                       |
| **IV11** | Actions shipped         | **Pick up, drop, equip and unequip, put in and take out of containers.** Give, use, search and read come later                         |
| **IV12** | Today's inventories     | **Each name becomes a soft item on the save**; keys keep opening their doors                                                           |
| **O1**   | Order                   | **This epic first**, then currency, then businesses                                                                                    |
| **O3**   | Item art in grading     | **Yes:** catalog items with art (world, 5)                                                                                             |
| **O4**   | Exit criterion          | **As in #530** (§5)                                                                                                                    |

### 3.1 Refreshed (2026-12-27)

Put to the user before L-771. Items marked † took the recommendation without a question of their own. Where one departs from §3, this one holds.

- **RI1 — What gear does** (replaces IV5): **weapons and armour count.** A wielded weapon gives its attack, and worn gear changes the sheet. Without the sword there is no sword attack.
- **RI2 — Where items are defined: in each world's catalog only.** Systems define no items. A weapon's formulas are checked against the world's system. _(Departed from the recommended basic list per system.)_
- **RI3 — A world with no starting gear: unarmed.** The systems' starting attacks go when gear counts (L-777), so a player in such a world has only the unarmed attack until its gear is set. _(Departed from the recommended fallback to the built-in attacks.)_
- **RI4 — Using items** (extends IV11): **consumables, ammunition as items, and reading documents** are in this epic. Giving an item to someone was not chosen and stays later.
- **RI5 — The fallen** (replaces IV7's "taken only by story or trade"): **anyone down or dead can be searched** like an open chest, for what they carried. In a guard's sight it is theft, unless they were an outlaw.
- **RI6 — Changing gear in a fight** (replaces "equip is free"): **hands cost AP, armour waits.** Drawing or swapping costs 3 AP, which a system can change; body armour can't be changed in a fight. Out of one, everything is free.
- **RI7 — The carrying limit** (refines IV3): **a number, or a formula over the sheet, per world**, or none. Over it, moving costs double; at twice it, nothing more can be picked up.
- **RI8 — Which worlds get catalogs: The Border March first**, for the hand test, **then The Corpse Tide and Nisia** in the epic's last story.
- **RI9 † — Starting gear before gear counts:** because of RI3, The Corpse Tide and Nisia are given their **starting gear before L-777 is deployed**, so nobody is left unarmed. Their full catalogs still wait for RI8.
- **RI10 † — Saves already begun** are given their world's starting gear once, on the first turn after it is set.
- **RI11 † — Containers are L-926's objects:** a container's `items` join its text, and there is no separate `map.containers` list.
- **RI12 † — Keys:** a lock's `key` names a catalog item's id, or a name as today. This replaces the item's `opens`, so a lock is described in one place.
- **RI13 † — Taking what is someone's:** an item or container may have an `owner`, and taking from it is a crime that guards in sight answer (L-753).
- **RI14 † — Items the GM invents** (IV8) carry no numbers of their own. The GM may hand over a catalog item, numbers and all, but not a `unique` one that is elsewhere.
- **RI15 † — Slots are a setting:** the ten of IV4 by default, and a system may give its own list, since a cloak and a belt aren't every genre's.
- **RI16 † — Tested by hand** in a story of its own, on The Border March, as L-756 was.
- **RI17 — Picking up** (from the hand test, 2026-12-29; replaces the `object` cost in §4.6): **1 AP a thing**, a stack as one, set by the system's `take` cost. **Everything at once** is offered where there are several, and costs no more than five things do. Searching and putting away keep the `object` cost.

---

## 4. Design

### 4.1 The catalog

- **Where:** a world's `items` subcollection.
- **An item:** `{ id, name, kind, description, value, weight, stackable, slot?, hands?, unique?, imageId?, capacity?, attack?, modifiers?, ammo?, use?, text? }`.
  - `value` is in the world's smallest money unit (L-760). It is 0 until a currency exists.
  - `weight` is in the world's unit.
  - `slot` is one of the system's slots (RI15). `hands: 2` fills both hands.
  - `capacity` (a weight) makes the item a container.
  - `attack` is an attack as sheets have them (`combat/attacks.js`), with `ammo` naming the catalog item it uses up.
  - `modifiers` add to what the sheet works out (`{ Armour: '4' }`), as conditions' do.
  - `use` is what a consumable does: `{ restore?: { resource: formula }, effect?, clears?: [conditionId], ap? }`.
  - `text` is what a document says.
- **Checked against the world's system** when saved. If the system changes, an item that no longer fits is listed as a misfit and gives no numbers until it is fixed, as sheets are.
- **Kinds:** IV1's, and a world adds its own in `world.itemKinds`.
- **Carrying (RI7):** `world.carry: { unit: 'lb' | 'kg', limit }`, `limit` a number, a formula or null. A character may set `carryLimit`.
- **Starting gear:** `world.rules.startingItems: [{ itemId, qty, slot? }]`, given to a new character, equipped where a slot is named.

### 4.2 The items module

`functions/loom-modules/items/`, with its settings in a system's `modules.items`: `{ slots? }`. `false` leaves it off: items are carried and described, but give no numbers. `equip` (3) joins `ap.costs`. It is tested with both built-ins, a d20 and a dice pool.

- **Attacks:** the sheet's own (a claw, a premade's), then each wielded weapon's, then unarmed. `modules.combat.attacks` is retired: still accepted, no longer read, with a warning when a system gives it, as `economy` was.
- **Ammunition:** a shot uses one from the pack, and with none left the attack is refused. A stat block may still use a resource.
- **Everyone else** keeps the attacks on their sheet or stat block. What they carry is what can be taken from them, and changes nothing in how they fight.
- **As built (L-777):** `items/gear.js` works what is worn and wielded into the sheet each time a save is read, so putting a sword away is enough to lose its attack. An `attack` counts from any slot, not only a hand, so something worn can strike (Nisia's Starflare, at the neck). Two of the same weapon are one attack. Off their turn, a player strikes with a wielded weapon, else unarmed.

### 4.3 What a save holds

- **The inventory** moves to `save.character.items: [{ id, itemId? , soft?, qty, where }]`.
  - Each entry is either a catalog item (`itemId`) or a soft item (`soft: { name, kind, value, weight, description }`).
  - `where` is `pack`, a slot, or the id of a carried container.
- **Weight** is the sum of everything carried.
  - Over the limit, the `move` and `difficult` costs double (RI7). Journeys aren't slowed.
  - At twice the limit, pick-ups are refused with a reason. With AP off, that refusal is the only effect.
- **Migration (IV12):** each name in an old `inventory` becomes a soft item (kind `other`, value 0, weight 0) in the pack, still matched by name.
- **Starting gear (RI10)** is given once, marked by `save.character.geared`.
- **Being robbed** (L-827) takes everything, worn and wielded too.

### 4.4 Items in the world

- **On maps:** `items` joins a map's geometry lists: `{ id, itemId | soft, qty, at, owner? }`, `at` in feet, drawn as markers once their square has been seen. They can be hidden (L-927) and found.
- **In containers (RI11):** an object's `container` gains `items` and `owner`. Its `contents` text stays, for what isn't worth listing.
- **Carried by people:** `carries: [{ itemId | soft, qty }]` on a character, a named stat block or a figure group (each figure has them).
- **The fallen (RI5):** someone down or dead opens as a container of what they carry. It is a crime (`other`) for the guards in sight, unless canon places them as hostile.
- **Per save:** what a save has taken or left is kept in `save.mapItems` (by map) and `save.carried` (by person), not in canon, as doors and fog are.
- **Dropping** leaves an item on your square. Off a battle map, it is left behind for good, after a confirm.

### 4.5 Over MCP

- **`add_items`, `update_item`, `retire_entity`, `list_items`:** the catalog. `copy_items` brings items from another of your worlds, checked against this one's system.
- **`set_map_items`:** items on a map. **`set_objects`** takes a container's `items`.
- **`update_character`, `set_stat_block`, `place_figures`:** gain `carries`.
- **`update_world`:** gains `carry`, `itemKinds` and `startingItems`.
- **Images:** `studio_assign` gains the `item` target.
- **`view_image`** of a grid draws item markers.
- **The work list** groups soft items worth adding to the catalog.

### 4.6 Actions and the GM

- **Click actions**, structured under L-740's rules, in the one registry (`actions.js`):
  - **Pick up:** from a square within reach, or from an open container. The `take` cost for each, or everything at once for five at most (RI17).
  - **Drop.** Free.
  - **Equip and unequip:** the `equip` cost in a fight, body armour refused there (RI6); free out of one.
  - **Put in / take out:** between your pack, your containers and an open container beside you. The `object` cost to put in one in the world, `take` to take out (RI17); free for your own.
  - **Search** someone down.
  - **Use** a consumable: its own `ap`, or the `object` cost. One is used up; one that would do nothing now is refused and kept (L-777).
  - **Read** a document: free, its text on a card.
- **Moving your own things isn't narrated:** like a step, it is applied at once with no call to the GM.
- **The GM:**
  - is told what you wear, wield and carry, and what lies in sight;
  - can add or remove items in the story through recorded changes, `itemChanges: [{ change: 'add' | 'remove', item, qty, reason }]`, which COMMIT checks and applies (RI14). Narration alone never changes what you carry. As built (L-776): what lies in sight is taken from where it lies, never doubled; a `unique` item that someone present carries is theirs to hand over, and then they have it no more; `dropped` leaves a thing where the player stands;
  - can invent soft items freely (IV8).

### 4.7 The panel

The Inventory panel joins the menu bar (L-720):

- a grid of icons with a weight bar (IV10);
- the slots beside a figure;
- each carried container as a tab;
- an item's card: its picture, description, weight, value and numbers, with its actions.

Icons are the item's studio image, or a built-in icon for its kind. Dragging moves items between pack, slots and containers; every move can also be made from the item's card, for touch and keyboard. What a server rule refuses, the panel shows as refused, with the reason.

### 4.8 Grading

This epic adds ([`the-loom-grading.md`](./the-loom-grading.md) §4.3):

- **World:**
  - an item catalog (15), whose weapons and armour fit the world's system (GR3) and which sets starting gear;
  - catalog items with art (5).
- **Point of interest and place in town:** items to find, on its battle map or in its containers (10).
- **Battle map:** items or filled containers on it (10).
- **Character:** carries something (10, shared with "sells" from L-780).

They go in with L-773, when all of them can be met.

### 4.9 The other two worlds' catalogs (L-779)

Written over MCP on 2026-12-30, into the published worlds. Both meet the item catalog criterion with no misfits, and each one's starting gear gives an attack that works.

- **The Corpse Tide** (`corpse-tide-d20`): 75 items, on 25 of its own maps, carried by 16 stat blocks and 28 notable people. It carries `10 * STR` lb. A new game starts with a sword in hand and a bow with 20 arrows.
- **Nisia** (`wanderlust`): 97 items, on all 30 of its own maps, carried by its 4 stat blocks, 5 figure groups and everyone else who has a name. It carries `10 * RESOLVE` lb. Its weapons don't kill, as fits a world with death off, and a new game starts with the Starflare worn, which strikes from the neck.
- **Keys** are named as the locked doors and chests name them (RI12), and each is somewhere a player can find it.
- **Maps made from templates** hold no items, since every place that uses one would have the same things.
- **Values are 0** until a currency exists (§4.1). Nisia's money is already items (Stapland silver, filed imperial silver, Sudbuse slate-money), for L-761 to make coins of.
- **No item has a picture yet**, so the art criterion (5) is unmet in both.

---

## 5. Exit criterion

A player picks up a sword from the floor of a battle map, equips it, and puts a rope in their pack. Both are still there after a session gap, with the right weight.

**Refreshed (RI1, RI4, RI5):** on The Border March, on a desktop and an iPad, the player also fights with that sword and has no sword attack once it is put away; puts on armour and is harder to hit; shoots until the arrows run out; drinks a potion; opens a locked door with a key they found; and searches a fallen bandit.

---

## 6. Sub-issues

Filed 2026-12-27, in build order. L-777 comes after the panel, so that nobody loses the built-in attacks before they can equip something.

| ID    | Story                                                                                                                                                                                                                    | Issue | Depends on                                                     | Model  |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- | -------------------------------------------------------------- | ------ |
| L-771 | **The catalog:** Each world has a catalog of items, written over the Cartographer connector: what an item is, what it weighs and is worth, and its numbers in the world's own game system. Nothing in play reads it yet. | #1105 | —                                                              | Sonnet |
| L-772 | **A save's items:** A save holds real items instead of a list of names: how many, where each is worn or packed, and what it all weighs. Attacks still come from the system until L-777.                                  | #1106 | L-771                                                          | Opus   |
| L-773 | **Items in the world:** Items lie on maps, sit in containers and are carried by people. What a save takes or leaves is kept on that save.                                                                                | #1107 | L-772                                                          | Opus   |
| L-774 | **Item actions:** The player picks up, drops, equips and stows things from the map's menu, searches the fallen, and reads what they find.                                                                                | #1108 | L-773                                                          | Opus   |
| L-775 | **The Inventory panel:** The Inventory panel joins the menu bar: a grid of icons with a weight bar, slots beside a figure, and a tab for each container.                                                                 | #1109 | L-774                                                          | Sonnet |
| L-776 | **The GM and items:** The GM knows what the player wears, wields and carries, and can give or take things in the story, only through changes the server checks and records.                                              | #1110 | L-774                                                          | Sonnet |
| L-777 | **Gear that counts:** A wielded weapon gives its attack, armour changes the sheet, shots use up arrows and potions work. The systems' built-in starting attacks are retired.                                             | #1111 | L-775, L-776; starting gear set in every published world (RI9) | Opus   |
| L-778 | **Testing L-770 by hand:** The epic's refreshed exit criterion, played on The Border March. Claude writes its full catalog over the Cartographer connector, and the owner plays it.                                      | #1112 | L-777, deployed                                                | Sonnet |
| L-779 | **Catalogs for The Corpse Tide and Nisia:** The two other worlds get full catalogs, once the hand test has settled what a good one needs.                                                                                | #1113 | L-778                                                          | Sonnet |

---

## 7. Later

- **Giving an item to someone** (RI4), beyond asking for it in words.
- **Carried light** (`light` on an item): L-983, sprawling dungeons.
- **Coins** (L-760) and **shops** (L-780), next in Phase 8.
- **Crafting**, durability, and what overloading does to journeys.
