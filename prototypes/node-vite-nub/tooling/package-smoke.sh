#!/usr/bin/env bash
# Usage: package-smoke.sh <out path of packages.<system>.os>
# Runs the packaged CLI with `env -i` from an empty scratch directory (no checkout, dev shell,
# pnpm or network), then checks that the skills match the packaged CLI and that nothing was
# written to HOME or the working directory. Used by checks.<system>.os-smoke and on each host.
set -euo pipefail
out=$1
work=$(mktemp -d "${TMPDIR:-/tmp}/os-package-smoke.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir "$work/home" "$work/cwd"
cd "$work/cwd"
# os [VAR=value...] -- <args>: the packaged CLI with only HOME and the given variables.
os() { local vars=(); while [ "$1" != -- ]; do vars+=("$1"); shift; done; shift; env -i HOME="$work/home" ${vars[@]+"${vars[@]}"} "$out/bin/os" "$@"; }
fail() { echo "SMOKE_FAILED: $*" >&2; exit 1; }

echo "== os --help"
help=$(os -- --help 2>"$work/stderr")
echo "$help"
[ -s "$work/stderr" ] && fail "help wrote to stderr: $(cat "$work/stderr")"
for command in get set wait; do grep -qE "^  $command\$" <<<"$help" || fail "help lacks $command"; done
# The runtime skill() extension resolves the packaged skills next to the bundle.
source_dir=$(sed -n 's/^ *Source: //p' <<<"$help")
[ "$source_dir" = "$out/lib/os/skills/stack-probe" ] || fail "skill source is $source_dir"
[ "$(cd "$source_dir" && pwd -P)" = "$(cd "$out/share/os/skills/stack-probe" && pwd -P)" ] ||
  fail "skill source is not share/os/skills"

echo "== skills match the packaged CLI"
package_version=$(sed -n 's/^[[:space:]]*"version": "\(.*\)",$/\1/p' "$out/lib/os/package.json")
skill_version=$(sed -n 's/^  version: "\(.*\)"$/\1/p' "$out/share/os/skills/stack-probe/SKILL.md")
echo "package.json version: $package_version; SKILL.md version: $skill_version"
[ -n "$package_version" ] && [ "$package_version" = "$skill_version" ] || fail "version mismatch"
for command in get set wait; do
  [ -f "$out/share/os/skills/stack-probe/commands/$command.md" ] || fail "no skill file for $command"
done
grep -qE '^\| `value` \| number \| Yes \|' "$out/share/os/skills/stack-probe/commands/set.md" ||
  fail "set.md lacks the value argument"
(cd "$out/share/os/skills" && find . -type f | LC_ALL=C sort)

echo "== os wait, then SIGTERM"
# Not through os(): $! must be the CLI process itself (env and the wrapper exec into node).
env -i HOME="$work/home" PROBE_RESOURCE_LOG="$work/resources.log" "$out/bin/os" wait 2>"$work/wait.err" &
pid=$!
for _ in $(seq 100); do grep -q READY_FOR_SIGINT "$work/wait.err" && break; sleep 0.1; done
grep -q READY_FOR_SIGINT "$work/wait.err" || fail "wait never became ready"
kill -TERM "$pid"
status=0
wait "$pid" || status=$?
echo "exit $status; resources: $(tr '\n' ' ' <"$work/resources.log")"
[ "$status" = 130 ] || fail "wait exited $status, not 130"
[ "$(cat "$work/resources.log")" = $'acquired\nreleased' ] || fail "resource not released"

echo "== os get against a closed loopback port"
status=0
result=$(os PROBE_API_URL=http://127.0.0.1:9/ -- get 2>"$work/get.err") || status=$?
echo "exit $status; stderr: $(cat "$work/get.err")"
[ "$status" != 0 ] && [ -z "$result" ] || fail "get against a closed port did not fail cleanly"
grep -q 'Transport error' "$work/get.err" || fail "unexpected get error"

echo "== HOME and cwd untouched"
[ -z "$(ls -A "$work/home")" ] && [ -z "$(ls -A "$work/cwd")" ] || fail "files appeared: $(ls -AR "$work")"
echo PACKAGE_SMOKE_PASSED
