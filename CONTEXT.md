# OS

A single-user personal operating system: self-written software replacing the scattered productivity tools (Todoist, Obsidian, Google Calendar, email client, sync) with one integrated, composable system the owner controls for life.

## Language

### Structure

**OS**:
The whole system: every Module, Surface, and Store, developed in this monorepo.
_Avoid_: app, the system, productivity system

**Module**:
One self-contained domain package holding all of that domain's logic and none of its UI. The Modules are Tasks, Notes, Projects, Calendar, Mail, Sync.
_Avoid_: feature, service, plugin

**Core**:
Shared non-domain code every Module and Surface may depend on: the Ref type, HTTP host, auth, config loading, agent-tool registry. Owns no domain facts.
_Avoid_: kernel, shared, common, platform

**Surface**:
A way into the OS that a person or agent uses: web app, CLI, HTTP API, agent tools.
_Avoid_: client, frontend, interface

**Workflow**:
A reusable function that composes Module interfaces to carry out a cross-Module action (email → task, weekly review). Owns no state; callable from any Surface.
_Avoid_: orchestration, saga, use case

**Store**:
Where authoritative state lives for facts a Module owns. Each independently editable fact has one defined authority; replicas, derived views, and backups do not introduce another.
_Avoid_: database, source of truth, backend

**Ref**:
An opaque OS-wide reference to an item in any Module, stored only by the referrer. Backlinks are derived by query, never stored.
_Avoid_: link (reserved for Markdown links inside notes), foreign key, pointer

### Domain

**Atlas**:
The owner's document library (`~/atlas/`): notes, project support, knowledge, records, as ordinary files and directories. The Sync Module owns the tree; Notes and Projects own the meaning of files in it.
_Avoid_: vault, notes folder, PARA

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
A finite outcome with uncertainty still to work through, kept as one folder in Atlas with a `project.md` record carrying its status. Work with known concrete steps is a Task with subtasks, not a Project.
_Avoid_: initiative, epic, goal

**Block**:
A Calendar event reserving time for work, carrying a Ref to the Project or Task it serves. Reserves capacity; never records completion.
_Avoid_: time block, focus session, slot
