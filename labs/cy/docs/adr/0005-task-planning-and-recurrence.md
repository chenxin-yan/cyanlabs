---
status: accepted
---

# Independent Task planning fields and explicit recurring occurrences

Tasks keeps home, dates, priority, execution label, and optional recurrence independent. Execution horizons are manually chosen planning intent, not date-derived membership: Saturday planning can legitimately include both remaining Sunday work and the coming week. Areas and Routines are ordinary homes, not special Task types. Planning conventions belong to the owner, not automatic rollover, priority-reset, or save-blocking rules.

A recurring Task retains a standing definition and separately identified occurrences, with at most one unresolved occurrence at a time. This preserves actual completion/skip history without turning missed routines into an accumulating obligations ledger. Calendar-based and completion-based recurrence express different intentions; rescheduling an occurrence must not silently rewrite either intention. The accepted operating rules, fields, date semantics, and examples live in [the working specification, section 6](../../Productivity%20System%20-%20Working%20Draft.md#6-tasks).

Checklist steps are lightweight parts of a Task, not independently schedulable child Tasks. A step that needs independent attention becomes a separate Task; detailed Project execution can stay in notes.

## Considered and rejected

- **Derive every execution horizon from dates.** This confuses a chosen commitment with a calendar range and changes the owner's Saturday workflow.
- **Encode special behavior in list membership.** Recurrence must work in any home; moving work must not silently change its priority, dates, or meaning.
- **Keep only a rolling recurring Task.** Advancing its date alone loses individually identifiable occurrence outcomes.
- **Materialize every missed occurrence as owed work.** This creates a backlog the owner did not choose. Separately owed obligations belong in ordinary Tasks.

Task reminders are excluded from v1 by the owner's final scope decision, including reminder fields and delivery infrastructure. Calendar reminders are unaffected. This is an accepted architecture decision, not an implemented or runtime-verified Tasks Module.
