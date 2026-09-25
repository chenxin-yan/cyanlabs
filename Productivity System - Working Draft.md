---
aliases: [Productivity system redesign]
status: working-draft
created: 2026-09-13
updated: 2026-09-24
---

## About This Document

This is the authoritative working specification for my productivity system. It brings together the agreed structure, ownership rules, and operating workflows. It describes the intended system, not a completed migration.

The document stays at its current location while we finish the design. Its eventual home is `~/atlas/02 areas/system/system.md`. The older [[Productivity System]] document is historical reference. Installed agent instructions and automations may still follow that older design; updating them is part of implementation.

[Design discussion](https://discord.com/channels/1517327667722977330/1545649758482468955)

### Reading and Maintaining the Specification

- The main sections state the agreed operating model. Suggestions that still need a decision are collected under **Open decisions and implementation checks**.
- Keep one current statement of each rule. Replace superseded wording rather than accumulating contradictory decisions.
- Agent procedures should refer to this policy instead of maintaining separate versions of it.
- Editing this document does not authorize file migration, deletion, calendar changes, or service changes.
- Except where explicitly described as an existing location, paths show the future Atlas layout. Examples of individual projects, areas, and collections are illustrative, not a directory inventory to create.

### Contents

1. Principles and ownership
2. Atlas structure and naming
3. Projects, areas, and reference collections
4. Zettel
5. Capture and processing
6. Tasks
7. Calendar and time blocks
8. Daily, weekly, and month-rollover workflows
9. Archive, cold storage, sync, and recovery
10. Migration plan
11. Open decisions and implementation checks
12. References

## 1. Principles and Ownership

1. **One authoritative home for each item or decision.** Other places link to it. Synced replicas, derived views, and recovery backups do not count as competing sources of truth.
2. **Explicit rules.** It should be clear where something belongs, what its state means, and what to do next.
3. **Minimal maintenance.** Add fields, folders, tools, and routines only when they solve a real problem.
4. **Platform independence.** Ordinary files and directories are the foundation. The system must support macOS, Linux, and iPhone access without making one application's internal model the only way to use the information.
5. **Locality.** Keep material with its owning project or context. File by purpose, not extension or the presence of Git.

### What Owns what

- **Calendar** provides views and actions over appointments, meetings, and reserved time in Google Calendar, which remains their authority. The OS owns account connections and calendar selection, not a second event Store.
- **Tasks** owns independent actions, their completion, planned dates, and real deadlines.
- **Atlas** owns notes, project support, knowledge, personal records, and ordinary documents.
- **Project notes** own detailed execution checklists and work progress that do not need independent task-manager attention.

A calendar block reserves capacity; it does not complete work. A project note can reference a Task without duplicating its checkbox or editable deadline. An event displayed alongside Tasks remains a calendar event.

### Life as Code

Atlas as a whole models the information and contexts of my life. `02 areas/system/` holds the rules for operating it, initially in one `system.md` file.

Domain policies stay with their domains. The financial plan belongs in Finance; an exercise plan belongs in its health or fitness context. The system document links to them instead of copying them into a central life configuration. Reusable explanations about productivity belong in zettel; they are different from the policies I actually follow.

Use Markdown for policy, rationale, and runbooks. Add machine-readable configuration when a real tool consumes it. That configuration should be the authoritative input to generated behavior, not another set of values to maintain alongside prose and app settings. Markdown documentation alone is not an executable configuration system.

This direction does not require schemas for every note or a second task/calendar database in files. Automation code and repository-specific documentation stay in their repositories under `~/dev/`. Keep secrets out of documentation and committed configuration.

## 2. Atlas Structure and Naming

The new document library is `~/atlas/`. It will be created separately from the existing `~/notes/` and `~/PARA/`, then populated through a copy-first migration.

```text
~/atlas/
  + inbox/
  01 projects/
    <one folder per project>/
  02 areas/
    system/
      system.md
  03 resources/
    zettel/
      index.md
      sources/
      ideas/
        drafts/
      topics/
      artifacts/
      attachments/
  04 archive/
```

Every immediate child directory of `01 projects/` is a Project. Other area and resource directories are created on demand.

- **`+ inbox/`** holds unprocessed notes and files whose destination or meaning is unclear.
- **`01 projects/`** holds current project folders, without lifecycle states.
- **`02 areas/`** holds ongoing responsibilities and practices, with their supporting material.
- **`03 resources/`** holds independent reference collections, including zettel.
- **`04 archive/`** holds inactive contexts and completed material that still benefits from local access.

Projects, Areas, and Resources contain grouping directories rather than loose files at their category roots. The inbox can receive loose captures. Project ideas are tasks in Later, not notes, until promoted to a project folder.

Create context directories when there is material for them. A single note can justify a useful grouping; there is no minimum file count. Add deeper subdivisions as they become useful, not to fill out a predefined taxonomy. An area can contain temporary subcontexts, such as a course within Education.

### Names and Note Titles

- Use lowercase filenames and directory names, including extensions and `index.md`.
- Use spaces between words in descriptive names. Do not impose kebab-case.
- Number only the top-level PARA categories.
- The filename, without `.md`, is the authoritative note title. Do not require a duplicate `title` property or repeated H1.
- Note contents, citations, proper names, and displayed link text can retain normal capitalization.
- Aliases are useful alternate names, not another maintained copy of the title.

Example: `retries can duplicate side effects.md`.

This naming policy applies to the personal document library, not operating-system files, application internals, or code dependencies. Preserve exact existing paths when documenting the old system. Check case-only renames and name collisions during migration.

Obsidian's inline title displays the filename; it does not insert an H1 into the Markdown. A standalone export may need a generated or deliberately authored document heading. Do not maintain duplicate titles in everyday notes solely to accommodate a possible export.

### Boundaries outside Atlas

Software projects stay under `~/dev/`, using the separate repository-cloning workflow. Repository documentation stays with its repository.

Music-production sessions and their integral audio, assets, and working notes stay together in a separate working location. That location and its sync arrangements still need to be settled. General music knowledge and manuals can belong in Atlas.

A document project can be a local Git repository inside Atlas. Git does not determine its filing category. Moving or backing up such a project must preserve the `.git` directory held on its designated computer.

## 3. Projects, Areas, and Reference Collections

### Filing by Context

Use the first appropriate home:

1. Material integral to a project stays with that project.
2. Material supporting an ongoing area stays with that area.
3. Independent reference material goes in an on-demand Resources collection.
4. Unclear material goes in `+ inbox/` until processed.

Link to shared material rather than copying it into every related project. A course reading can stay with the course while individual assignments link to it. Do not mirror whole subject trees in Areas and Resources.

### Projects Are Folders

Every immediate child directory of `01 projects/` is a Project, even when empty. Its name is the Project name; its contents are freeform. Subdirectories inside it are supporting material, not nested Projects. There is no required `project.md`, metadata, persistent Project ID, or active/paused/done/cancelled status.

Use a Project folder for a finite outcome needing a place for research or material. Work whose steps are already concrete can remain a Task with checklist steps.

Project ideas are tasks in Later. When an idea needs a folder, create one, transfer useful content, then explicitly remove the placeholder Task. These are separate manual actions, not a promotion Workflow.

Review the folders in `01 projects/` during the weekly review; Later is reviewed at month rollover. Project navigation is ordinary folder browsing. The OS recognizes a folder as a Project only while it is an immediate child of `01 projects/`; moving it elsewhere leaves ordinary Atlas content, not an archived Project record.

### Inside a Project or Area

Keep notes, documents, drafts, and supporting assets together in their context. There is no required entry note, `files/`, `attachments/`, ID, metadata header, or fixed set of headings. Use meaningful subfolders when needed rather than a mandatory scaffold.

Outside zettel, notes are freeform. Optional properties and headings are allowed, but no role template is enforced. Notes interprets valid common aliases/tags and internal links, preserving extra properties without making them queryable custom fields. Even a course or project note used as a source does not need the zettel source template.

### Project Execution

Detailed work steps stay in project notes. Concrete commitments needing independent attention, such as submitting an essay, belong in Tasks with any real deadline. Link between the two without maintaining duplicate completion state.

During weekly planning:

1. Review project folders and available capacity.
2. Select the projects to work on this week.
3. Reserve time in Blocks using `Focus: <Project or activity>`. Open the relevant project note separately; Calendar has no structured OS Refs at v1.

At the reserved time, open the note and work from its checklist. Record progress there. Do not create an uncompletable project pointer, a task for every session, or a task merely to check off a calendar reservation.

A project without a block remains visible in the project overview but does not automatically appear in Tasks. Reconsider it during review. If a block is missed, deliberately reschedule or drop the reservation; its underlying work and deadlines still exist.

When setting work aside or finishing it, manually remove unnecessary future reservations and resolve independent commitments. The OS does not track this as a Project status. Moving a folder never changes Tasks or Calendar events.

### Completion and Context Lifecycle

When finished, manually move the folder to its owning context when it still supports that context, or archive it under a meaningful context. No completion action or automatic filing is required. Once outside `01 projects/`, the folder no longer appears in Project navigation. Do not accumulate completed projects in a permanent `done/` lane.

For example:

1. Course readings, lectures, and syllabus live in `02 areas/education/software engineering/`.
2. A substantial essay is worked on in `01 projects/software engineering essay/`.
3. After submission, feedback, and revisions are settled, the essay directory can return to `02 areas/education/software engineering/assignments/` while the course is still active.
4. When the course becomes inactive, archive the course as a unit under `04 archive/education/`.

Add institution or term directories only when they help distinguish courses. The paths above are examples, not required areas.

Folder moves change paths. The OS should automatically repair affected internal document links, without overwriting concurrent edits or hiding incomplete repairs; the safe procedure remains to be demonstrated under [ADR-0013](docs/adr/0013-notes-semantics.md). External moves require established identity rather than guessed renames. Copied OS URLs, Todoist/calendar links and scripts are not maintained links; local Git history still needs preservation. Notes have path-based addresses, not frontmatter IDs or permanent URLs.

### Ordinary Reference Collections

Resources is broader than zettel. A watchlist, equipment comparison, or collection of useful websites can remain an ordinary note in a relevant resource directory. It does not need to become a Source, Idea, or Topic.

For example, `03 resources/cinema/films to watch.md` can be a retained collection of options. This does not change the low-friction capture default for an article found in passing: put its URL in Tasks Inbox and create an Atlas note when actually taking notes.

## 4. Zettel

Zettel lives at `03 resources/zettel/`. It holds connected understanding that can be recovered, questioned, and reused in projects, decisions, writing, and other work.

The goal is more than remembering conclusions. Preserve enough reasoning to reconstruct philosophical arguments, understand technical concepts beyond a particular framework, and recognize assumptions, examples, and limits.

### Note Roles

- **Sources** preserve what a source says and the observations made while engaging with it.
- **Ideas** hold focused, reusable understanding in my own words. Improve an existing explanation when new learning changes it rather than automatically producing another summary.
- **Topics** organize related Ideas and explain useful relationships or reading paths.

These are roles, not maturity levels or subject folders. Course notes and project records can stay with their original contexts and be linked from zettel. Do not duplicate them merely to make every input live under `sources/`.

### Standard Metadata

Within zettel, use the template for the note's role. Keep every defined key present even when its value is empty. List properties use `[]`; do not fill unknown values with guesses or a literal `undefined`.

Each note has exactly one role tag: `source`, `idea`, or `topic`. The tag determines the role; a folder does not silently supply or change it. Subject classification uses Topic links rather than equivalent subject hashtags. There is no separate `type` property.

These templates guide authoring, not permission to save unfinished text. [ADR-0013](docs/adr/0013-notes-semantics.md) defines field-level interpretation and diagnostics: valid fields remain usable when another field is invalid, unknown properties survive, raw Markdown stays saveable, and structured controls validate changes they introduce. The Notes interface provides name/alias and note-text search, known-field filters, direct links/backlinks and diagnostics; it is not a generic property-query engine.

#### Source

```yaml
---
tags: [source]
aliases: []
status: in-progress
creators: []
topics: []
references: []
---
```

Choose the actual `status` for the source; `in-progress` is the example starting value.

- `creators` lists authors, speakers, instructors, or producing organizations, not every person mentioned. Plain names are enough; a person note is optional.
- `topics` contains links to relevant Topics, including ones not yet written.
- `references` contains original URLs, local-file links, DOI URLs, or useful bibliographic information. A single reference is still a one-item list.

For example:

```yaml
references:
  - "[[03 resources/zettel/artifacts/a research paper.pdf]]"
  - "https://example.org/original-paper"
```

This is illustrative, not a real citation. Preserve both a local copy's location and its origin when known. Put explanatory edition details, contributor roles, or retrieval context in the body when useful.

#### Idea

```yaml
---
tags: [idea]
aliases: []
sources: []
topics: []
---
```

`sources` links to the notes or records that contributed to the Idea. An original observation can legitimately have `sources: []`. Specific pages, sections, and timestamps can appear beside the relevant explanation.

#### Topic

```yaml
---
tags: [topic]
aliases: []
parents: []
---
```

`parents` links to broader Topics. Multiple parents are allowed; this is not an exclusive subject tree. Empty parents is valid. Avoid self-parenting and cycles in the broader-topic relationship; ordinary related links are unrestricted.

`index.md` uses the Topic template with empty parents and a curated body linking to the main entry points. Topics may link to it as a parent where useful. Do not maintain a separate `children` property: parent metadata does not automatically populate a parent's body.

### Source Workflow

Keep source notes at stable locations rather than moving them through workflow directories or reading-year folders. Optional engagement dates may support chronological views, but they are not mandatory and are distinct from publication dates.

Use these statuses:

- **`in-progress`:** currently reading, watching, attending, or otherwise engaging. Ideas can be developed at the same time.
- **`processing`:** engagement has finished or stopped, but selected useful material still merits consideration.
- **`reference`:** no current intention to engage or process further. This does not mean fully consumed, exhaustively extracted, or physically archived.

Move directly from `in-progress` to `reference` when no further processing is intended. Reopen a source when useful. The status describes intended attention, not the quality or completeness of the note.

Take notes naturally. Use chapter or lecture headings, contextual links, and the source application's reading position where available. There is no required extraction checklist, resume field, separate extraction index, or obligation to turn every highlight into an Idea. This deliberately trades mechanical extraction tracking for less maintenance; occasional skimming may be necessary.

### Preserve Source Context; Develop Ideas Separately

A source note records that source's claims, examples, evidence, and useful contemporary reactions. An Idea owns the evolving reusable explanation, which may draw on several sources.

When creating or improving an Idea:

1. Link back to the source, with a useful page, section, or timestamp where available.
2. Add a contextual link beside the relevant passage in the source note.
3. Preserve source-specific reasoning and evidence rather than deleting it because an Idea now exists.

If a passage is already a standalone personal explanation with no useful source-specific context, it can move to the Idea and leave a link behind. Do not maintain two evolving versions of the same explanation. Destructive cleanup still requires confirmation when an agent performs it.

### Idea Scope and Drafts

An Idea can have a concept title, such as `idempotency.md`, or a claim title, such as `retries can duplicate side effects.md`. Neither title form implies maturity. Broad subjects such as Programming or JavaScript belong in Topics when their purpose is navigation.

Atomic means one coherent reusable idea, not a fixed word count. Keep a complete argument together when splitting it would harm comprehension. Link distinct subarguments when they are independently useful.

An Idea should contain enough explanation, reasoning, examples, and qualifications to recover its meaning. A useful test is whether future me can understand what it means, why it works, when it applies, and where it is limited without reconstructing everything from the original source.

- Put unfinished Ideas in `ideas/drafts/`.
- Move them into `ideas/` when the central explanation is usable for its stated scope.
- Use directory location as the only draft marker; do not also maintain `status: draft`.
- Discovery and queries must include `ideas/drafts/`.

A draft needs enough substance to resume, such as the idea, a motivating example, its provenance where relevant, and what remains unresolved. An intriguing title alone is still a capture, not a useful draft.

Usable does not mean final, exhaustive, or proven true. State uncertainty and disagreement in the content. Unwritten Topic links do not by themselves make an Idea a draft. Drafts are not automatic Tasks obligations.

### Topics Grow from the Notes

While writing an Idea, add relevant Topic links to `topics`, including prospective Topics that have no file yet. Reuse consistent names. For example:

```yaml
topics:
  - "[[03 resources/zettel/topics/javascript]]"
  - "[[03 resources/zettel/topics/programming]]"
```

An unresolved link is a retrieval hint, not an assignment to create an empty Topic. Search can find referring notes. Once the Topic exists, backlinks can expose those references, while its body supplies a useful explanation, organization, or reading order.

Create and develop a Topic when an overview would help. There is no minimum Idea count, predetermined hierarchy, or separate Topic review schedule. An Idea can appear in several Topics without being copied.

Use internal links in metadata as quoted wikilinks. Notes uses CommonMark as its Markdown foundation with explicit Obsidian-compatible link extensions. When selecting an existing target, generate a basename wikilink when unique, otherwise its full Atlas-root path; selecting an alias stores the filename/path as target and the alias as display text. Existing supported Markdown and wikilink forms remain valid and are not normalized on save. Use Atlas-internal paths rather than machine-specific absolute paths; explicit paths remain useful for prospective Topics.

[ADR-0013](docs/adr/0013-notes-semantics.md) owns the relationship rules and compatibility boundary. Wrong-role Topic targets, self-parenting and cycles produce diagnostics without discarding ordinary links/backlinks; invalid edges do not become valid Topic relationships. The accepted compatibility profile follows the bounded Obsidian 1.13.7 probe with explicit safety differences: stable ambiguity handling, strict relative paths and heading-only fragments. Obsidian block references are unsupported and preserved as source text, not resolved or repaired. Safe move repair remains a separate prototype decision; a Notes implementation has not been verified.

### Artifacts and Attachments

- `artifacts/` stores garden-owned original papers, books, slide decks, recordings, and other source files.
- `attachments/` stores inline/supporting assets such as screenshots and explanatory diagrams.
- `sources/` stores the source notes, separate from their original files.

A source note's `references` list links to its artifacts and their known origins. Several files can share one source record. Files already owned by a project or area stay there and are linked in place.

The source note is the maintained metadata record. Do not add per-artifact YAML sidecars, a separate manual catalog, or a requirement to edit embedded PDF/media metadata. Preserve existing embedded metadata without making it another record to synchronize manually.

A clearly named artifact may exist without a source note when no commentary, provenance record, or structured retrieval is needed. It will not automatically appear in source-note status or Topic views. A source note can initially hold only metadata and source identification when that record is useful; there is no requirement to manufacture commentary.

Use descriptive lowercase filenames, adding creator, year, or edition when needed to distinguish files. Group meaningful bundles when useful, without building a parallel subject taxonomy inside artifacts.

## 5. Capture and Processing

### Notes and Files

Atlas has one document inbox: `+ inbox/`. Obsidian and a file manager are interfaces to that same intake location.

- If the destination is clear, file directly into the context.
- If the destination or meaning is unclear, use the inbox.
- During processing, decide what the item is, whether it contains an independent commitment, and where it belongs.
- Capture independent actions in Tasks without duplicating project-local checklists.
- Keep useful material, or discard it deliberately. An agent must ask before deleting and use recoverable trash.

Processed does not mean read or finished. An unread PDF can leave the inbox once its purpose and destination are clear.

Desktop and Downloads are collection points checked for material worth retaining, not additional authoritative libraries.

### Daily Notes

Daily notes are temporary scratch space for loose thoughts, not a required journal or activity log. During note-making and review, move useful material into its context and capture independent commitments in Tasks.

Do not delete a daily note while useful unprocessed material remains. Once processed, discard the scratch note rather than retaining empty files for history. No automatic deletion is implied.

### Read, Watch, or Investigate Later

When I encounter an article or similar item to revisit, capture it in **Tasks Inbox with its URL**. Do not make capture depend on classifying it as a firm commitment, optional possibility, reference collection, or future Source note.

Process it through the normal time-sector workflow later. A title such as `Read <article>` or `Watch <video>` makes the action clear. Capture alone does not commit it to This Week.

Create an Atlas note when actually taking notes. Use the source template inside zettel or a freeform note in the appropriate project/area outside it. Do not create an empty companion note or a duplicate reading queue merely because a link was saved.

Useful reference collections can still live in Atlas; they are not a mandatory intermediate capture step. Tasks owns the action and its completion. Atlas owns the notes that may remain useful afterward.

Karakeep is excluded from the redesigned capture/review flow. Existing bookmarks and its service remain untouched until a separate migration decision.

### Email

For an email that contains an unfinished action or requires waiting for a response:

1. Check whether the commitment already has a task.
2. Manually create or update that Task; optionally paste an ordinary Gmail URL into its text.
3. Archive the processed message separately.

Email remains the correspondence record. Tasks owns the action or waiting follow-up. Inbox zero means nothing is unprocessed, not that every request has been completed. This is a human procedure, not a Mail-to-Tasks feature: no capture shortcut, structured mail Ref, backlink or combined create/archive action at v1.

[ADR-0010](docs/adr/0010-google-mail-client.md) governs the everyday Gmail client: a combined inbox with account filters, separate account conversations, basic rich-text composition and attachments, Gmail search, existing labels, stars and Spam/Trash recovery. Saved compositions are Gmail drafts with explicit Save Draft and Send; unsaved text is recoverable on the same device. Edit sequentially across clients, not simultaneously. Use Gmail for advanced operations and notifications.

Gmail owns messages and mailbox state. The OS backfills ordinary mail and attachments into a Mail mirror, not an independent archive; confirmed permanent Gmail deletions remove local copies. Access failures retain visibly stale downloaded mail, but explicit account removal deletes local mail data and credentials without deleting anything in Gmail. This does not promise an offline phone mailbox or school/work account access.

## 6. Tasks

The Tasks Module holds completable actions, not project-status replicas, permanent pointers, or a second knowledge library. [ADR-0005](docs/adr/0005-task-planning-and-recurrence.md) records the rationale for independent planning fields and separately identified recurring occurrences.

### Records and Ownership

- A **Task** has a stable identity, title, optional description, exactly one home list, P1–P4 priority, zero or one execution label, and optional checklist steps. A one-off Task also holds its planned date, deadline, and completion.
- **Recurrence** is an optional setting on a Task, independent of its home, priority, and label. The Task supplies the recurring definition and checklist template; there is no separate pursuit or maintenance Task type.
- An **Occurrence** belongs to a recurring Task and has its own identity, planned date, optional deadline, checklist progress, and completion or skip outcome. There is at most one unresolved occurrence per recurring Task; resolved history is retained.
- A **Checklist step** has no independent date, deadline, priority, or list membership. Promote a step needing independent attention to a separate Task rather than adding nested Task scheduling. Completing the parent may leave steps unchecked; it never automatically checks them.

Tasks has no structured Refs at v1, including to Projects or notes. Ordinary text/URLs may point to useful material but create no maintained association, backlink or Project membership. Calendar and Mail likewise have no structured Task relationship. Referring to a note never duplicates its checklist or progress, and neither completing a Task nor changing a Block changes the other's state.

### Lists and Execution Horizons

- **Inbox:** captured but not processed.
- **This Week:** work selected for the current planning week; assign a planned day during planning.
- **Next Week:** work tentatively intended for the following week.
- **This Month:** work intended for the month but not yet selected into a nearer weekly list.
- **Next Month:** work tentatively intended for the following month.
- **Later:** actions outside those horizons, including both required future work and optional actions without a chosen date.
- **Areas:** progress on ongoing pursuits, commonly recurring.
- **Routines:** maintenance actions, commonly recurring.

Execution horizons are explicit planning buckets, not views calculated from dates. Required work in Later keeps its real deadline; it is not silently optional. Today/Upcoming are derived dated views across all home lists, not additional homes.

Move the same Task rather than duplicating it. When deliberately selecting work into This Week or Next Week, weekly placement takes precedence over monthly placement, including across month boundaries. This is a manual planning convention: dates never move Tasks, and weekly/monthly rollover never runs automatically. Saturday planning may retain Sunday's work while adding the coming week's work.

Home and recurrence are independent. Recurring Tasks may live in any home, including Inbox and the execution horizons; occurrences use their Task's home without moving it. Areas/Routines remain useful defaults for pursuits and maintenance, not enforced types. One-off work is not forbidden there.

### Dates and Deadlines

A **planned date** is the local day when I intend to do or finish an action. For a waiting Task, it is when I intend to check or follow up. It has no exact time and does not reserve Calendar capacity.

A **deadline** is the real latest permissible completion date or exact time. Record it immediately when known, regardless of home, priority, or planned date. Do not invent deadlines for soft intentions. Keep day-only deadlines as dates and exact cutoffs as unambiguous instants; use one configured planning timezone for date calculations rather than following each device's timezone.

- Assign a planned day to This Week work during planning or when adding it midweek. This is operating guidance, not a save-blocking constraint.
- Dates are optional, not forbidden, in other homes. Keep useful future work and follow-up dates.
- Review real deadlines across all homes so preparation can start before work reaches a nearer horizon.
- Recurrence generates planned dates only. An occurrence can have a manually set deadline, but it is not inferred or copied to future occurrences.

If a planned day is missed, deliberately reschedule or defer. Keep a still-valid date; replace an obsolete date if choosing a new day, or clear it if no replacement day is chosen. Preserve the real deadline. Neither moving a Task nor rescheduling it changes its deadline automatically.

**No Task reminders in v1:** no reminder fields, scheduled Task notifications, or inferred alerts from dates/deadlines. Use dated views and manual reviews. Calendar reminder policy is separate.

### Priorities

- **P1, Must:** must happen by its real deadline, if it has one, or as soon as possible. P1 does not mean today and does not require inventing a deadline.
- **P2, Should:** important progress, but more negotiable than P1 if capacity changes.
- **P3, Need:** a real obligation or necessary action with flexible timing.
- **P4, Default:** remaining optional or low-stakes work; outside actively planned lists it also means not yet prioritized, not necessarily unimportant.

Assign priorities during planning, primarily to This Week, Areas, and Routines. New Inbox and future-horizon Tasks can remain P4 until planning. Record real deadlines immediately regardless. A new midweek This Week Task gets its day and priority during planning; persistent priorities do not need weekly re-entry.

Aim for no more than two scheduled P1 Tasks per day. This is a capacity target, not a quota or a save-blocking cap. If genuine obligations collide, reduce negotiable work, renegotiate, or acknowledge an exceptional day. Account for Task size, project Blocks, events, and routines rather than distorting priority to satisfy the target.

Deferring a Task preserves its priority. Reassess it explicitly when useful; no move resets it to P4.

### Execution Labels

A Task has zero or one of these labels:

- **Focus:** substantive thinking, writing, studying, analysis, design, or coding.
- **Admin:** correspondence, coordination, forms, bookings, payments, and procedural follow-through.
- **Chores:** household upkeep performed at home.
- **Errands:** actions whose purpose requires going somewhere, such as collecting a package or buying groceries in person.

Choose by the action, not its subject. Writing an essay is Focus; submitting the finished essay is Admin. Researching a difficult financial decision may be Focus. An appointment is a Calendar event, not an Errands Task just because it involves travel.

Leave a Task unlabelled when no queue is useful. Taking vitamins can remain unlabelled; no Care, Misc, or Unlabelled category is required. Inbox membership signals unprocessed work, not absence of a label.

Clarify vague actions. Split genuinely distinct commitments when needed, but do not turn everything into microsteps or accumulate labels for multiple contexts. A label changes only when the action changes, not because its Task moves between execution horizons.

Labelled views are subsets. Daily and weekly review include unlabelled work without maintaining another list.

### Recurrence

Use structured controls for mode, positive interval, day/week/month/year, start/anchor date, and weekday selection where relevant. Free-text recurrence parsing is not part of v1.

- **Calendar-based:** keep an anchored cadence. “Every 2 days” starting Monday means Monday/Wednesday/Friday; completing Monday's occurrence on Tuesday leaves Wednesday next. Completion or Skip selects the next future scheduled date after the resolved occurrence, without generating a catch-up backlog. For Monday/Wednesday/Friday work completed on Thursday, Friday is next; Wednesday is not fabricated as completed or skipped.
- **Completion-based:** count the interval from the day of the explicit completion or Skip. “Every 2 days after completion” completed Tuesday gives Thursday. Skip records omission, not completion; use Reschedule when the same occurrence is still owed.
- **Month/year edges:** clamp missing days to the target month's last day. A calendar-based January 31 monthly anchor gives February 28/29 and then March 31; a February 29 annual anchor uses February's last day in non-leap years without losing the anchor.

An overdue occurrence remains outstanding until explicitly completed, skipped, or rescheduled; time passing never creates multiple owed copies or silently resolves work. Advancing creates a fresh occurrence with unchecked checklist steps and no copied deadline. Completing an occurrence does not complete the standing Task.

Reschedule changes the outstanding occurrence's planned date, not the recurrence anchor. Recurrence edits are explicit and preserve resolved history. Stopping recurrence prevents successors without silently completing the outstanding occurrence.

This is not an accumulating obligations ledger. Skipping records omission, not discharge of a real obligation; separately owed work remains an ordinary Task. No automatic completion, catch-up policy, or matching Calendar event is implied.

### Areas and Routines

- Areas supports pursuits currently being followed, such as learning web development. The linked area note holds direction, resources, progress, and detailed next steps.
- Routines holds maintenance such as taking vitamins or washing bedsheets.

An Areas occurrence is complete when a defined unit of progress has happened, not when the pursuit is finished or the occurrence has merely been seen. Choose a meaningful unit from the context, such as a lesson or exercise; there is no universal duration. Keep the recurring Task instead of manually creating a new session Task each time.

No fixed time or matching Calendar event is required. Reconsider pursuits repeatedly passed over during review. All recurrence behavior follows the shared rules above, not list-specific machinery.

### Waiting for Responses

Keep one ordinary Task identifying the response being awaited. Its planned date is the next check or follow-up day, not a prediction of when the other person will answer.

- Explicitly complete it when the awaited response arrives. Receiving mail never completes it automatically.
- Sending another follow-up alone does not complete it.
- If there is no reply, follow up as appropriate and set the next planned date on the same Task.
- Keep any real deadline separately and use the existing homes. No dedicated Waiting status, list, label, or dependency system is required.
- Process new work arising from the reply separately. Receiving a repair update is different from completing the repair.

## 7. Calendar and time Blocks

Google Calendar owns events and reserved time; the OS Calendar Module provides their views and actions under [ADR-0009](docs/adr/0009-google-calendar-client.md). Connect any Google account through the same flow and select calendars already available to it. Use one account connection per selected calendar; do not assume school/work access is permitted or add account-specific fallback adapters.

Tasks owns actions and their completion; displaying them together does not create a second owner. Calendar has no structured OS Refs at v1. Calendar-to-Project/Task/note associations, automatic linking and backlink queries are excluded.

### Blocks and Routine

Keep planned work blocks in **Blocks**, including work-related focus time. These are personal planning reservations. Do not mirror them onto a work calendar or assume they make colleagues see me as unavailable. Organization-owned meetings remain in their existing calendars.

The personal account also has a separate **routine** calendar for scheduled personal routines such as gym sessions. These events may recur. The routine calendar reserves time; the Tasks Routines list tracks actions and completion. Neither needs a matching entry for everything in the other.

Blocks and routine are existing Google calendars, not OS-created calendar types. The OS does not infer behavior from their names, account, event titles, or a Block flag. A Block is ordinary planning vocabulary; it need not identify a particular Task or Project.

### Planning Blocks

Use `Focus`, `Admin`, `Chores`, and `Errands` as plain-text block titles. These are not Tasks execution labels attached to Calendar events.

- Use `Focus: <Project or activity>` to identify selected work, opening its note separately. Ordinary text or URLs in Google descriptions remain ordinary content, not OS-managed Refs.
- Use bare category names for batches or deliberately flexible selection.
- Reserve time for all relevant work categories, not just projects.
- Keep appointments, classes, social events, and routines under meaningful event titles.

Discretionary category blocks are **non-recurring**. Plan them freshly each week based on work and capacity; do not automatically copy last week's schedule. This rule does not prohibit recurring appointments, gym events, or Tasks.

During a category block, choose the actual work from Tasks. During named project work, open its note. Do not copy task checklists into events or manufacture completion tasks for reservations.

### Notifications

Use a quiet default:

- Appointments and meetings get reminders with appropriate preparation or travel lead time.
- Blocks have no reminders by default.
- Choose routine-calendar reminders by activity.
- Task notifications are excluded from v1; see section 6. This does not remove Calendar reminders.

There is no universal reminder interval. These are owner-chosen reminder conventions, not inferred OS rules. The OS can use a calendar's Google defaults or edit per-event overrides; calendar-wide defaults remain managed in Google. Google delivers notifications, not a separate OS scheduler.

### Calendar Actions and Availability

Use the OS for ordinary event creation/editing/deletion, one-instance or whole-series recurrence edits, attendee management, RSVP and per-event reminders, where Google permits them. Guest-affecting changes notify guests. Use Google for calendar moves, “this and following” changes, specialist event editing and calendar administration; unsupported fields must survive ordinary OS edits.

Fetch and cache requested date ranges, with Google expanding recurrence. Refresh active ranges approximately every minute under healthy conditions, with explicit refresh available. This is not a full event mirror, archive, offline dataset or guaranteed provider latency. Earlier/later dates are fetched when requested. Temporary failures retain visibly stale results, never a falsely empty calendar; explicit disconnect removes credentials and cached provider data. Google deletions disappear from current views after refresh.

Writes require explicit submission and provider confirmation. Preserve edits and report conflicts or uncertain outcomes instead of blindly retrying. The detailed interface and safety contract lives in ADR-0009; actual account permissions and deployment compatibility remain unverified.

### Combined Task and Calendar Views

A Surface can show dated Tasks and Calendar events together without copying either into the other's Store. Use Today/Upcoming for dated work; select undated future work during planning. A Task planned date or deadline does not automatically create an event.

[ADR-0007](docs/adr/0007-headless-first-surfaces.md) scopes the headless-first API/CLI and everyday desktop/phone web Surfaces. Today is the home view; Tasks and Calendar remain independently usable pieces, without a dedicated weekly-planning workspace or an enforced planning procedure. Its capture, draft/autosave, polling and performance rules do not change live Todoist or Google Calendar integrations. Calendar account access and visibility remain with the Calendar decision.

## 8. Daily, Weekly, and Month-rollover Workflows

These are owner-directed procedures, not executable OS Workflows. Agents use the ordinary CLI; custom skills/prompts are later owner configuration, not a v1 review engine. The agent boundary is recorded in [ADR-0006](docs/adr/0006-agents-use-the-cli.md).

### Daily

**Morning:** open Tasks Today alongside calendar events and check that the plan still fits, especially P1 commitments. Do not create a separate daily plan or copy the task list into Markdown.

**During the day:** work from Tasks or the relevant project note. Adjust planned dates and calendar blocks deliberately. Capture new material through the existing inboxes unless its destination is already clear.

**End of day:** resolve missed dates by rescheduling, deferring, or deliberately skipping a recurring occurrence. Preserve real deadlines. Make a short pass through daily captures and source notes: improve useful Ideas, connect them, and retain enough context for anything unfinished. There is no note-output quota or requirement to finish all synthesis.

Create a Task for deeper synthesis only when deliberately committing to it, not one task per highlight. Do not discard valuable unprocessed captures. No additional daily-review notification, task, or calendar event is required.

### Weekly: Saturday Evening

Keep the existing Saturday-evening review appointment and use a recurring weekly-review Task with checklist steps for Cleanup, Review, and Planning below. The Task tracks review progress; the appointment reserves time. Do not maintain a duplicate Notes checklist. Completing a step records the owner's work; it does not execute a planning change.

The calendar week is Monday through Sunday. A delayed or missed review does not redefine the week.

#### Cleanup

1. Process email inboxes and Tasks Inbox, including read/watch-later captures.
2. Process Atlas `+ inbox/` and loose daily-note captures.
3. Collect and file material worth keeping from Desktop and Downloads.
4. Capture independent commitments, file supporting material, and discard unnecessary material deliberately.

Processing does not mean completing the reading or work. Agent deletion requires confirmation and recoverable trash.

#### Review

1. Check unfinished/overdue work and remaining This Week tasks.
2. Review upcoming calendar commitments and real deadlines across **all** task lists, allowing for preparation time.
3. Review the folders in `01 projects/`; file finished work manually.
4. Review Areas, Routines, and waiting Tasks, including unlabelled work.
5. Check for useful captures or source material missed during daily note-making. This is a safety net, not a mandatory synthesis session.

Review Next Week and This Month during weekly planning, without a promotion quota. The full weekly future-horizon scan does not include Next Month or Later, but the cross-list deadline check still includes their obligations.

#### Planning

1. Review fixed events, routine-calendar commitments, and available capacity.
2. Move Next Week into This Week during the Saturday review. Select appropriate This Month actions and reassess unfinished work.
3. Select project work, without assuming every active project needs time this week.
4. Assign planned days and priorities to This Week tasks, accounting for recurring work and the default two-P1-per-day capacity target.
5. Create fresh category blocks and named project reservations in Blocks.
6. Reduce or renegotiate commitments if the plan does not fit.

Future-work selection belongs in Planning, not a second pass through Review. Do not wait until Monday for list rollover or create another rollover ritual. Remaining Sunday tasks can stay in This Week with their dates intact while the coming week is planned. These list names are practical planning buckets, not rigid date-boundary constraints.

The weekly review excludes Hermes/system audits, memory curation, computer optimization, and Mole cleanup. Raycast Notes and Karakeep are not part of the revised checklist. Filing Desktop/Downloads remains in scope. Do not automatically replace excluded activities with another maintenance ritual or restore historical goals/monthly-review layers.

### Month Rollover

Use a dated recurring rollover Task to review **Next Month and Later** when the new month arrives. Manually move work entering nearer horizons to the appropriate home, without duplicating it. Preserve real deadlines and useful planned dates.

This is not a new monthly-review ceremony or an automatic rollover. Dated views and the weekly cross-list deadline check cover obligations needing attention sooner; no Task notification is required.

## 9. Archive, Cold Storage, Sync, and Recovery

These solve different problems:

- **Archive** holds inactive material, which may still be local and searchable.
- **Cold storage** holds material deliberately removed from everyday devices.
- **Backup** is an independent recovery copy, not another editable authority.

### Local Archive and SSD Storage

Atlas reflects current work and useful access, not everything ever retained. Keep recently completed or still-useful inactive material in `04 archive/`. Move whole contexts to the external SSD when everyday access no longer matters.

There is no automatic age cutoff or separate archive-review cadence. Completion does not require immediate offloading, and a small file does not have to stay local forever. Preserve useful knowledge and records even when they are not active work.

For an offloaded context:

- Leave a locator note identifying the collection, drive, and relative path.
- Expect it to be outside the live library's normal mobile access and search.
- Preserve Git history from the computer that actually holds it.
- Maintain an independent backup of important SSD contents. An SSD holding the only copy is primary storage, not backup.

The transfer/retrieval procedure, locator format, drive path, and restore checks remain to be defined. A return-to-active procedure must make the editable authority clear rather than creating two working versions.

### Sync and Backup Direction

The selected long-term transport is the self-built, hub-authoritative Sync Module, not Obsidian Sync. [ADR-0004](docs/adr/0004-sync-semantics.md) owns the detailed conflict, rename, deletion, retention, inclusion and acknowledgement rules. The design is accepted; the protocol and its safety checks are not implemented or verified.

macOS/Linux computers keep full local Atlas replicas for ordinary offline editing; the iPhone accesses Atlas through the OS web Surface. Conflicts are surfaced for manual review outside the live note tree, not silently overwritten or resolved by AI. File history has a configurable 90-day default; it does not replace independent backup. Operational settings are configurable, while preservation and authority rules remain safety guarantees.

Ordinary hidden files and application configuration are included. Git metadata, OS junk and Sync internals are the narrow baseline exclusions; exclusions never authorize local deletion. The transport preserves document bytes, paths and file modification times, not a complete filesystem image. Unsupported symlinks and special files must be reported rather than followed or silently considered synced.

Before using Atlas as the active library, choose an explicit interim protection and access arrangement if the custom system is not ready. Do not run competing sync engines over the same live tree. Existing services stay unchanged until their replacement and rollback paths are verified.

Independent recovery copies must remain recoverable if a sync bug or deletion propagates. Backup design is still a separate architecture decision, including excluded local Git history. Verify actual restores before trusting the replacement with authoritative data; deletion guards and revision history are not substitutes.

### Document Projects with Local Git History

A document project may use a local repository for checkpoints without a remote.

- Keep one designated computer per repository holding `.git` and making commits until a different transport design is reviewed.
- Let document edits settle on that computer before committing a coherent checkpoint.
- Do not blindly synchronize a live Git database between writers.
- Back up the complete repository, including `.git`.
- Before restoring history, stop conflicting edits elsewhere and account for how the restored documents will propagate.

The designated computers and checkpoint/restore procedure still need to be established and tested. The selected transport excludes `.git` but includes ordinary application configuration; project moves must preserve excluded local Git metadata or stop for intervention. No separate clone/pull/push workflow for document-project edits has been selected.

Syncthing's earlier role included `~/dev/`, not just documents. Retiring document transport does not authorize removing Syncthing entirely. Inspect uncommitted, untracked, ignored, and local-only development material before replacing that role. Music-production sync remains separate and unresolved.

## 10. Migration Plan

**Agreed strategy: start fresh and copy first.** Build `~/atlas/` separately, preserving `~/notes/` and `~/PARA/`. Apply renames, organization changes, metadata edits, and link repairs to the new copies rather than restructuring the originals in place.

This document has not created Atlas, merged the libraries, changed live tasks/calendars, installed templates, configured new sync, implemented backups, or retired services. The current working document is the only library document being revised by this polish.

### Proposed Implementation Sequence

The following sequence is a runbook outline for approval and testing, not a record of completed work:

1. **Inventory and protect.** Recheck actual paths and device state. Verify `~/atlas/` is unused on each target device. Back up the old collections independently. Identify local Git histories and their owning computers, existing links, naming collisions, and app-specific files.
2. **Map old to new.** Decide where each collection belongs, what can remain outside Atlas, and how overlaps will be resolved. Use the accepted structure; do not create a complete area/resource taxonomy in advance.
3. **Prepare the destination.** Create the new library and agreed template files only after implementation is authorized. Establish the interim backup/access arrangement and the treatment of app configuration.
4. **Copy in reviewable batches.** Keep originals intact. Apply changes to the destination. Handle conflicts explicitly rather than overwriting. Keep an old-to-new path map for repairs and verification.
5. **Verify each batch.** Check content, artifacts, internal links, Todoist/calendar links, and local Git history. A note that still depends on the old vault is not fully migrated merely because its new copy opens.
6. **Cut over deliberately.** Assign one editing authority per migrated context. Account for edits made while copying; do not keep two active versions drifting apart. Test desktop/mobile access, project moves, and actual recovery.
7. **Update consumers.** Reconcile agent skills, routing instructions, templates, scheduled workflows, integrations, and optional views with this policy. Do not blindly copy the old vault configuration or reuse its sync identity.
8. **Retire only after verification.** Preserve the originals as a rollback snapshot until the new library and independent restores have been verified. Deleting old collections, changing subscriptions, or retiring services requires separate authorization.

### Legacy Items to Reconcile

- The old project board groups by `note.status` with backlog/next/active/passive. Retire that lifecycle model: Atlas recognizes Projects only by their direct placement under `01 projects/`, without status or a required entry note. Backlog and next ideas become tasks in Later. Inspect actual intent before filing existing work; this decision does not authorize deleting existing notes or metadata.
- Clovers becomes Ideas; Maps/MOCs becomes Topics. Old source-year folders and Incubator/Consume/Synthesis stages need deliberate mapping, not a blind rename.
- Idea draft state comes from `ideas/drafts/`, not a second maturity property.
- Source metadata uses `references` as a list. Zettel role tags replace the proposed `type` field. Outside zettel, no frontmatter is enforced.
- Someday becomes Later. Existing task labels require classification by action, not a blind subject-to-label substitution.
- The new weekly flow excludes the old System Audit, Raycast Notes, and Karakeep steps, while retaining the existing review appointment and a dated month-rollover Task, and adding the recurring weekly-review Task checklist.
- Existing instructions that route every note through Inbox, duplicate task completion between notes and Todoist, or assume the old paths must be reconciled before agents operate on Atlas.

## 11. Open Decisions and Implementation Checks

The structural and operating decisions above are settled. The following items are not grounds to reopen them wholesale.

### Practical Implementation Still to Define or Verify

- The exact interim editing, sync, backup, and mobile-access arrangement before the custom engine is ready.
- Backup destinations, encryption, retention, independent restore tests, SSD transfer/retrieval, and return-to-active procedures.
- Implement the [accepted Notes link profile](docs/adr/0013-notes-semantics.md#selected-link-compatibility-profile), informed by the [bounded Obsidian observations](https://github.com/chenxin-yan/os/issues/33). [Safe Notes move and link repair](https://github.com/chenxin-yan/os/issues/34) still must establish cross-device, case-only and concurrent-edit safety; copied external URLs and unsupported block references are not maintained. No production Notes resolver or repair guarantee has been verified.
- How quick capture and temporary daily notes are configured on each device, without adding a new parallel capture system.
- The actual old-to-new inventory and handling of duplicates and local-only files, applying the selected Sync inclusion policy without losing designated-computer Git history.
- Obsidian template/property configuration and whether any directory-derived overview is useful. There is no required project board, project entry-note schema, or folder-dragging automation.
- Tasks recurrence implementation against section 6: intervals, overdue resolution, rescheduling, month/year edges, and occurrence history. Calendar permissions/account visibility remain separate checks. Surface implementation must satisfy ADR-0007 and the [request/query/benchmark contract in ADR-0014](docs/adr/0014-surface-runtime.md); rich-text Markdown fidelity remains a prototype decision.
- The code-cloning workflow, replacement of Syncthing's development role, and music-production storage/access.

Custom Sync implementation and independent backup design/implementation remain future work. Task reminders and free-text recurrence parsing are outside v1. The accepted Sync policy does not authorize enabling a transport or changing live files.

## 12. References

These sources informed design choices or explain product behavior. They do not override the personal rules above. Product behavior needs rechecking before implementation; it has not been retested during this editorial pass.

### Organization and Workflows

- [PARA](https://fortelabs.com/blog/para/)
- [Johnny.Decimal](https://johnnydecimal.com/documentation/areas-and-categories)
- [Folders and links](https://www.linkingyourthinking.com/lyt-kit-lessons/lesson-5)
- [GTD: next actions and projects](https://gettingthingsdone.com/2020/06/the-gtd-approach-to-linking-next-actions-and-projects/)
- [GTD weekly review](https://gettingthingsdone.com/wp-content/uploads/2016/04/GTD-WeeklyReview.pdf)
- [Project management in notes](https://www.carlpullein.com/podcast/why-i-dont-use-a-task-manager-as-a-project-manager/17/8/2020)
- [Files and notes](https://www.carlpullein.com/podcast/how-to-manage-your-files-and-notes/28/9/2020)

These are practitioner approaches, not proof of a universally best workflow. This system borrows selectively.

### Files, Metadata, and Integrations

- [Obsidian data storage](https://obsidian.md/help/data-storage)
- [Obsidian internal links](https://obsidian.md/help/links)
- [Obsidian properties](https://obsidian.md/help/properties)
- [Obsidian aliases](https://obsidian.md/help/aliases)
- [Obsidian tags](https://obsidian.md/help/tags)
- [Inline title settings](https://obsidian.md/help/settings#Show%20inline%20title)
- [Bases file properties and filters](https://obsidian.md/help/bases/syntax)
- [CommonMark syntax](https://commonmark.org/help/)
- [Todoist calendar integration](https://www.todoist.com/help/todoist/integrations/use-the-calendar-integration-rCqwLCt3G)
- [Todoist Google Calendar troubleshooting](https://www.todoist.com/help/todoist/troubleshooting/troubleshoot-google-calendar-integration-issues-in-todoist-SsSatVeir)
- [Sync methods and mobile access](https://obsidian.md/help/sync-notes)
- [Backup versus sync](https://obsidian.md/help/backup)

The old Obsidian Sync plan limits and exclusions are not requirements for Atlas's future transport.
