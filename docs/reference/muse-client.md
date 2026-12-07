# The Muse's page

The Muse's page (`public/apps/muse/`): vanilla JavaScript in the IIFE pattern, on `window.Muse`, with no build. The design is [`planning/the-muse.md`](../../planning/the-muse.md); this records how the page is put together, for the stories that add to it.

## Routes and views

`app.js` routes the hash to one view (`#muse-<view>` in `index.html`), each drawn by its file's `show(...)`:

- `#/`: your projects (`home`, `home.js`)
- `#/p/<id>`: a project's home: cover, title, short line, summary, stats and one tile per group, the Timeline among them (`project`, `project.js`; M-602)
- `#/p/<id>/settings`: its settings: classifications, timeline lanes, custom fields, the calendar's link, versions, rename and delete (`settings`, `settings.js`, `classifications.js`, `lanes.js`, `field-editor.js`; M-602)
- `#/p/<id>/t/<type>`: a group's list (`type`, `type-list.js`)
- `#/p/<id>/e/<el>[/m/<schematic>[/<point>]]`: an element's page, open at a schematic (`element`, `element.js`, `gallery.js`, `schematic-page.js`, `relationships.js`, `element-events.js`, `mentioned.js`)
- `#/p/<id>/c/<class>`: a class's page (`class`, `class-page.js`)
- `#/p/<id>/s/<words>`: full-text search (`text`, `text-search.js`)
- `#/p/<id>/calendar`: the calendar (`calendar`, `calendar-page.js`)
- `#/p/<id>/timeline[/<element|->[/<pick>]]`: the timeline (`timeline`, `timeline-page.js`)

## Made for reading (M-603)

- **A group's list** (`type-list.js`, `rows.js`): each row (`Muse.rows.element(id, { note?, classes? })`, also used by a class's page) has a thumbnail (the primary photo, or the first letter), the name and aliases, and the first line of the bio (`.muse-el-row-first`, two lines at most) from the index's `first`; a line saved before M-603 has none until its element is next saved. The class filter is behind `#muse-t-filter-open` ("Filter", or "Filter · <class>" while one is kept; shown only when the type has classifications).
- **Versions** (M-401; `version-form.js`, `version-store.js`, `revert.js`): under "Save version", while editing, on an element's, a class's and a schematic's page and on Settings for the project. "Earlier versions" lists the thing's versions, newest first, by name (or "Kept before Claude changed it", "Saved without a name"), who and when. A row opened shows only what changed since (`revert.js` `compare`): a text's words struck through as they were and marked as they are now, other parts then and now, photos as thumbnails. "Revert to this version" asks, then `versionStore.revert` reads the thing, its versions and which of the version's photos are still in the studio, does `revert.js` `planRevert` as one batch (the present kept first), and for a project reads it again, leaves events in lanes it no longer has in none (`lanes.clear`) and brings timelines up to its fields (`elements.refreshTimelines`). The page is drawn again by the route, and the box says what was left out. `elements.contextFor(type)` gives what checking an element needs.
- **An element's page** reads in this order: its photos, name and aliases, the bio (no heading), details, appearance, relationships, parts, events, mentioned in, marked on, schematics; then, while editing, the form, versions and Retire. A section with nothing in it carries `muse-empty-section` and is `display: none` while reading (shown while editing, so there is somewhere to add); a file sets it where it draws (`element.js`, `relationships.js`, `gallery.js`, `schematic-page.js`, `class-page.js`).
- **Folding** (`fold.js`): a section marked `data-fold-items="<selector>"` is wired at start (`Muse.fold.wire(node)` for one made later, like a schematic's points): its heading becomes a button with the count ("Relationships · 5 ▸"), and what follows is `.muse-fold-body`. At 600 px or less, while reading, with `Muse.fold.FOLD_AT` (3) items or more, it starts folded and a tap toggles it; otherwise (wider, editing, a schematic's full screen, fewer items) the button is disabled and the section open. It follows its own changes (a `MutationObserver`); `Muse.fold.reset()` runs as each route opens. Sections: an element's relationships, parts, events, mentions and marked on; a class's subclasses, elements and mentions; a schematic's points.

## One Edit for a page (M-601)

The home and the trail (M-602):

- **The stats** (`project.js`, `drawStats`) are worked out from the index and the project, with no read per element: the elements, how many have a photo (a primary one; the index line holds only that, so it is "1 of 5", not a count of every photo), the timeline's span (the first and last dates of `timelineView.itemsOf`, written by `calendar.write` in the project's calendar; left out when nothing is dated), and the project's own `updatedAt`.
- **The tiles** (`#muse-p-sections`, `.muse-section-tile`, `data-type`) are one per type, then `data-type="timeline"`; two to a row at 600 px and under.
- **The trail** (`trail.js`): `Muse.trail.set('muse-<page>-trail', [{ text, hash? }, …])` draws "Project › Characters › Aria", the project first and the last step the page itself. Each page below a project has a `<nav class="muse-trail">` in place of the old back link.

Every page opens read-only (QM9–QM13). `editing.js` holds one edit state for the page shown:

- **The Edit button.** Each view's header has one `.muse-edit-toggle` (`#muse-home-edit`, `#muse-p-edit`, `#muse-set-edit`, `#muse-t-edit`, `#muse-e-edit`, `#muse-c-edit`, `#muse-cal-edit`, `#muse-tl-edit`). A click turns editing on or off; its words are Edit and Done, with `aria-pressed`. A schematic's full screen has its own (`#muse-sc-full-edit`), the page being covered; the timeline's is hidden on a phone, whose list has nothing to edit. Search has none.
- **The class.** While editing, `#app-main` has `muse-editing`. A change control carries `muse-edit-only` (or sits inside something that does) and is `display: none` otherwise, so it is neither seen nor reached by Tab; `muse-read-only` is the reverse. **A control added later needs only the class**, no toggle of its own.
- **Forms open in place.** A view's file registers `Muse.editing.when(view, fn)`; `fn(on)` runs when editing turns on or off there, and again after the router draws that view. It opens its forms holding what is saved (the element's in place of its reading), and on `false` closes them and drops what wasn't saved. A form saves on its own and stays open; its "Undo changes" puts it back as saved. New (a project, an element, a class, a schematic) shows only while editing.
- **Unsaved parts.** A `form` (or a `[data-muse-part]`) shown in the page is unsaved once an input or change event comes from inside it, until it is hidden or its file calls `Muse.editing.clean(node)` after a save that leaves it open; `Muse.editing.touch(node)` marks a change no event tells (a class's ×). Inputs of `type="search"` and anything inside `[data-muse-quiet]` don't count. A draft with a Save of its own (lanes, custom fields, the calendar) registers `Muse.editing.unsaved(view, fn)`. Done asks first (`window.confirm`) when anything is unsaved, and so does leaving the page: staying stops the hash change (the guard is added before any other file's `hashchange` listener) and puts the address back. Closing the tab asks too (`beforeunload`).
- **Per page.** A page is its route, less what only moves about in it: an element's schematic and point, and the timeline's narrowing (`Muse.editing.pageOf`). Any other page opens read-only. `Muse.editing.startNext()` opens the next page for editing (the timeline card's "Edit it").
- **Reading stays whole.** Links, search, a list's class filter, the timeline's zoom, pan, lanes and filters, a schematic's tabs, pins, zoom and full screen, and the photos (the primary large, the others tapped to see them large; QM14) work without Edit. The calendar reads as words while not editing.

## Tests

The page is tested in headless Chrome with Firebase stubbed (`tests/helpers/muse-stub.js`): `tests/muse-page.test.js` (each story's flows), `tests/muse-timeline-page.test.js`, and `tests/muse-reading.test.js` (M-603: rows, empty sections left out, reading order, folding), and `tests/muse-edit.test.js` (M-601: on every page, at a desktop's and a phone's size, nothing that changes anything is shown or reached by Tab while reading, Edit shows every change control, Done hides them, and unsaved parts warn). The page tests' `edit(page)` and `done(page)` helpers turn a page's Edit on and off.
