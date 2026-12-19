# Cyanlabs

1. Use one root pnpm workspace, catalog and JavaScript lockfile for compatible labs. Keep other ecosystems local to the lab (for example, Cargo).
2. A lab is a product directory, not a template. Follow upstream conventions and read the lab’s own instructions.
3. Never import another lab’s implementation.
4. Share infrastructure only when it reduces maintenance.
5. Keep each lab usable without learning or installing another product’s runtime or toolchain.

[GitHub issues for `chenxin-yan/cyanlabs`](docs/agents/issue-tracker.md) · [Triage labels](docs/agents/triage-labels.md) · [Domain docs](docs/agents/domain.md)
