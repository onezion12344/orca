# Agent chat concurrency governor

An opt-in cap on how many agent chat sessions a host keeps live at once. It exists so a small host
(for example the 8 GiB `orca-runtime.service` cgroup on A1) cannot be pushed over `memory.high` by
many agent CLIs and their MCP servers starting together. It is **off by default**.

## Behaviour

- The host counts sessions that may be running (a live owner, a lease recovery has not resolved, or
  a recovering handoff) plus launches it has admitted but not yet seen running. A reservation for a
  launch that has not reached the gate is not counted as an already-running chat, so simultaneous
  launches admit up to the cap instead of refusing each other.
- When a launch would go past the cap, it is **refused before any process starts**. Nothing is
  queued or killed, so no running agent is interrupted and no launch hangs waiting on a stop.
- Reads (conversation copy, at-rest probes) are not counted or refused; only a spawn is gated.
- The refusal is a normal pre-spawn failure (`launchPreparationFailed`) in the chat, and the
  sentence names the current count and the cap inline (not only behind Details).

The cap is per execution host: a remote or WSL runtime enforces its own.

## Configuration

Default: `0` (off). A positive whole number is the maximum live agent chat sessions.

| Lever                             | Where                   | Notes                                                                                                                                                           |
| --------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nativeChatMaxConcurrent`         | persisted host settings | Host-owned setting, validated as a non-negative integer. Read by the host that runs the chats.                                                                  |
| `ORCA_NATIVE_CHAT_MAX_CONCURRENT` | runtime environment     | Overrides the saved setting when it is a whole number ≥ 0; an invalid value is ignored. Convenient for a headless `orca-runtime.service` without a settings UI. |

Set it on the saved settings through the existing settings API (`settings.update`) or by editing the
host's settings store; a saved value is read on every launch, so it needs no restart. The
environment lever is the practical path for a headless small host; after changing the systemd unit's
environment, restart the unit in a maintenance window — this feature itself never restarts anything.

Example for an 8 GiB host running about 300 MB per agent chat: a cap of `6` bounds agent chats at
roughly 1.8 GB, leaving room for the runtime, terminals and file cache.

## Rollout and verification

1. Deploy the build; leave the cap off and record a baseline (`systemctl --user show
   orca-runtime.service -p MemoryCurrent -p MemoryPeak`, `orca diagnostics memory --json`).
2. Set the cap (environment or saved setting) and restart the runtime once to apply it.
3. During a multi-chat burst, check that live agent chats never exceed the cap:
   `orca diagnostics memory --json` chats count, or `ps -eo args | grep -c '[c]laude --output-format'`.
4. Confirm `memory.peak` for the cgroup falls by roughly `(uncapped chats − cap) × per-chat cost`,
   and that refusals appear only at the cap.

## Risks

- A cap that is too low refuses scheduled bot runs and user chats until a slot frees; raise it or
  turn it off (`0`).
- A lease left `live` after an unclean shutdown counts until restart reconciliation releases it, so
  the first launches after a crash can be refused conservatively.
- It bounds live chats, not per-chat memory: one very large agent still uses what it uses.
