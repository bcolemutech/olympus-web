# The Loom — NPC Types and Interactions — Design Document v0.1

**Status:** **Shipped (2026-12-27)**; decided 2026-10-11, **refreshed 2026-12-19** (§3.1), since Phase 7 shipped custom actions (L-743) and moved conversations to an epic of their own, and L-392 shipped wary figures. Sub-issues L-751 to L-756 filed as #1070–#1075 (§6). **L-751 built 2026-12-19:** types, a person's rules and laws in canon, `set_npc_types`, and grading at rubric 19. **L-752 built 2026-12-19:** the PEOPLE section and laws in NARRATE's prompt, types set aside per save. **L-753 built 2026-12-19:** INTERPRET marks crimes against the laws; guards in sight challenge, or turn hostile at violence, through wary figures; NARRATE narrates the response. **L-754 built 2026-12-19:** a type's interactions as custom actions in Talk, answered from canon lore the person would know, a rule overridable per type with `interactionRules`. **L-755 built 2026-12-20:** the People panel lists each person's types, primary first, with set-aside ones struck through and their reason; tokens on battle maps carry a type badge, sixteen monochrome icons drawn in code (`badges.js`). **L-756 under way 2026-12-20:** The Border March given types, laws, a racketeer type of its own and a watch at the Fort Gate; a custom action may carry the crime it is (`crime: { law, kind }`), so a theft can be done by a click. **L-757 and L-758 filed 2026-12-26** (#1099, #1100) from the hand test (§3.2): talking within 6 squares in sight, and climbing low obstacles. **L-757 and L-758 built 2026-12-26.** **L-756 passed 2026-12-27:** the exit criterion (§5) played by hand on The Border March.
**Project:** Olympus (`olympus-dfa00`)
**Epic:** L-750 (#528)
**Phase:** 8 — People and trade ([`roadmap.md`](./roadmap.md) §4)
**Depends on:** L-740 (#527, the click menu and custom actions), L-730 (#526, the People panel and tokens), both shipped 2026-12-05; L-392 (wary figures).
**Related:** [`click-actions.md`](./click-actions.md), [`portraits-and-tokens.md`](./portraits-and-tokens.md), [`the-loom-grading.md`](./the-loom-grading.md); L-760 to L-780 add the interactions that need money and items.

---

## 1. Purpose

Characters get types: innkeeper, guard, merchant, priest, and so on. A type does two things:

- **It says what the character offers.** These become actions in the click menu, each opening a conversation on that topic.
- **It says how the GM must play them.** Most rules are told to the GM. One is kept in code: a guard who sees a crime always responds.

There is a built-in set. Each world can rename or hide built-in types and add its own, and a character can have several. **Types are not a cage** (the user's note): when the story calls for it, the GM can set a character's type aside in one save, and its interactions and rules stop there.

---

## 2. What there is today

- **Characters** have a name, description, realm, home, place and position. The GM reads the description and improvises.
- **ADJUDICATE** applies a few hard rules from canon: blocked routes, required abilities, hostile realms. Everything else is narration.
- **L-740** (shipped) brought the click menu on every map (`public/apps/loom/js/actions.js`), Look and Enter, and **custom actions** (L-743): `{ id, label, category, rule, requires?, ap? }` on characters, places and features (`functions/loom-canon/custom-actions.js`), with reach checks (`functions/loom-turn/custom.js`) and the rule given to NARRATE. Talk stays light: one narrated turn; conversations are an epic of their own (CK3).
- **L-730** (shipped) brought portraits, tokens on every map and the People panel.
- **Wary figures** (L-392, `functions/loom-modules/combat/wary.js`): a character or figure group that challenges first (`challenge: { says, check? }`) and turns hostile when attacked, when the check fails, or by a trigger; a side turned in a save is `save.sides[id]`.
- **Figure groups** (L-824, `place_figures`): unnamed fighters from a stat block on a battle map ("Patron", "Dockside thug").
- **Lore entries** name the entities they concern, and retrieval already finds lore for the place and people in a scene.

---

## 3. Gap sheet

Settled with the user through a questionnaire (2026-10-11), with a follow-up on setting types aside. Items marked † took the recommendation without a question of their own.

### The types

| ID      | Question                 | Decision                                                                                                                                                                                                         |
| ------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **TY1** | The built-in types       | **Commoner, merchant, innkeeper, guard, priest, crafter, guide, mercenary, trainer, entertainer**                                                                                                                |
| **TY2** | Creatures and monsters   | **Not types:** a separate creature kind, with combat (L-202)                                                                                                                                                     |
| **TY3** | Other genres             | **A world can rename or hide built-in types, and add its own** (a guard becomes a "Constable"; a priest is hidden in a godless world)                                                                            |
| **TY4** | Several types            | **The first is the primary type**, shown first; all give their interactions and rules                                                                                                                            |
| **TY5** | Secret types             | **No:** all types are shown                                                                                                                                                                                      |
| **TY6** | Types that no longer fit | **Set aside in play, per save, by the GM**, with a reason. The type's interactions and rules, hard ones included, stop for that save, and the GM can restore it. Claude can still change types in canon over MCP |

### Interactions

| ID      | Question                | Decision                                                                                                                                                                                        |
| ------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **IN1** | Shipped with this epic  | **Ask for rumours, ask the way, ask for work, ask for a blessing or healing.** Interactions that need money or items arrive with L-760 to L-780 (trade, rent a room, hire, train, paid healing) |
| **IN2** | How they play out       | **Each opens the conversation (L-743) on that topic**; the character answers in their own voice                                                                                                 |
| **IN3** | Where answers come from | **From canon:** lore about nearby places and people the character would know. The GM can't invent facts the world doesn't hold                                                                  |
| **IN4** | Work and quests         | **Narrative only.** A quests epic, with a journal, goes on the roadmap                                                                                                                          |

### Rules for the GM

| ID      | Question                   | Decision                                                                                                                                |
| ------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **RU1** | Who writes rules           | **Built-in types come with rules; worlds can override them; custom types bring their own**                                              |
| **RU2** | How firmly                 | **Some in code now:** a guard who sees a crime always responds (§4.4). The rest are told to the GM each turn the character is present   |
| **RU3** | One character's exceptions | **A character can carry its own rule lines**, which win over its types' rules (a corrupt guard)                                         |
| **RU4** | What breaks the law        | **Each realm, or the world, has a short laws text.** Theft and violence are crimes by default. Set over MCP; the GM and guards go by it |

### Giving types, and showing them

| ID      | Question              | Decision                                                                                                                                                              |
| ------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AS1** | Existing characters   | **Claude sets types, led by the work list and grading** ("34 characters have no type")                                                                                |
| **AS2** | Places suggest types  | **Yes, as hints in the work list** ("The tavern has no innkeeper")                                                                                                    |
| **AS3** | A settlement's spread | **Village 2 types; town 4, including a guard and a merchant; city 6, adding a priest and a crafter; great city 8.** Hidden built-in types don't count against a world |
| **DI1** | Where types show      | **In the People panel, and as a small badge on the token** (a coin for a merchant, a shield for a guard)                                                              |
| **X1**  | Exit criterion        | **As in #528** (§5)                                                                                                                                                   |

### 3.1 Refresh (2026-12-19)

Put to the user after Phase 7 shipped. Items marked † took the recommendation without a question of their own.

| ID      | Question                        | Decision                                                                                                                                                                                                                                                                  |
| ------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **RF1** | How interactions work, now      | **As built-in custom actions** (replaces IN2): each type gives its people ready-made actions with a rule for the GM, through L-743's menu, reach checks and Talk group. One narrated turn, answered from canon lore (IN3). A world can override an action's rule per type |
| **RF2** | What a guard does about a crime | **Challenge, then fight**, through wary figures (refines RU2, §4.4): a crime in a guard's sight turns them wary with their type's challenge; violence turns them hostile at once. A guard's own rules can make it a bribe instead                                         |
| **RF3** | Figure groups                   | **Groups carry types too**, like named characters: a "Watch" of four guards enforces the law, a group of patrons can be asked for rumours. Grading still counts named characters only                                                                                     |
| **RF4** | Testing by hand                 | **A story of its own, L-756, on The Border March**: Claude gives its people types and laws over MCP, and the owner plays the exit criterion on a desktop and an iPad                                                                                                      |
| RF5 †   | The challenge's check           | **A setting of the world's guard type** (`challenge: { says, check? }`, checked against the world's system), as systems are data; with no check, the GM's narration settles it. Tested with the d20 and dice-pool built-ins                                               |
| RF6 †   | Badges                          | **Drawn in code** as small monochrome icons on the token's rim, on every map; a world's own type picks one of the built-in icons. Tokens shipped with L-930, so nothing else is waited for                                                                                |

### 3.2 Found in the hand test (2026-12-26)

Playing L-756, the player couldn't reach Odo Pell at the Drowned Rat. He was 8 squares from the door, so his actions said "Get closer". Double-clicking him walked nowhere, and walking beside him was impossible: the bar's traced end closed the aisle behind the counter, though the art shows it open. The data was fixed at once (the bar's end removed). The questions it raised were put to the user.

| ID      | Question                                   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **HT1** | How close you must be to talk to someone   | **Within 6 squares and in sight**, for all talk on a battle map: Talk, a typed "talk to…" and a person's menu actions, as custom actions already were. Replaces #673's rule that talking out of a fight needs the player beside them. Double-clicking someone out of range walks to the nearest square in range that sees them. Handing things over, a whisper, a pickpocket and anything physical still need the player beside them. In town, unchanged: the same place |
| **HT2** | Stopping people being out of walking reach | **Low obstacles can be climbed over**, not walked through: a counter, a table, barrels or a fence costs extra AP to climb, so it is never a wall. A system can turn climbing off. An author check for what no walk reaches was not chosen                                                                                                                                                                                                                                |
| **HT3** | How the work is tracked                    | **Two stories under L-750**: L-757 (talk reach) and L-758 (climbing), one PR each. L-756's hand test finishes after them, then L-750 closes                                                                                                                                                                                                                                                                                                                              |

---

## 4. Design

### 4.1 Data

- **Built-in types** live in code, `functions/loom-canon/npc-types.js`. Each is `{ id, label, icon, rules, interactions }`, where `rules` is short text for the GM.
- **A world's types:** `world.npcTypes: { [typeId]: { label?, icon?, rules?, hidden?, interactions?, custom? } }`.
  - For a built-in type, an entry renames it, hides it or overrides its rules.
  - An entry marked `custom` adds a type.
- **A character:** `character.types: [typeId]`, primary first, and `character.rules`, its own rule lines (RU3).
- **A figure group (RF3):** the same `types` and `rules` on the group in `place_figures`; every figure of the group has them.
- **Laws (RU4):** `realm.laws` and `world.laws`, short text. A realm's laws apply on its land; the world's apply elsewhere and fill gaps. With neither, theft and violence are crimes.
- **Set aside (TY6):** `save.typesSetAside: { [characterId]: { [typeId]: { reason, atTurn } } }`.

### 4.2 Over MCP

- **`set_npc_types`** renames, hides or overrides built-in types, and adds or changes custom ones. `get_world` lists the world's types.
- **Characters:** `add_character` and `update_character` take `types` and `rules`, checked against the world's types. **Figure groups:** `place_figures` takes them per group (RF3).
- **Laws:** `update_faction` and `update_world` take `laws`.
- **The work list:**
  - it groups characters without types (AS1);
  - it hints at types from place kinds (AS2): tavern → innkeeper, market → merchant, temple → priest, smithy → crafter, gate → guard, harbour → guide.

### 4.3 For the GM

When a character is present, the GM's prompts carry a PEOPLE line for them:

- their active types (minus any set aside in this save);
- those types' rules;
- the character's own rules, which win over the types';
- and the laws where the player is.

**Setting aside (TY6):**

- **The GM's output:** NARRATE can return `typeChanges: [{ characterId, typeId, setAside: true | false, reason }]`.
- **COMMIT** accepts only types the character has, for characters present this turn, and records them on the save.
- **The People panel** shows a set-aside type struck through, with its reason.

### 4.4 The rule in code: a guard sees a crime

- **INTERPRET** is given the laws where the player is and marks an action that breaks them, `crime: { law }`. Click actions are marked by their verb (no click action is a crime yet).
- **ADJUDICATE:** every character or figure with an active guard type (or any type a world marks `enforcesLaw`) who has the player in sight responds (RF2), through wary figures (L-392):
  - **a crime of violence** turns them hostile at once (`sides.{id}`), and a fight starts;
  - **any other crime** turns them wary with their type's challenge ("Stop in the name of the law!"): the player can answer it (its check, RF5), give in, pay, or run; attacking them, or failing the check, turns them hostile, as for any wary figure.
    The outcome gains `lawResponse: { by: [ids], law, kind: 'violence' | 'challenge' }`.
- **NARRATE must narrate the response**, following the guard's rules and own rules: a fine, an arrest, or, for a corrupt guard, a bribe. A guard whose type is set aside in this save doesn't respond.

### 4.5 Interactions

- **Each interaction belongs to types:**

  | Interaction                   | Types                                      |
  | ----------------------------- | ------------------------------------------ |
  | Ask for rumours               | innkeeper, entertainer, merchant, commoner |
  | Ask the way                   | guide, commoner, guard                     |
  | Ask for work                  | innkeeper, merchant, crafter               |
  | Ask for a blessing or healing | priest                                     |

  A world's custom types list their own.

- **They are built-in custom actions (RF1).** A type's interactions are custom actions (`category: 'talk'`) given to everyone with that type, beside their own; the menu (L-741), reach checks and the `custom` verb (L-743) do the rest. A world can override an interaction's rule per type in `set_npc_types`.
- **Choosing one** is one narrated turn: the character answers in their own voice, drawing on lore they would know (IN3): lore about their place, settlement, region and people, found by retrieval and given to NARRATE with the rule. When nothing is known, they say so.
- **Ask for work** is told in narration only (IN4).
- **Set-aside types** drop their interactions in that save.

### 4.6 Showing types

- **The People panel** shows each character's types, primary first, with set-aside ones struck through.
- **Tokens** carry a small badge for the primary type on every map, drawn in code (RF6): a monochrome icon per built-in type, which a world's own type picks from (DI1).

### 4.7 Grading

This epic adds the criteria planned for it ([`the-loom-grading.md`](./the-loom-grading.md) §4.3):

- **Character:** has types (15).
- **Settlement:** a spread of types for its size (10), by the tiers in AS3.
- **Quality:** a settlement's residents span types (variety).

### 4.8 Talk reach (HT1; L-757)

- **The rule:** on a battle map, talking with someone needs them in sight and within `TALK_RANGE` (6 squares, Chebyshev, as `functions/loom-turn/custom.js` has it). This covers the talk verbs ADJUDICATE's `CLOSE` lists (talk, speak, ask, tell, say, greet, chat, question, haggle, bargain), Talk to a wary figure and a person's custom actions. `whisper` and the close looking verbs (examine, inspect, study, read) still need the player beside them, as anything physical does. In a fight words still carry, as before.
- **One range:** `TALK_RANGE` is defined once on the server and once on the page, and both read it.
- **Walking closer:** `reach.js` plans a walk when the person is in sight but beyond the range (`toward`: the confirm card says "Walk 5 ft toward Mira."). It ends at the square cheapest to walk to, free and known, within the range, that sees them. The battle view's double-click on a person out of range does the same (`approach`, `talkSpot`), so a menu action greyed "Get closer" is one double-click away. Out of a fight only, and never for a foe or someone down: there, and within the range, a double-click is still a move to beside them. Someone out of sight is turned down, as before.
- **NARRATE:** its people line keeps saying who is beside the player, for a hand on someone.
- **Tests:** talk at 5 squares in sight acts with no walk. At 8 squares it walks to a square within 6 that sees them. Someone within range whom no walk can reach beside, like Odo behind a closed bar, is talked to. A whisper still walks to beside them. The menu and the double-click are tested headless.

### 4.9 Climbing low obstacles (HT2; L-758)

**Built 2026-12-26** as below. Settled on the way: a wall climbs only by its own `height` (none means a full wall), an object by its own or its kind's; nobody stops on top of a low thing, so a move short of the AP to get over stops before it; a system's `'never'` beats any trait's price; with AP off a figure pays a square of its speed; and the Cartographer says when a person or feature is only reached by climbing.

- **What can be climbed:** a wall or an object that blocks movement and stands at most `CLIMB_HEIGHT` high (4 ft): a counter, a table, barrels, a fence, a low wall. Higher ones, and ground's ledges past `STEP_UP`, still block. Sight is unchanged: low things are already seen over.
- **Its cost:** a new AP spend, `climb`, paid once for each low thing crossed, on top of the move's length (as a closed door's `door` is). The default is 4 in both built-ins. A system sets its own in `ap.costs.climb`, or `'never'` to turn climbing off. Traits and conditions change it as they change any spend (`costs: { climb }`). With AP off, a climb is free, like a step.
- **Paths:** `map-paths.js` (both copies) treats a low blocker's edges as climbable crossings, not walls. The planner prices them, so a path goes round when that is cheaper and climbs only when it is the way, or the cheaper one. Figures and spawns walk by the same planner.
- **Shown and told:** the move preview's cost says it climbs ("climb over the bar"). The walk's result names what was climbed, so NARRATE can tell it, and the innkeeper can object.
- **Tests:** under the d20 and dice-pool built-ins with different `climb` costs, and with `'never'`. A path round a low table when that is cheaper. A climb over the bar when it is the only way. A wall above 4 ft never climbed. A trait's price applied. The cost shown in the preview.

---

## 5. Exit criterion

Clicking a guard and an innkeeper offers different actions. The guard acts as their type says when the player breaks the law.

**Refreshed (RF2, RF4):** on The Border March, without typing, the player asks the Drowned Rat's innkeeper for rumours and is answered from the world's lore; takes something that isn't theirs in sight of a guard and is challenged; and strikes someone in sight of the watch, who turn hostile.

---

## 6. Sub-issues (filed 2026-12-19)

| ID    | Story                                                                                                                                                        | Issue | Depends on  | Model  |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- | ----------- | ------ |
| L-751 | **Types in canon:** built-in types, a world's types, types and rules on characters and figure groups, laws, the MCP tools, work-list hints, grading criteria | #1070 | —           | Opus   |
| L-752 | **Types for the GM:** the PEOPLE line, laws, setting aside and restoring in a save                                                                           | #1071 | L-751       | Opus   |
| L-753 | **A guard sees a crime:** INTERPRET marks crimes against the laws; guards challenge, or turn hostile at violence, through wary figures; NARRATE narrates it  | #1072 | L-752       | Opus   |
| L-754 | **Interactions:** rumours, the way, work and blessing as built-in custom actions by type, answered from canon lore                                           | #1073 | L-751       | Sonnet |
| L-755 | **Showing types:** the People panel, token badges                                                                                                            | #1074 | L-751       | Sonnet |
| L-756 | **Testing L-750 by hand:** The Border March given types and laws over MCP, and the exit criterion played on a desktop and an iPad                            | #1075 | L-751–L-755 | Sonnet |
| L-757 | **Talk reach** (HT1, §4.8): talking within 6 squares in sight, and double-clicking someone walks into range                                                  | #1099 | —           | Sonnet |
| L-758 | **Climbing low obstacles** (HT2, §4.9): a `climb` AP spend over low walls and objects, paths that climb, a system's setting                                  | #1100 | —           | Opus   |

**Order:** L-751 first. L-752 and L-754 can follow side by side; L-753 follows L-752; L-755 any time after L-751; L-756 last. L-757 and L-758 (filed 2026-12-26 from L-756's hand test, §3.2) come before L-756 is finished.

---

## 7. Later

- **Quests and a journal** (IN4): work taken on, from whom, and its progress. Now L-990 (#1148), designed in [`quests.md`](./quests.md).
- **Conversations** (CK3): a conversation mode in the panel, which interactions may later open.
- **Interactions that need money or items:** trade (L-780), rent a room and meals (L-780), hire a mercenary and train (L-760, L-780).
- **Creatures** as their own kind, with combat (L-202).
