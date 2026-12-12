## Agent skills

### Issue tracker

Issues live in GitHub Issues for `chenxin-yan/cyanlabs` (via the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Effect and Drizzle

- Before writing Effect code, read `node_modules/effect/AGENTS.md` in full. Follow relevant examples in `node_modules/effect/ai-docs/src/` and check `node_modules/effect/src/` for exact APIs.
- Before working on Drizzle schemas, queries or migrations, read `packages/db/node_modules/drizzle-kit/skills/drizzle/SKILL.md` and the relevant topic files.
- Where upstream examples differ, follow the repository’s [stack decisions](docs/adr/0003-tech-stack.md) and [migration workflow](README.md#migration-tooling).
