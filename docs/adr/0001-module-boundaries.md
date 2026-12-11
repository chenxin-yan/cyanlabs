---
status: accepted
---

# Module boundaries and authority rules

Cy is split into five Modules (Tasks, Notes, Calendar, Mail, Sync) plus Core. A Module is a cohesive domain responsibility behind a small interface; it does not need its own Store. Capture, Planning/Review, and Config are not Modules: Capture is a Surface action writing into an existing inbox, Planning/Review are owner-directed procedures, Config is decided per Module. Cross-Module software actions are Workflows; [ADR-0006](0006-agents-use-the-cli.md) keeps review checklists outside that abstraction.

## Rules

- **One authority per independently editable fact.** Replicas, derived views, and backups never introduce a second one. A Task's planned date and a Calendar reservation are independently editable facts; displaying them together never creates a second authority. Mail's downloaded copies follow provider state under [ADR-0010](0010-google-mail-client.md), not an independently retained archive.
- **Modules depend on interfaces, never on another Module's Store.** The dependency graph is a DAG. Where a reactive flow is needed, it uses the producing Module's exposed stream. Calendar uses Google's scheduling without a Mail dependency; [Calendar ↔ Mail coupling: remaining invitation affordances](https://github.com/chenxin-yan/cyanlabs/issues/20#issuecomment-5804705000) confirms no invitation-specific Mail behavior or Calendar–Mail coupling at v1. No event bus until two consumers want the same stream and the DAG hurts.
- **Cross-Module references use one opaque Ref type** (Core) if introduced, stored by the referrer. Backlinks are queries against the referencing Module, never stored. No Module requires structured Refs at v1. [ADR-0013](0013-notes-semantics.md) selects path-based Notes addresses without frontmatter IDs; document links remain a separate Notes concern.
- **Cross-Module actions are Workflows**: plain functions composing Module interfaces, stateless, shared by every Surface. No orchestration framework.

## Ownership

| Module   | Owns                                                                                                                                                                                                                                         | References                            |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Sync     | The Atlas tree: file bytes, revisions, device state, conflicts. Hub-authoritative, CAS writes, append-only revision log.                                                                                                                     | —                                     |
| Notes    | Meaning of Atlas files: note kinds, frontmatter schemas, the Atlas index. Reads/writes through Sync's interface.                                                                                                                             | —                                     |
| Tasks    | Actions, dates, deadlines, priorities, completion, lists.                                                                                                                                                                                    | — at v1; ordinary text/URLs only      |
| Calendar | Google-backed event views/actions, account connections and calendar selection; requested-range caches are not authority. [ADR-0009](0009-google-calendar-client.md).                                                                         | — at v1                               |
| Mail     | Account connections, per-account sync state and a provider-authoritative Mail mirror (a 30-day cache, [ADR-0019](0019-mail-recent-window-cache.md)). Google owns messages, drafts and mailbox state. [ADR-0010](0010-google-mail-client.md). | — at v1; no Mail-to-Tasks integration |

## Projects are a folder convention

Project navigation browses the immediate child directories of `01 projects/` through Notes' interface, including empty directories. Contents are freeform; no `project.md`, schema, status, persistent Project identity, registry or separate Projects Module/package is required. Current paths address folders; renames change those addresses rather than promising stable Project URLs. Notes' ordinary directory operations and read/write safety contract apply; Surfaces do not scan Sync's Store themselves.

The owner files folders manually when finished. Moving outside that directory removes Project recognition, without changing Tasks or Calendar. There is no promotion/completion Workflow, Task aggregation or dedicated Project lifecycle operation. Tasks has no structured Refs at v1, including to notes; ordinary text/URLs are not maintained associations. [ADR-0013](0013-notes-semantics.md) likewise keeps Notes addresses path-based without IDs; automatic internal document-link repair has a separate safety gate.

[Projects Module: interface and project.md schema](https://github.com/chenxin-yan/cyanlabs/issues/19) records this simplification and supersedes the earlier Projects Module and Task Ref selections. The operating convention lives in [the working specification, section 3](../../Productivity%20System%20-%20Working%20Draft.md#3-projects-areas-and-reference-collections).

## Considered and rejected

- **Notes owns the Atlas tree, Sync is a peer writing the same files.** Rejected: an API write bypassing a CAS + revision-log engine is an unversioned second writer. Cost accepted: Sync is a build-order prerequisite for Notes.
- **Central Links Module storing every edge.** Rejected by the deletion test until several Modules need N:M edges.
- **A separate Projects Module with `project.md` identity/status.** Rejected for v1: without lifecycle tracking or Task Refs it has no responsibility beyond Notes folder navigation.
- **Project lifecycle metadata or state directories (`backlog/`, `next/`, `paused/`).** Rejected: the owner wants freeform folders and manual filing, not another maintained work-state model.
