'use strict';

const { z } = require('zod');
const { PRIMARY_ORIGIN } = require('../../config');
const { studioTools, relay } = require('../cartographer/studio-tools');
const { createMuseStore, studioImages, MuseError } = require('../../../muse/store');
const { plainText } = require('../../../muse/search');
const { viewSchematic } = require('../../../muse/schematic-view');
const schematics = require('../../../muse/schematics');
const fields = require('../../../muse/fields');
const model = require('../../../muse/model');
const links = require('../../../muse/links');
const calendar = require('../../../muse/calendar');
const timeline = require('../../../muse/timeline');
const manuscripts = require('../../../muse/manuscripts');
const bookmarks = require('../../../muse/bookmarks');

// The Muse's MCP connector (planning/the-muse.md §3 MC1, MC2, EL5, MS5, §5
// M-100; M-106 / #894). Mounted at /mcp/muse and gated by the `muse` claim
// (scope mcp:muse), it does what the Muse's page does — projects, custom
// fields, elements, photos, relationships, versions, classifications and
// classes (M-201 / #914), schematics and their points (M-202 / #915) — plus an outline, full
// text search and lookups across a bible, with the image studio's tools
// (functions/mcp/apps/cartographer/studio-tools.js, without worlds) so Claude
// can fill a project and illustrate it.
//
// Every tool acts on the caller's own projects only. The work is the Muse's
// store (functions/muse/store.js): the page's own plans, done through the
// Admin SDK, with the index and `mentions` kept in step and a version kept
// before every change to a project or an element.

const APP_ID = 'muse';
const TYPES = fields.TYPES;
const ID = /^[A-Za-z0-9_-]{1,128}$/;

const projectId = z
  .string()
  .regex(ID, 'a project id, from list_projects')
  .describe('The project, from list_projects.');
const elementId = z
  .string()
  .regex(ID, 'an element id, from list_elements or find_elements')
  .describe('The element, from list_elements, find_elements or lookup.');
const CLASS = z
  .string()
  .min(1)
  .max(600)
  .describe(
    'A class: its id, or its path ("Weapons › Sword › Longsword", or the end of it, ' +
      '"Sword › Longsword", with › > or / between), or a name only one class has.'
  );
const CLASSIFICATION = z
  .string()
  .min(1)
  .max(200)
  .describe('A classification: its id (list_classifications), or a name only one has.');
const schematicId = z
  .string()
  .min(1)
  .max(200)
  .describe('A schematic: its id (list_schematics), or its name when elementId says whose it is.');
const schematicOwner = z
  .string()
  .min(1)
  .max(200)
  .describe('The location or object: its id (list_elements, find_elements) or a name only it has.');
const schematicElement = z
  .string()
  .min(1)
  .max(200)
  .optional()
  .describe('The location or object it is on: needed only to name a schematic by its name.');
const POINT = z
  .string()
  .min(1)
  .max(200)
  .describe('A point: its id, its number (3 or #3), or a name only one point has.');
const FRACTION = (axis, hint) =>
  z
    .number()
    .min(0)
    .max(1)
    .describe(
      `${axis}: a fraction of the picture's ${hint}, from 0 to 1 (0.5 is the middle). ` +
        'get_schematic draws a grid of tenths to read it from.'
    );
const imageId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,200}$/, 'a studio image id, like img_0123456789abcdef')
  .describe('A studio image, from studio_find, studio_jobs or studio_import.');
const TYPE = z
  .enum(TYPES)
  .describe(
    'character, faction, location, object, concept (magic, religions, laws…), event (a ' +
      'battle, a coronation: a date or short range) or epoch (an age, a war: a range, ' +
      'possibly still going).'
  );
const NAME = z.string().min(1).max(model.LIMITS.name);
const ALIASES = z
  .array(z.string().max(model.LIMITS.alias))
  .max(model.LIMITS.aliases)
  .describe('Other names it goes by. Searched as its name is.');
const MARKDOWN_NOTE =
  'Markdown. Link another element as [Its Name](muse:el/<its id>), or a class as ' +
  '[Its Name](muse:cl/<its id>): it then lists this one under “mentioned in”.';
const DATE_NUMBERS = z.object({
  year: z.number().int(),
  month: z.number().int().min(1).optional(),
  day: z.number().int().min(1).optional(),
  hour: z.number().int().min(0).optional(),
  minute: z.number().int().min(0).optional(),
  circa: z.boolean().optional(),
  era: z.union([z.string().max(60), z.number().int()]).optional(),
});
const VALUE = z.union([z.string().max(fields.LIMITS.text), z.number(), DATE_NUMBERS, z.null()]);
const DATE_OR_TEXT = z.union([z.string().max(200), z.number(), DATE_NUMBERS]);
const WHEN = z
  .union([
    z.string().max(400),
    DATE_NUMBERS,
    z.object({ from: DATE_OR_TEXT, to: DATE_OR_TEXT.nullable().optional() }),
  ])
  .describe(
    'A date or a range, as text in the project’s own form ("3 Hammer 1492 T.A.", "c. 1200", ' +
      '"1190 – 1210", "1190 – ongoing"), or numbers: { year, month?, day?, hour?, minute?, ' +
      'circa?, era? } for a date, { from, to } for a range, `to` null while it goes on. It ' +
      'must fit the project’s calendar (get_calendar).'
  );
const SIGNIFICANCE = z
  .number()
  .int()
  .min(1)
  .max(5)
  .describe(
    'How much it matters, 1 (minor) to 5 (an age-defining event): the timeline shows only the ' +
      'more significant when zoomed out. 3 if left out.'
  );
const FIELD_VALUES = z
  .record(z.string(), VALUE)
  .describe(
    'Custom field values, by key or label (get_project lists them): text, a number, a date, ' +
      'a choice (one of its options) or an element (its id or a name only it has). null ' +
      'clears one. A date is text in the project’s own form ("3 Hammer 1492 T.A.", "c. 1200", ' +
      '"the 3rd of Hammer, 1492, 14:05"; get_project shows it) or numbers { year, month?, ' +
      'day?, hour?, minute?, circa? }, year the running year, or with era (its name or short ' +
      'name) that era’s year. It must fit the project’s calendar (get_calendar).'
  );
const CAL_MONTH = z.object({
  name: z.string().min(1).max(calendar.LIMITS.name),
  short: z.string().max(calendar.LIMITS.short).optional(),
  days: z.number().int().min(1).max(calendar.LIMITS.monthDays),
  outsideWeek: z
    .boolean()
    .optional()
    .describe('A festival day (or days) standing outside the week: weekdays skip it.'),
});
const CAL_ERA = z.object({
  name: z.string().min(1).max(calendar.LIMITS.eraName),
  short: z.string().max(calendar.LIMITS.short).optional(),
  start: z
    .number()
    .int()
    .describe('The running year it starts at; it runs to the next era’s start.'),
  backward: z
    .boolean()
    .optional()
    .describe('Counts backward like BC: its last year (the one before the next era) is its 1.'),
});
const MANUSCRIPT = z
  .string()
  .min(1)
  .max(manuscripts.LIMITS.title)
  .describe('A manuscript: its id (list_manuscripts) or its title.');
const CHAPTER = z
  .union([z.string().min(1).max(manuscripts.LIMITS.title), z.number().int().min(1)])
  .describe('A chapter: its id, its number in the manuscript (from 1) or its title.');
const ACT = z
  .union([z.string().max(manuscripts.LIMITS.title), z.number().int().min(1), z.null()])
  .describe('An act: its id, its number (from 1) or its title; null for no act.');
const STATUS = z.enum(manuscripts.STATUSES);
const LINE = z.number().int().min(1);
const BOOKMARK = z.string().regex(ID).describe('A bookmark’s id (list_bookmarks).');
const readOnly = { readOnlyHint: true, openWorldHint: false };
const writes = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

// The thing a version tool names: a schematic, a class, an element or, with
// none, the project (the store's versionThing).
function versionRef(args) {
  if (args.manuscriptId) return { manuscriptId: args.manuscriptId, chapter: args.chapter };
  if (args.schematicId) return { schematicId: args.schematicId, element: args.elementId };
  if (args.classId) return { classId: args.classId };
  return args.elementId || null;
}

// What an element's photo is called in the studio (as the page names it; M-104).
const KIND_OF_TYPE = {
  character: 'portrait',
  location: 'scene',
  object: 'item',
  faction: 'other',
  concept: 'other',
  event: 'scene',
  epoch: 'other',
};

// A project's title as a studio label (public/apps/muse/js/photos.js labelOf).
function labelOf(title) {
  const label = String(title || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N} '-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .slice(0, 40)
    .trim();
  return label || 'muse';
}

const pageOf = (pid, eid, kind = 'e') =>
  `${PRIMARY_ORIGIN}/apps/muse/#/p/${encodeURIComponent(pid)}` +
  (eid ? `/${kind}/${encodeURIComponent(eid)}` : '');

// A schematic's page: its element's, open at the schematic (and a point).
const schematicPage = (pid, eid, sid, point) =>
  `${pageOf(pid, eid)}/m/${encodeURIComponent(sid)}` +
  (point ? `/${encodeURIComponent(point)}` : '');

// A manuscript's page, and a chapter's (open at a line).
const manuscriptPage = (pid, mid, cid, line) =>
  `${pageOf(pid)}/ms/${encodeURIComponent(mid)}` +
  (cid ? `/${encodeURIComponent(cid)}` + (line ? `/${line}` : '') : '');

// What a photo tool acts on: an element, or a class (`classId`), not both.
function photoTarget(args) {
  if (!args.elementId === !args.classId) {
    throw new MuseError('invalid-argument', 'Give an elementId or a classId, one of them.');
  }
  return args.classId ? { classId: args.classId } : args.elementId;
}

// The studio's tools, without worlds, and studio_generate able to draw an element.
function museStudioTools({ studio, store }) {
  return studioTools({ studio, worlds: false }).map((tool) => {
    if (tool.name !== 'studio_generate') return tool;
    return {
      ...tool,
      description:
        tool.description +
        ' Give `element` to draw one of your elements: its name, appearance (or bio) are ' +
        'added to the prompt, and the title, kind and the project’s label are filled in. ' +
        'When the job is done, put the image on it with add_photos.',
      inputSchema: {
        ...tool.inputSchema,
        element: z
          .object({ projectId, elementId })
          .optional()
          .describe('An element of yours to draw (a character’s portrait, a place, a thing).'),
      },
      handler: (ctx, args) =>
        relay(async () => {
          const { element, ...rest } = args;
          if (!element) return tool.handler(ctx, rest);
          const project = await store.getProject(ctx.uid, element.projectId);
          const el = await store.getElement(ctx.uid, element.projectId, element.elementId);
          const about = plainText(el.appearance || el.bio).slice(0, 1500);
          const result = await tool.handler(ctx, {
            ...rest,
            prompt: `${rest.prompt}\n\n${el.name}${about ? `: ${about}` : ''}`.slice(0, 4000),
            kind: rest.kind || KIND_OF_TYPE[el.type],
            title: rest.title || el.name,
            labels: (rest.labels || []).concat([labelOf(project.title)]),
          });
          return {
            ...result,
            next:
              `Collect it with studio_jobs (ids: ["${result.job.id}"], wait: 45), then put it ` +
              `on ${el.name} with add_photos (projectId "${project.id}", elementId "${el.id}").`,
          };
        }),
    };
  });
}

function museApp({ store, studio, exporter }) {
  const run = (fn) => (ctx, args) => relay(() => fn(ctx, args));
  const withPage = (pid, element) => ({
    ...element,
    page: pageOf(pid, element.id),
    // Where it is marked: each plan's page opens at the first point linking to it.
    ...(element.markedOn
      ? {
          markedOn: element.markedOn.map((m) => ({
            ...m,
            page: schematicPage(pid, m.schematic.element.id, m.schematic.id, m.points[0].id),
          })),
        }
      : {}),
  });
  const classPage = (pid, cls) => ({ ...cls, page: pageOf(pid, cls.id, 'c') });
  // A schematic with the page that opens it, and each point's.
  const withSchematicPage = (pid, s) => ({
    ...s,
    page: schematicPage(pid, s.element.id, s.id),
    ...(s.points
      ? {
          points: s.points.map((pt) => ({
            ...pt,
            page: schematicPage(pid, s.element.id, s.id, pt.id),
          })),
        }
      : {}),
  });
  const withChapterPage = (pid, chapter) => ({
    ...chapter,
    page: manuscriptPage(pid, chapter.manuscript.id, chapter.id),
  });
  const chapterResult = (pid, done) => ({ ...done, chapter: withChapterPage(pid, done.chapter) });
  // A photo tool's result: the element or the class it changed.
  const photoResult = (pid, done) =>
    done.class
      ? { class: classPage(pid, done.class), version: done.version }
      : { element: withPage(pid, done.element), version: done.version };

  return {
    tools: [
      // ── Projects ──
      {
        name: 'list_projects',
        title: 'List projects',
        description:
          'Your Muse projects (world bibles), last changed first: each one’s id, title, short ' +
          'description and cover. get_project reads one; outline lists what is in it.',
        inputSchema: {},
        annotations: readOnly,
        handler: run(async (ctx) => ({ projects: await store.listProjects(ctx.uid) })),
      },
      {
        name: 'get_project',
        title: 'Get a project',
        description:
          'One project: its title, short description, summary (Markdown), cover, how many ' +
          'elements of each type it has, and its custom fields per type (key, label, kind, ' +
          'options), which create_element and update_element fill.',
        inputSchema: { projectId },
        annotations: readOnly,
        handler: run(async (ctx, args) => {
          const project = await store.getProject(ctx.uid, args.projectId);
          return { ...project, page: pageOf(project.id) };
        }),
      },
      {
        name: 'create_project',
        title: 'Make a project',
        description:
          'Make a new project: a title, and optionally a short description (the line on the ' +
          'home page), a summary (Markdown) and a cover (a studio image).',
        inputSchema: {
          title: z.string().min(1).max(200).describe('Its title.'),
          short: z.string().max(300).optional().describe('A line about it.'),
          summary: z.string().max(200000).optional().describe('What it is, in Markdown.'),
          cover: imageId.optional().describe('A studio image for its cover.'),
        },
        annotations: { ...writes, idempotentHint: false },
        handler: run(async (ctx, args) => {
          const project = await store.createProject(ctx.uid, args);
          return { ...project, page: pageOf(project.id) };
        }),
      },
      {
        name: 'update_project',
        title: 'Change a project',
        description:
          'Change a project’s title, short description, summary or cover. A version of it is ' +
          'kept first, so the change can be undone from its versions.',
        inputSchema: {
          projectId,
          title: z.string().min(1).max(200).optional(),
          short: z.string().max(300).optional(),
          summary: z.string().max(200000).optional().describe('Markdown, replacing it whole.'),
          cover: imageId.nullable().optional().describe('A studio image, or null for none.'),
        },
        annotations: { ...writes, idempotentHint: true },
        handler: run(async (ctx, { projectId: pid, ...changes }) =>
          store.updateProject(ctx.uid, pid, changes)
        ),
      },
      {
        name: 'set_fields',
        title: 'Set a type’s custom fields',
        description:
          'Set the custom fields every element of one type has (e.g. Born and Allegiance for ' +
          'characters): the whole list, in order. Keep a field by giving its key (from ' +
          'get_project); one without a key is new; one left out is removed. Kinds: text, ' +
          'number, date, element (a link; options may name the types it can link to) and ' +
          'choice (options: the choices). A kind can’t change. A date field can be put on the ' +
          'timeline (timeline: { significance 1–5, ends }: Born at 3, and Died with ends ' +
          '"Born" makes a life one bar from the one to the other); elements of the type are ' +
          'brought up to date. A version of the project is kept first.',
        inputSchema: {
          projectId,
          type: TYPE,
          fields: z
            .array(
              z.object({
                key: z.string().max(40).optional().describe('An existing field’s key.'),
                label: z.string().min(1).max(fields.LIMITS.label),
                kind: z.enum(fields.KINDS.map((k) => k.id)),
                options: z.array(z.string().max(fields.LIMITS.option)).max(50).optional(),
                timeline: z
                  .object({
                    significance: z.number().int().min(1).max(5).optional(),
                    ends: z
                      .string()
                      .max(60)
                      .nullable()
                      .optional()
                      .describe('The date field this one closes (its key or label).'),
                  })
                  .nullable()
                  .optional()
                  .describe('Put this date field on the timeline (a date field only).'),
              })
            )
            .max(fields.LIMITS.perType),
        },
        annotations: { ...writes, idempotentHint: true },
        handler: run(async (ctx, args) =>
          store.setFields(ctx.uid, args.projectId, args.type, args.fields)
        ),
      },

      // ── The calendar (M-301) ──
      {
        name: 'get_calendar',
        title: 'Read a project’s calendar',
        description:
          'A project’s calendar: its months (with festival days outside the week), weekdays, ' +
          'seasons, hours and minutes, eras over one running count of years, and the pattern ' +
          'dates are written by, with an example of each pattern offered and the tokens to ' +
          'make one. Until it has its own, a project uses the Gregorian (no leap days). Lists ' +
          'the dates on elements that no longer fit it (a 31st of a month now 30 long), to fix.',
        inputSchema: { projectId },
        annotations: readOnly,
        handler: run(async (ctx, { projectId: pid }) => store.getCalendar(ctx.uid, pid)),
      },
      {
        name: 'set_calendar',
        title: 'Set a project’s calendar',
        description:
          'Set a project’s calendar: start from "gregorian" (365 days, no leap days) or ' +
          '"blank" (years only), or from the one it has, and give the parts to replace, each ' +
          'whole. Every year is the same length. Eras run over one count of years: each starts ' +
          'at a running year and runs to the next; one counting backward (like BC) counts its ' +
          'last year as 1, so another must follow it. Dates keep their numbers when it changes: ' +
          'those that no longer fit are listed (misfits). A version of the project is kept first.',
        inputSchema: {
          projectId,
          start: z.enum(['gregorian', 'blank']).optional(),
          months: z.array(CAL_MONTH).max(calendar.LIMITS.months).optional(),
          weekdays: z
            .array(z.string().min(1).max(calendar.LIMITS.name))
            .max(calendar.LIMITS.weekdays)
            .optional()
            .describe('The week’s days in order; [] for no week.'),
          firstWeekday: z
            .number()
            .int()
            .min(0)
            .optional()
            .describe('The weekday (its place, from 0) of the first day in the week of year 1.'),
          seasons: z
            .array(
              z.object({
                name: z.string().min(1).max(calendar.LIMITS.name),
                month: z.number().int().min(1).describe('The month it starts in, from 1.'),
                day: z.number().int().min(1).describe('The day it starts on.'),
              })
            )
            .max(calendar.LIMITS.seasons)
            .optional(),
          hoursPerDay: z.number().int().min(1).max(calendar.LIMITS.hours).optional(),
          minutesPerHour: z.number().int().min(1).max(calendar.LIMITS.minutes).optional(),
          eras: z.array(CAL_ERA).max(calendar.LIMITS.eras).optional(),
          format: z
            .string()
            .min(1)
            .max(calendar.LIMITS.format)
            .optional()
            .describe(
              'The pattern dates are written by: one of get_calendar’s formats, or made of ' +
                'tokens: ' +
                calendar.TOKENS.map((t) => `{${t.id}} ${t.name.toLowerCase()}`).join(', ') +
                '. A date without a day or month drops those tokens.'
            ),
        },
        annotations: { ...writes, idempotentHint: true },
        handler: run(async (ctx, { projectId: pid, ...changes }) =>
          store.setCalendar(ctx.uid, pid, changes)
        ),
      },

      // ── Elements ──
      {
        name: 'list_elements',
        title: 'List elements',
        description:
          'A project’s elements by name: each one’s id, type, name, aliases, primary image ' +
          'and classes (as paths). Narrow by type, or by a class (with everything beneath it: ' +
          '"Sword" lists the Longswords); retired: true lists the retired ones instead.',
        inputSchema: {
          projectId,
          type: TYPE.optional(),
          class: CLASS.optional().describe(
            'Only elements in this class or beneath it (its id or path).'
          ),
          retired: z.boolean().optional().describe('List retired elements instead.'),
        },
        annotations: readOnly,
        handler: run(async (ctx, args) => {
          const elements = await store.listElements(ctx.uid, args.projectId, args);
          return { elements, count: elements.length };
        }),
      },
      {
        name: 'find_elements',
        title: 'Find elements by name',
        description:
          'Elements whose name or an alias matches, best first (an exact name, then one that ' +
          'starts with it, then a word that does, then any that holds it), as the page’s ' +
          'search box finds them. `matched` is the alias that matched. With `class`, only ' +
          'elements in that class or beneath it ("Sword" finds a Longsword), and the query ' +
          'may be left out. For words in bios, use search.',
        inputSchema: {
          projectId,
          query: z.string().max(200).optional().describe('A name or alias, or part of one.'),
          class: CLASS.optional().describe('Only elements in this class or beneath it.'),
          types: z.array(z.enum(TYPES)).max(TYPES.length).optional().describe('Only these types.'),
          limit: z.number().int().min(1).max(50).optional().describe('At most this many (10).'),
        },
        annotations: readOnly,
        handler: run(async (ctx, args) => {
          if (!args.query && !args.class) {
            throw new MuseError('invalid-argument', 'Give a query, or a class to list.');
          }
          return {
            elements: await store.findElements(ctx.uid, args.projectId, args.query, args),
          };
        }),
      },
      {
        name: 'get_element',
        title: 'Get an element',
        description:
          'One element in full: name, aliases, bio (Markdown), custom fields by label, a ' +
          'character’s appearance and residence, its classes (as paths), its photos (studio ' +
          'images, with the primary), ' +
          'its relationships as it sees them ("mother of Anne"), the elements it links to and ' +
          'those that link to it (mentioned in), the schematics that mark it (marked on: ' +
          'each with its points’ numbers), its events (those related to it, or in a lane linked ' +
          'to it, in date order), an epoch’s parts, what it puts on the timeline, and its ' +
          'page’s link.',
        inputSchema: { projectId, elementId },
        annotations: readOnly,
        handler: run(async (ctx, args) =>
          withPage(args.projectId, await store.getElement(ctx.uid, args.projectId, args.elementId))
        ),
      },
      {
        name: 'create_element',
        title: 'Make an element',
        description:
          'Make a character, faction, location, object, concept, event or epoch: its name, and ' +
          'optionally aliases, a bio, custom field values, photos (studio images; the first is ' +
          'primary unless primary says) and, for a character, an appearance and a residence (a ' +
          'location), and classes (by id or path; see list_classifications). An event or epoch ' +
          'also has `when` (an event’s date or short range; an epoch’s range, its end left ' +
          'open while it goes on), `significance` (1–5), a `lane` (set_lanes; its id or name) ' +
          'and `partOf` (an epoch’s id or name: a battle in a war). ' +
          MARKDOWN_NOTE +
          ' Relate it to others with set_relationship.',
        inputSchema: {
          projectId,
          type: TYPE,
          name: NAME.describe('Its name.'),
          aliases: ALIASES.optional(),
          bio: z.string().max(model.LIMITS.bio).optional().describe(`Its bio. ${MARKDOWN_NOTE}`),
          fields: FIELD_VALUES.optional(),
          appearance: z
            .string()
            .max(model.LIMITS.appearance)
            .optional()
            .describe('A character’s look, in Markdown.'),
          residence: z
            .string()
            .max(200)
            .optional()
            .describe('A character’s home: a location’s id, or a name only it has.'),
          photos: z.array(imageId).max(model.LIMITS.images).optional().describe('Studio images.'),
          primary: imageId.optional().describe('Which of the photos is primary (the first).'),
          classes: z
            .array(CLASS)
            .max(50)
            .optional()
            .describe('Its classes, at any level, by id or path.'),
          when: WHEN.optional(),
          significance: SIGNIFICANCE.optional(),
          lane: z.string().max(200).optional().describe('An event’s or epoch’s lane: id or name.'),
          partOf: z
            .string()
            .max(200)
            .optional()
            .describe('The epoch an event or epoch is part of: its id, or a name only it has.'),
        },
        annotations: { ...writes, idempotentHint: false },
        handler: run(async (ctx, { projectId: pid, ...input }) =>
          withPage(pid, await store.createElement(ctx.uid, pid, input))
        ),
      },
      {
        name: 'update_element',
        title: 'Change an element',
        description:
          'Change an element’s name, aliases, bio, custom fields, a character’s appearance or ' +
          'residence, or an event’s or epoch’s when, significance, lane and partOf. Texts are ' +
          'replaced whole; fields given change and the rest stay (null clears one). ' +
          MARKDOWN_NOTE +
          ' A version of it is kept first, so the change can be undone.',
        inputSchema: {
          projectId,
          elementId,
          name: NAME.optional(),
          aliases: ALIASES.optional(),
          bio: z.string().max(model.LIMITS.bio).optional(),
          fields: FIELD_VALUES.optional(),
          appearance: z.string().max(model.LIMITS.appearance).optional(),
          residence: z
            .string()
            .max(200)
            .nullable()
            .optional()
            .describe('A location’s id or name, or null for none.'),
          when: WHEN.nullable().optional(),
          significance: SIGNIFICANCE.optional(),
          lane: z
            .string()
            .max(200)
            .nullable()
            .optional()
            .describe('A lane’s id or name; null for none.'),
          partOf: z
            .string()
            .max(200)
            .nullable()
            .optional()
            .describe('An epoch’s id or name; null for none.'),
        },
        annotations: { ...writes, idempotentHint: true },
        handler: run(async (ctx, { projectId: pid, elementId: eid, ...input }) => {
          const done = await store.updateElement(ctx.uid, pid, eid, input);
          return { element: withPage(pid, done.element), version: done.version };
        }),
      },
      {
        name: 'retire_element',
        title: 'Retire an element',
        description:
          'Retire an element: it leaves lists, search and links, but keeps its page and all it ' +
          'holds, and can be brought back (restore: true). A version is kept first.',
        inputSchema: {
          projectId,
          elementId,
          restore: z.boolean().optional().describe('Bring a retired element back.'),
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
        handler: run(async (ctx, args) => {
          const done = await store.retireElement(ctx.uid, args.projectId, args.elementId, args);
          return { element: withPage(args.projectId, done.element), version: done.version };
        }),
      },
      {
        name: 'add_photos',
        title: 'Add photos to an element or a class',
        description:
          'Add studio images to an element’s photos (or a class’s, with classId), after those ' +
          'it has. The first photo it gets is its primary, shown in lists; primary: true makes ' +
          'the first added the primary. Make or find images with the studio tools ' +
          '(studio_generate, studio_find, studio_import). A version is kept first.',
        inputSchema: {
          projectId,
          elementId: elementId.optional(),
          classId: CLASS.optional().describe('A class instead of an element.'),
          imageIds: z.array(imageId).min(1).max(50),
          primary: z.boolean().optional().describe('Make the first image added the primary.'),
        },
        annotations: { ...writes, idempotentHint: true },
        handler: run(async (ctx, args) =>
          photoResult(
            args.projectId,
            await store.addPhotos(ctx.uid, args.projectId, photoTarget(args), args.imageIds, args)
          )
        ),
      },
      {
        name: 'remove_photo',
        title: 'Take a photo off an element or a class',
        description:
          'Take an image off an element’s photos (or a class’s, with classId); it stays in ' +
          'the studio. If it was the primary, the next takes its place. A version is kept first.',
        inputSchema: {
          projectId,
          elementId: elementId.optional(),
          classId: CLASS.optional().describe('A class instead of an element.'),
          imageId,
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
        handler: run(async (ctx, args) =>
          photoResult(
            args.projectId,
            await store.removePhoto(ctx.uid, args.projectId, photoTarget(args), args.imageId)
          )
        ),
      },
      {
        name: 'set_primary',
        title: 'Choose a primary photo',
        description:
          'Make one of an element’s photos (or a class’s, with classId) its primary, the one ' +
          'shown in lists and links. A version is kept first.',
        inputSchema: {
          projectId,
          elementId: elementId.optional(),
          classId: CLASS.optional().describe('A class instead of an element.'),
          imageId,
        },
        annotations: { ...writes, idempotentHint: true },
        handler: run(async (ctx, args) =>
          photoResult(
            args.projectId,
            await store.setPrimary(ctx.uid, args.projectId, photoTarget(args), args.imageId)
          )
        ),
      },

      // ── Classifications and classes (M-201) ──
      {
        name: 'list_classifications',
        title: 'List classifications',
        description:
          'A project’s classifications, by element type: trees of classes such as Weapons › ' +
          'Sword › Double Edge › Longsword for objects. Each is single (an element holds one ' +
          'of its classes) or multiple. Each class has its id, name, how many live elements ' +
          'are in it (`in`) and in it or beneath it (`all`), and its subclasses.',
        inputSchema: { projectId, type: TYPE.optional().describe('Only this type.') },
        annotations: readOnly,
        handler: run(async (ctx, args) => store.listClassifications(ctx.uid, args.projectId, args)),
      },
      {
        name: 'get_class',
        title: 'Get a class',
        description:
          'One class in full: its path, classification, description (Markdown), photos, ' +
          'subclasses, the live elements in it and those beneath it, and what links to it.',
        inputSchema: { projectId, classId: CLASS },
        annotations: readOnly,
        handler: run(async (ctx, args) =>
          classPage(args.projectId, await store.getClass(ctx.uid, args.projectId, args.classId))
        ),
      },
      {
        name: 'create_classification',
        title: 'Make a classification',
        description:
          'Make a classification for one element type (Weapons, Materials or Rarity for ' +
          'objects): a tree of classes to sort its elements by. multiple: true lets an ' +
          'element hold several of its classes; otherwise one, and a second replaces it. ' +
          'Then add classes with create_class.',
        inputSchema: {
          projectId,
          type: TYPE,
          name: z.string().min(1).max(100).describe('Its name, unique among the type’s.'),
          multiple: z.boolean().optional().describe('An element may hold several (false).'),
        },
        annotations: { ...writes, idempotentHint: false },
        handler: run(async (ctx, { projectId: pid, ...input }) => ({
          classification: await store.createClassification(ctx.uid, pid, input),
        })),
      },
      {
        name: 'update_classification',
        title: 'Change a classification',
        description:
          'Rename a classification, or make it single or multiple. It can’t be made single ' +
          'while an element holds two of its classes. Its type never changes.',
        inputSchema: {
          projectId,
          classificationId: CLASSIFICATION,
          name: z.string().min(1).max(100).optional(),
          multiple: z.boolean().optional(),
        },
        annotations: { ...writes, idempotentHint: true },
        handler: run(async (ctx, { projectId: pid, classificationId, ...input }) => ({
          classification: await store.updateClassification(ctx.uid, pid, classificationId, input),
        })),
      },
      {
        name: 'delete_classification',
        title: 'Delete a classification',
        description: 'Delete a classification. Refused while it has classes: delete those first.',
        inputSchema: { projectId, classificationId: CLASSIFICATION },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
        handler: run(async (ctx, args) =>
          store.deleteClassification(ctx.uid, args.projectId, args.classificationId)
        ),
      },
      {
        name: 'create_class',
        title: 'Make a class',
        description:
          'Make a class: at the top of a classification (give classificationId), or beneath ' +
          'another class (give parent, by id or path), at most 6 levels deep. Its name is ' +
          'unique among its siblings. A class stays where it is made: to restructure, make the ' +
          'new class, move the elements (classify), and delete the empty one. ' +
          MARKDOWN_NOTE.replace('Markdown.', 'Its description is Markdown.'),
        inputSchema: {
          projectId,
          classificationId: CLASSIFICATION.optional(),
          parent: CLASS.optional().describe('The class to put it beneath.'),
          name: z.string().min(1).max(100),
          description: z.string().max(200000).optional(),
        },
        annotations: { ...writes, idempotentHint: false },
        handler: run(async (ctx, { projectId: pid, classificationId, ...input }) =>
          classPage(
            pid,
            await store.createClass(ctx.uid, pid, { ...input, classification: classificationId })
          )
        ),
      },
      {
        name: 'update_class',
        title: 'Change a class',
        description:
          'Rename a class or replace its description (Markdown). It is never moved. A version ' +
          'of it is kept first.',
        inputSchema: {
          projectId,
          classId: CLASS,
          name: z.string().min(1).max(100).optional(),
          description: z.string().max(200000).optional(),
        },
        annotations: { ...writes, idempotentHint: true },
        handler: run(async (ctx, { projectId: pid, classId, ...input }) => {
          const done = await store.updateClass(ctx.uid, pid, classId, input);
          return { class: classPage(pid, done.class), version: done.version };
        }),
      },
      {
        name: 'delete_class',
        title: 'Delete a class',
        description:
          'Delete a class. Refused while anything is in it: a subclass, or an element (live ' +
          'or retired).',
        inputSchema: { projectId, classId: CLASS },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
        handler: run(async (ctx, args) => store.deleteClass(ctx.uid, args.projectId, args.classId)),
      },
      {
        name: 'classify',
        title: 'Classify an element',
        description:
          'Put an element in classes, or take it out, naming them by id or path. A class can ' +
          'be at any level: "Sword" until it is decided it is a Longsword. A class added ' +
          'replaces one in its own line (Sword, when Longsword is added), and in a single ' +
          'classification the one it held. A version of the element is kept first.',
        inputSchema: {
          projectId,
          elementId,
          add: z.array(CLASS).max(50).optional().describe('Classes to put it in.'),
          remove: z.array(CLASS).max(50).optional().describe('Classes to take it out of.'),
        },
        annotations: { ...writes, idempotentHint: true },
        handler: run(async (ctx, { projectId: pid, elementId: eid, ...input }) => {
          const done = await store.classify(ctx.uid, pid, eid, input);
          return { element: withPage(pid, done.element), version: done.version };
        }),
      },

      // ── Schematics (M-202) ──
      {
        name: 'list_schematics',
        title: 'List an element’s schematics',
        description:
          'The schematics of a location or an object, in order: each one’s id, name, picture ' +
          'and how many points it has. A schematic is a studio picture (a floor plan, a ship’s ' +
          'decks, a machine’s parts) with numbered points on it. get_schematic shows one.',
        inputSchema: { projectId, elementId: schematicOwner },
        annotations: readOnly,
        handler: run(async (ctx, args) => ({
          schematics: (await store.listSchematics(ctx.uid, args.projectId, args.elementId)).map(
            (s) => ({ ...s, page: schematicPage(args.projectId, s.element.id, s.id) })
          ),
        })),
      },
      {
        name: 'get_schematic',
        title: 'Look at a schematic',
        description:
          'A schematic in full: its points (number, name, description, x and y as fractions of ' +
          'the picture from its top left, and the element each links to), and the picture to ' +
          'look at with the numbered pins drawn on it and a light grid of tenths (the lines are ' +
          'marked 1 to 9, along the top for x and down the left for y). Use the grid to place ' +
          'a point with set_point, then look again to check it. grid: false draws the pins only.',
        inputSchema: {
          projectId,
          schematicId,
          elementId: schematicElement,
          grid: z.boolean().optional().describe('Draw the grid of tenths (true).'),
        },
        annotations: readOnly,
        handler: (ctx, args) =>
          relay(async () => {
            const { schematic, image } = await store.schematicForView(
              ctx.uid,
              args.projectId,
              args.schematicId,
              args.elementId
            );
            const body = withSchematicPage(args.projectId, schematic);
            let view = null;
            try {
              if (!studio) throw new Error('the studio is not connected');
              if (!image) throw new Error('its picture is no longer in the studio');
              const record = await studio.library().getImage(schematic.picture.id);
              const version = record.versions.find((v) => v.n === record.current);
              view = await viewSchematic(await studio.load(version.path), schematic.points, {
                grid: args.grid !== false,
              });
            } catch (err) {
              body.view = err.tooLarge
                ? `It can't be shown here (${err.message}); open its link to see it.`
                : `It can't be shown: ${err.message}.`;
            }
            return {
              content: [
                ...(view
                  ? [{ type: 'image', data: view.data.toString('base64'), mimeType: view.mimeType }]
                  : []),
                { type: 'text', text: JSON.stringify(body, null, 2) },
              ],
              structuredContent: body,
            };
          }),
      },
      {
        name: 'add_schematic',
        title: 'Add a schematic to a location or object',
        description:
          'Put a studio picture on a location or an object as a schematic (after any it has), ' +
          'with a name ("Ground floor"). Make or find the picture with the studio tools ' +
          '(studio_generate with kind "schematic", studio_find, studio_import). It starts with ' +
          'no points: place them with set_point.',
        inputSchema: {
          projectId,
          elementId: schematicOwner,
          name: z.string().min(1).max(schematics.LIMITS.name),
          imageId,
        },
        annotations: writes,
        handler: run(async (ctx, args) => {
          const done = await store.addSchematic(ctx.uid, args.projectId, {
            element: args.elementId,
            name: args.name,
            image: args.imageId,
          });
          return {
            schematic: withSchematicPage(args.projectId, done.schematic),
            next: 'Look at it with get_schematic, then place points with set_point.',
          };
        }),
      },
      {
        name: 'update_schematic',
        title: 'Change a schematic',
        description:
          'Rename a schematic, change its picture (the points stay where they are, so check ' +
          'them with get_schematic) or move it to a place among its element’s schematics ' +
          '(position, from 1). A version is kept first.',
        inputSchema: {
          projectId,
          schematicId,
          elementId: schematicElement,
          name: z.string().min(1).max(schematics.LIMITS.name).optional(),
          imageId: imageId.optional(),
          position: z.number().int().min(1).max(100).optional().describe('Its place, from 1.'),
        },
        annotations: { ...writes, idempotentHint: true },
        handler: run(async (ctx, args) => {
          const done = await store.updateSchematic(
            ctx.uid,
            args.projectId,
            args.schematicId,
            { name: args.name, image: args.imageId, position: args.position },
            args.elementId
          );
          return {
            schematic: withSchematicPage(args.projectId, done.schematic),
            version: done.version,
          };
        }),
      },
      {
        name: 'remove_schematic',
        title: 'Remove a schematic',
        description:
          'Delete a schematic and its points; the picture stays in the studio. A version is ' +
          'kept first.',
        inputSchema: { projectId, schematicId, elementId: schematicElement },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
        handler: run(async (ctx, args) =>
          store.removeSchematic(ctx.uid, args.projectId, args.schematicId, args.elementId)
        ),
      },
      {
        name: 'set_point',
        title: 'Place or change a point',
        description:
          'Add a point to a schematic (leave `point` out: it takes the next number) or change ' +
          'one (point: its id, number or name). A point has a name, a description (Markdown), ' +
          'a place on the picture (x across and y down, fractions from 0 to 1 from the top ' +
          'left) and optionally a link to an element (by id or a name only it has; null takes ' +
          'the link off): that element’s page then says where it is marked. A new point needs ' +
          'a name, x and y. Read the place off get_schematic’s grid, and look again to check. ' +
          'A version is kept first.',
        inputSchema: {
          projectId,
          schematicId,
          elementId: schematicElement,
          point: POINT.optional().describe('The point to change; none adds one.'),
          name: z.string().min(1).max(schematics.LIMITS.name).optional(),
          description: z
            .string()
            .max(schematics.LIMITS.description)
            .optional()
            .describe(MARKDOWN_NOTE),
          x: FRACTION('x', 'width, from its left edge').optional(),
          y: FRACTION('y', 'height, from its top edge').optional(),
          link: z
            .string()
            .max(200)
            .nullable()
            .optional()
            .describe('The element it links to: its id or a name only it has; null for none.'),
        },
        annotations: { ...writes, idempotentHint: false },
        handler: run(async (ctx, args) => {
          const done = await store.setPoint(
            ctx.uid,
            args.projectId,
            args.schematicId,
            {
              point: args.point,
              name: args.name,
              description: args.description,
              x: args.x,
              y: args.y,
              link: args.link,
            },
            args.elementId
          );
          return {
            schematic: withSchematicPage(args.projectId, done.schematic),
            version: done.version,
            next: 'Check where it landed with get_schematic.',
          };
        }),
      },
      {
        name: 'remove_point',
        title: 'Take a point off a schematic',
        description:
          'Remove a point from a schematic; the points after it are numbered one less. A ' +
          'version is kept first.',
        inputSchema: { projectId, schematicId, elementId: schematicElement, point: POINT },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
        handler: run(async (ctx, args) => {
          const done = await store.removePoint(
            ctx.uid,
            args.projectId,
            args.schematicId,
            args.point,
            args.elementId
          );
          return {
            schematic: withSchematicPage(args.projectId, done.schematic),
            version: done.version,
          };
        }),
      },

      // ── Manuscripts (M-501) ──
      {
        name: 'list_manuscripts',
        title: 'List manuscripts',
        description:
          'A project’s manuscripts, in order: each one’s id, title, sneak peek, how many acts ' +
          'and live chapters it has and its words. get_manuscript shows one’s contents.',
        inputSchema: { projectId },
        annotations: readOnly,
        handler: run(async (ctx, args) => ({
          manuscripts: (await store.listManuscripts(ctx.uid, args.projectId)).map((m) => ({
            ...m,
            page: manuscriptPage(args.projectId, m.id),
          })),
        })),
      },
      {
        name: 'get_manuscript',
        title: 'A manuscript’s contents',
        description:
          'A manuscript with its contents by act: each chapter’s number (counted through the ' +
          'whole manuscript), id, title, status (idea, draft, revised or done) and words, each ' +
          'act’s words, and its retired chapters. Read a chapter with read_chapter.',
        inputSchema: { projectId, manuscript: MANUSCRIPT },
        annotations: readOnly,
        handler: run(async (ctx, args) => {
          const m = await store.getManuscript(ctx.uid, args.projectId, args.manuscript);
          return { ...m, page: manuscriptPage(args.projectId, m.id) };
        }),
      },
      {
        name: 'create_manuscript',
        title: 'Start a manuscript',
        description:
          'Start a manuscript (a novel, a novella, a story) in a project, after any it has: a ' +
          'title, an optional sneak peek (Markdown: the blurb a reader sees first) and, if it ' +
          'is to have them, its acts’ titles in order. Acts are optional; chapters go into ' +
          'them, or straight into the manuscript. Add chapters with add_chapter.',
        inputSchema: {
          projectId,
          title: z.string().min(1).max(manuscripts.LIMITS.title),
          peek: z.string().max(manuscripts.LIMITS.peek).optional().describe('The sneak peek.'),
          acts: z
            .array(z.string().min(1).max(manuscripts.LIMITS.title))
            .max(manuscripts.LIMITS.acts)
            .optional()
            .describe('Its acts’ titles, in order.'),
        },
        annotations: { ...writes, idempotentHint: false },
        handler: run(async (ctx, { projectId: pid, ...input }) => {
          const done = await store.createManuscript(ctx.uid, pid, input);
          return {
            manuscript: { ...done.manuscript, page: manuscriptPage(pid, done.manuscript.id) },
          };
        }),
      },
      {
        name: 'update_manuscript',
        title: 'Change a manuscript',
        description:
          'Rename a manuscript, change its sneak peek, set its acts or move it among the ' +
          'project’s manuscripts (position, from 1). `acts` is the whole list in order: each ' +
          'an existing act (by id, or a title it has now) or a new one ({ title }); an act left ' +
          'out is deleted, which is refused while it holds chapters (move them first with ' +
          'update_chapter). A version is kept first.',
        inputSchema: {
          projectId,
          manuscript: MANUSCRIPT,
          title: z.string().min(1).max(manuscripts.LIMITS.title).optional(),
          peek: z.string().max(manuscripts.LIMITS.peek).optional(),
          acts: z
            .array(
              z.union([
                z.string().min(1).max(manuscripts.LIMITS.title),
                z.object({
                  id: z.string().regex(ID).optional().describe('An act it has.'),
                  title: z.string().min(1).max(manuscripts.LIMITS.title),
                }),
              ])
            )
            .max(manuscripts.LIMITS.acts)
            .optional()
            .describe('Every act, in order.'),
          position: z.number().int().min(1).max(100).optional().describe('Its place, from 1.'),
        },
        annotations: { ...writes, idempotentHint: true },
        handler: run(async (ctx, { projectId: pid, manuscript, ...input }) => {
          const done = await store.updateManuscript(ctx.uid, pid, manuscript, input);
          return {
            manuscript: { ...done.manuscript, page: manuscriptPage(pid, done.manuscript.id) },
            ...(done.version ? { version: done.version } : {}),
          };
        }),
      },
      {
        name: 'delete_manuscript',
        title: 'Delete a manuscript',
        description:
          'Delete a manuscript that has no chapters, live or retired. One that has them is ' +
          'refused: retire its chapters, or keep it.',
        inputSchema: { projectId, manuscript: MANUSCRIPT },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
        handler: run(async (ctx, args) =>
          store.deleteManuscript(ctx.uid, args.projectId, args.manuscript)
        ),
      },
      {
        name: 'add_chapter',
        title: 'Add a chapter',
        description:
          'Add a chapter to a manuscript: a title, a status (idea, draft, revised or done; ' +
          'draft unless given), its text and notes (Markdown; @-links are ' +
          '[name](muse:el/<elementId>), and make it show in that element’s "Mentioned in"). ' +
          'It goes at the end of an act (act: id, number or title; null for none; the last act ' +
          'unless given), or at a place in the manuscript (position, from 1).',
        inputSchema: {
          projectId,
          manuscript: MANUSCRIPT,
          title: z.string().min(1).max(manuscripts.LIMITS.title),
          status: STATUS.optional(),
          text: z.string().max(manuscripts.LIMITS.text).optional(),
          notes: z.string().max(manuscripts.LIMITS.notes).optional(),
          act: ACT.optional(),
          position: LINE.optional().describe('Its number in the manuscript, from 1.'),
        },
        annotations: { ...writes, idempotentHint: false },
        handler: run(async (ctx, { projectId: pid, manuscript, ...input }) => {
          const done = await store.addChapter(ctx.uid, pid, manuscript, input);
          return { chapter: withChapterPage(pid, done.chapter) };
        }),
      },
      {
        name: 'update_chapter',
        title: 'Change a chapter',
        description:
          'Change a chapter’s title, status, notes, its act (act: id, number or title; null ' +
          'for none; it goes to that act’s end) or its place (position: its number in the ' +
          'manuscript, from 1, or within its act if act is given too). Its text is ' +
          'write_chapter’s and edit_chapter’s. A version is kept first.',
        inputSchema: {
          projectId,
          manuscript: MANUSCRIPT,
          chapter: CHAPTER,
          title: z.string().min(1).max(manuscripts.LIMITS.title).optional(),
          status: STATUS.optional(),
          notes: z.string().max(manuscripts.LIMITS.notes).optional(),
          act: ACT.optional(),
          position: LINE.optional(),
        },
        annotations: { ...writes, idempotentHint: true },
        handler: run(async (ctx, { projectId: pid, manuscript, chapter, ...input }) =>
          chapterResult(pid, await store.updateChapter(ctx.uid, pid, manuscript, chapter, input))
        ),
      },
      {
        name: 'retire_chapter',
        title: 'Retire a chapter',
        description:
          'Take a chapter out of its manuscript’s contents and counts; it is kept, listed with ' +
          'the retired, and can be brought back (restore: true; it goes at the end). A version ' +
          'is kept first.',
        inputSchema: {
          projectId,
          manuscript: MANUSCRIPT,
          chapter: CHAPTER,
          restore: z.boolean().optional().describe('Bring a retired chapter back.'),
        },
        annotations: { ...writes, idempotentHint: true },
        handler: run(async (ctx, args) =>
          chapterResult(
            args.projectId,
            await store.retireChapter(ctx.uid, args.projectId, args.manuscript, args.chapter, {
              restore: args.restore,
            })
          )
        ),
      },
      {
        name: 'read_chapter',
        title: 'Read a chapter',
        description:
          'A chapter’s text by lines, numbered from 1 (a line is a paragraph, a heading or a ' +
          'blank between them), from `from` to `to` (at most ' +
          manuscripts.LIMITS.lines +
          ' at once), with the total, where it is (its manuscript, act and number), its words ' +
          'and its notes. Edit what you read with edit_chapter.',
        inputSchema: {
          projectId,
          manuscript: MANUSCRIPT,
          chapter: CHAPTER,
          from: LINE.optional().describe('The first line (1).'),
          to: LINE.optional().describe('The last line.'),
        },
        annotations: readOnly,
        handler: run(async (ctx, args) => {
          const done = await store.readChapter(
            ctx.uid,
            args.projectId,
            args.manuscript,
            args.chapter,
            { from: args.from, to: args.to }
          );
          return { ...done, chapter: withChapterPage(args.projectId, done.chapter) };
        }),
      },
      {
        name: 'write_chapter',
        title: 'Write a chapter’s whole text',
        description:
          'Replace a chapter’s whole text (Markdown). For a change to part of it, use ' +
          'edit_chapter. Its words, @-links and images are counted again. A version is kept ' +
          'first.',
        inputSchema: {
          projectId,
          manuscript: MANUSCRIPT,
          chapter: CHAPTER,
          text: z.string().max(manuscripts.LIMITS.text),
        },
        annotations: { ...writes, idempotentHint: true },
        handler: run(async (ctx, args) =>
          chapterResult(
            args.projectId,
            await store.writeChapter(
              ctx.uid,
              args.projectId,
              args.manuscript,
              args.chapter,
              args.text
            )
          )
        ),
      },
      {
        name: 'edit_chapter',
        title: 'Edit part of a chapter',
        description:
          'Change part of a chapter’s text, one of three ways. Lines: `from`, `to` and ' +
          '`expected` (the text of those lines now, as read_chapter gave them, joined by line ' +
          'breaks) and `text`, what goes there (empty to delete them). After: `after` (a line ' +
          'number, 0 for the start) and `text`, to insert. Passage: `find` (an exact passage, ' +
          'found once) and `replace`. If the chapter is not as the edit expects (lines changed, ' +
          'the passage not there or there twice) nothing is changed: read it again. Gives the ' +
          'lines changed with one either side. A version is kept first.',
        inputSchema: {
          projectId,
          manuscript: MANUSCRIPT,
          chapter: CHAPTER,
          from: LINE.optional(),
          to: LINE.optional(),
          expected: z.string().max(manuscripts.LIMITS.text).optional(),
          after: z.number().int().min(0).optional(),
          text: z.string().max(manuscripts.LIMITS.text).optional(),
          find: z.string().min(1).max(manuscripts.LIMITS.text).optional(),
          replace: z.string().max(manuscripts.LIMITS.text).optional(),
        },
        annotations: { ...writes, idempotentHint: false },
        handler: run(async (ctx, { projectId: pid, manuscript, chapter, ...edit }) =>
          chapterResult(pid, await store.editChapter(ctx.uid, pid, manuscript, chapter, edit))
        ),
      },

      // ── Words and bookmarks (M-503) ──
      {
        name: 'word_counts',
        title: 'Words written',
        description:
          'How many words the project’s manuscripts hold (each manuscript, or the one named), ' +
          'and the words written each day: today’s (the words now less the day’s start, never ' +
          'below 0, on the project’s day in its time zone) and the last `days` days, oldest ' +
          'first (30 unless asked, at most 366). Words written through this connector count ' +
          'on the day they are written, as the page’s do.',
        inputSchema: {
          projectId,
          manuscript: MANUSCRIPT.optional(),
          days: z.number().int().min(1).max(366).optional().describe('How many days (30).'),
        },
        annotations: readOnly,
        handler: run(async (ctx, args) => {
          const done = await store.wordCounts(ctx.uid, args.projectId, {
            manuscript: args.manuscript,
            span: args.days,
          });
          return {
            ...done,
            manuscripts: done.manuscripts.map((m) => ({
              ...m,
              page: manuscriptPage(args.projectId, m.id),
            })),
          };
        }),
      },
      {
        name: 'list_bookmarks',
        title: 'List bookmarks',
        description:
          'The project’s bookmarks (or those of one manuscript): each with its name, chapter and ' +
          'the line it is at now (found again by the line’s first words if the text has ' +
          'moved: `moved`; `lost` when those words are gone and it keeps its old line), and a ' +
          'page link that opens there.',
        inputSchema: { projectId, manuscript: MANUSCRIPT.optional() },
        annotations: readOnly,
        handler: run(async (ctx, args) => ({
          bookmarks: (await store.listBookmarks(ctx.uid, args.projectId, args.manuscript)).map(
            (b) => ({
              ...b,
              page: manuscriptPage(args.projectId, b.manuscript.id, b.chapter.id, b.line),
            })
          ),
        })),
      },
      {
        name: 'set_bookmark',
        title: 'Set a bookmark',
        description:
          'Bookmark a line of a chapter, with a name (the chapter’s title and the line if left ' +
          'out). Give `bookmarkId` to move or rename one instead (a move can go to another ' +
          'chapter). A project has at most ' +
          bookmarks.LIMITS.count +
          ' bookmarks.',
        inputSchema: {
          projectId,
          manuscript: MANUSCRIPT,
          chapter: CHAPTER,
          line: LINE.optional().describe('The line, as read_chapter numbers them (1).'),
          name: z.string().min(1).max(bookmarks.LIMITS.name).optional(),
          bookmarkId: BOOKMARK.optional().describe('A bookmark to move or rename.'),
        },
        annotations: { ...writes, idempotentHint: false },
        handler: run(async (ctx, { projectId: pid, manuscript, chapter, bookmarkId, ...input }) => {
          const done = await store.setBookmark(ctx.uid, pid, manuscript, chapter, {
            ...input,
            id: bookmarkId,
          });
          const b = done.bookmark;
          return {
            bookmark: { ...b, page: manuscriptPage(pid, b.manuscript.id, b.chapter.id, b.line) },
          };
        }),
      },
      {
        name: 'remove_bookmark',
        title: 'Remove a bookmark',
        description: 'Remove a bookmark. The chapter is untouched.',
        inputSchema: { projectId, bookmarkId: BOOKMARK },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
        handler: run(async (ctx, args) =>
          store.removeBookmark(ctx.uid, args.projectId, args.bookmarkId)
        ),
      },

      // ── Relationships ──
      {
        name: 'list_relationships',
        title: 'List relationships',
        description:
          'An element’s relationships as it sees them (what it is to each other element, and ' +
          'what each is to it), or with no element every relationship in the project.',
        inputSchema: { projectId, elementId: elementId.optional() },
        annotations: readOnly,
        handler: run(async (ctx, args) => ({
          relationships: await store.listRelationships(ctx.uid, args.projectId, args.elementId),
        })),
      },
      {
        name: 'set_relationship',
        title: 'Relate two elements',
        description:
          'Relate two elements: what a is to b ("mother of") and what b is to a ("daughter ' +
          'of"; left out, the same both ways, as "friend of"), with an optional description. ' +
          'Each element can be named by its id or by a name only it has. It shows on both ' +
          'pages. Give relationshipId to change one’s words, description or time; its two ' +
          'elements are fixed. `when` is its time ("married in 1201", "allies 1190 – 1210"): a ' +
          'date or a range, null to clear it.',
        inputSchema: {
          projectId,
          relationshipId: z.string().regex(ID).optional().describe('A relationship to change.'),
          a: z.string().max(200).optional().describe('The first element (id or name).'),
          b: z.string().max(200).optional().describe('The second element (id or name).'),
          aToB: z.string().max(links.LIMITS.kind).optional().describe('What a is to b.'),
          bToA: z.string().max(links.LIMITS.kind).optional().describe('What b is to a.'),
          description: z.string().max(links.LIMITS.description).optional(),
          when: WHEN.nullable().optional(),
        },
        annotations: { ...writes, idempotentHint: false },
        handler: run(async (ctx, { projectId: pid, ...input }) => ({
          relationship: await store.setRelationship(ctx.uid, pid, input),
        })),
      },
      {
        name: 'remove_relationship',
        title: 'Remove a relationship',
        description: 'Remove a relationship from both its elements.',
        inputSchema: { projectId, relationshipId: z.string().regex(ID) },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
        handler: run(async (ctx, args) =>
          store.removeRelationship(ctx.uid, args.projectId, args.relationshipId)
        ),
      },

      // ── The timeline (M-302) ──
      {
        name: 'set_lanes',
        title: 'Set the timeline’s lanes',
        description:
          'Set the project’s timeline lanes: the whole list, in order. A lane is a row events ' +
          'and epochs sit in (a kingdom, a character, a war), optionally linked to an element ' +
          '(`element`: its id or a name only it has). Keep a lane by giving its id (or its ' +
          'name); one without is new; one left out is removed, and its events and epochs are ' +
          'left in none. A version of the project is kept first.',
        inputSchema: {
          projectId,
          lanes: z
            .array(
              z.object({
                id: z.string().max(40).optional().describe('An existing lane’s id.'),
                name: z.string().min(1).max(timeline.LIMITS.laneName),
                element: z.string().max(200).nullable().optional().describe('Its element.'),
              })
            )
            .max(timeline.LIMITS.lanes),
        },
        annotations: { ...writes, idempotentHint: true },
        handler: run(async (ctx, args) => store.setLanes(ctx.uid, args.projectId, args.lanes)),
      },
      {
        name: 'timeline',
        title: 'Read the timeline',
        description:
          'What falls in a range of dates, by lane, in date order, each date written in the ' +
          'project’s form: events, epochs and the dates of fields on the timeline (a birth). ' +
          'Zoomed out, ask for the significant only: significance 4 lists what is 4 or 5. ' +
          'With no range, everything. An item in a range only in part (an epoch that began ' +
          'before it) is listed.',
        inputSchema: {
          projectId,
          from: DATE_OR_TEXT.optional().describe('The start of the range (a date, as in WHEN).'),
          to: DATE_OR_TEXT.optional().describe('The end of the range.'),
          significance: SIGNIFICANCE.optional().describe('Only this significance and above (1).'),
          lane: z.string().max(200).optional().describe('Only this lane: id or name.'),
          limit: z.number().int().min(1).max(1000).optional().describe('At most this many (200).'),
        },
        annotations: readOnly,
        handler: run(async (ctx, { projectId: pid, ...args }) =>
          store.timelineView(ctx.uid, pid, args)
        ),
      },

      // ── Reading the bible ──
      {
        name: 'outline',
        title: 'A project’s outline',
        description:
          'A project at a glance: its title and summary’s first line, and its elements by ' +
          'type, each with its aliases and the first line of its bio, and its manuscripts ' +
          '(chapters and words). Read one in full with get_element.',
        inputSchema: { projectId, type: TYPE.optional().describe('Only this type.') },
        annotations: readOnly,
        handler: run(async (ctx, args) => store.outline(ctx.uid, args.projectId, args)),
      },
      {
        name: 'search',
        title: 'Search a project’s text',
        description:
          'Search the names, aliases, bios, appearances and text fields of a project’s ' +
          'elements, its classes’ names and descriptions (type "class") and its chapters’ ' +
          'titles, text and notes (type "chapter"; these two unless types is given). Every ' +
          'word must be found in one thing; "words in quotes" are a phrase; ' +
          'case and accents don’t matter. Each result says where it was found, with a snippet ' +
          '(marks are the matches, by character).',
        inputSchema: {
          projectId,
          query: z.string().min(1).max(200),
          types: z.array(z.enum(TYPES)).max(TYPES.length).optional().describe('Only these types.'),
          limit: z.number().int().min(1).max(50).optional().describe('At most this many (20).'),
        },
        annotations: readOnly,
        handler: run(async (ctx, args) => store.search(ctx.uid, args.projectId, args.query, args)),
      },
      {
        name: 'lookup',
        title: 'What the bible says',
        description:
          'What the bible says about a name: the element (or class) it best names, by name or ' +
          'alias, in full, with its relationships (or its elements) and where it is mentioned, ' +
          'and the others the name might mean.',
        inputSchema: { projectId, name: z.string().min(1).max(200) },
        annotations: readOnly,
        handler: run(async (ctx, args) => {
          const found = await store.lookup(ctx.uid, args.projectId, args.name);
          return found.class
            ? { ...found, class: classPage(args.projectId, found.class) }
            : { ...found, element: withPage(args.projectId, found.element) };
        }),
      },
      {
        name: 'save_version',
        title: 'Keep a version',
        description:
          'Keep a named version of an element, a class (classId), a schematic (schematicId), ' +
          'a manuscript (manuscriptId) or one of its chapters (and chapter) or, with none of ' +
          'them, the project, as it is ' +
          'now. Changes made here keep one by themselves; this is for a point worth naming ' +
          '("before the rewrite"). The last 50 of each are kept.',
        inputSchema: {
          projectId,
          elementId: elementId.optional(),
          classId: CLASS.optional().describe('A class instead of an element.'),
          schematicId: schematicId.optional().describe('A schematic instead of an element.'),
          manuscriptId: MANUSCRIPT.optional().describe(
            'A manuscript (its id or title) instead of an element; with `chapter`, its chapter.'
          ),
          chapter: CHAPTER.optional(),
          name: z.string().max(100).optional().describe('What to call it.'),
        },
        annotations: { ...writes, idempotentHint: false },
        handler: run(async (ctx, args) => ({
          version: await store.saveVersion(ctx.uid, args.projectId, versionRef(args), args.name),
        })),
      },

      {
        name: 'list_versions',
        title: 'List versions',
        description:
          'The versions kept of an element, a class (classId), a schematic (schematicId), a ' +
          'manuscript (manuscriptId) or one of its chapters (and chapter) or, with none of ' +
          'them, the project, newest first: each one’s id, name, who kept it ' +
          '(the page, or Claude before a change over the connector) and when. The last 50 of ' +
          'each are kept. Open one with get_version; bring one back with revert.',
        inputSchema: {
          projectId,
          elementId: elementId.optional(),
          classId: CLASS.optional().describe('A class instead of an element.'),
          schematicId: schematicId.optional().describe('A schematic instead of an element.'),
          manuscriptId: MANUSCRIPT.optional().describe(
            'A manuscript (its id or title) instead of an element; with `chapter`, its chapter.'
          ),
          chapter: CHAPTER.optional(),
        },
        annotations: readOnly,
        handler: run(async (ctx, args) =>
          store.listVersions(ctx.uid, args.projectId, versionRef(args))
        ),
      },
      {
        name: 'get_version',
        title: 'Open a version',
        description:
          'One version, compared with now: only the parts that changed since it was kept. ' +
          'A text (a bio, a description, a summary, a schematic’s points) comes as `words`, ' +
          'a chapter’s text by paragraph, then by words in the paragraphs that changed; ' +
          'runs of same, del (in the version, not now) and add (now, not in the version), ' +
          'long unchanged runs shortened; any other part as then and now. full: true adds the ' +
          'whole copy as it was kept (`snapshot`).',
        inputSchema: {
          projectId,
          versionId: z.string().regex(ID, 'a version id, from list_versions'),
          full: z.boolean().optional().describe('Add the whole copy as it was kept.'),
        },
        annotations: readOnly,
        handler: run(async (ctx, args) =>
          store.getVersion(ctx.uid, args.projectId, args.versionId, { full: args.full })
        ),
      },
      {
        name: 'revert',
        title: 'Revert to a version',
        description:
          'Bring an element, a class, a schematic, a manuscript, a chapter or the project back ' +
          'to one of its versions ' +
          '(from list_versions): the whole document as it was kept. What it is now is kept as a ' +
          'version first, so a revert can itself be reverted. Relationships and schematics are ' +
          'their own things and stay as they are, and an element stays retired or live as it is ' +
          'now (a chapter, retired or live, and in its place; a manuscript keeps its chapters, ' +
          'and an act holding chapters now stays). What was deleted since (a class, a lane, an ' +
          'epoch, a photo, a linked element) is ' +
          'left out, and `left` says what.',
        inputSchema: {
          projectId,
          versionId: z.string().regex(ID, 'a version id, from list_versions'),
        },
        annotations: { ...writes, idempotentHint: false },
        handler: run(async (ctx, args) =>
          store.revertVersion(ctx.uid, args.projectId, args.versionId)
        ),
      },

      // ── The Markdown export (M-403) ──
      ...(exporter
        ? [
            {
              name: 'export',
              title: 'Export as Markdown',
              description:
                'The whole project as a zip of Markdown pages, for Obsidian, Craft or any notes ' +
                'app: README.md (the cover, summary and contents), a folder per group with a page ' +
                'per element (YAML front matter, then the page as it reads), Classes/, ' +
                'Schematics/, Timeline.md, Retired/ and images/ (each photo at most 2048 px). ' +
                'Links between pages are ordinary relative links. Gives a download link that ' +
                'lasts an hour (expiresAt); give it to the user to download. Big projects take ' +
                'a while.',
              inputSchema: { projectId },
              annotations: { ...writes, idempotentHint: false },
              handler: run(async (ctx, args) => exporter().exportProject(ctx.uid, args.projectId)),
            },
          ]
        : []),

      // ── The image studio ──
      ...(studio ? museStudioTools({ studio, store }) : []),
    ],
    resources: [
      {
        name: 'projects',
        uri: 'muse://projects',
        title: 'Your projects',
        description: 'Your Muse projects, last changed first (read-only snapshot).',
        mimeType: 'application/json',
        read: async (ctx) => ({ projects: await store.listProjects(ctx.uid) }),
      },
    ],
  };
}

// Registers the Muse on the production registry, backed by Firestore.
function register(registry) {
  const { getFirestore, FieldValue } = require('firebase-admin/firestore');
  const { getStorage } = require('firebase-admin/storage');
  let built;
  const store = new Proxy(
    {},
    {
      get: (_, key) => {
        if (!built) {
          const db = getFirestore();
          built = createMuseStore({ db, FieldValue, images: studioImages(db) });
        }
        return built[key];
      },
    }
  );
  const studio = () => require('../../../studio').studio();
  registry.registerApp(
    APP_ID,
    museApp({
      store,
      exporter: () => require('../../../muse/exporter').productionExporter(),
      studio: {
        library: () => studio().library,
        costs: () => studio().costs,
        jobs: () => studio().jobs,
        styles: () => studio().styles,
        load: async (path) => (await getStorage().bucket().file(path).download())[0],
      },
    })
  );
}

module.exports = { register, museApp, labelOf, APP_ID };
