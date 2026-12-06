import { agentSessionOwnerObservationIsLive } from '../../../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import type { AgentSessionRecordStore } from '../records/agent-session-record-store'
import { AgentSessionPreSpawnError } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'

/** An admitted launch the store has not shown live by now is forgotten, so a failed spawn frees its slot. */
const IN_FLIGHT_TTL_MS = 120_000

export type AgentChatConcurrencyGovernorDeps = {
  /** The host's live-chat cap; 0 or less is off. */
  limit: () => number
  liveSessionIds: () => ReadonlySet<string>
  now?: () => number
}

/**
 * Opt-in cap on live agent chat sessions. A launch is admitted only while the count of live
 * sessions plus launches admitted but not yet live stays under the limit; the extra launch is
 * refused before any process starts rather than queued, so a start never hangs on a stop.
 */
export class AgentChatConcurrencyGovernor {
  private readonly inFlight = new Map<string, number>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private deps: AgentChatConcurrencyGovernorDeps) {}

  setLimit(limit: () => number): void {
    this.deps = { ...this.deps, limit }
  }

  /** Resolves when the launch may start; rejects with a pre-spawn error when it is over the cap. */
  admit(sessionId: string): Promise<void> {
    // Serialized so launches that start together cannot all pass the same count.
    const next = this.queue.then(() => this.admitOnce(sessionId))
    this.queue = next.catch(() => undefined)
    return next
  }

  private admitOnce(sessionId: string): void {
    const limit = this.deps.limit()
    // Off keeps no state, so turning the cap on later counts only real live sessions.
    if (limit <= 0) {
      return
    }
    const now = (this.deps.now ?? Date.now)()
    const live = this.deps.liveSessionIds()
    for (const [id, admittedAt] of this.inFlight) {
      if (live.has(id) || now - admittedAt > IN_FLIGHT_TTL_MS) {
        this.inFlight.delete(id)
      }
    }
    const liveOthers = live.has(sessionId) ? live.size - 1 : live.size
    const used = liveOthers + this.inFlight.size
    if (used >= limit) {
      throw new AgentSessionPreSpawnError(
        new Error(
          `This computer is running ${used} agent chats, at its limit of ${limit}; stop one, or raise nativeChatMaxConcurrent.`
        ),
        { reason: 'launchPreparationFailed' }
      )
    }
    this.inFlight.set(sessionId, now)
  }
}

/** The limit from the runtime's environment, or null when unset; a small-host deployment's lever. */
export function agentChatConcurrencyLimitFromEnv(
  env: NodeJS.ProcessEnv = process.env
): number | null {
  const raw = env.ORCA_NATIVE_CHAT_MAX_CONCURRENT
  if (raw === undefined || raw.trim() === '') {
    return null
  }
  const value = Number(raw)
  return Number.isSafeInteger(value) && value >= 0 ? value : null
}

const governors = new WeakMap<AgentSessionRecordStore, AgentChatConcurrencyGovernor>()

/** One governor per open store, so every agent's adapter enforces the same host-wide cap. */
export function agentChatConcurrencyGovernorFor(
  store: AgentSessionRecordStore,
  limit: () => number
): AgentChatConcurrencyGovernor {
  const existing = governors.get(store)
  if (existing) {
    existing.setLimit(limit)
    return existing
  }
  const governor = new AgentChatConcurrencyGovernor({
    limit,
    liveSessionIds: () => liveAgentChatSessionIds(store)
  })
  governors.set(store, governor)
  return governor
}

function liveAgentChatSessionIds(store: AgentSessionRecordStore): ReadonlySet<string> {
  const ids = new Set<string>()
  for (const record of store.listLeaseHolders()) {
    if (agentSessionOwnerObservationIsLive(record.lease)) {
      ids.add(record.sessionId)
    }
  }
  return ids
}
