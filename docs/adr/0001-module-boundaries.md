---
status: accepted
---

# Module boundaries and authority rules

The OS is split into six Modules (Tasks, Notes, Projects, Calendar, Mail, Sync) plus Core. A Module is a cohesive domain responsibility behind a small interface; it does not need its own Store. Capture, Planning/Review, and Config are not Modules: Capture is a Surface action writing into an existing inbox, Planning/Review are owner-directed procedures, Config is decided per Module. Cross-Module software actions are Workflows; [ADR-0006](0006-agents-use-the-cli.md) keeps review checklists outside that abstraction.

## Rules

- **One authority per independently editable fact.** Replicas, derived views, and backups never introduce a second one. The old "each item has exactly one Store" was too coarse: an email has provider-owned mailbox state, a locally-owned archived copy, and a Tasks-owned follow-up, and those are different facts.
- **Modules depend on interfaces, never on another Module's Store.** The dependency graph is a DAG. Where a reactive flow is needed, it uses the producing Module's exposed stream. Calendar does not require a Mail stream merely to use Google's scheduling; any remaining coupling is a [separate decision](https://github.com/chenxin-yan/os/issues/20). No event bus until two consumers want the same stream and the DAG hurts.
- **Cross-Module references are one opaque Ref type** (Core), stored by the referrer. Backlinks are queries against the referencing Module, never stored. Notes referenced from elsewhere get a stable `id` in frontmatter lazily, on first reference, so renames and moves cost nothing and `grep` still finds them without the OS.
- **Cross-Module actions are Workflows**: plain functions composing Module interfaces, stateless, shared by every Surface. No orchestration framework.

## Ownership

| Module | Owns | References |
|---|---|---|
| Sync | The Atlas tree: file bytes, revisions, device state, conflicts. Hub-authoritative, CAS writes, append-only revision log. | — |
| Notes | Meaning of Atlas files: note kinds, frontmatter schemas, the Atlas index. Reads/writes through Sync's interface. | — |
| Projects | Project identity and lifecycle: the `status` field in each `project.md`. | Notes (folder) |
| Tasks | Actions, dates, deadlines, priorities, completion, lists. | Project, note, mail message |
| Calendar | Google-backed event views/actions, account connections and calendar selection; requested-range caches are not authority. [ADR-0009](0009-google-calendar-client.md). | — at v1 |
| Mail | Local message archive (immutable messages + Message-ID index) and per-account sync cursors. Provider wins on mailbox state (labels, read). | — |

## Considered and rejected

- **Notes owns the Atlas tree, Sync is a peer writing the same files.** Rejected: an API write bypassing a CAS + revision-log engine is an unversioned second writer. Cost accepted: Sync is a build-order prerequisite for Notes.
- **Central Links Module storing every edge.** Rejected by the deletion test until several Modules need N:M edges.
- **Projects as a capability of Notes.** Rejected: Tasks and review Surfaces use Project identity and lifecycle without depending on Notes internals; removing the Module would spread "which projects are active" across callers.
- **Directory-owned project state (`backlog/`, `next/`, `paused/`).** Rejected in favour of `status` in `project.md`: pausing no longer moves documents, a Project can exist before it has material, and folder location returns to pure filing.
