#!/usr/bin/env bash
# Issue #35 fix pass: read-only upstream searches (gh). Never posts anything.
# 1. Home Manager: the macOS < 26 LaunchAgent restart (bootout, sleep 1, bootstrap) and related work.
# 2. undici: an aborted fetch keeps its pending connect, and the process, alive.
set -u
search() { # <issues|prs> <repo> <query>
  echo "== gh search $1 --repo $2 -- \"$3\""
  gh search "$1" --repo "$2" --limit 30 --json number,title,state,updatedAt \
    --template '{{range .}}#{{.number}} {{.state}} {{timefmt "2006-01-02" .updatedAt}} {{.title}}{{"\n"}}{{end}}' -- "$3"
  sleep 7 # stay under the search API rate limit
}
for q in bootout "launchctl bootstrap" "Input/output error" "bootout --wait" "LaunchAgent restart" setupLaunchAgents; do
  search issues nix-community/home-manager "$q"
  search prs nix-community/home-manager "$q"
done
for n in 8829 9585; do
  echo "== gh issue view $n -R nix-community/home-manager"
  gh issue view "$n" -R nix-community/home-manager --json title,state,stateReason,closedAt --template '{{.title}} [{{.state}} {{.stateReason}} {{.closedAt}}]{{"\n"}}'
done
for n in 9222 9586 9587; do
  echo "== gh pr view $n -R nix-community/home-manager"
  gh pr view "$n" -R nix-community/home-manager --json title,state,mergedAt,closedAt --template '{{.title}} [{{.state}} merged={{.mergedAt}} closed={{.closedAt}}]{{"\n"}}'
done
echo "== modules/launchd/default.nix on home-manager master: the macOS < 26 branch"
gh api -H 'Accept: application/vnd.github.raw' 'repos/nix-community/home-manager/contents/modules/launchd/default.nix?ref=master' |
  grep -n -A10 'if \[\[ "$version" -ge "26" \]\]'
gh api repos/nix-community/home-manager/commits/master --jq '"master: " + .sha + " " + .commit.committer.date'
search issues nodejs/undici "process does not exit after abort"
echo "== gh issue view 4405 -R nodejs/undici"
gh issue view 4405 -R nodejs/undici --json title,state,createdAt --template '{{.title}} [{{.state}} created {{.createdAt}}]{{"\n"}}'
