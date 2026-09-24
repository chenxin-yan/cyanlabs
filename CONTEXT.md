# OS

A single-user personal operating system: self-written software replacing the scattered productivity tools (Todoist, Obsidian, Google Calendar, email client, sync) with one integrated, composable system the owner controls for life.

## Language

### Structure

**OS**:
The whole system: every Module, Surface, and Store, developed in this monorepo.
_Avoid_: app, the system, productivity system

**Module**:
One self-contained domain package holding all of that domain's logic and none of its UI. The Modules are Tasks, Notes, Calendar, Mail, Sync.
_Avoid_: feature, service, plugin

**Core**:
Shared non-domain code every Module and Surface may depend on: the Ref type, HTTP host, auth, config loading. Owns no domain facts.
_Avoid_: kernel, shared, common, platform

**Surface**:
A way into the OS that a person or agent uses: web app, CLI, HTTP API.
_Avoid_: client, frontend, interface

**Workflow**:
A reusable function that composes Module interfaces to carry out a cross-Module action. Owns no state; callable from any Surface. A human review checklist is not a Workflow.
_Avoid_: orchestration, saga, use case

**Store**:
Where authoritative state lives for facts a Module owns. Each independently editable fact has one defined authority; replicas, derived views, and backups do not introduce another.
_Avoid_: database, source of truth, backend

**Ref**:
An opaque OS-wide reference to an item in any Module, stored only by the referrer. Backlinks are derived by query, never stored.
_Avoid_: link (reserved for Markdown links inside notes), foreign key, pointer

### Domain

**Mail mirror**:
The OS's downloaded view of a connected mailbox, following provider message changes and deletion. It is not an independent correspondence archive.
_Avoid_: mail archive, mail backup

**Atlas**:
The owner's document library (`~/atlas/`): notes, project support, knowledge, records, as ordinary files and directories. The Sync Module owns the tree; Notes owns the meaning of files in it.
_Avoid_: vault, notes folder, PARA

**Notes index**:
A rebuildable catalogue of accepted Atlas content and its interpreted metadata and links. It may lag behind saved files; it is neither their authority nor a backup.
_Avoid_: notes Store, note archive, AI memory

**Atlas hub**:
The authority that accepts and orders changes to Atlas. Pending work on a computer is not an accepted Atlas change until the hub accepts it.
_Avoid_: master, primary replica

**Atlas replica**:
A computer's local working copy of Atlas, including edits that may not yet be accepted by the Atlas hub. It is not an independent authority or a recovery backup.
_Avoid_: mirror, backup

**Sync conflict**:
Competing Atlas changes that cannot be reconciled under the agreed rules without a decision. The accepted state and unresolved alternatives remain distinct until explicitly resolved.
_Avoid_: duplicate note, losing edit

**Project**:
An immediate child directory of Atlas's Projects directory, containing freeform material for a finite outcome. Work with known concrete steps can remain a Task with checklist steps.
_Avoid_: initiative, epic, goal

**Task**:
An action whose completion needs independent attention, distinct from a Project folder or a Calendar reservation. It may contain checklist steps or recur, independently of its list membership.
_Avoid_: to-do, project pointer

**Checklist step**:
A completable part of a Task, without its own planned date, deadline, priority, or list membership. A step needing independent attention becomes a separate Task.
_Avoid_: subtask, child Task

**Execution horizon**:
A deliberately chosen planning bucket: This Week, Next Week, This Month, Next Month, or Later. It expresses intended execution rather than being calculated from a Task's dates.
_Avoid_: due-date range, date-derived list

**Planned date**:
The day intended for doing or finishing a Task, or checking or following up on a waiting Task. It is neither a real cutoff nor a reservation of time.
_Avoid_: due date, deadline

**Deadline**:
The real latest permissible completion date or exact time for a Task. It is independent of the planned date and Execution horizon.
_Avoid_: soft deadline, target date

**Recurring Task**:
A standing action that repeats on a calendar-based or completion-based cadence. Its occurrences record individual outcomes without completing the standing action itself.
_Avoid_: repeating reminder, recurring event

**Occurrence**:
One instance of a recurring Task, with its own identity and completion or skip outcome. An unresolved occurrence remains outstanding rather than multiplying into an overdue backlog.
_Avoid_: copy, session Task

**Block**:
A Calendar event reserving time for work. Describes the reservation's purpose; never records completion.
_Avoid_: time block, focus session, slot
