# THROWAWAY — real Neovim saves against the one-file lifecycle

Question: do actual editor save paths agree with the scripted lifecycle evidence, and what can Sync know when an open editor still holds an older buffer? This extends [the lifecycle probe](lifecycle.md) under [Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/os/issues/26). It does not certify arbitrary editors or the complete replica engine.

## Editor and setup

Use the existing **Neovim 0.12.5** executable on Linux/macOS. Each case launches a separate headless editor with `-u NONE -i NONE -n`, no modelines, no persistent undo, private backups/logs, and no user configuration or active editor sessions. The editor stays open while its Vimscript calls the existing lifecycle worker. Those workers use the existing real-files/Postgres hub, installer and retirement code; no replacement sync algorithm is embedded in the editor.

Exercise both documented save modes with `writebackup` enabled:

- `backupcopy=yes`: copy a temporary backup and overwrite the original inode.
- `backupcopy=no`: rename the original into a backup and write a new file. This is a replacement save, **not a claim that the whole save is an atomic rename into place**.

Neovim normally skips backups in temporary directories. The fixture clears `backupskip` so the selected modes actually execute, then checks inode identity and an already-open descriptor rather than trusting the option name. `nofixendofline` preserves the installer's four-byte, no-newline fixture. `fsync` is enabled, not treated as a power-loss proof. The initial working-file timestamp is deliberately old so later external replacement is distinguishable without sleeps.

Grounding is the installed Neovim **0.12.5** runtime documentation: `:help backupcopy`, `backupskip`, `writebackup`, `fixendofline`, `BufWritePre`, `system()`, `-u` and `-i`. In particular, a list passed to `system()` executes directly without a shell, and does not automatically check for externally changed files. These are deliberately controlled settings and schedules, not the owner's normal profile or a claim about Neovim defaults.

## Cases

For each save mode:

1. A completed editor save is captured before a pull. The pull defers, the frozen request keeps its old base, and the actual hub preserves it as a conflict against a newer remote revision.
2. A real save is captured and accepted, then its reply is lost before the local outcome is stored. The same open editor saves again. Recovery sends the first frozen request unchanged; the second save gets a separate request against the recovered baseline and exactly one further revision.
3. The editor stays open through a pull, explicitly reloads the delivered file with `edit!`, saves again, uploads, and retires the old original. Explicit reload is a chosen action, **not evidence that unattended reload/warning behavior works**.
4. **LIMIT:** a `BufWritePre` hook installs a pull while an older modified buffer is about to save; `write!` deliberately forces that stale buffer to disk. The subsequent capture uses the delivered baseline because Sync cannot infer the buffer's unseen ancestry. The remote accepted bytes still exist in hub history, but the working file is overwritten. This is not a passing preservation claim or a claim that ordinary `write` silently behaves the same way. No GUI warning/prompt behavior is established.

The hook creates a deterministic interleaving inside the real editor save, not a probability measurement or uncontrolled concurrent stress test. Neovim opens/writes the current pathname; this does not replace the separate descriptor/mmap lifetime [retirement evidence](retirement.md).

## Run

Start the disposable database described in [hub-commit.md](hub-commit.md#run), with no other probe using its schema. From this worktree:

```sh
node --check prototypes/sync-safety/editor-saves.mjs
node prototypes/sync-safety/editor-saves.mjs
```

Requires Node 24 LTS and the existing `nvim` command. Use `SYNC_PROTOTYPE_CONTAINER_CLI=podman` for Podman. The harness checks the scratch label, refuses an existing `probe` schema and removes its own schema, files and editor state. Child editor timeouts fail the harness; they are not interpreted as a successful save. Stop the scratch container afterward.

## Verification

[Linux output](editor-saves-linux.txt) and [macOS output](editor-saves-macos.txt): each harness exited **0**, with **six preservation scenario groups** and **two separately labelled forced-stale-buffer limitations**. Both used Node **24.20.0**, Neovim **0.12.5** and PostgreSQL **18.4**. Linux was **6.18.36**; macOS was **14.7.1 / Darwin 23.6.0**. The editor, Node workers and ordinary files ran natively on each host; Mac Postgres ran in the existing Linux aarch64 Podman VM. Source digests matched across hosts.

Assertions were written alongside the probe, not first observed failing. One temporary Linux negative control removed `set backupskip=`; the requested replacement save actually kept the original inode, failing the intended identity assertion (exit **1**, validating driver exit **0**). The mutant was removed. This checks that the reported save modes were observed, not merely requested.

Syntax, Markdown local-link/whitespace and Git diff checks passed. The accompanying lifecycle/container-CLI changes passed **19 lifecycle groups and 23 hub regression groups on each platform**, recorded in [lifecycle.md](lifecycle.md#macos-integration-and-container-cli-rerun). No standalone editor application suite or GUI session was driven, and no independent review or full selected-stack gate ran. Synthetic files, scratch schemas, temporary containers and the Mac source directory were removed; the pre-existing Podman VM was left running as found. No software was installed or pulled, and no host/editor profile was changed.

Scope remains one small UTF-8 file, one incoming installation, clean headless editor settings and controlled interleavings. No native GUI/normal-profile, arbitrary-editor, multi-file, real library, directory/exclusion, backup/restore, capacity or host/power-loss certification.
