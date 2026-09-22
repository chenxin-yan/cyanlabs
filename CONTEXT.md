# OS

A single-user personal operating system: self-written software replacing the scattered productivity tools (Todoist, Obsidian, Google Calendar, email client, sync) with one integrated, composable system the owner controls for life.

## Language

**OS**:
The whole system: every Module, Surface, and Store, developed in this monorepo.
_Avoid_: app, the system, productivity system

**Atlas**:
The owner's document library (`~/atlas/`): notes, project support, knowledge, records, as ordinary files and directories.
_Avoid_: vault, notes folder, PARA

**Module**:
One self-contained domain package (Tasks, Notes, Calendar, …) holding all of that domain's logic and none of its UI.
_Avoid_: feature, service, plugin

**Surface**:
A way into the OS that a person or agent uses: web app, CLI, HTTP API, agent tools.
_Avoid_: client, frontend, interface

**Store**:
Where a Module's authoritative state lives. Each item has exactly one Store; replicas, derived views, and backups are not Stores.
_Avoid_: database, source of truth, backend
