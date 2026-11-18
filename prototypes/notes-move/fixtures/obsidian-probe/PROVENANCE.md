# Provenance — recorded Obsidian probe snapshots (copied, not re-run)

Copied byte-for-byte from the local branch of [Prototype: Obsidian link resolution compatibility](https://github.com/chenxin-yan/os/issues/33), worktree `os-prototypes/obsidian-links`, commit `d92f7bad70fac44919524cb920f6a851ef821c3a` ("docs: capture Obsidian link compatibility probe"). Obsidian 1.13.7, Linux x86_64/ext4, synthetic vault. No new Obsidian run was made for issue 34.

| File | Source path | sha256 |
| --- | --- | --- |
| `fixtures.json` | `prototypes/obsidian-links/fixtures.json` | `11091cdb089d93c80d3c9b3b7894ae39bf838dfb72e76a4ec9e48d6674306646` |
| `experiment.json` | `prototypes/obsidian-links/results/experiment.json` | `d6578b027a440cd8ba5858ee2bf82940e76f0537eea9d64b258bc993ecbb88a0` |
| `followup.json` | `prototypes/obsidian-links/results/followup.json` | `d13d9ea1e936b594176c3797970c41e6b001f6a4e7a5f97471d28e714852cd0a` |
| `closed-mutations.json` | `prototypes/obsidian-links/results/closed-mutations.json` | `9758d7162943a238e1ace11e910983795114a803aa9de07acde174592397c4a0` |
| `restart.json` | `prototypes/obsidian-links/results/restart.json` | `e4f6372f228510e61ab435171d0f7841a33fa8c2bfc20a6cf9c610ece3a2bb4f` |

Used by `scenarios.mjs`:

- `fixtures.json`: synthetic vault contents (the `Moves/`, `Assets/`, `A/`, `B/`, `Closed/`, `External/`, `Toggle/` notes). A root `Target.md` is added, because the probe vault had one by the managed-move stage (listed in `restart.json` `files`).
- `experiment.json` `managed-move` stages: Obsidian's before/after text for the target rename, source move, folder move, asset renames and case-only rename. They are compared with Notes' own result; deliberate divergences are asserted, not imitated.
- `closed-mutations.json` / `restart.json`: the closed-vault external rename `Closed/Target.md → Closed/Renamed.md` whose links Obsidian left stale.

These are Obsidian observations, not a Notes resolver or a repair algorithm.
