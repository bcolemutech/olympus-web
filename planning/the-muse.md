# The Muse — Design Document v0.1

**Status:** Decided 2026-11-20. Epics M-100 (#888), M-200 (#895), M-300 (#896), M-400 (#897) and M-500 (#898) filed. **M-100 shipped 2026-11-23** (M-101 to M-107, #889–#894 and #906). **M-200 shipped 2026-11-25** (M-201 to M-203, #914–#916). **M-300's details decided 2026-11-25** (§3, "M-300 details"), its sub-issues M-301 to M-304 filed as #922–#925 (§7); M-301 built 2026-11-26, M-302 built 2026-11-28, M-303 built 2026-11-30, M-304 checked by hand 2026-12-03, and **M-300 shipped 2026-12-03**. **M-600, a quieter Muse,** added and decided 2026-12-04 (§3, "M-600 details"), filed as #971 with M-601 to M-604 (#972–#975); M-601 built 2026-12-04, M-602 and M-603 built 2026-12-04, M-604 checked by hand, and **M-600 shipped 2026-12-05**. **M-400's details decided 2026-12-07** (§3, "M-400 details"), its sub-issues M-401 to M-404 filed as #992–#995 (§7); M-401, M-402 and M-403 built 2026-12-07; M-404 checked by hand, with two fixes to the export (#1002), and **M-400 shipped 2026-12-08**. **M-500's details decided 2026-12-08** (§3, "M-500 details"), its sub-issues M-501 to M-505 filed as #1004–#1008 (§7); M-501 built 2026-12-09, M-502 built 2026-12-09, M-503 built 2026-12-09, M-504 built 2026-12-10; M-505 checked by hand 2026-12-12, its one bug filed (#1024), and **M-500 shipped 2026-12-12**. **M-700, reading mode,** added and its details decided 2026-12-31 (§3, "M-700 details"), from idea #1161, filed as #1165 with M-701 to M-705 (#1166–#1170, §7); M-701 built 2026-12-31 and tried by hand 2027-01-01: pages, with no Scroll view; M-702 built 2027-01-01.
**Project:** Olympus (`olympus-dfa00`)
**Phase:** The Muse, its own app and phase (milestone #27), prefix **M-**, label `muse`. From idea #873.
**Depends on:** the Image Studio (L-700, [`the-image-studio.md`](./the-image-studio.md)), the MCP host (MCP Initiative 1, [`initiative-1-mcp-foundation.md`](./initiative-1-mcp-foundation.md)).
**Related:** [`studio-uploader.md`](./studio-uploader.md) (L-970: local images into the studio)

---

## 1. Purpose

The Muse is a place to build game and story worlds: a world bible and a manuscript, in the spirit of [Campfire](https://campfirewriting.com/write). A project holds:

- characters, factions, locations, objects and concepts, each with its own page;
- classifications, schematics and relationships between them;
- a timeline on the world's own calendar;
- manuscripts.

Its worlds feed the Loom, Craft and other platforms. **It has no AI built in.** Claude, or any other client, works on it over MCP: filling in details, making and attaching images, and reading the bible back.

---

## 2. What there is today

- **Olympus apps** are static pages under `public/apps/`. Each is opened by a claim in `apps.yaml`, uses Firestore under security rules, and uses Cloud Functions for what needs privileges.
- **The Image Studio** (L-700) keeps every image once (`studio_images`), with versions, labels, views and costs. It is opened by the `cartographer` claim, and its tools are in the Cartographer connector.
- **The MCP host** runs two connectors, Scriptorium and the Cartographer, each with its own OAuth scope, audit log and rate limits.
- **The Cartographer's worlds** have characters, factions, locations and lore, shaped for play. Nothing in Olympus has a manuscript, a calendar beyond the Loom's game time, classifications or schematics.

---

## 3. Gap sheet

Answered 2026-11-20.

### Decisions

**Where it fits**

- **MU1** — Its own app, `public/apps/muse/`, opened by a `muse` claim from the Grand Hall, with its own collections (`muse_*`).
- **MU2** — No link to Loom worlds is built. A project and a world stay apart; Claude reads a project over MCP when building a world from it. _(Departed from the recommended bridge: "An export to the Loom does not need to be scoped. Pulling data over MCP should suffice.")_
- **MU3** — A Markdown export, zipped: a page per element, the timeline and each chapter, with their images and the links between them kept. Craft and most tools import it.
- **MU4** — A project is its owner's only; sharing is designed later.
- **MU5** — Desktop and iPad first; on a phone, reading and small edits work.

**Elements**

- **EL1** — Concepts are like Factions: name, aliases, a bio, relationships, classifications and images. For magic systems, religions, languages, laws, technologies.
- **EL2** — Each project can add its own fields per element type: text, number, date, a link to an element, or a choice from a list. MCP can fill them.
- **EL3** — A relationship has a kind seen from each side ("mother of" / "daughter of"), a description, and optionally a time on the timeline. It is shown on both elements.
- **EL4** — A list of relationships on each element now; a graph later.
- **EL5** — Names and aliases are searched instantly on the page; full text (bios, chapters) through MCP and a server search box.
- **EL6** — Typing @ links an element. Its name and aliases elsewhere in the text show as links too, and each element lists where it is mentioned.

**Images, classifications and schematics**

- **IM1** — Photo libraries hold Image Studio images. A photo added in the Muse goes into the studio. The Muse keeps which images are an element's, in what order, and which is primary. The `muse` claim opens the studio too.
- **CL1** — A classification belongs to one element type (Weapons for Objects).
- **CL2** — A class can be assigned at any level: just "Sword" until it's decided it's a Longsword.
- **SC1** — Schematics mark points first: a name, a description and an optional link to a location or object, placed by fraction of the picture. Areas come later.
- **SC2** — A schematic stays a picture with points; making a Loom map from one is left for later.

**The timeline**

- **TL1** — Each project has its own calendar: months and their lengths, days of the week, seasons, hours in a day, and named eras. A date can be just a year, a month or a day.
- **TL2** — Significance runs from 1 to 5. Zoomed far out, only 4–5 show; more appear as you zoom in.
- **TL3** — Events and epochs can sit in lanes (a kingdom, a character, a war).

**Manuscripts**

- **MS1** — CodeMirror 6, loaded from a CDN as ES modules: Markdown styled as you type, fast on long chapters, with exact lines for bookmarks. A reading view shows the text rendered.
- **MS2** — Text wraps at a comfortable reading width, about 70 characters and adjustable, however wide the window.
- **MS3** — Where you left off is kept on each device. Named bookmarks are kept with the manuscript, so they follow you. Both are by chapter and line. _(Changed by RD2: the reading place follows you.)_
- **MS4** — Word counts per chapter, act and manuscript, plus words written each day and an optional goal. _(The goal dropped 2026-12-08, ST2.)_
- **MS5** — MCP can read chapters (by range of lines) and write them. Every MCP write first keeps a version, marked as made by a client.

**Versions and export**

- **VR1** — Versions are kept when you save one by hand, and before every MCP write (MS5). _(Departed from the recommended automatic versions.)_
- **VR2** — The last 50 versions of each thing are kept. _(Departed from the recommended thinning with age.)_
- **EX1** — PDFs come from the browser: a print layout per page, saved from the print dialog. A manuscript gets a book layout.
- **EX2** — PDF and Markdown now; EPUB and Word later if wanted.

**MCP**

- **MC1** — Its own connector, `/mcp/muse`, with the studio's image tools in it too.
- **MC2** — The connector does everything the page can, plus reading a project as an outline, searching text, and lookups across the bible.

**The plan**

- **PL1** — The order: elements; classifications and schematics; the timeline; versions and export; then manuscripts, **last**. _(The notes say "The manuscript is lowest on priority", which overrides the option ticked, "manuscripts second". No bridge epic, per MU2.)_
- **PL2** — Versions are part of M-100's storage from the start; M-400 adds the page to browse and revert them.
- **PL3** — Built alongside the Loom's work; it shares only the studio and the MCP host.
- **PL4** — M-100's exit criterion as proposed (§6).

### M-200 details (answered 2026-11-24)

Every question as recommended except CL7 and CL8, where the answers keep a tree's shape fixed.

- **CL3** — A type can have several classifications, each its own tree (Objects: Weapons, Materials, Rarity).
- **CL4** — A tree is at most 6 levels deep.
- **CL5** — Filtering a list by a class includes everything beneath it: "Sword" shows Longswords, and each row shows its own class.
- **CL6** — A class has a page: a name, a Markdown description and photos; its path, its subclasses and the elements in it. It can be @-linked, is found by the instant search, and can have versions saved. No relationships or custom fields.
- **CL7** — Deleting a class is refused while anything is in it: an element (live or retired) or a subclass. _(Departed from the recommended "move them up to its parent".)_
- **CL8** — A class can be renamed, and not moved: it stays under the parent it was made under. Siblings are listed by name. _(Departed from the recommended "move and order with buttons".)_ To restructure, make the new class, move the elements to it, and delete the empty one.
- **CL9** — Classifications are made and kept in a "Classifications" section on the project's home, grouped by type. Each type's list has a class filter. An element's page shows its classes as a row of paths, and its edit form picks them.
- **CL10** — No starting trees are built in; Claude builds one over MCP when asked.
- **SC3** — Locations and objects have schematics, as designed.
- **SC4** — Several per element, in order, each one picture with its own points ("Ground floor", "Upper floor", "Cellars").
- **SC5** — A point can link to any element: a room, a chest, the character who sleeps there.
- **SC6** — Numbered pins, with the list of points beside the picture (below it on a phone); picking either lights up the other. _(Changed 2026-11-25 in M-203's testing: the list is below the picture on every screen, and beside it in full screen; see "Changed in testing M-203".)_
- **SC7** — "Add point", then tap the picture; drag a pin to move it, by finger or mouse.
- **SC8** — The picture zooms and pans: pinch, wheel, or + and − buttons.
- **SC9** — A linked element's page says where it is marked ("On The Keep's Ground floor"), a link that opens the plan at its pin.
- **PL5** — Three stories: M-201 classifications (Opus), M-202 schematics (Sonnet), each with its connector tools; M-203 testing the epic by hand, as M-107 was.
- **PL6** — The exit criterion as proposed (§6).

### M-300 details (answered 2026-11-25)

Every question as recommended except CA2 (no leap years) and TV5 (zoom and pan only), with a note on TV4.

- **CA1** — One running count of years underneath, which every date stores, so any two dates compare. Each era starts at a running year and counts its own years from 1, forward, or backward like BC: "3019 T.A.", "200 B.F.".
- **CA2** — No leap years: every year is the same length. _(Departed from the recommended leap rule.)_ So the ready-made Gregorian calendar has 365 days and no 29 February; a world that needs one can add a festival day (CA3).
- **CA3** — A "month" can be a festival day or a few days, and can stand outside the week (Midwinter, Shieldmeet).
- **CA4** — Weekdays run on without a break across months and years. A calendar may have no week.
- **CA5** — No moons now; they come later if wanted.
- **CA6** — A date can carry an hour and minute, from the calendar's hours in a day and minutes in an hour.
- **CA7** — A new calendar starts as the Gregorian one (without leap days, CA2) or blank; Claude builds any other over MCP.
- **CA8** — Dates are written by a pattern chosen from a few ("3 Hammer 1492 T.A.", "the 3rd of Hammer, 1492", "1492-03-03") or made of tokens, everywhere a date shows. They are entered by picking the era, year, month and day.
- **CA9** — Changing the calendar keeps every date's numbers. A date that no longer fits (the 31st of a month now 30 long) is flagged where it shows, and listed on the calendar's page to fix.
- **EV1** — Events and epochs are two new element types, Event and Epoch, in the elements collection, so photos, classifications, relationships, @-links, mentions, search, custom fields, versions and the connector's tools work on them unchanged. _(Replaces the `events/{id}` first planned in §4.)_
- **EV2** — An event is a date or a short range (a siege of six days); an epoch is a range, and may be open at its end ("ongoing"). Events draw as points, or bars when zoomed in on a range; epochs as bars.
- **EV3** — An event or an epoch can name the epoch it is part of. The epoch's page lists its parts in order, and the timeline draws them under it.
- **EV4** — Lanes are rows the project names and orders (a kingdom, a character, the war), each optionally linked to an element. An event or epoch sits in one lane or in none.
- **EV5** — A custom date field can be marked "on the timeline" with a significance (Born, Died, Founded), and a field can be marked as ending another, so a Born and Died pair shows a life as a bar.
- **EV6** — A relationship has a time: a date or a range ("married in 1201", "allies 1190–1210"), shown with it on both elements, and not drawn on the timeline.
- **EV7** — Any date can be marked approximate: shown "c. 1200", and drawn softer.
- **TV1** — The project has a Timeline page, and each element's page lists its events in date order (those related to it, or in a lane linked to it), each opening the timeline there.
- **TV2** — On a desktop and an iPad, time runs across and lanes are rows. On a phone the timeline is a list by date, with the era and year as headings.
- **TV3** — Lanes can be shown and hidden, and the timeline filtered by class ("Battles" only) and to what concerns one element.
- **TV4** — With "Edit" on, tapping an empty place in a lane adds an event there, at that date. Dates are changed in the form, never by dragging. _(The note: "Adding and moving events should first require clicking or tapping an edit button", as schematics and photos open for reading since M-203.)_
- **TV5** — Zoom and pan only: no jumping to a date and no remembered place. _(Departed from the recommended jump and memory.)_
- **PL8** — Four stories: M-301 the calendar (Opus), M-302 events and epochs, with relationships' times and marked date fields (Sonnet), M-303 the timeline view (Opus), each with its connector tools; M-304 testing the epic by hand.
- **PL9** — The exit criterion as proposed (§6).

### M-600 details (answered 2026-12-04)

The owner's two directives (2026-12-04): **the project home has too much** (keep the cover, the summary and stats, with groups of elements that open lists, which open each element's own page); and **adding and editing are hidden until one Edit button on the page**, so it looks read-only by default. Both keep the focus on the writing and the art, not the tools, and make phones easier. Every question was answered as recommended except QM4, and the notes add one rule (QM14).

- **QM1** — **The home keeps the cover, title and short line, summary, stats and the groups.** Classifications, lanes, custom fields, the calendar, versions, rename and delete move to a Settings page opened from the header.
- **QM2** — **A tile per group** with its name and count, the Timeline as a tile among them, two to a row on a phone; a tap opens the group's list.
- **QM3** — **Classifications are made and changed on the Settings page,** and read from a class's page and each list's filter.
- **QM4** — **Stats:** the counts (on the tiles), photos, the timeline's span (its first and last dates), and when the project was last changed. _(Words written was recommended; the note: "the stats for words written is for the manuscript; comes later", with M-500. The span was added.)_
- **QM5** — **A short trail at the top,** Project › Characters › Aria, each step a link; the header's search box stays.
- **QM6** — **A group's list is rows:** a thumbnail, the name and the first line of the bio, with the class filter behind a Filter button.
- **QM7** — **An element's page reads like an encyclopedia entry:** its primary photo, name and aliases, then the bio, then the rest; sections with nothing in them are hidden; versions and Retire only while editing.
- **QM8** — **On a phone, long sections fold** with their count ("Relationships · 5 ▸"); open on a wider screen.
- **QM9** — **One Edit in the page's header shows every change control in place** (forms, Add, photo and schematic tools, versions, Retire or Delete); Done hides them. It replaces every section's own Edit, M-203's and the timeline's (TV4) included.
- **QM10** — **Every page opens read-only;** Edit is per page.
- **QM11** — **Each part saves on its own** while editing, as today; Done or leaving warns of an unsaved part.
- **QM12** — **New appears only while editing.**
- **QM13** — **The rule holds on every page:** your projects, a project, Settings, lists, elements, classes, schematics, the calendar and the timeline.
- **QM14** _(the note on PL3)_ — **Photos can be browsed without editing:** the primary large, and the others tapped to see them large, as M-203 made them.
- **PL10** — Four stories (§7): Edit everywhere first, then the home and Settings, then lists and element pages, then a test by hand on a phone, an iPad and a desktop. The exit criterion as proposed (§6).
- **PL11** — **M-600 is next,** before M-400.

### M-400 details (answered 2026-12-07)

What was there: since M-105, a version is a whole copy of one document (the project, an element, a class or a schematic) in `versions`, kept by "Save version" on the page and by the connector before each of its writes (unnamed, `by: mcp`); the last 50 of each are kept. Nothing listed, compared or reverted them. No page had a print layout, and nothing exported. Every question was answered as recommended except EX3 and EX4.

- **VR3** — **A version is compared with now by what changed only:** field by field, old above new, with words added and removed marked in the text.
- **VR4** — **A revert brings back the whole document as kept:** name, aliases, bio, fields, dates, photos, classes and points. Relationships and schematics are their own things and stay as they are; a class, lane or photo deleted since is left out, and the revert says so.
- **EX3** — **The project's PDF holds the groups you tick:** the cover, summary and stats, a contents page, then the ticked groups' elements, each as its page reads, with classes and the timeline's list at the end if ticked. _(Everything was recommended.)_
- **EX4** — **The timeline's PDF is its list by date,** as on a phone, of what the filters keep, as text. _(The view as drawn, then the list, was recommended.)_
- **MU4** — **A Cloud Function builds the zip** into Storage and gives a link that lasts an hour, the same for the page and the connector.
- **MU5** — **Ordinary Markdown links between pages,** `[Aria](../Characters/Aria.md)`, a folder per group.
- **PL12** — Four stories (§7): M-401 browsing and reverting, with the connector's version tools; M-402 the print layouts; M-403 the Markdown export, with the connector's; M-404 testing the epic by hand. The exit criterion as before (§6).

**M-400, decided in design (not asked):**

- **Versions are listed on each thing's page while editing,** under "Save version": its name (or "Kept before Claude changed it" for an unnamed connector one), by whom and when. The project's are on the Settings page.
- **A revert keeps the present first** (VR1), named "Before reverting to …", and goes in one batch with the index line and `mentions`, so the rules' checks hold.
- **Print is a stylesheet, not new pages:** a Print button while reading prints the page as it reads, on white, with no controls, folded sections open and photos sized to the page. The project's PDF and the timeline's list are print views of their own, opened from Settings and the timeline.
- **The export:** a page per element, class and schematic with YAML front matter (type, aliases, classes, fields, dates) and the readable page under it; the timeline as one page by date; each element's relationships on its page; every photo's screen copy (at most 2048 px) in an `images` folder. A link to a retired element still works; the retired are in their own folder. File names are the names, made safe, with a number added when two match.
- **The connector gains** `list_versions`, `get_version` (with what changed) and `revert`, and `export` (the link).

### M-500 details (answered 2026-12-08)

What was there: no manuscript code; MS1–MS5 decided 2026-11-20. Every question was answered as recommended except MN3 (no synopsis), ED3 (last save wins), ST1 (Claude's words count), ST2 (no goal) and VR5 (versions by hand only), and the notes add images by URL (MN4).

- **MN1** — **Several manuscripts to a project,** under one "Manuscripts" tile among the home's group tiles; its list shows each with its title, sneak peek and words.
- **MN2** — **Manuscript › optional acts › chapters.** The chapter is the unit of text; a scene break is a `***` line in it. A chapter reads with previous and next, across acts.
- **MN3** — **A chapter has a title, a status** (idea, draft, revised, done) **and notes:** Markdown for the writer, not part of the text, its count or the book. _(A synopsis was recommended; not wanted.)_
- **MN4** _(the note on MN3)_ — **Images go in the text from the studio, by a lookup, or by a URL.**
- **ED1** — **A chapter opens for reading** (QM13); Edit opens the editor in place at the line being read, and Done goes back to reading.
- **ED2** — **Autosave:** about 2 seconds after typing stops, on Done and on leaving, with a quiet "Saved".
- **ED3** — **Last save wins** when a chapter is changed elsewhere while it is being edited (another device, or Claude). _(Departed from the recommended check that warns and keeps both.)_
- **ED4** — **@-links show as their names** in the editor, styled as links, their Markdown appearing only while the cursor is in them.
- **ED5** — **An image by URL is imported into the studio** and put in the text as a studio image is, so it can't vanish and goes into the book and the export.
- **ED6** — **A small toolbar** (bold, italic, heading, scene break, @-link, image, undo, redo), kept above an iPad's keyboard, and **⤢ full-screen writing.**
- **ME1** — **Chapters count in "Mentioned in"** by their @-links: an element's page lists the chapters that link it, each opening at the line. Names not linked don't count, as elsewhere.
- **ST1** — **Words today are net:** the manuscripts' total now less at the day's start, never below 0, **Claude's writes included.** _(Recommended: the writer's own only.)_
- **ST2** — **No goal.** _(MS4's optional goal dropped; the note: "Forget the goal setting".)_
- **VR5** — **Chapters are versioned as VR1 says:** by hand, and before each connector write; none automatically. _(Recommended: one at the first save of each day.)_
- **BK1** — **A book layout:** A5 or 6 × 9 in, a serif face, a title page and contents, each chapter on a new page, page numbers where the browser has them (Chrome). No manuscript-submission format.
- **MC3** — **Claude edits by lines and by exact text:** `read_chapter` by a range of numbered lines, `write_chapter` whole, and `edit_chapter` replacing a line range or an exact passage, each naming the text it expects, so an out-of-date edit is refused.
- **PL13** — **Five stories** (§7), each with its connector tools, as M-300's were: M-501 manuscripts, acts and chapters (Opus); M-502 the editor (Opus); M-503 bookmarks and word counts (Sonnet); M-504 the book layout and the export (Sonnet); M-505 testing by hand. The exit criterion as before (§6).

**M-500, decided in design (not asked):**

- **A manuscript's contents are on its document,** a map keyed by chapter id (its act, place, title, status and words), so the manuscript's page is one read and the rules can find a chapter's line; a chapter's save writes its line in the same batch, and the rules check they agree, as an element and its index line.
- **Words are counted by one shared plan,** `words.js` (the page's and `functions/muse/`'s, the same bytes): the text as it reads, Markdown marks, link targets and images not counted.
- **A day is the project's:** `days/{yyyy-mm-dd}` keeps the total at the day's first write and the latest, in the project's time zone (`timeZone`, set by the page from the device), which the connector uses too, so Claude's words fall on the writer's day (ST1).
- **Where you left off** is in the device's storage (MS3); a **named bookmark** keeps its line's first words as well, so one whose line has moved is found again near it.
- **CodeMirror is loaded only when Edit is opened,** as ES modules from a CDN at pinned versions; reading never loads it. The reading view marks each block with its first line, so reading, editing and bookmarks agree on a line.
- **An image in the text is `![caption](muse:im/<studio id>)`;** `markdown.js` draws it from the studio's screen link. An import by URL is a callable sharing the connector's `studio_import` code.
- **Last save wins, softened:** an editor with nothing unsaved takes in a change made elsewhere, keeping its cursor; with unsaved typing, its save wins (ED3).
- **A chapter is compared by paragraph,** then by words within the changed ones, since a word-by-word table of a long chapter is past `revert.js`'s limit. A manuscript's revert brings back its title, sneak peek and acts, never its contents, which follow the chapters.
- **A chapter is retired, not deleted,** as an element is: out of the contents, the counts and the book, and listed on the manuscript's page to bring back. **An act is deleted only when empty** (as CL7). Chapters and acts move with ↑ ↓ and "Move to act", not dragging, for the iPad.
- **Full-text search covers chapters,** their text and notes (EL5), and `lookup` lists the chapters that mention a thing.
- **In the export,** each manuscript is a folder with a README of its contents, a numbered page per chapter (in a folder per act when it has acts), its notes in the front matter, so the page below is only the text.

### M-700 details (answered 2026-12-31)

From idea #1161: long chapters are hard to keep a place in, and a bookmark has to be set and clicked. An e-reader's pages, with the last one opened kept by itself, are wanted instead. Every question was answered as recommended.

**What was there.** The chapter page keeps the line at its top as it scrolls (M-503), but only the "Continue" link goes back to it. Opening the chapter from the contents starts at its top and the next scroll writes over the place; opening another chapter does so at once. The place is on one device only.

**What the research found:**

- **Paging:** CSS multi-column layout is how Readium, epub.js and foliate-js page a book. foliate-js (MIT) says its own API may change at any time, and our text is already HTML, so the pages are ours.
- **An EPUB in another app** is a copy, exported again after each edit. Apple Books is reported to import a newer one as a separate book. Kept as an idea of its own (#1164).
- **Speech:** Safari doesn't give web pages the downloadable or Siri voices, so the browser's speech would sound worse than the iPhone's reader. Cloud voices would cost about $12–18 for a 100,000-word novel, and need a player and stored audio. The owner uses the iPhone's **Speak Screen**, so the reader is made to work with that.
- **Not known:** whether Speak Screen reads on past the page in sight, and whether the page follows it. People report it stopping at page turns even in Apple Books. It can only be tried on a real device, so it is the first story.

**Answers:**

- **RD1** — **A Read button** on the manuscript's and the chapter's pages opens a full-screen paged reader, and "Continue reading" opens it at your place. The chapter page stays as it is, for editing, notes and bookmarks.
- **RD2** — **Your place follows you:** one per manuscript, saved to the account after a short pause in turning pages. The latest reading wins. _(Changes MS3, which kept it on each device.)_
- **RD3** — **A linked name looks like plain text,** and a tap on it shows a small card: its picture, its short description and a link to its page.
- **RD4** — **EPUB later,** as idea #1164.
- **RD5** — **If Speak Screen can't read on through the pages, the reader gets a Pages / Scroll switch:** Scroll shows the chapter as one long text, with the same place and look. _(Not needed: it reads on through pages, M-701, §7.)_
- **RD6** — **Two pages side by side** where there is room for two comfortable columns (a landscape iPad, a desktop); one otherwise.
- **RD7** — **Dark, sepia and light,** kept on each device; dark to begin with.
- **RD8** — **Not offline.** The whole manuscript is read when the reader opens, so a connection lost while reading does no harm; opening it needs one.
- **RD9** — **No speech of our own.**

**M-700, decided in design (not asked):**

- **Turning a page:** a tap at the right or left side, a swipe, or the arrow keys, Page Up, Page Down and Space. A tap in the middle shows or hides the bars. A page past a chapter's end is the next chapter's first, across acts. No turning animation when the device asks for less motion.
- **The bars** hold Close, the chapter's title, the contents, a bookmark, the look (theme and text size) and Edit; below them, "Page 4 of 12 · 37% of the manuscript". Pages are counted for the chapter at the present size; the percentage is by words, so it doesn't change with the size.
- **Edit in the reader** opens the chapter's editor at the paragraph at the top of the page.
- **The place is a point in the text, not a page number:** the chapter, the paragraph's first line, how many characters into it the page starts, and the paragraph's first words. So it holds when the text size, the screen or the text above it changes, and in a paragraph longer than a page. A moved paragraph is found by its first words, as a bookmark's is (`bookmarks.js` `locate`).
- **Reading and writing keep separate places.** Only the reader moves the reading place. "Continue writing" is M-503's, on this device, and is now moved only by typing: scrolling the chapter page, or opening it from the contents, no longer writes over it. **Opening a chapter to read from the contents starts it at its top,** unless it is the chapter your place is in.
- **A place changed elsewhere never moves the page by itself.** Coming back to a reader left open offers "Go to Ch. 5, where you read last".
- **The reader shows the live chapters in order,** whatever their status, without their notes. The strip of pages holds the chapter being read and the chapters after it, as many as M-702 finds can be laid out without a wait, so a long manuscript opens fast and Speak Screen has text to go on into with the screen locked _(was one chapter at a time; changed by M-701)_. Images fit within a page.
- **It fills the screen by its own layer,** as full-screen writing does, since an iPhone gives web pages no full screen, and keeps clear of the notch and home bar.
- **The connector gains nothing:** a place is the reader's own. Claude has the named bookmarks.

### Decided in design (not asked)

- **D1 — The page writes to Firestore itself,** under owner-only rules that check each document's shape, as the Symposium does.
  - A writing app saves too often to send every edit through a Cloud Function, and nothing in a project needs privileges.
  - MCP writes go through the Admin SDK, as the Cartographer's do.
  - This differs from the Loom and Cartographer, whose data only the server writes.
- **D2 — One `elements` collection** with a `type`, not one collection per type. The common features (images, classifications, relationships, versions, search) are written once, and a project's index covers every type.
- **D3 — An element's classes are on its index line** (M-201), so a list filtered by a class is instant, from the index alone. The rules' `museEntry` gains `classes`; an index line written before M-201 is rewritten on the element's next save, as every save writes its line.
- **D4 — The page loads a project's classifications and classes once,** as it loads the index: they are few (at most 2,000 classes a project). A class's path, its subclasses and the instant search come from them, so no class needs its ancestors stored.
- **D5 — A class has an id from the same space as elements,** so an element's `mentions` can hold both, and a class's "mentioned in" is the same query as an element's. A link to a class is written `[Longsword](muse:cl/<id>)`.
- **D6 — The single-or-multiple mark is kept by the page and the connector,** not the rules: a single classification's second class replaces the first. A classification can't be made single while an element holds two of its classes.
- **D7 — A schematic's points are in its own document,** an ordered list (the pin's number is its place), so a plan is one read and its version is one snapshot. Its `links` list the elements its points link to, for SC9's query.
- **D8 — Schematic pictures are a studio kind of their own,** `schematic`, so the studio can find plans apart from scenes.
- **D9 — Classes and schematics are versioned things** (§4), each with "Save version", and a version before each MCP write, as elements are.
- **D10 — Claude places points by eye:** the connector's `get_schematic` returns the picture with its numbered pins and a light grid of tenths drawn on it, so Claude can place a point and check it.
- **D11 — The calendar's arithmetic is one plan, `calendar.js`,** the same file on the page and in `functions/muse/` (a test fails if they differ): days in a year and month, a date's day count from the start of year 1, its weekday and season, its era and era year, writing it by the pattern and reading it back from text, comparing, and whether it fits (CA9). The connector takes dates as text in the project's own form ("3 Hammer 1492 T.A.") or as numbers, and writes them in that form.
- **D12 — A date is the existing date field's shape, grown:** `{ year, month?, day?, hour?, minute?, circa? }`, `year` the running year (CA1). A date field written before M-301 is already in it, the running count starting at year 1. A range is `{ from, to }`, `to` a date, or null for an epoch still going.
- **D13 — Each element carries its `timeline`** (an event's or epoch's date, significance, lane and part-of, and the dates of its fields marked on the timeline), worked out by the plans and copied onto its index line, as its classes are (D3). The timeline is then drawn from the index alone, as lists are, and the rules check the line agrees with the element.
- **D14 — Significance by zoom:** the wider the view, the higher the significance shown: 5 only beyond about 500 years across the screen, 4 and up beyond about 50 years, 3 and up beyond about 5, 2 and up beyond about six months, and everything closer in. Epochs always show as bars in their lanes, thinner when below the zoom's significance. The figures are tuned in M-303.
- **D15 — The timeline opens for reading,** as schematics and photos do since M-203: "Edit" shows tap-to-add and each item's edit. It must pan and zoom smoothly on an iPad with 2,000 items.

---

## 4. Data

All under `muse_projects/{projectId}`. Owner only: rules check `resource.data.owner == request.auth.uid` and `hasApp('muse')`.

- **The project:** `owner`, `title`, `short` (the line on the home page), `summary` (Markdown), `cover` (a studio image id), `fields` (EL2: per element type, a list of `{ key, label, kind, options }`; a date field may add `timeline: { significance, ends }`, EV5), `lanes` and `calendar` (M-300), `createdAt`, `updatedAt`.
  - **`calendar`** (M-301): `months` (each `{ name, short, days, outsideWeek }`, CA3), `weekdays` (names; may be empty), `firstWeekday` (the weekday of year 1's first day), `seasons` (each `{ name, month, day }`, where it starts), `hoursPerDay`, `minutesPerHour`, `eras` (each `{ name, short, start, backward }`, `start` a running year), `format` (the pattern, CA8).
  - **`lanes`** (M-302): an ordered list of `{ id, name, element }`, `element` an id or null (EV4).
- **`index/{n}`:** every element's id, type, name, aliases and primary image, in one or a few documents. The page loads it once for lists, search (EL5) and @-links (EL6). It is kept in step on every write, by the page in the same batch, and by MCP the same way.
- **`elements/{id}`:**
  - `type`: character, faction, location, object or concept; event or epoch from M-302 (EV1);
  - `name`, `aliases`, `bio` (Markdown), `fields` (EL2);
  - `images` (an ordered list of studio image ids) and `primary`;
  - `mentions`: the ids its text links to, so "mentioned in" is a query (EL6);
  - for a character, `appearance` (Markdown) and `residence` (a location's id);
  - `classes` (M-200): the ids of its classes, at most 50;
  - for an event or an epoch (M-302): `when` (a date or a range, D12), `significance` (1–5), `lane` (a lane's id or null) and `partOf` (an epoch's id or null);
  - `timeline` (M-302, D13): what it puts on the timeline, copied to its index line.
- **`classifications/{id}`** (M-201): `type` (the element type it belongs to), `name`, `multiple` (true: an element may hold several of its classes), `createdAt`, `updatedAt`.
- **`classes/{id}`** (M-201):
  - `classification`, `parent` (a class id, or null at the top), `depth` (1 to 6);
  - `name`, `description` (Markdown), `images` and `primary` (as an element's), `mentions`;
  - `createdAt`, `updatedAt`.
  - `classification`, `parent` and `depth` never change (CL8).
- **`schematics/{id}`** (M-202):
  - `element` (a location or object), `name`, `order`, `image` (a studio image id);
  - `points`: an ordered list, at most 200, of `{ id, name, description, x, y, link }`, with `x` and `y` fractions of the picture from its top left and `link` an element's id or null;
  - `links`: the linked ids, for "marked on" (SC9);
  - `createdAt`, `updatedAt`.
- **`relationships/{id}`:** `a`, `b`, `aToB` ("mother of"), `bToA` ("daughter of"), `description`, `when` (a date or a range, M-302), and `ends`, the two ids, for queries.
- **`versions/{id}`:** `of` (the path of the thing), `snapshot`, `name`, `by` (`page` or `mcp`), `at`.
  - The last 50 per thing are kept (VR2); the oldest is deleted when a 51st is saved.
  - Versions cover elements, classes, events, chapters, manuscripts and the project itself.
- **`manuscripts/{id}`** (M-501): `title`, `peek` (the sneak peek, Markdown), `order`, `acts` (an ordered list of `{ id, title }`), `contents` (a map keyed by chapter id of `{ act, place, title, status, words }`), `createdAt`, `updatedAt`. Its words are its lines' sum, worked out when read (decided while building M-501).
- **`chapters/{id}`** (M-501): `manuscript`, `title`, `status` (idea, draft, revised or done), `text` (Markdown), `notes` (Markdown), `words`, `mentions`, `images` (the studio images in the text, M-502), `retired`, `createdAt`, `updatedAt`. Its act and place are its line's in the contents only.
- **`bookmarks/{id}`** (M-503): `manuscript`, `chapter`, `line`, `name`, `text` (the line's first words).
- **`places/{manuscriptId}`** (M-700, RD2): where you are reading: `chapter`, `line`, `char` (characters into the paragraph), `text` (its first words), `updatedAt`.
- **`days/{yyyy-mm-dd}`** (M-503): `start` (the manuscripts' words at the day's first write) and `words` (the latest), in the project's `timeZone`.

**Text in Markdown.** A link to an element is written `[King Peter](muse:el/<id>)`, and to a class `[Longsword](muse:cl/<id>)` (M-201). The page shows it as a link, and its name and aliases found elsewhere in the text are shown as links too, on the page only (EL6).

---

## 5. Epics

### M-100 Projects and elements

**What it builds:**

- **The app:** `public/apps/muse/`, an `apps.yaml` entry (claim `muse`), the rules, and the Grand Hall's tile.
- **The home page:** projects with cover and short description. **A project's home:** title, short description, summary, cover, and its sections.
- **The five element types**, with their fields, custom fields per type (EL2), and Markdown bios with a reading view.
- **Lists by type, and search** by name and alias on the page (EL5), from the index.
- **Relationships** both ways (EL3), listed on each element. **@-links and mentions** (EL6).
- **Photo libraries** from the studio (IM1), with a primary image.
  - The studio opens for `muse` as well as `cartographer`: its callables, rules and `apps.yaml` entry take either claim.
  - Adding a photo uploads it to the studio, or picks one from it.
- **Versions in storage** (PL2): a "Save version" action on every element and the project, and a version before each MCP write.
- **The Muse connector** (MC1, MC2) for all of the above:
  - projects (list, get, create, update), elements (list, get, find, create, update, retire), custom fields, relationships;
  - `outline` (a project's elements by type, with their first lines);
  - `search` (names, aliases and full text, server-side, EL5);
  - `lookup` ("what does the bible say about X": the element, its relationships and where it's mentioned);
  - the studio's image tools.

**Grading:** none. The Muse isn't the game, and the grading rubric covers Loom worlds.

### M-200 Classifications and schematics

- **Classifications per element type** (CL1, CL3), each marked single or multiple (D6), made in a "Classifications" section on the project's home (CL9):
  - a tree of classes at most 6 deep (CL4), each with a page (CL6): its path, description, photos, subclasses, the elements in it and "mentioned in";
  - a class is renamed, never moved (CL8), and deleted only when empty (CL7);
  - assigned at any level (CL2) in an element's edit form, shown on its page as full paths ("Sword › Double Edge › Longsword");
  - each type's list filtered by class, including everything beneath it (CL5, D3);
  - classes found by the instant search and linked with @ (CL6, D5).
- **Schematics** on locations and objects (SC3), several per element in order (SC4):
  - a studio picture (kind `schematic`, D8) with numbered pins and their list beside it (SC6), zoomed and panned (SC8);
  - "Add point" and a tap places one; dragging moves it (SC7);
  - each point has a name, a description and an optional link to any element (SC5); picking it opens its card, and from there the element;
  - a linked element's page lists where it is marked, opening the plan at its pin (SC9).
- **The connector** gains their tools:
  - classifications and classes: list (as trees), get, create, update, delete, and `classify` an element; `find_elements` filters by class; the photo tools take a class as well as an element; `outline` and `lookup` show classes;
  - schematics: list, get (the picture with its pins and a grid, D10), add, update, remove; and points: set (add or change) and remove.

### M-300 The timeline

- **The project's calendar** (TL1, CA1–CA9; M-301):
  - a calendar page: months and festival days, weekdays, seasons, hours and minutes, eras, the date pattern; a ready-made Gregorian start (without leap days) or a blank one;
  - dates at any precision, with a time of day and "circa", written by the pattern everywhere and picked by era, year, month and day;
  - dates that no longer fit flagged and listed (CA9);
  - the arithmetic in one shared plan (D11); the connector reads and sets the calendar and takes dates as text.
- **Events and epochs** (EV1–EV5, EV7; M-302): two new element types, with everything an element has, plus a date or range (an epoch's may be open), significance 1–5, a lane and the epoch they are part of.
  - The project's lanes, named and ordered, each optionally linked to an element.
  - An epoch's page lists its parts in order; each element's page lists its events (TV1).
  - Date fields marked "on the timeline", and a field ending another to make a bar (EV5).
  - Relationships get their time (EV6).
  - Each element's `timeline` on its index line (D13); the connector's element tools take the new fields, and `timeline` lists what falls in a range at a significance.
- **The timeline view** (TV1–TV5; M-303): time across and lanes as rows, zoomed and panned from eras to days, showing what's significant at each zoom (D14), epochs as bars with their parts under them; lanes shown or hidden, filtered by class or by an element; opened for reading, with "Edit" for tap-to-add (D15); a list by date on a phone.

### M-600 A quieter Muse

Built before M-400 (PL11); shipped 2026-12-05.

- **One Edit button on every page** (QM9–QM14; M-601): every page opens read-only; Edit shows every change control in place, Done hides them; parts save on their own with a warning for unsaved ones; New only while editing; photos browsed without it.
- **The project home and Settings** (QM1–QM5; M-602, built 2026-12-04): cover, title, short line, summary, stats (counts, photos, the timeline's span, last changed) and group tiles with the Timeline among them; a Settings page for classifications, lanes, fields, the calendar, versions, rename and delete; a trail back on every page.
- **Reading** (QM6–QM8; M-603, built 2026-12-04): lists as rows with a thumbnail and first line, the filter behind a button; element, class and schematic pages in reading order, empty sections hidden, long ones folded on a phone.

### M-400 Versions and export

Built after M-600; details decided 2026-12-07 (§3, "M-400 details"); shipped 2026-12-08.

- **Browsing and reverting** (VR3, VR4; M-401): each thing's versions, listed while editing and compared with now by what changed. Reverting first saves the present as a version, and brings back the whole document. The connector gains `list_versions`, `get_version` and `revert`.
- **PDF** (EX1, EX3, EX4; M-402): print layouts for an element, a class and a schematic; the project's, of the groups ticked; and the timeline's list by date.
- **The Markdown export** (MU3, MU4, MU5; M-403): the project zipped by a Cloud Function, with images and ordinary links between pages kept; the connector gains `export`.

### M-500 Manuscripts

Details decided 2026-12-08 (§3, "M-500 details").

- **Manuscripts, acts and chapters** (MN1–MN4, ME1, VR5, MC3; M-501): several manuscripts under one tile, each with a sneak peek, optional acts and chapters with a status and notes; a chapter read with next and previous; chapters in "Mentioned in", versions and search. The connector reads chapters by line range and edits them by range or passage (MS5).
- **The editor** (MS1, MS2, ED1–ED6; M-502): CodeMirror 6 with Markdown styled as you type, a reading width, autosave, @-links shown as names, images from the studio or a URL, a toolbar and full screen.
- **Bookmarks and words** (MS3, MS4, ST1, ST2; M-503): where you left off per device, named bookmarks, words per chapter, act and manuscript, and words a day. No goal.
- **The book and the export** (BK1, EX1, MU3; M-504): a book layout for PDF, and chapters in the Markdown export.

### M-700 Reading mode

Details decided 2026-12-31 (§3, "M-700 details"), from idea #1161.

- **The paging test** (RD5; M-701): a plain page of sample text laid out a few ways, tried by hand on the owner's iPhone and iPad with Speak Screen. It settles the layout, and whether the Scroll view is built.
- **The reader** (RD1, RD6, RD7, RD8; M-702): full screen, paged, one page or two, across chapters, with its bars, contents, text size and themes.
- **Your place** (RD2; M-703): kept by itself and followed across devices, "Continue reading" on the manuscript's row and page, and bookmarks made and opened in the reader.
- **Name cards** (RD3; M-704).

---

## 6. Exit criteria

- **M-100:** on a desktop and an iPad:
  - you make a project with a cover, and add characters, factions, locations, objects and concepts with bios, aliases, custom fields, relationships and studio images;
  - finding one by an alias is instant;
  - Claude, over the Muse connector, adds a character with a generated portrait that appears on its page.
- **M-200:** a weapon classification three levels deep assigned to objects, and a location's floor plan with points linking to rooms, each made on the page and over MCP. Filtering Objects by "Sword" finds a Longsword.
- **M-300:** a project's own calendar, with a war as an epoch and its battles as events in two lanes. Zooming out shows only the major events. A character's birth, from a date field marked on the timeline, shows beside them; the same is built by Claude over MCP.
- **M-600:** on a phone and a desktop, a project opens to its cover, summary, stats and group tiles; a tile opens its list and a row its element's page; every page reads with nothing to change in sight, and photos can still be browsed; one Edit on each page brings every change control back, and Done hides them. Nothing the Muse could do before is lost.
- **M-400:** an element reverted to a version saved before an MCP write, a PDF of a character, and the project's Markdown export opened in another tool with its links working.
- **M-500:** a chapter written on the iPad and continued on the desktop at its bookmark, the day's words counted, and Claude reading and editing a chapter over MCP, with the edit revertable.
- **M-700:** a long chapter read on the iPhone, closed without setting anything, and opened on the iPad at the same passage; a name tapped for its card; and a chapter listened to with Speak Screen to its end without starting it again on each page.

---

## 7. Sub-issues

### M-100 (filed 2026-11-20)

| ID    | Story                           | Issue | Depends on  | Model  |
| ----- | ------------------------------- | ----- | ----------- | ------ |
| M-101 | The app and projects            | #889  | —           | Opus   |
| M-102 | Elements and custom fields      | #890  | M-101       | Opus   |
| M-103 | Relationships, links and search | #891  | M-102       | Sonnet |
| M-104 | Photo libraries from the studio | #892  | M-102       | Sonnet |
| M-105 | Versions in storage             | #893  | M-102       | Sonnet |
| M-106 | The Muse connector              | #894  | M-103–M-105 | Opus   |
| M-107 | Testing the epic by hand        | #906  | M-101–M-106 | Sonnet |

**Decided while building M-104 (2026-11-20):**

- **The studio's claims.** `claim` in `apps.yaml` may be a list (the Image Studio's is `[cartographer, muse]`). The studio's callables, `studio_*` rules and Storage rules take either claim; a `muse` user's uploads are limited to the `studio.*` files in their own upload folder, not the Cartographer's map files.
- **What a photo is called in the studio.** The element's name is the title (`Name: file` when several are uploaded at once), the project's title as a studio label (lower-cased, cleaned to a label's characters), and the kind from the element's type: `portrait` for a character, `scene` for a location, `item` for an object, `other` for a faction or concept, `cover` for a project's cover.
- **A primary is always one of the photos.** The first photo added is the primary; removing the primary hands it to the next; a primary not among `images` is refused by the rules. Order and primary are changed with buttons (earlier, later, make primary), not dragging, so they work on an iPad.
- **A cover is picked in the project's details form** and saved with it, so cancelling leaves the cover as it was (an image uploaded meanwhile stays in the studio).

**Decided while building M-105 (2026-11-21):**

- **The helper is a plan, not a store.** `versions.js` (the same file in `public/apps/muse/js/` and `functions/muse/`) builds the writes to keep a version and delete the oldest past 50, as `model.js` builds an element's; the page does them as a batch and `functions/muse/version-store.js` does them through the Admin SDK. M-106 calls the store's `save`, or `prepare` to put a version in the batch of the write it goes before.
- **A version's `of` is a full path** (`muse_projects/{p}/elements/{id}`), so the rules can check it is of this project, and a thing's versions are one equality query, sorted in memory.
- **The page keeps what is stored,** not what a form shows: it reads the document just before, so unsaved edits are not in a version.
- **The page may create only `by: 'page'` versions.** The rules refuse `mcp` from a client, so the mark means what it says; the Admin SDK writes the connector's.
- **The 51st deletes the oldest in its own batch,** so a thing never has more than 50 except where two tabs save at once, and the next save brings it back to 50.

**Decided while building M-106 (2026-11-21):**

- **The page's plans run on the server.** `fields.js`, `links.js` and `model.js` are copied to `functions/muse/` byte for byte, as `versions.js` was (a test fails if they differ), and `functions/muse/store.js` does their plans through the Admin SDK. So the connector writes exactly what the page would, and the rules' checks (an element and its index line agree) hold for what it writes.
- **A version goes in the same batch as the change it is before** (`prepare`), for every change to a project (its details or its fields) or an element (its texts, fields, photos, retiring). Making something new keeps none, and relationships keep none: they aren't versioned things (§4).
- **Elements can be named by a name.** Where a tool takes another element (a relationship's ends, a residence, an element field), a name or alias that only one element has does as well as its id; fields are named by key or by label.
- **The studio's tools come from the Cartographer's code without worlds** (`studioTools({ worlds: false })`): find, get, import, labels, costs, generate, edit, jobs and styles, with no world in a search, a generation or a style's default. Assigning, and changing or deleting an image a world may use, stay the Cartographer's. `studio_generate` takes `element` instead of `from`: the element's appearance (or bio) is added to the prompt, and the title, kind and project label are those the page gives a photo; Claude then adds the finished image with `add_photos`.
- **Full-text search reads the project's live elements** (up to 5,000) and scans them on the server: every word must be found, "a phrase" in quotes, accents and case set aside, Markdown read as shown. The page reaches it from the header box's last row, "Search all text", through the `museSearch` callable, which runs the same code.

### M-200 (filed 2026-11-24)

| ID    | Story                    | Issue | Depends on  | Model  |
| ----- | ------------------------ | ----- | ----------- | ------ |
| M-201 | Classifications          | #914  | M-100       | Opus   |
| M-202 | Schematics               | #915  | M-100       | Sonnet |
| M-203 | Testing the epic by hand | #916  | M-201–M-202 | Sonnet |

**Decided while building M-201 (2026-11-24):**

- **The plans are `classes.js`,** the same file in `public/apps/muse/js/` and `functions/muse/` (a test fails if they differ), as `model.js` is. It builds the tree (D4), its paths and what lies beneath a class, and the writes for classifications, classes and an element's classes; `model.js` checks an element's `classes` with it.
- **Every save of a live element writes its index line** (D3), changed or not. The rules compare the line's `classes`, so a line from before M-201 is brought up to date by the element's next save, and until then it reads as none.
- **The classification's name is the first step of a path:** "Weapons › Sword › Double Edge › Longsword". Lists and pickers, already inside a classification, show the path from its top class ("Sword › Double Edge › Longsword").
- **Names are unique where they'd be confused:** a classification's among its type's, a class's among its siblings, whatever the case. A class can then be named by its path, or the end of it, as well as by its id (the connector's tools; "Sword › Longsword", with › > or / between), or by a name only one class has.
- **A class added takes the place of one in its line:** classifying a Sword as a Longsword replaces Sword (and a Longsword made a Sword again replaces Longsword), even in a multiple classification, so an element never holds a class and its own ancestor. In a single classification it replaces the other class too (D6).
- **The element's form picks classes,** per classification, from a list indented by depth, with each picked one shown as a chip to take off: no dragging, so it works on an iPad. The list on each type's page filters by one class at a time, kept while you come back to it.
- **Making a classification single reads its type's retired elements** as well as the index, so one brought back never holds two classes of it. Deleting a class asks whether any element, live or retired, holds it (one query).
- **Classes are found by full-text search** (name and description, `type: 'class'`) unless only element types are asked for, and `lookup` reads a class in full when a name best names one.

**Decided while building M-202 (2026-11-24):**

- **The plans are `schematics.js`,** the same file in `public/apps/muse/js/` and `functions/muse/` (a test fails if they differ). It checks a schematic, its points and their links, and builds the writes to make, change, order and delete them and to add, change and remove a point; `markedOn` answers SC9 from the schematics a query reads.
- **The rules check little of a point.** Firestore stops evaluating a request at 1,000 expressions and the rules can't walk a list, so they check the list's size (at most 200), that the element is a location or an object, and that each of the first 16 points lies on the picture (0 to 1 each way, at about 40 expressions a point: a 22-point plan fits, a 25-point one doesn't). The plans check every point's fields, so the page and the connector are what keep the rest (D6 and CL7 are kept the same way).
- **A point's id is `p` and a number,** the next one above any in the list, so it is never reused while a higher one stands; its number on the pin is its place in the list, and taking one off renumbers those after it. A point can be named by its id, its number or a name only it has.
- **A point needs a name,** so a point placed by a tap starts as "Point 3" with its card open to rename it.
- **A link must be to a live element when it is made or changed,** and a point whose element is retired later keeps it (the page and `get_schematic` say it is retired). Descriptions are Markdown with @-links but record no `mentions`: they don't show in an element's "mentioned in".
- **A schematic's order is its place among its element's,** from 0, and a move renumbers the others it has to, so ties and gaps mend themselves. At most 30 to an element.
- **"Marked on" is on every element's page,** not only locations and objects: any element can be linked. It opens the element that owns the plan at `#/p/<id>/e/<element>/m/<schematic>/<point>`, with that pin picked and the picture zoomed in on it.
- **`get_schematic` draws the pins and the grid on a copy of the studio picture** (at most 1568 px, as a JPEG) with sharp. The numbers are drawn as strokes, so no font is needed; the grid's lines are marked 1 to 9 along the top (x) and down the left (y).
- **A schematic can be named by its name** in the connector's tools when `elementId` says whose it is; `list_schematics` and `add_schematic` take an element by id or by a name only it has.
- **The studio gains the kind `schematic`** (D8): in the library's kinds, the studio page's filter and upload, and `studio_generate`'s `kind`.

**Changed in testing M-203 (2026-11-25):** on an iPad the picture was too small and the controls around it crowded it out.

- **A schematic opens for reading.** "Edit schematics" in the section's bar shows what changes them: rename and order, change the picture, remove, add a schematic, versions, "Add point", and a point's Edit and Remove. "Done" hides them again. A pin can be dragged only while editing, so panning can't move one by mistake. An element with no schematics shows "Add a schematic" without asking, and a new one opens for editing.
- **The picture is the card's full width** (no taller than 70% of the screen), with the picked point's card and then the points below it, in as many columns as fit.
- **"⤢" puts it over the whole screen:** a bar with Close, its name, Points and Edit (and "Add point" while editing), the picture fitted whole and centred, the points in a panel beside it (over it on a phone, closed at first), and a point's card by its pin. Escape, Close or going to another page leaves it.
- **Photos open for looking at too** (an element's and a class's): the primary large, and with more than one a row of small pictures, each shown large when tapped (the primary stays). "Edit photos" shows uploading and picking, and each photo's Make primary, ← → and Remove; with none yet, adding shows unasked, and photos just added open for editing.

### M-300 (filed 2026-11-25)

| ID    | Story                    | Issue | Depends on  | Model  |
| ----- | ------------------------ | ----- | ----------- | ------ |
| M-301 | The calendar             | #922  | M-200       | Opus   |
| M-302 | Events and epochs        | #923  | M-301       | Sonnet |
| M-303 | The timeline view        | #924  | M-302       | Opus   |
| M-304 | Testing the epic by hand | #925  | M-301–M-303 | Sonnet |

**Decided while building M-301 (2026-11-26):**

- **A project without a calendar uses the Gregorian** (365 days, no leap days), so a date written before M-301 reads as before by its numbers and the picker has months from the start; "Start again from" on the Calendar page puts the Gregorian or a blank one in its draft. Its first weekday is set so 2026's weekdays are the real ones; with no leap days they drift a day every four years from there.
- **An era runs from its `start` to the next era's,** and the first reaches back before its start too. A forward era counts its start as year 1; a backward one counts its last year (the one before the next era) as 1, so it can't be the last era. The Gregorian's are BCE (backward) and CE from year 1, so the running year 0 is 1 BCE.
- **The pattern's tokens:** `{d}` `{dd}` `{do}` (3rd) `{W}` (weekday) `{M}` `{Ms}` `{m}` `{mm}` `{y}` (the year of its era) `{Y}` (the running year) `{E}` `{EE}`. A date without a day or a month leaves those tokens out with the text that joins them ("Hammer, 1492 T.A." from "the {do} of {M}, {y} {E}"), as do era tokens in a calendar without eras and the weekday on a day outside the week. The time is not a token: it follows the date after a comma ("…, 14:05", or "…, 14h" for an hour alone), and "c. " goes before.
- **Reading text** finds the era, the month and any weekday by name or short name (the longest match, case and accents aside), "c."/"circa" at the start and a time at the end, then takes the numbers in the order the pattern puts them, dropping the day and then the month when there are fewer. A year without an era named is in the last era, unless the pattern writes the running year. A word that is no month or era is refused, so a misspelling isn't read as something else. Names must hold a letter and be unique across months, weekdays and eras.
- **A new date must fit the calendar; a stored one is kept as it is** (CA9): saving an element unchanged keeps a date that no longer fits, flagged "Doesn’t fit the calendar" where it shows and in the picker, and listed on the Calendar page (which reads the live elements of the types with date fields), and `get_calendar` lists them as `misfits`.
- **The rules bound the calendar,** as they do `fields`: its keys, its lists' sizes, the hours, minutes and first weekday as whole numbers in range, and the pattern's length; the plans check each part.
- **The Calendar page** is `#/p/<id>/calendar`, opened from the project's Settings, where a line says how dates are written. Months, weekdays, seasons and eras are rows with ↑ ↓ and Remove (no dragging); the example under "How dates are written" follows the draft as it is typed.

**Decided while building M-302 (2026-11-28):**

- **An element's `timeline` is a list of marks** `{ key, when, significance, lane, partOf }`, worked out by `timeline.js` `itemsOf` (shared with the server, D11) and copied to its index line, at most 31.
  - An event's or epoch's own mark comes first, with `key` null; it exists only when `when` is set, so an event with no date puts nothing on the timeline.
  - A date field marked "on the timeline" adds a mark under its own key, with no lane or epoch (M-303 places it in a lane linked to the element, if one is).
  - A field that ends another makes one bar, `{ from, to }`, under the first's key and at the first's significance, when both are set and the first is not after the second; with only one set, or the pair out of order, each is a point.
  - A field can end only a marked date field that ends nothing, and no two end the same one (one level, no chains): `fields.js` refuses the rest, and the field editor offers only what is allowed.
- **`when` is read by its type:** an event's is a date or a range with its end (a siege of six days); an epoch's is a range, its end possibly open, and a lone date given for one is where it starts and still goes; a relationship's is either, and its end may be open. Text with a range word (`–`, `-`, `to`, `until`, with spaces) is a range; "ongoing" ends it open. A new date must fit the calendar, a stored one is kept (CA9), and an event's or epoch's dates that no longer fit are listed with the fields' on the Calendar page and in `get_calendar`; a relationship's are flagged where shown only.
- **Where dates fall:** a date left out of a part is read at its start or its end as the end needs ("1492" is all of that year), so a range ending in 1492 includes March 1492. `timeline` lists what overlaps a range, an open end overlapping everything after it, in date order, by lane in the project's order, then those in none.
- **Lanes have ids of their own** (`l` and a few letters), so renaming one keeps its events. The page saves the lanes and then puts each event of a removed lane in none, one at a time; the connector does it in batches. An event whose lane has gone from the project is read as in none either way. The connector's `set_lanes` keeps a lane given with no id by its name.
- **The rules check what they can:** the shapes of `when`, `significance`, `lane`, `partOf` and the marks' count, that only events and epochs have them, that an event's own mark agrees with them, and that the line equals the element's `timeline`. They can't check that a lane is the project's, that a range runs forward or that an epoch isn't in its own parts; the page and the connector do (`timeline.js`).
- **A relationship's `when` is stored only when set;** an update writes it (null clears it) only when the form or call gives it.
- **Marking a date field brings the elements of its type up to date,** by the page (a few at a time, saved as the element is, so each is touched) and the connector (in batches, without a new version or time), rather than waiting for each element's next save; an element's own save always writes its line anew.
- **An element's page lists its events** from the index alone: those related to it by a relationship, or in a lane linked to it, and an epoch's parts apart, each in date order with its type, date and significance. They open the element's page; the timeline view they would open is M-303's.
- **Events and epochs are in every list of the five:** custom fields, classifications (CL1), photos (studio kinds `scene` and `other`), the project's sections and the connector's `type`.

**Decided while building M-303 (2026-11-30):**

- **The timeline is drawn on a canvas** (D15), from three plans: `timeline-view.js` (the scale, significance by zoom, the axis, labels, items and the layout; pure, unit-tested), `timeline-draw.js` (one frame) and `timeline-page.js` (the page). The layout is worked out once for the items and filters; only drawing follows the zoom, one pass over the items. In headless Chrome 2,000 items' slowest frame while panning and zooming is about 2 ms.
- **Time is one line in years** from the first moment of year 1. A date runs from its first moment to its last at its precision ("1492" is the whole year), so a date alone is a point at its start, and a range a bar from its start's first moment to its end's last. An event's range is drawn as a bar once it is 10 px wide, else as a point. In a calendar with no months a date is its year.
- **Significance by zoom is as decided** (D14), measured in years across the canvas: 5 beyond 500, 4 beyond 50, 3 beyond 5, 2 beyond half a year, then everything. Epochs always show, thinner below it; points and lives (Born–Died bars) are hidden below it. The line under the canvas says what is shown.
- **The layout:** every lane in the project's order, then "No lane", each shown even when empty, so a tap can add there. Epochs and lives are packed into rows by time so no two in a row overlap, each part of an epoch in the same lane in a row under it (EV3); every other item goes in one row of points below the lane's bars. A date field's mark goes in the lane linked to its element, if one is, else in none.
- **Labels never overlap:** a point's name is to its right, hidden when it would cover a more significant name or another item's dot (the less significant go first); a bar's name is inside it, clipped. The axis's labels are placed the same way, so a festival day's goes before a long month's.
- **The axis has two rows:** the finest level whose labels are at least 64 px apart (hours on the day's own divisors, days in steps of 1, 2, 5 or 10, months, or years in 1–2–5 steps counted in each era's own years, a backward era's down to its end), and a level up (days, months, years or eras), the one the view starts in held at the left edge. Each era after the first starts with a line down through the lanes.
- **Zoom and pan:** the wheel (about the pointer), a pinch, a drag (which also scrolls the lanes when they are taller than the canvas, at most 70% of the screen), the arrow keys, and +, − and **All** (the whole span again: not a jump to a date, TV5). From six hours across (three years in a calendar with no months) to three times the whole span. Nothing is remembered: the page opens on the whole span, or on an item it was opened at.
- **Picking** opens a card under the canvas: its type and significance (or its field), its date, its lane and the epoch it is part of, its bio's first lines (read when picked), its primary photo, and "Open its page". While editing it also has "Edit it", which opens its page with its form open.
- **Tap-to-add (TV4):** with "Edit" on, a tap off every item in a lane opens "New event" under the canvas: its name, its date at the finest part the zoom shows (the day once a day is 14 px wide, the hour once an hour is 20, else the month or the year), changeable in the form's picker, its lane and its significance (3). Made, it is picked. A tap on an item still picks it; "Done" hides tap-to-add.
- **Narrowing (TV3):** each lane, and "No lane", is a toggle; the class filter lists every classification's classes, whatever their type, and keeps an item in the class or beneath it (CL5); "Only what concerns" an element keeps its own marks, those related to it, those in a lane linked to it, and an epoch's parts at any depth. None is remembered.
- **From an element's page (TV1):** "On the timeline" opens it narrowed to the element, at its own mark when it has one; each row of its Events and Parts opens it narrowed so, at that event, its card open. Routes: `#/p/<id>/timeline`, `…/timeline/<element>` and `…/timeline/<element or ->/<picked>`. The project's home links to it from Sections.
- **On a phone** (600 px wide or less) the canvas gives way to the list: every item the filters keep, whatever its significance, by date under its era and its year (by where it starts), approximate ones softer, each opening its element's page. "Edit" is hidden there.

### M-600 (filed 2026-12-04)

| ID    | Story                                              | Issue | Depends on  | Model  |
| ----- | -------------------------------------------------- | ----- | ----------- | ------ |
| M-601 | One Edit button on every page                      | #972  | M-300       | Opus   |
| M-602 | The project home, its stats, and the Settings page | #973  | M-601       | Sonnet |
| M-603 | Lists and element pages made for reading           | #974  | M-601       | Sonnet |
| M-604 | Testing the epic by hand                           | #975  | M-601–M-603 | Sonnet |

M-602 and M-603 can be built side by side once M-601 is in.

**Decided while building M-603 (2026-12-04):**

- **The first line is its own index field, `first`** (QM6), worked out by `model.js` `firstLineOf` (the first line with words, its Markdown marks dropped, links by their words, at most 160 characters, cut at a word with "…") on every save and kept on the element as well as its line, because the rules can only compare the line with the element. A line from before M-603 reads as "" and shows no first line until its element is next saved; nothing backfills.
- **Empty sections are left out by a class** (`muse-empty-section`), hidden only while reading, so Edit still shows where to add. The bio has no heading of its own.
- **Folding is one helper** (`fold.js`), by `data-fold-items`, folding at 600 px or less, while reading, from 3 items; the heading carries the count and a ▸ or ▾. A schematic's points fold the same way; its picture and a picked point's card stay in view.
- **The Filter button** says what is kept ("Filter · Sword") when its choice is closed, so a hidden filter is never a hidden one.

### M-400 (filed 2026-12-07)

| ID    | Story                           | Issue | Depends on  | Model  |
| ----- | ------------------------------- | ----- | ----------- | ------ |
| M-401 | Browsing and reverting versions | #992  | M-600       | Opus   |
| M-402 | Print layouts                   | #993  | M-600       | Sonnet |
| M-403 | The Markdown export             | #994  | M-600       | Opus   |
| M-404 | Testing the epic by hand        | #995  | M-401–M-403 | Sonnet |

M-401, M-402 and M-403 can be built side by side.

**Decided while building M-401 (2026-12-07):**

- **Comparing and reverting are their own shared file,** `revert.js` (the page's and `functions/muse/`'s, the same bytes), so `versions.js` stays free of the other plans; the revert runs a version back through each thing's own save (`model.checkElement` and `planUpdate`, `classes.planUpdateClass`, `schematics.planUpdate`), so the index line, `mentions`, `first` and `timeline` are worked out again and the rules check it as any save.
- **An element stays retired or live as it is now;** a revert says so when the version differs.
- **Left out, and said:** a class, a lane, an epoch, a residence, a photo (no longer in the studio), a point's element and a field no longer in the project. A field's or a date's value that no longer passes its check is left as it is now; a class's old name taken by a sibling too.
- **A project's revert writes its document whole,** fields, lanes and calendar too; events in a lane it takes away are then left in none, and timelines brought up to its fields, as setting them does.
- **Words:** an unchanged run shorter than the changes on both sides of it (a lone "the") is counted in them, so a rewritten sentence reads as one removal and one addition.
- **The list is opened by "Earlier versions"** while editing, so a page reads no versions until asked.

**Decided while building M-402 (2026-12-07):**

- **Print is a stylesheet and one sheet.** `print.css` (linked for print only) makes a page as it reads print on white; `data-muse-print` on `<html>` (`schematic`, or `sheet`) says what else is left out, and `#muse-print-sheet` is the one place the project's PDF and the timeline's list are drawn. Nothing is saved or exported by the page.
- **The project's PDF reads each element whole once** (`elements.all`, the relationships in one read) and draws it with the page's own parts (`element.factsInto`, `classPath`, `project.statsInto`, `timelinePage.printList`), so paper and screen read alike. Its contents page lists every element's name by group; a printed page has no number to point to.
- **A schematic prints as the stage whole:** the page sizes its canvas in pixels and zooms it with a transform, so on paper both are reset and its pins stay at their places however it was zoomed.
- **The timeline's list prints what its filters keep;** the project's PDF, with no timeline open, everything on it.

**Decided while building M-403 (2026-12-07):**

- **The zip is written as it goes,** by a small writer of our own (`functions/muse/zip.js`, Node's `zlib`), straight into Storage: one file held at a time, so no package is added and memory stays bounded. The pages are pure functions (`functions/muse/export.js`); `exporter.js` reads and writes.
- **The link carries a download token, and the zip is deleted an hour on** by a Cloud Tasks queue (`museExportExpire`), as the studio queues its jobs, rather than a signed URL, which needs the functions' account to sign as itself. If the deletion can't be queued, no link is given; each export also clears its owner's older ones.
- **Classes are `Classes/<classification>/<class>.md`,** with `Classes/<classification>.md` as its tree; schematics are `Schematics/<element> - <schematic>.md`; the README lists everything.
- **Only the links written in a text become links.** Names the page links as it draws them stay words, so the export says what the writer wrote. A field linking to an element links to its page.
- **A photo whose files are gone is left out,** as the page leaves it out, so no page links to an image the zip hasn't.
- **Front matter's values are as they read:** dates in the project's form, a linked element by its name, classes as paths; each field a property of its own, by its label, after the element's own (one named like those gets ` (field)`), since Obsidian and Craft show a nested map as one lump (changed in M-404, from a look at a real export).
- **A schematic's picture has its pins drawn on** (a JPEG beside the photos, by the connector's `schematic-view.js` without its grid), with a link to the plain picture, so its numbered list reads against the picture (added in M-404; the plain picture when the pins can't be drawn).

### M-500 (filed 2026-12-08)

| ID    | Story                                      | Issue | Depends on  | Model  |
| ----- | ------------------------------------------ | ----- | ----------- | ------ |
| M-501 | Manuscripts, acts and chapters             | #1004 | M-400       | Opus   |
| M-502 | The editor                                 | #1005 | M-501       | Opus   |
| M-503 | Bookmarks and word counts                  | #1006 | M-501–M-502 | Sonnet |
| M-504 | The book layout and chapters in the export | #1007 | M-501–M-502 | Sonnet |
| M-505 | Testing the epic by hand                   | #1008 | M-501–M-504 | Sonnet |

M-503 and M-504 can be built side by side once M-502 is in.

**Decided while building M-501 (2026-12-09):**

- **A manuscript stores no word total.** Its words are the sum of its contents' lines, worked out when read, so two chapters saved at once (last save wins, MN4) can't leave a total wrong.
- **A chapter's act and place live only in its manuscript's `contents`,** not on the chapter, so a move is one write of the lines that change; each line is written by a merge of its own key, never the whole map.
- **The rules check a line from the chapter's side:** after the batch, a live chapter's line has its title, status and words, and a retired one has none. They can't walk a map, so a write to a manuscript alone isn't checked line by line; the page and the connector always write both.
- **A manuscript is deleted only with no chapters,** live or retired. **A retired chapter can be deleted for good,** with its versions, from the manuscript's page; one brought back goes to the end (the last act).
- **Acts' ids are `a` and a few letters;** an act is renamed and reordered by setting the whole list, kept by id, and one holding chapters is never deleted.
- **↑ and ↓ cross acts:** at the end of an act a chapter goes over to the next (or back to the previous); "Move to…" puts it at the end of the act picked.
- **A chapter compares by paragraph, then by words** in the paragraphs that changed (`revert.js` `longDiff`), so a 10,000-word chapter compares at once. **A manuscript's revert** brings back its title, sneak peek and acts; an act holding chapters now is kept, after them, and said in `left`.
- **The reading width is set in pixels** from the size and a measure in characters, kept per device (`muse.reading`), so the chapter's heading, text, steps and notes line up at any size.
- **"Mentioned in" lists chapters after the elements and classes,** as "Chapter 2 of …", each opening at the first paragraph whose text (as written, not as auto-linked) links the thing.

**Decided while building M-502 (2026-12-09):**

- **CodeMirror comes from unpkg through an import map** in the page's head, each package's own ES module at a pinned version, so there is one copy of `@codemirror/state`; no Markdown language package (it would bring HTML, CSS and JavaScript with it). What is styled is found by a small scanner of our own (`editor-marks.js`), plain data with its own tests. The page tests serve the same versions from `tests/node_modules` and refuse any other.
- **Edit is kept in sight while reading:** the chapter's bar (Edit, size and width) stays under the header as the page scrolls, so Edit can open at the line being read rather than after a scroll back to the top. The editor's toolbar sits under it.
- **An image is `![caption](muse:im/<id>)`, its caption the studio image's title** when put in; any other image target reads as its text, so nothing is drawn from outside the studio.
- **Title, status and notes save themselves too,** with the text, in one save; there is no Save button. Done asks first only when a save has failed and something is still unsaved.
- **A change taken in from elsewhere is not undoable,** so Undo never brings back another device's or Claude's version over a newer one.
- **The URL import callable is `museImportImage`, for the `muse` claim only**, sharing `functions/studio/import.js` with `studio_import`; the Cartographer's editors import through their connector.
- **Should the editor not load** (offline, the CDN away), the text is in a plain box that saves the same way.

**Decided while building M-503 (2026-12-09):**

- **A day is the whole project's, not a manuscript's:** `days/{yyyy-mm-dd}` holds the words of all its manuscripts (`start` at the day's first write, `words` after the latest), so the manuscript page's 30 bars and the home's "words today" are one count. A day is written in the same batch as any write that changes the manuscripts' words, by the page and the connector alike.
- **The project has a `timeZone`,** an IANA name, written by the page from the device the first time it counts words (the connector reads it; UTC until it has one). A write just after midnight there is on the new day, and Claude's writes count on the writer's day.
- **Today's words are `max(0, words − start)`;** the editor works it live from the other chapters' words plus the text as typed, so typing raises it at once and cutting takes it off, never below 0. No goal.
- **A bookmark has only the §4 fields** (no timestamps); a moved one is found by its first words, nearest to its line, else kept at its line and said lost. A chapter deleted for good deletes its bookmarks; those of a retired chapter are kept but not listed.
- **The 🔖 button sits in the chapter's bar** (kept in sight, in reading and writing) and is allowed in reading like the text size; a bookmark is the reader's own marker. Renaming and removing are on the manuscript's and chapter's lists while editing.
- **Where you left off is `localStorage`, per manuscript** (`muse.left.<project>.<manuscript>`), kept as the reader scrolls (after a pause) and as the writer types; a manuscript's row and page offer it as "Continue: Ch. 3, line 120".
- **Connector:** `word_counts`, `list_bookmarks`, `set_bookmark`, `remove_bookmark`.

**Decided while building M-504 (2026-12-10):**

- **The book is printed from the manuscript's page** (a card with A5 or 6 × 9 in and a Print button), like the project's PDF: the live chapters' text is read, laid out in `#muse-print-sheet` with `data-kind="book"`, and printed. The page size is an `@page` rule injected for the print and taken off at `afterprint`, since `@page { size }` can't be set from a class; page numbers are `@bottom-center` margin boxes (Chrome), none on the title page.
- **Title page, contents, then acts and chapters,** each act and chapter starting a new page. Chapters are numbered across the manuscript, as in the export. Notes and retired chapters are not in the book. A line of `***` is a centred ⁂; images are fitted to the page with their captions.
- **In the export, a manuscript is a folder** `Manuscripts/<title>/` with a `README.md` (its sneak peek and contents with acts and words) and a page per live chapter, `NN <title>.md`, numbered across the whole manuscript, in an `Act N - <title>/` folder when it has acts. A chapter's front matter holds the manuscript, act, chapter, status, words and notes, so the text under it is only the text. Retired chapters are left out; the project's README lists the manuscripts. The connector's `export` carries all of this.

### M-700 (filed 2026-12-31)

| ID    | Story                              | Issue | Depends on  | Model  |
| ----- | ---------------------------------- | ----- | ----------- | ------ |
| M-701 | The paging test, with Speak Screen | #1166 | M-500       | Sonnet |
| M-702 | The reader                         | #1167 | M-701       | Opus   |
| M-703 | Your place, on every device        | #1168 | M-702       | Opus   |
| M-704 | Name cards                         | #1169 | M-702       | Sonnet |
| M-705 | Testing the epic by hand           | #1170 | M-701–M-704 | Sonnet |

- **M-701:** the test page has only sample text and needs no sign-in, so it opens from a PR's preview channel; nothing links to it, and M-702 deletes it. It tries (a) a whole chapter as one strip of columns moved by the page, (b) only the page in sight given to the device's reader, turned when it is done, and (c) one long scroll. For each: does Speak Screen read past the page, does the page follow, does it go on into the next chapter, and does it go on with the screen locked? What is found is recorded here.
- **M-702:** headless checks that no text is lost or cut between pages at each size, on a phone, an iPad both ways and a desktop, and that a page turn crosses chapters and acts.
- **M-703:** rules tests for `places`; headless checks that a place made in one browser context opens in another, holds when the text size changes, and is found again after text is added above it; and that scrolling a chapter page leaves both places alone.
- **M-704:** headless checks that a name's tap opens its card and doesn't turn the page.

**Decided while building M-701 (2026-12-31):**

- **The test page is `/apps/muse/paging-test/`,** its text written for it, each paragraph saying its number so the voice can be placed with the screen locked. It keeps the answers and a log on the device, to copy out as text.
- **A web page isn't told what Speak Screen does,** so the page logs every move that no tap, swipe or key made, and each lock and return.
- **The strip (a) is a real sideways scroller, not a transform,** so the device's reader can bring what it reads into view; a move that stops between pages goes to the nearest whole one. It is tried twice: with the next chapter joining at the last page (A), and with every chapter in it from the start (A2).
- **One page at a time (b) can't know when the voice is done.** A marker lies just past the page's edge, and a reader that goes on to it turns the page; if none does, (b) stops at each page.

**What M-701's trial found (2027-01-01, on the owner's iPhone; its iOS version not noted, the iPad not tried):**

| Layout                         | Reads past the page | The page follows | Goes on into the next chapter | Goes on when locked |
| ------------------------------ | ------------------- | ---------------- | ----------------------------- | ------------------- |
| A, a chapter in a strip        | Yes                 | No               | Yes                           | Yes                 |
| A2, every chapter in the strip | Yes                 | No               | Yes                           | Yes                 |
| B, one page at a time          | No                  | No               | No                            | Yes                 |
| C, one long scroll             | No                  | No               | Yes                           | Yes                 |

- **The reader is a strip of pages (A, A2), with no Pages / Scroll switch.** Speak Screen reads on through the pages out of sight, which is what RD5 asked; the scroll did no better.
- **Nothing moves the page but the reader's own hand.** The log has no move the page didn't make, in any layout. So after listening, the page in sight, and the place kept, are where the last page was turned, not where the voice got to. **Accepted for now** (the owner, 2027-01-01): after listening, you turn to where the voice got to. An estimate from the time and a usual speed ("Been listening? Go to about Ch. 2, page 5") can be added to M-703 if it is missed.
- **The chapters ahead must be in the strip before they are reached.** In A the next one joins at the last page, which a locked phone never turns to. The locked run in the log (67 seconds) was inside chapter one, so going on into the next chapter while locked is still to be tried, in M-705.
- **How sure each answer is:** the log bears out A, with over five minutes' listening and a locked run. A2 and C have no locked run in it, and B's was two seconds. C's answers (not past what is in sight, but on into the next chapter) may be from scrolling it by hand.

**Decided while building M-702 (2027-01-01):**

- **Each chapter is its own box of columns, side by side in one scroller,** so a chapter joining the strip never lays out the others again. A 97,000-word manuscript shows its first page in under 0.1 seconds in headless Chrome.
- **About 20,000 words are laid out ahead** of the chapter being read, nearly two hours' listening; the next chapter at once, the rest a moment after the page is up.
- **The bars have room of their own** above and below the text, so showing them never moves it or covers it. They show when the reader opens, and a turn hides them.
- **The address holds the place,** to the character, so a reload comes back to the page. Until M-703 the reader also keeps M-503's place on the device, so "Continue" works from it.
- **Close goes back to where the reader was opened from:** the manuscript's page, or the chapter's at the line being read.
- **Linked names are still links** that lead to their page, drawn quietly, until M-704 gives them cards.
- **On a phone the chapter's bar loses its two width buttons,** which do nothing on a screen narrower than the narrowest setting, to make room for Read on one row.
- **Tried on the owner's iPhone (2027-01-02):** the reader works, but Speak Screen started in the middle of a chapter goes back to the beginning. So what is before the page in sight is hidden from it, its room kept; a paragraph that began on the page before is read from its first words. After a turn this waits 5 seconds, as the voice may still be finishing the page left.
- **Should that not hold on the phone,** the fallback (the owner's) is for Speak Screen to be given one chapter at a time. It isn't done now, since a locked phone would then stop at each chapter's end.
