# The Loom — Currency — Design Document v0.1

**Status:** **Shipped (2026-12-31)**; decided 2026-10-11; **refreshed 2026-12-30** (§3.1), since items, custom actions and the GM's recorded changes have all shipped since. Sub-issues L-761 to L-766 filed (§6). **L-761 built 2026-12-30:** a world's coins and starting money, over MCP. **L-762 built 2026-12-30:** paying with change, and actions with a price. **L-763 built 2026-12-30:** money from the story. **L-764 built 2026-12-30:** showing money. **L-765 done 2026-12-30:** the three worlds' coins and values (§4.7). **L-766 played 2026-12-30:** all passed but the reward. Captain Morrow, asked for one, never answered (#1146); once that was fixed she answered on 2026-12-31, and refused, since nothing in the world promised one. Being paid for a job moves to L-990 ([`quests.md`](./quests.md)), whose terms the rules pay.
**Project:** Olympus (`olympus-dfa00`)
**Epic:** L-760 (#529)
**Phase:** 8 — People and trade ([`roadmap.md`](./roadmap.md) §4). **Second of the trade epics:** after inventory (L-770), before businesses (L-780).
**Depends on:** L-770 (#530): coins are items.
**Related:** [`inventory.md`](./inventory.md), [`businesses.md`](./businesses.md)

---

## 1. Purpose

Money becomes real.

- **Each world names its own coins.** For example, 10 copper make a silver and 20 silver make a crown.
- **Coins are items.** They stack, weigh something, and can be dropped or stolen.
- **Everyone has a purse:** the player and every character.
- **Paying** uses the fewest coins, and change comes back. Actions can have a price.
- **Amounts** show broken into coins: "2 crowns, 3 silver, 4 copper".
- **The GM can move any amount in the story**, but only as changes the server applies and records. Narration alone never changes a purse.

---

## 2. What there is today

- There is no money in the game state. The GM mentions coins in narration only.
- **Items (L-770) shipped 2026-12-30:** the catalog, stacks, weight, containers, what people carry, searching the fallen, and `itemChanges`, by which the GM gives and takes things. Coins get all of it by being items. Every item's `value` is 0.
- **Custom actions (L-743)** have no price: Mag Arden's mending in The Border March costs "one copper" only in its words.
- **Nisia already carries money** as treasure: Stapland pennies on most of its people, filed imperial silver, and Sudbuse's slate-money.
- **`words.currency`** in a system ("Gold", "Credits") is read by nothing.

---

## 3. Gap sheet

Settled with the user through the trade questionnaire (2026-10-11), with follow-ups on order, the GM and change. Items marked † took the recommendation without a question of their own.

| ID      | Question                    | Decision                                                                                                                                                                           |
| ------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CU1** | How denominations relate    | **Whole-number ratios set per world** (10 copper to a silver, 20 silver to a crown)                                                                                                |
| **CU2** | How amounts show            | **Broken into denominations:** "2 crowns, 3 silver, 4 copper"                                                                                                                      |
| **CU3** | Are coins things you carry? | **Yes: coins are items**, one stackable catalog item per denomination, with weight. They can be dropped or stolen. This replaces the intake's single amount on the save            |
| **CU4** | Who holds money             | **Everyone:** the player and every character carry coins                                                                                                                           |
| **CU5** | Money from the story        | **Any amount, but only as recorded changes:** the GM proposes a change (a reward, a fine, coins found), and the server applies and records it. Narration alone never changes money |
| **CU7** | Making change               | **Automatic:** a payment uses the fewest coins, and change comes back, as long as the other side has the coins                                                                     |
| †       | Starting money              | **Set per world** (intake), given as the fewest coins                                                                                                                              |
| **O2**  | Grading                     | **No criterion:** every world has money; it isn't richness                                                                                                                         |
| **O4**  | Exit criterion              | **As in #529** (§5)                                                                                                                                                                |

### 3.1 Refreshed (2026-12-30)

Put to the user before L-761. Items marked † took the recommendation without a question of their own. Where one departs from §3, this one holds.

- **RC1 — Other money: one currency per world, the rest are goods.** Foreign and local money (Nisia's imperial silver and slate-money) are items with a value. They can be handed over in the story or sold, but don't count in a purse and never come back as change.
- **RC2 — Change** (refines CU7): **only shops run short.** In the story people always have the change or the reward: their own coins go first, and the world makes up the rest. A shop's till is strict (L-780), and the smallest overpayment is offered there, not here. The player never pays more than they have.
- **RC3 — Paying before shops: in words, and by priced actions.** A custom action can have a real price. There is no "Give money" on every person's menu.
- **RC4 — When the GM may take money** (refines CU5): **once agreed, or by force or law.** A price is named first, and taken only when the player has said they'll pay it. Fines, tolls they were told of, and thieves take it without asking. Every change shows as a line.
- **RC5 † — Money has one path:** `moneyChanges`. An `itemChanges` that names a coin becomes one, so nothing is paid twice.
- **RC6 — Starting money** (refines the intake's): **about a week of food and beds in The Border March and The Corpse Tide, and none in Nisia**, where a star falls with only its Ledger. Saves already begun are given it once, as starting gear was (RI10).
- **RC7 † — An item already in the catalog can become a coin**, keeping its id and where it is placed. Nisia's Stapland penny does.
- **RC8 — The coins of the three worlds:** as §4.7. They can be changed later without a deploy.
- **RC9 — Values: every item in all three worlds, in this epic**, so the GM prices things sensibly now and shops have them ready.
- **RC10 † — Tested by hand** in a story of its own, on The Border March, as L-770 was.
- **RC11 † — The GM names coins, not sums:** "1 crown, 3 shillings", which the server adds up, since a model's arithmetic isn't to be trusted.
- **RC12 † — `words.currency` is retired:** still accepted, never read. The world names its money.

---

## 4. Design

### 4.1 A world's currency

- **`world.currency`** is `{ denominations: [{ itemId, name, plural }], starting }`. `name` and `plural` are what an amount calls the coin ("3 pennies"), apart from the item's own name ("Stapland silver penny"). A world without a currency has no money, and plays as before.
  - Each coin is a catalog item of the new kind `coin`: stackable, with its value, weight and picture as any item's, and nothing worn, wielded or used. Its worth is kept only there. A soft item can't be a coin.
  - Values are in the smallest coin, which is worth 1, and each is a whole multiple of the next smaller (CU1).
  - `starting` is an amount in the smallest coin.
- **`set_currency`** (MCP) sets it, making each coin's item or taking over one there is (RC7). A coin's kind and value change only through it, and a coin can't be retired while it is one. One left out of the list goes back to being treasure, worth what it was. `copy_items` leaves another world's coins behind.
- **Prices and values** everywhere are amounts in the smallest coin.
- **One module** (`functions/loom-canon/currency.js`) turns an amount into the fewest coins, and into words.

### 4.2 Purses

- **A purse** is every coin someone carries (CU3), in the pack or in a carried bag. The player's are in `save.character.items`. Someone else's are in their `carries`, and once a save changes them, in `save.carried`.
- **Coins received** join a stack of theirs, else go in the pack.
- **Starting money** is given as the fewest coins, once, marked on the save (`character.funded`) apart from `geared` (RC6).
- **Coins count toward weight**, and can be picked up, dropped, robbed and searched for, like any item.

### 4.3 Paying and change

- **`pay(from, to, amount)`** takes the fewest coins that cover the amount, and gives back change.
  - **In the story** (RC2) the exact amount always changes hands: change comes from the payee's coins, then from the world.
  - **Strict**, for a till: change comes from the payee's coins only, else the smallest overpayment is returned as an offer. Built and tested in L-762, first used by L-783.
  - If the player can't cover it, it is refused with what's missing.
  - **Which coins (L-762):** when the two can settle it exactly with what they have, the way in which the fewest coins change hands. Only when they can't does the world make change, and then as little as possible.
- **What someone is paid** is on them afterwards.
- **Every payment is recorded** on the turn: who, to whom, the coins each way, and why.

### 4.4 Actions with a price

- **A custom action** (L-743), or one a type gives (L-754), may have `price: { amount, to? }`, paid to the person it is on, else to `to`, else to nobody.
- **A type's** is `interactionPrices: { interaction: amount }` in `set_npc_types`, paid to the person asked.
- **On the menu** the price shows in coins, beside any AP. When the player can't afford it, it is greyed with the reason. This is an exception to C9 (hidden when not possible), since a price is worth knowing.
- **ADJUDICATE** checks it before AP is spent. The rules take it, NARRATE is told it is paid, and the story can't charge for it again: COMMIT refuses to move more money that turn.

### 4.5 Money from the story

- **`moneyChanges: [{ from?, to?, coins: { [itemId]: n }, reason, by }]`** from NARRATE (CU5, RC11), for a reward, a fare, a fine, a theft or coins found. `by` is `agreed`, `force` or `law`, when the player pays.
- **INTERPRET marks** when the player's action agrees to pay, as it marks crimes (L-753).
- **COMMIT** checks each, then applies it with `pay`:
  - `agreed` needs INTERPRET's mark, or it is refused, so asking a price costs nothing (RC4);
  - `force` and `law` take no more than the player has;
  - a gift or a reward always arrives (RC2), but what is stolen from someone is only what they really carry;
  - coins lying in sight are taken from where they lie, never doubled, as items are.
  - when a price goes unpaid, nothing is handed over that turn either (L-763), or a refused payment would make its goods free.
- **Paying needs no roll** (L-763): the verb `pay` and its like just happen, within talking distance. Persuading someone with coins still rolls.
- **NARRATE is told whether the player agrees to pay** this turn, so its story matches what COMMIT will do.
- **No other path:** narration that mentions money without a change moves nothing.
- **What the prompts are told:** the player's purse, the world's coins and their ratios, and the values of the items NARRATE may hand over.

### 4.6 Showing money

- **The Inventory panel** shows the purse total in coins (CU2), above the stacks.
- **An item's card** gives its worth in coins, and a coin's in the next smaller.
- **The narration and the journal** show each change as a small line ("You paid 3 silver pennies to Edda").
- **Other people's purses** aren't shown, but for someone searched.

### 4.7 The three worlds' coins

- **The Border March:** copper; silver penny (10 coppers); gold crown (20 silver pennies).
- **The Corpse Tide:** copper bit; silver mark (10 copper bits); gold crown (10 silver marks). Its text names no coin, so these are new.
- **Nisia:** penny (today's Stapland penny); shilling (12 pennies); crown (5 shillings).

**As set (L-765, 2026-12-30).** Values are in each world's smallest coin.

- **The Border March** starts a character with 45 coppers (4 silver pennies, 5 coppers), about a week at 6 a day. Coins are on 20 of its people, on the figures of nine maps, and in a keg, two bone piles and the Fallen Oak's hidden cache. Mag Arden sharpens a blade for 1 copper, or for a goblin ear (an action of its own). The Drowned Rat's dice game has no price: a priced action moves no other money that turn, and the game has to pay out winnings.
- **The Corpse Tide** starts one with 85 copper bits (8 silver marks, 5 copper bits), since prices are high there. Coins are on 26 of its 28 people (not Elder Thalion or Elder Rowan), on 14 stat blocks, on the lost adventurers of Shadowfen, and in eight chests. It has no custom actions, so nothing to price.
- **Nisia** starts one with nothing. The Stapland penny kept its id and its 562 places; the shilling and crown are new, and on nobody yet, so they come up only as change. Filed imperial silver is worth 24 pennies, slate-money 1, a silver ingot 1,200 and a Cedar Guild debt-note 12, all goods that don't count in a purse. None of its places or maps has a custom action.

**Can't be bought** (worth 0):

- **The Border March (9):** the back-room, bone-door and shackle keys; Hobb's list, Rennick's letter, Aldric's orders and Odo's note; the saint's medal; sling stones.
- **The Corpse Tide (17):** the harbour strongbox key, Lyra's case key and the High Priestess's key; the Lastwall night reports, Old Garrett's tally stick, the Precursor tablets, the rubbings of the desert carvings, Sister Maren's Book of Names, Thalion's records, the court mages' notes, the dismissed scout's report, the granary ledger, the priest's diary, the record of volunteers and the ritual fragments; the King's Seal; the First Caster's Chain.
- **Nisia (44):**
  - its 14 keys;
  - 15 papers: the forester's log, the harbour ledger, the leaf from the Drowned Register, the lost dispatch case, the barge manifests, the message out of a loaf, Old Tobin's moon tables, Pip's notebook, Sir Edric Hale's letters, the surveyor's notebook, the drowned ledger, the gaol book, the King's notes, the Lord Treasurer's private tally and Wenna's lantern tally;
  - what a star brings with it: the Wanderlust Ledger and the starflare;
  - the Wonders' gifts: the bead of living amber, the empty star-jar, the moonrise pearl, the raindrop that never lands, the sky-whale's feather, the windfall seed, your own sack and afternoon-dust;
  - forged slate-money, the votive ship, the old imperial sword, the pitch-bottomed measure, and resin tears, which the tappers won't sell.

---

## 5. Exit criterion

A player pays a ferryman in the world's own coin, and the purse is right on the next session.

**Refreshed (RC2–RC4):** on The Border March, on a desktop and an iPad, the player also pays Mag Arden for mending from the menu, and sees the price greyed when they can't afford it; asks someone a price and is charged nothing until they agree; pays with a large coin and gets change; is given a reward; and finds coins on a fallen bandit.

---

## 6. Sub-issues

Filed 2026-12-30, in build order.

| ID    | Story                                                                                                                                                                    | Issue | Depends on      | Model  |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- | --------------- | ------ |
| L-761 | **A world's currency:** Each world names its own coins, written over the Cartographer connector, and a character can start with money. Nothing in play spends it yet.    | #1134 | L-771           | Sonnet |
| L-762 | **Paying, and actions with a price:** Money moves from one purse to another with change, and a custom action can have a real price, shown on the menu and taken exactly. | #1135 | L-761           | Opus   |
| L-763 | **Money from the story:** The GM can move money in the story: a reward, a fare, a fine, a theft. Only through changes the server checks and records.                     | #1136 | L-762           | Opus   |
| L-764 | **Showing money:** The player sees their purse, what things are worth in the world's own coins, and every change to their money.                                         | #1137 | L-763, L-775    | Sonnet |
| L-765 | **Coins and values in the three worlds:** The Border March, The Corpse Tide and Nisia get their coins, starting money, purses, and a worth for every item.               | #1138 | L-764, deployed | Sonnet |
| L-766 | **Testing L-760 by hand:** The epic's refreshed exit criterion, played on The Border March.                                                                              | #1139 | L-765           | Sonnet |

---

## 7. Later

- **A currency per realm**, with exchange rates (not chosen, RC1).
- **"Give money"** on a person's menu, for tips and alms (not chosen, RC3).
- **Tills that run out** and the overpayment offer: L-783, with shops.
