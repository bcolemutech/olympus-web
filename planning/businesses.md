# The Loom — Businesses — Design Document v0.1

**Status:** Decided (2026-10-11); **refreshed 2026-12-31** (§3.1), since types, items, coins, rests and priced actions have all shipped since. Sub-issues L-781 to L-788 filed (§6). **L-781 built 2026-12-31:** traders in a world, over MCP, with the trade module's settings and the grading criteria. **L-782 built 2026-12-31:** each game's stock, tills and opening hours. **L-783 built 2026-12-31:** the trade window. **L-784 built 2026-12-31:** buying in words, and haggling. **L-785 built 2027-01-01:** rooms, healing and small jobs, and the bed a long rest in town needs. **L-786 built 2027-01-01:** passage by ship. **L-787 written 2027-01-02:** traders in the three worlds (§4.7). L-788 is next.
**Project:** Olympus (`olympus-dfa00`)
**Epic:** L-780 (#531)
**Phase:** 8 — People and trade ([`roadmap.md`](./roadmap.md) §4). **Last of the trade epics.**
**Depends on:**

- L-770 (#530, items);
- L-760 (#529, coins and paying);
- L-750 (#528, proprietors' types);
- L-740 (#527, the click menu);
- L-370 (#421, game time), with L-374 (waiting and sleeping) and L-373 (travel).

**Related:** [`inventory.md`](./inventory.md), [`currency.md`](./currency.md), [`npc-types.md`](./npc-types.md), [`the-loom-grading.md`](./the-loom-grading.md)

---

## 1. Purpose

People trade.

- **Anyone can be a trader:** a smith at the fort gate, a landlord behind the bar, a stallholder with no name.
- **They sell from their stock** and buy anything at half its value, while their till can pay.
- **They offer services:** a room for the night, healing, small jobs, passage by ship.
- **They keep hours,** and their stock runs down and restocks on game time.
- **The trade window** is opened from their menu. Asking in words makes the same sale, by the same rules.
- **Defaults** come from the kind of place they are at, and Claude refines them.

---

## 2. What there is today (2026-12-31)

- **Types** (L-750): merchant, innkeeper, crafter and priest, each with hints from the kind of place. A merchant's rules say they haggle.
- **Items** (L-770): a catalog with values in all three worlds (L-765), carrying limits, and the Inventory panel with its cards and drag and drop.
- **Coins** (L-760): purses, change, and `pay` with a strict mode for tills, built and tested but not used yet.
- **The GM can already sell things in words** (L-763): it names a price, the player agrees, and it hands over an item from the catalog or one it made up. Nothing says what a trader really has, or keeps two prices the same.
- **Priced actions** (L-762): Mag Arden's sharpening, and a priced blessing that is words only.
- **Rests** (L-827): a long rest restores health, anywhere, for nothing. In a town nothing is dangerous, so a room for the night would add nothing.
- **Sailing** is as free as walking: a sea route is travelled like a road.
- **A place needn't have anyone in it.** Of Thornwall's five places, four are empty, its market among them. Mag Arden trades at a gate, and Hatham's chandlery is Old Tobin, in the net sheds.

---

## 3. Gap sheet

Settled with the user through the trade questionnaire (2026-10-11), plus the intake (2026-10-09). Items marked † were decided without a question of their own.

| ID      | Question                          | Decision                                                                                                                                                                                                   |
| ------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **BU1** | Defaults by place kind            | **Market** (general goods, food, trade goods), **tavern or inn** (food, drink, a room), **smithy** (weapons, armour, tools), **temple** (holy items), **specialist shop** (apothecary, bookseller, tailor) |
| **BU2** | Selling to a business             | **They buy anything, at a share of its value** (half by default), while their till can pay                                                                                                                 |
| **BU3** | Disposition and prices            | **No:** prices are fixed per item per business                                                                                                                                                             |
| **BU4** | Opening hours                     | **Defaults by kind, changeable per business:** shops 08–18, taverns 10–02, temples dawn to dusk. Closed means no trade                                                                                     |
| **BU5** | Restocking                        | **Per item:** each stocked item returns to its level daily or weekly; unique items never return. The till refills on the same schedule                                                                     |
| **BU6** | Stock across saves                | **Per save:** each game has its own stock and till. Shared stock is settled with multiplayer (Phase 4)                                                                                                     |
| **BU7** | Services shipped                  | **A room for the night, a meal or a drink, passage by ship**                                                                                                                                               |
| †       | Passage without a harbour default | Harbours aren't a default (BU1), so **passage is a service Claude adds** to a business, such as a captain at the docks                                                                                     |
| **BU8** | How trading looks                 | **A trade window:** their stock and prices beside your items, a basket, the total, Buy and Sell. The GM narrates the deal after                                                                            |
| **BU9** | Theft                             | **Later.** The locked stock makes room for it                                                                                                                                                              |
| **O4**  | Exit criterion                    | **As in #531** (§5)                                                                                                                                                                                        |

### 3.1 Refreshed (2026-12-31)

Put to the user before L-781. Items marked † took the recommendation without a question of their own. Where one departs from §3, this one holds.

- **RB1 — A shop belongs to the person who trades** (replaces "a place with a proprietor"). Anyone can have one, wherever they stand; a market can hold several; and unnamed figures can have one too. The kind of place still suggests what they sell (BU1).
- **RB2 — Buying in words is a real sale:** the shop's price, its stock and its till, as in the window. The GM can't sell what a trader hasn't got. Someone who isn't a trader can still sell a thing in the story, as now.
- **RB3 — Haggling: one roll, a small discount** (replaces BU3's "no"). Once a day with each trader. A success takes 10% off what they sell that day, a great success 20%, and a bad failure means no more haggling today. The rules set the numbers.
- **RB4 — A bed is needed in town.** In a settlement a long rest needs a room, or a bed someone offers. Outside, camping stays free, with its risks. A short rest is free anywhere.
- **RB5 — Sailing costs where someone sells it:** when a port has someone selling passage on that route, the player pays to sail. Where nobody does, it stays free, so no route breaks.
- **RB6 — Services: a room, healing, small jobs, and passage** (changes BU7). Healing restores health or clears a condition, by the rules potions use. A small job has only a story effect (sharpening a blade). Food and drink are items in stock, not a service. Hiring waits for companions (L-790).
- **RB7 — They buy anything at half value** (BU2, kept, now that the fallen can be searched), until the till is empty.
- **RB8 — Testing mode** (#1128: no damage, free buying, instant travel) comes later, not before shops.
- **RB9 † — Stock is a list of its own,** not a locked chest (replaces BU9's): traders stand on maps with no chest, or on no map. Theft from it stays later.
- **RB10 † — Where nobody in a settlement sells a room,** a long rest stays as it is today, so no world breaks before its inns are written.
- **RB11 † — A closed shop is shown, not hidden:** greyed, with when it opens, as a price that can't be paid is (L-762).
- **RB12 † — No AP, and never in a fight.** A deal takes five minutes of game time.
- **RB13 † — What isn't bought:** coins, things worth nothing, and what the trader couldn't pay a coin for. Whether goods were stolen isn't tracked.
- **RB14 † — Prices** are the item's value times the trader's own `markup` (1 unless set), or a price set for that item.
- **RB15 † — A module** (`functions/loom-modules/trade/`): its settings are the share they buy at, the haggling check and its discounts, and whether a bed is needed in town. Tested on both built-in systems.
- **RB16 † — A world with no money** has no trade.
- **RB17 † — The three worlds' traders, and a test by hand,** are stories of their own, as in L-760 and L-770.

---

## 4. Design

### 4.1 A trader

- **`business`** on a character, or on a group of figures on a battle map (each figure has its own stock):
  - `kind`: market, tavern, smithy, temple or shop, with `name?` ("Tobin's chandlery");
  - `stock: [{ itemId, qty, price?, restock: 'daily' | 'weekly' | null }]`;
  - `markup?` (Thornwall's prices are high) and `buyShare?`, over the module's;
  - `till`, an amount;
  - `services: [{ id, kind: 'room' | 'healing' | 'job' | 'passage', label, price, … }]` (§4.5);
  - `hours: { open, close } | 'dawn-dusk'`, by default its kind's.
- **Checked when set:** every item exists, isn't a coin and has a price; the till and prices are whole amounts; a passage's port is on a sea route from where they are; what healing restores fits the system.
- **`functions/loom-canon/business.js`** holds this, pure.
- **As built (L-781):**
  - A passage may go to any place that sea routes reach from where the trader is, in one leg or several. Figures on a map that several places share must be able to sail there from each.
  - A price of zero is refused, so what is worth nothing needs a price of its own. A unique item never restocks, and counts as being where it is for sale.
  - `restock`, left out, is daily for consumables and weekly for the rest.
  - Hours are whole hours. The kind's hours aren't stored, so a change of kind changes them.
  - Haggling: a success at a cost takes 10% off too, unless the system says otherwise.

### 4.2 Defaults and MCP

- **`set_business`** sets, changes or removes one, for a character or a figure group. With `fromDefaults` it is filled from the kind of place they are at, else from their type, using items of the world's catalog:

  | Kind            | Sells (item kinds)               | Services    | Hours        |
  | --------------- | -------------------------------- | ----------- | ------------ |
  | Market          | trade goods, tools, consumables  | —           | 08–18        |
  | Tavern or inn   | consumables that are food, drink | room        | 10–02        |
  | Smithy          | weapons, armour, tools           | a small job | 08–18        |
  | Temple          | consumables that heal            | healing     | dawn to dusk |
  | Specialist shop | nothing until told               | —           | 08–18        |

  It answers with what it chose, for Claude to refine. A world's food and drink can't be told from its potions by kind, so taverns and temples want a second look. As built, a tavern gets the consumables with no effect in the rules, where there are any, and a temple those that heal; services are priced from the coins and the catalog, and the till could buy the stock back at the trader's share.

- **`get_character`, `get_battle_map` and `list_work`** show traders. The work list names places whose kind suggests a trader and have none, and traders with nothing to sell.

### 4.3 In a save

- **`save.businesses[key] = { stock, till, sold?, restockedAt, haggled? }`**, made from canon at the first deal. `key` is the character's id, or for a figure the place and the figure, since a generic map serves several places.
- **Restock (BU5):** when the player next looks, everything due by the clock since `restockedAt` is back at canon's level, and so is the till. A thing sold to them is theirs to sell on until the next weekly restock. Unique items never return.
- **An author's later change** to a published world reaches a shop at its next restock.
- **Hours (BU4):** closed, Trade and services are greyed with when they open (RB11), and the GM is told it is shut.
- **A trader who is down, dead, hostile or has fled** doesn't trade.
- **As built (L-782; `functions/loom-modules/trade/shops.js`):**
  - The record is made at the first deal, not at a look, and time is worked out from the clock when someone looks. So looking writes nothing, and a shop nobody has dealt with follows its author at once.
  - `restockedAt` is `{ daily, weekly }`, since the two run out at different times. Each is counted from the first deal after it was last full: what is bought is back at most a day, or a week, later.
  - The till is back daily. More of a daily thing sold to them stays until the week is out.
  - `sold` counts what never restocks. Sold back to them, a unique item is theirs again for good.
  - While a unique item is for sale, the GM can't hand it out.
  - Hours are given as a part of the day and how long until then ("in the morning, in about 3 hours"), since the game shows no clock times.

### 4.4 Trading

- **Trade** is in the trader's menu (L-741), within talking distance (6 squares).
- **The window** is built from the Inventory panel's own parts: their stock with prices beside the player's things with what they would fetch, a basket each way, the total in coins, the weight after, and Buy and Sell as one deal. On a phone, two tabs.
- **Confirming** sends `{ verb: 'trade', with, buy: [{ item, qty }], sell: [{ entry, qty }], total }`. The server works the sum out again, and a `total` that has changed (a restock, the shop shutting) is shown for a new yes.
- **The rules** check stock, hours, reach, the purse and the carrying limit, then move the items and the coins by strict `pay`. When the till can't make change, the smallest overpayment is offered. When it can't pay for what is sold, the deal says how much it can.
- **The GM tells the deal briefly** (BU8), one call for the whole basket, told that it is settled: it can't change a price, hand over more or charge again. Without the model, the rules' own line stands.
- **In words (RB2):** INTERPRET marks an action that buys from or sells to a trader (`params.trade`), with what and how many, matched to the stock by the rules.
  - A clear request ("I'll take the shortbow") makes the deal, which NARRATE then tells.
  - Something they haven't got is refused in the story: NARRATE is told what they do have.
  - Asking what they sell or what it costs is talk: NARRATE is told the stock and prices.
- **The GM's own path is closed for traders:** COMMIT refuses an agreed payment to a trader with goods handed over in the same turn. Gifts, rewards, fines and robbery stay as they are.
- **As built (L-783; `functions/loom-turn/trading.js`, `public/apps/loom/js/trade.js`):**
  - A till is an amount, not a count of coins. It is held as a shopkeeper would hold it, plenty of small change and the rest in larger coins, so change runs short only when the till hasn't that much.
  - An overpayment that is agreed to goes in the till. It is sent as `pay` beside the `total`, so a price can't change under it.
  - A trader pays half rounded down, so what is worth a single coin isn't bought.
  - The goods and prices are sent to the page only when the player could deal: open, in sight, within 6 squares and out of a fight.
  - The turn of a deal takes no item or money changes from the GM at all.
  - Conditions tick for the five minutes, as they do for a wait.
  - Dragging was left out: each thing has − and +, or a number typed.
- **Haggling (RB3):** in the window, or in words. A check the system's settings name (d20: Persuasion, Moderate; the dice pool: its nearest), rolled on a card as any is. The discount holds for that trader until midnight.
- **As built (L-784; `trading.js` `typed`, `haggling`, `waresSection`):**
  - INTERPRET is given the stock of up to four traders in sight, with ids, and names what is wanted. The rules match a name too, whole first, then by its words. A name that fits two things, or "it", is asked about and spends nothing.
  - What a trader hasn't got, the player can't afford, or shut hours, is told by the trader. Too far off, or in a fight, is turned down plainly.
  - A suggestion to buy, or a till without change, shows a card with what it comes to, for a yes.
  - NARRATE is told the stock only of the trader the player is speaking to; of the others, only that what they sell is the rules'.
  - COMMIT refuses an agreed payment to a trader only when goods are handed over in the same turn. Paying one for something that isn't goods stands (an offering, a bribe); a bed isn't among them (L-785).
  - A roll costs no AP and no time. Lost, it is still the day's one try, so a bad failure is no worse than a plain one. The discount is on what they sell only, rounded to the nearest coin, never below one.

### 4.5 Services

Listed under the goods in the trade window, and each in the trader's menu.

- **A room** `{ price }`: paid, then a long rest there, until morning at the earliest. Or paid now and slept in later that night.
- **The bed rule (RB4):** in a settlement where someone sells a room, a long rest is refused without one, saying who has rooms and what they cost. A bed offered in the story counts: the GM records it (`bed: { by, reason }`), good for that night. Nobody is stuck: a player with no money can camp outside the walls, or ask.
- **Healing** `{ price, use }`: `use` as a consumable's (L-777), `{ restore?, clears? }`. Refused, unpaid, when it would do nothing.
- **A small job** `{ price, rule }`: as a priced custom action (L-762), told by the GM, with no effect in the rules. Those already on a feature stay as they are.
- **Passage** `{ price, to }`: paid, then the journey by sea as today, with its time and its arrival. From a port where someone sells passage to that place, travelling there by sea asks for it, with the price; if they are shut, it says when they open.
- **As built (L-786; `functions/loom-turn/sailing.js`, `functions/loom-modules/trade/passage.js`):**
  - **Asked on a card.** A move by sea where passage is sold, from the map, in words or from a suggestion, shows its price first and goes nowhere. Do it pays and sails in one turn; anything else drops it. The model can't agree to a price.
  - **The card comes before the walk** to the quay, and the money is taken when they sail. He needn't be beside them, and a yes said while he was open holds though he shuts on the way.
  - **A journey of several legs** is asked about whole before it starts, each passage at the port it is sold at. One passage pays for as far along the sailing as it goes. Whoever would be shut when they get there is a refusal before setting out.
  - **Of several sellers,** the cheapest who is open. Haggling counts, on that day.
  - **From the captain,** in his menu or the trade window, the button says "Pay and sail" and they go at once; in words, a card first. His ship goes to ports they have never been to, by way of others, without going ashore at them, and not to a closed place. A move on the map or in words to such a port sails with him too.
  - **Only the port sold to is paid for.** A ship to Lirra by way of Keton doesn't make Keton dear: sell that too. Nor is the way back, unless someone sells it there.
  - **Across country,** a sea route it is sold along is left out of the ways planned, either way, so it is sailed from the port.
  - The map shows the price with the time: "about 5 hours by sea · passage 3 silver".
- **As built (L-785; `functions/loom-turn/services.js`, `functions/loom-modules/trade/beds.js`):**
  - `{ verb: 'service', with, id, price, pay? }`, paid as goods are: the same reach, hours and till, no AP and five minutes. Each has its own button, outside the basket, and haggling takes its share off it too.
  - A room is good to midday after the night, and is slept in where it was sold. Paying for it and sleeping are two steps: once it is theirs, the window and the menu offer "Sleep now", and the Character panel's Long rest works there.
  - **Sleeping in a bed** goes on to morning when 8 hours would end in the night. It counts the day since the last long rest by when they wake, so whoever slept till morning can sleep the next night; without this a room taken each evening would be refused every time.
  - A room isn't sold when they couldn't rest long again before it is up.
  - A bed the GM records is good anywhere in the settlement, from someone present or someone the world doesn't know, and only where one is needed. One paid for to a trader in the story isn't recorded, and the money stays.
  - A room's seller who is shut still counts for the rule, and the refusal says when they open. One who is dead, down or hostile doesn't.
  - Waiting ("sleep until dawn") restores nothing, so it needs no bed.
  - Healing and jobs the GM tells for money, where INTERPRET missed the mark, aren't refused at COMMIT: it can't tell them from an offering.

### 4.6 Grading

This epic adds ([`the-loom-grading.md`](./the-loom-grading.md) §4.3), in L-781:

- **Settlement:** traders for its size (10): a village 1, a tavern or a market; a town 3, with both; a city 5, adding a smithy and a temple; a great city 7. They count by kind, wherever in town they stand.
- **Place in town:** a trader where its kind suggests one (10).
- **Character:** selling something meets the criterion for carrying something (10).

As built (rubric 21): `settlement.traders`, half for how many and half for the kinds among them; `place.trader`; and `character.carries`, met by either. Only shops with something to sell count, a group of figures as one trader, and only on a place's own map. A world with no money, or whose rules leave trade off, isn't asked.

A new criterion lowers a world's score until its traders are written, in L-787.

### 4.7 The worlds' traders (L-787)

Written over the connector on 2027-01-02, into the live worlds. Somebody the world already had sells wherever that suits them; the rest are new people, each with a description, a type and a stat block. `list_work` with `need: "traders"` lists only the Fen Shrine, and no shop is a misfit.

**Scores.** Before is the last reading before L-781 added its criteria (2026-12-30).

- The Border March: 74.7 before, 73 with the criteria unmet, **74.6** now. It is 0.1 short: the Fen Shrine asks for a trader and has none.
- The Corpse Tide: 48.7 before, 48 unmet, **61.5** now, with its many new people and their types counted too.
- Nisia: 42.5 before, 41.7 unmet, **43.5** now.

**The Border March**

- **Millbrook:** Mag Arden (smithy), Odo Pell (the Drowned Rat, a room at 5 coppers), Lissa Thorne (market), Sister Merle (healing).
- **Fort Hollin:** Perrin Locke (market), Hanna Broad (the canteen). Nobody sells a room, on purpose, so a night at the fort stays free.
- **Ashford:** Old Tam (market).

**The Corpse Tide.** A new character has 85 bits.

- **Thornwall** asks half as much again (markup 1.5): Edda Marsh (tavern, a room at 15), Tobias Crane (market), Hild Ashgrove (smithy).
- **The other towns, cities and ports:** Crestport, Stormhaven, Driftwood Bay, Tidewatch, Seawall, Lighthouse Point, Aelindor, Goldcrest, Highfield, Ironhold, Khaz Morath, Refuge, Stonecross and Thornfield have what their size asks for.
- **Villages:** Ashford, Cinderfall, Deepdelve, Fernwood, Frostpeak, Greenhollow, Lastwall, Millhaven, Oakenford, Obsidian Rest, Raven's Roost and Willowmere have one each, Cinderfall two.
- **The Ember Faith Temple** has an acolyte who sells and heals.
- **Passage** is sold at all six ports, for 20 to 50 bits.
- **No room** at Refuge, Thornfield, Seawall, Tidewatch, Lighthouse Point or any village but Willowmere: nobody has a bed to spare, and a long rest there stays free.
- Sister Maren of Thornfield has no shop: she gives, and doesn't sell. Widow Aske sets bones there for money.

**Nisia.** A new character has no money at all, and nothing worth selling.

- **All 20 open settlements** have what their size asks for, from Skipton's one (Ilse Brannock's bench under the cedar) to Keton's seven.
- **Prices:** food, ribbons and candles are a penny, and every shop has something for 4 pence or less. Beds are 1 to 4 pence, apart from the Gilded Tally (12), a quiet room at the Crowned Goose (8) and a captain's bed at the Salt Crown (6).
- **Starting with nothing:** Bess Haddow, where the game starts, gives a stranger with no money a bed and a bowl for the asking, or for a hand with the work (her `rules`). Otherwise the first penny has to be earned or found.
- **No passage.** None of its open settlements has a sea route: they are joined by roads and trails. It waits for a port to open.

**No trader:** the Fen Shrine in The Border March. Its kind, a shrine, asks for one, but it is a cult's altar.

**In games already running:** a town where someone now sells a room needs a bed for a long rest, and The Corpse Tide's sea routes now cost money.

---

## 5. Exit criterion

A player buys a sword from the smith in the world's own coin; it lands in their inventory, and the shop's stock drops. Coming back at night, the shop is shut.

**Refreshed (RB1–RB7):** on The Border March, on a desktop and an iPad, the player also:

- asks Mag Arden in words for something she has, and gets it at the window's price, and for something she hasn't, and doesn't;
- haggles, and the lower price holds for the day;
- sells a bandit's sword at half its value, until the till can pay no more;
- is refused a long rest in Millbrook's street, takes a room at the Drowned Rat, and wakes healed;
- pays for healing;
- comes back days later to find the stock and the till restored.

Sailing is tried in a world with ports.

---

## 6. Sub-issues

Filed 2026-12-31, in build order.

| ID    | Story                                                                                                                                                                                        | Issue | Depends on   | Model  |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------ | ------ |
| L-781 | **Traders in a world:** Anyone in a world can be given a shop: what they sell, their prices, till, services and hours, written over the Cartographer connector. Nothing in play uses it yet. | #1149 | L-770, L-760 | Sonnet |
| L-782 | **Stock, tills and opening hours in a game:** Each game keeps its own stock and till for every trader, which restock on game time, and a shop knows when it is shut.                         | #1150 | L-781        | Opus   |
| L-783 | **The trade window:** The player buys and sells in one window, with a basket, a total in coins and change from a real till.                                                                  | #1151 | L-782        | Opus   |
| L-784 | **Buying in words, and haggling:** Asking a trader for something in words makes the same sale as the window, and one roll a day can bring the price down.                                    | #1152 | L-783        | Opus   |
| L-785 | **Rooms, healing and small jobs:** Traders sell services: a room for the night, which a long rest in town now needs, healing, and small jobs.                                                | #1153 | L-783        | Opus   |
| L-786 | **Passage by ship:** Where someone in port sells passage, the player pays to sail.                                                                                                           | #1154 | L-785        | Sonnet |
| L-787 | **Traders for the three worlds:** The Border March, The Corpse Tide and Nisia get their shops, inns, healers and captains.                                                                   | #1155 | L-786, live  | Sonnet |
| L-788 | **Testing L-780 by hand:** The epic's refreshed exit criterion, played on The Border March.                                                                                                  | #1156 | L-787        | Sonnet |

---

## 7. Later

- **Theft** from stock and tills (BU9).
- **Repairs and training** as services, once condition and trainers exist; **hiring**, with companions (L-790).
- **Traders who go home** when they shut: until L-790 moves people, they stay where they stand.
- **Prices that move** with the seasons, a war or how much the player sells.
- **Harbours** as a default business.
