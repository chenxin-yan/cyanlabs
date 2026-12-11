---
status: accepted
---

# Agents use the ordinary CLI

Existing agents on enrolled hosts use the same Crust CLI as the owner, through the shared HttpApi contract. “AI-native” means a usable machine interface, not a Cy-hosted assistant or a separate agent protocol. The owner chose the small shared interface over an agent runtime and permission system.

## Boundary

- No embedded chat, agent loop, MCP server, custom agent-tool registry, or agent-specific permissions/approval service in v1. No Cy model integration or model-provider/local-model selection is needed; existing agent tools own that configuration.
- Agent skills and prompts are later owner configuration. The operating draft's ask-before-delete rule remains guidance, not an API guarantee that a human approved. Generated skills cannot enforce it. Do not claim unattended agents are sandboxed by Cy.
- Domain validation and recoverable deletion apply through the shared API, not just CLI prompts. This does not weaken Sync's accepted deletion guards or the private-access and browser-origin protections in [ADR-0002](0002-hosting-and-access.md).

## Shared CLI contract

- Provide JSON results and errors, with success/failure exit status. Keep diagnostics out of machine-readable results.
- Support noninteractive execution. Missing required input or confirmation fails clearly rather than waiting for a prompt; this does not introduce a separate approval protocol.
- Ship CLI and API as matching releases. Detect incompatible versions and fail clearly before performing the requested operation; no backwards-compatibility layer is required in v1.
- Do not automatically retry failed mutations. A timeout or lost response can mean an operation succeeded: report an uncertain outcome as uncertain, not as proof that nothing changed. Inspect state before deliberately reissuing an operation; do not promise generic idempotency or exactly-once execution.

These requirements apply to human scripts as well as agents. [ADR-0007](0007-headless-first-surfaces.md) scopes headless-first domain command coverage and web composition; there is no terminal dashboard or editor.

## Reviews and inbox processing

Use ordinary queries and mutations, not dedicated agent review/inbox-processing machinery. Cross-Module software actions still follow [ADR-0001](0001-module-boundaries.md); a human procedure does not require a coded Workflow.

The [operating draft](../../Productivity%20System%20-%20Working%20Draft.md#8-daily-weekly-and-month-rollover-workflows) owns the review steps: a recurring weekly-review Task carries the checklist alongside the existing Saturday appointment; month rollover remains an explicit recurring Task. Daily review remains prose. No duplicate Notes checklist, autonomous planning changes, automatic horizon rollover, or Task reminders are introduced.

## Decision record

[Agent Surface: what AI-native means concretely](https://github.com/chenxin-yan/cyanlabs/issues/14). Planning only; no CLI, live review Tasks, agent configuration, or runtime behavior was implemented or verified by this decision.
