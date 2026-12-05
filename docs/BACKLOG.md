# Sheepgentics Backlog

Owner ideas for the Sheepgentics fork. Each entry should be small enough to become one
`sheepgentics/<topic>` branch and PR; see [docs/fork-workflow.md](./fork-workflow.md) for the
branch, review and upstream-merge rules.

Status: **in progress** (a patch worker is building it) · **queued** · **done**.

## In progress

### 1. `orca bot rename` CLI

Rename a bot from the CLI, backed by the same store the UI uses.

- Today the UI renames a bot inline, but the CLI has no rename verb, so scripts and bot workers edit
  `~/.orca/bots/<name>` by hand.
- Add `orca bot rename <old> <new> [--json]` that goes through the same controller and store path as the
  UI: validate the name, refuse a name that already exists, and keep the bot's home workspace, chat
  titles and `orca orchestration send --to bot:<name>` addressing consistent.
- Works on a paired server like the other `orca bot` verbs.
- Status: **in progress**.

### 2. Scoped bot creation: `orca bot create --under <parent>`

Create a bot inside an existing department instead of only at the top level.

- Today `orca bot create --offer` proposes a top-level bot, and only the owner can accept the card.
- Add `--under <parent>` so a bot can create a child bot scoped to its own department (for example
  Engineering or the COO's office). The child inherits that scope; the departments and their ownership
  are defined by `docs/departments-architecture.md` in the Sheepgentics layer repo, not by this
  repository.
- Global (department-root) creation stays owner-only: the owner card remains the only path, with the COO
  bot as the single delegated exception.
- Every creation and rename writes an audit record — actor, timestamp, parent, source (`cli`, `ui`,
  automation) and the resulting bot name — and the owner can read the audit trail.
- Status: **in progress**.

## More owner ideas

<!-- Add new ideas here, one `###` heading each, with status and a link to the doc or issue. -->

## Done

<!-- Move finished entries here with the PR link. -->
