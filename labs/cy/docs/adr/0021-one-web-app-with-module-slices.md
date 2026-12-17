---
status: accepted
---

# One web app with a slice per Module

Keep one SvelteKit web app on one origin. Each Module's screens form a self-contained slice inside it: one folder, importing only its own Module's contract through `@cyanlabs/cy-api-client` plus the shared shell and components, and never another slice's screens. Kit's per-route code splitting loads a slice only when it is opened. Views that span Modules, such as Today, live outside the slices and compose them.

The owner considered hosting each part as a separately deployable micro frontend and rejected it. Independent deploys and failure isolation solve a multi-team problem this single-owner, single-server system does not have. The cost would be a duplicated or separately versioned shell, full page loads or a runtime-loading layer between parts, no shared query cache, a homeless Today view, several services to deploy, and a reworked one-origin request contract ([ADR-0014](0014-surface-runtime.md)). The slice rule keeps the useful part: a slice that never depends on the others can later be mounted by a second small app if one part ever needs separate hosting.

The owner also wants to use Effect UI (`@effect/ui`) for every frontend. In November 2026 it is a public preview: version 0.0.0, not on npm, installed from per-commit snapshots, with APIs still changing. Keep SvelteKit ([ADR-0003](0003-tech-stack.md)) for the first build. Revisit when Effect UI has a versioned npm release, with a bounded probe of the hardest screens: the Notes editor ([ADR-0016](0016-notes-editor-fidelity.md)), isolated Mail content and the polling query contract. The slice rule and the thin Surface over the HTTP API bound a later switch to `apps/web`. Update, 5 December 2026: Effect UI now ships inside `effect` 4.2.0 as `effect/ui`, marked unstable, so the release condition is met in letter. The web app is the last slice of the [build order](../../README.md#build-order), and the framework is re-checked at its start.

Effect's `EventLog` was considered for Sync and rejected: it orders events by device timestamps and resolves concurrent writes by last write wins, which [ADR-0004](0004-sync-semantics.md) forbids, and it does not address files changed by ordinary editors. It may be reconsidered if a Module ever needs offline structured writes.

Nothing here is implemented or measured. The slice import rule joins the automated dependency gates in the [repository contract](../../README.md).
