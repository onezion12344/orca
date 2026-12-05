# Sheepgentics Backlog

Owner ideas for the Sheepgentics fork. Each entry should be small enough to become one
`sheepgentics/<topic>` branch and PR; see [docs/fork-workflow.md](./fork-workflow.md) for the
branch, review and upstream-merge rules.

Status: **in progress** (a patch worker is building it) · **queued** · **done**.

## In progress

### 6. Bot groups/hide (owner item 30)

Group or collapse bots in the bot list after Recent, hide bots, and persist the chosen layout.

- Status: **in progress** — branch `sheepgentics/bot-groups-hide` is being built now.

## More owner ideas

<!-- Add new ideas here, one `###` heading each, with status and a link to the doc or issue. -->

## Done

### 1. `orca bot rename` CLI

Rename a bot from the CLI, backed by the same store the UI uses.

- Today the UI renames a bot inline, but the CLI has no rename verb, so scripts and bot workers edit
  `~/.orca/bots/<name>` by hand.
- Add `orca bot rename <old> <new> [--json]` that goes through the same controller and store path as the
  UI: validate the name, refuse a name that already exists, and keep the bot's home workspace, chat
  titles and `orca orchestration send --to bot:<name>` addressing consistent.
- Works on a paired server like the other `orca bot` verbs.
- Status: **done** — PR [#1](https://github.com/onezion12344/orca/pull/1), commit `bfb573a4ca0`.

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
- Status: **done** — PR [#3](https://github.com/onezion12344/orca/pull/3), commit `da56c5d9f3b`.

### 3. Auto-continue a turn cut off by a runtime restart, then drain queued messages

Upstream [stablyai/orca#57713](https://github.com/stablyai/orca/issues/57713).

- After a remote runtime is killed and auto-restarted (OOM, update, reboot), the phone shows a manual
  Continue and leaves composer messages queued while the host is unreachable, even after reconnect.
- The recorded cause was `quit` for the owner's headless runtime: its systemd unit stopped it with
  SIGTERM after the OOM killer took a child process, so the journal read as a person quitting.
- A headless runtime stopped by its host (systemd SIGTERM, reboot, OOM unit stop) now records the cut
  as `reboot`, and a signed-out/person `quit` stays `quit`.
- On reconnect the phone continues the latest interrupted turn once when the host recorded a host-side
  stop (`crash`, `reboot`, `update`, never `quit`), then the offline queue drains in order. A person's
  Stop, a newer message, or an earlier Continue attempt still wins; Continue is retried only by hand.
- Status: **done** — PR [#4](https://github.com/onezion12344/orca/pull/4), commit `4561da95057`.

### 4. Recover a post-turn hang where an accepted send never starts

Upstream [stablyai/orca#46474](https://github.com/stablyai/orca/issues/46474).

- A turn ends normally, but a send handed to the Claude CLI afterwards is enqueued and never
  started: the chat keeps reading working, context usage turns unknown, and every later message
  (including `orca orchestration send`) waits as a queued draft until a Stop.
- At idle, only _started_ unanswered dispatches are released; a dispatch still marked `queued`
  (or with no lifecycle frame yet) stays in the held set forever, so the delivery loop never hands
  over the next card.
- Orca now watches a chat that owes a send, has no live turn and no activity for 30 s: it settles
  the unstarted send, returns a queued card to the queue (once), restarts the wedged child, and
  drains the queue in order. A live or streaming turn is never touched.
- Status: **done** — PR [#5](https://github.com/onezion12344/orca/pull/5), commit `8e87ba6fde7`.

### 5. Fork workflow docs

Document the fork's branch, review and upstream-merge rules in `docs/fork-workflow.md`.

- Status: **done** — PR [#2](https://github.com/onezion12344/orca/pull/2), commit `5a9b1484f57`.
