# Schwa

Schwa is a macOS experiment in dictating text by mouthing words or whispering. **This build only plays a simulation.** It does not use a camera, microphone, screen capture, clipboard, network service or global shortcut. It cannot read or change text in other apps.

## Development shell

Choose one setup. Both use Cargo to build Schwa. The first build fetches dependencies, including the Rune revision pinned in `Cargo.toml`.

**In Cyanlabs with Nix:** from the repository root, on Apple Silicon macOS or x86-64 Linux:

```sh
nix develop .#schwa
cd labs/schwa
cargo test --locked -p schwa-engine
```

The [Schwa shell](nix/dev-shell.nix) adds Rust, Cargo, Clippy and rustfmt to the shared Node, pnpm and nixfmt tools. The default shell does not include Rust. When updating `flake.lock`, keep the nixpkgs compiler version aligned with [rust-toolchain.toml](rust-toolchain.toml). Linux is for headless development; use a Mac for the menu bar.

For [automatic activation](../../README.md#automatic-shells-optional), review [the lab’s .envrc](.envrc) and the Nix files it loads. With direnv and nix-direnv configured, run `direnv allow` once **inside `labs/schwa`**. The shell also applies in `crates/engine`. To enter it explicitly from the lab, run `nix develop ../..#schwa`.

**Standalone with rustup:** no Nix, Node, pnpm, Rune CLI or other lab required. On macOS, install the Xcode Command Line Tools and [rustup](https://rustup.rs/). Check that `cc --version` reports Apple Clang. If your shell selects GCC instead, put `/usr/bin` before GCC on `PATH` for the build. In this directory, run `rustup toolchain install` with a current rustup.

## Try the menu-bar demo

From this directory on macOS:

```sh
cargo run --locked
```

Select **ə → Show Demo** in the menu bar, then **Play**. The overlay simulates preparation, a hold, release and processing. It shows the fixed draft “Let's meet at three.” for five seconds. **Cancel** discards a running simulation. **Done** dismisses the draft. Use **ə → Quit Schwa** to exit.

## Evaluate synthetic recognition results

From `labs/schwa`, after Cargo has fetched the workspace dependencies, run:

```sh
cargo test --locked --offline -p schwa-engine --test evaluate -- --show-output
```

The [evaluator](crates/engine/tests/evaluate/main.rs) replays scripted replies through the session engine without launching the app. Both the raw transcript and the cleaned draft are fixtures. Passing tests verify how we score and handle them, not whether a model can read lips.

```text
expanded contraction: raw 2/6 word edits, Preserved → draft 0/6 word edits, Preserved
lost negation: raw 0/6 word edits, Preserved → draft 1/6 word edits, Critical
```

The [scorer](crates/engine/tests/evaluate/score.rs) counts word insertions, deletions and substitutions against the same reference for both stages. It splits on whitespace, ignores ASCII case and trims trailing sentence punctuation. For a no-speech control, invented words count as insertions, not a percentage.

Meaning is labelled by hand. The reference and listed equivalents count as `Preserved`. Listed errors and invented speech count as `Critical`. Other wording needs `Review`. To add a case, pair a synthetic reply with a reference and independently specify the expected scores. Keep real transcripts out of fixtures.

The harness withholds the draft if the reply marks any span uncertain or if either text contains no letters or digits. It simulates no speech, refusal and timeout. It also cancels sessions during preparation, recording and processing. Each case checks that late callbacks cannot revive a cancelled session or disrupt a retry. These tests do not measure real provider timing.

## Check the lab

The root package owns the Rune host and demo clock. `crates/engine` owns the session lifecycle. It has no dependencies and requires no display, devices or credentials. Cargo still needs to resolve the workspace dependencies on first use.

```sh
cargo fmt --all -- --check
cargo test --locked -p schwa-engine
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo test --locked --workspace
cargo build --locked --workspace
```

To check isolation, copy this directory without `target/` outside the repository and repeat the commands there. The workspace tests drive the view with pointer events and a virtual clock. A separate replay checks that cancelling hides the registered overlay. To replay **Play** on the overlay itself without starting the menu bar, use `--realtime` so the overlay timers elapse during the replay:

```sh
printf '%s\n' '[{"t":0.1,"type":"tap","key":"Play"}]' > target/play.json
RUNE_CPU_FIRST=only cargo run --locked -- --window schwa-demo --realtime \
  --script target/play.json --at 4.5 --snap target/demo.png --scale 2
```

## Optional Vite+ shortcuts

If you work in Cyanlabs, [Vite+ tasks](vite.config.ts) can run the same Cargo commands. You still need Rust and the native prerequisites on `PATH`. From the repository root in `nix develop .#schwa` (or with Node 26, pnpm 12 and Rust installed):

```sh
node scripts/check-workspaces.ts
pnpm --filter cyanlabs --filter schwa install --frozen-lockfile
pnpm exec vp run schwa#dev
```

Use `schwa#check` for all static checks. It runs `schwa#format` (read-only) and `schwa#lint` (Clippy, including compilation checks for all targets). For quicker compiler feedback without formatting or linting, use `schwa#check:types` (`cargo check --locked --workspace`).

`schwa#format:fix` rewrites Rust files. `schwa#build` builds the workspace and `schwa#test` runs the full suite. Inside `labs/schwa`, omit the prefix, for example `pnpm exec vp run check`.

These commands are opt-in. They don't join the root’s recursive JavaScript `:task` groups. Cargo handles incremental builds, and native CI runs Cargo directly.

## Check focus on a Mac

Headless tests cannot verify native focus or menu-bar behavior. Use a disposable TextEdit document and a browser text area with synthetic text only.

1. With multiple displays, select **Show Demo** on one display. Leave the panel open and select **Show Demo** on another. Check that the same panel moves there and stays put when you move the pointer away.
2. Put the caret between two words. Open the demo and play it. While it runs, type a character. Check that it appears at the original caret without clicking back into the field.
3. Repeat with a selection. Cancel during the hold, then during processing on a second run. Check that the overlay disappears, no draft reappears and the selection and text stay unchanged.
4. Play again, switch tabs or windows and let the preview expire. Check that focus stays where you moved it, no field changes and nothing submits.
5. Reopen the overlay. Check that it starts idle. Quit and check that the menu item disappears.

Record focus loss or unexpected changes separately from a refused or unavailable overlay. This test does not establish that future automatic insertion is safe.
