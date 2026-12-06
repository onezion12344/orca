import { agentSessionOwnerObservationIsLive } from '../../../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import type { AgentSessionLease } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionRecordStore } from '../records/agent-session-record-store'
import {
  AgentSessionHostChatLimitError,
  AgentSessionPreSpawnError
} from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'

export type AgentChatConcurrencyGovernorDeps = {
  /** The host's live-chat cap; 0 or less is off. */
  limit: () => number
  /** Sessions that may already be running: live, unreconciled, or mid-handoff. */
  occupiedSessionIds: () => ReadonlySet<string>
  /** Sessions whose lease may still be held; a released one is gone. */
  heldSessionIds: () => ReadonlySet<string>
}

/**
 * Opt-in cap on live agent chat sessions. A launch is admitted only while the count of sessions
 * that may be running plus launches admitted but not yet running stays under the limit; the extra
 * launch is refused before any process starts rather than queued, so a start never hangs on a stop.
 */
export class AgentChatConcurrencyGovernor {
  private readonly inFlight = new Set<string>()

  constructor(private deps: AgentChatConcurrencyGovernorDeps) {}

  setLimit(limit: () => number): void {
    this.deps = { ...this.deps, limit }
  }

  /** Resolves when the launch may start; rejects with a pre-spawn error when it is over the cap. */
  async admit(sessionId: string): Promise<void> {
    this.admitOnce(sessionId)
  }

  private admitOnce(sessionId: string): void {
    const limit = this.deps.limit()
    // Off keeps no state, so turning the cap on later counts only real sessions.
    if (limit <= 0) {
      return
    }
    const occupied = this.deps.occupiedSessionIds()
    const held = this.deps.heldSessionIds()
    for (const id of this.inFlight) {
      // An admitted launch stops being in flight once it is running or its lease is released.
      if (id !== sessionId && (occupied.has(id) || !held.has(id))) {
        this.inFlight.delete(id)
      }
    }
    // A relaunch must not count its own earlier attempt against itself.
    const occupiedOthers = occupied.has(sessionId) ? occupied.size - 1 : occupied.size
    const inFlightOthers = this.inFlight.size - (this.inFlight.has(sessionId) ? 1 : 0)
    const used = occupiedOthers + inFlightOthers
    if (used >= limit) {
      const chats = used === 1 ? 'agent chat' : 'agent chats'
      throw new AgentSessionPreSpawnError(
        new AgentSessionHostChatLimitError(
          `This computer is running ${used} ${chats}, at its limit of ${limit}; stop one, or raise nativeChatMaxConcurrent.`
        ),
        { reason: 'launchPreparationFailed' }
      )
    }
    this.inFlight.add(sessionId)
  }
}

/** The limit from the runtime's environment, or null when unset; a small-host deployment's lever. */
export function agentChatConcurrencyLimitFromEnv(
  env: NodeJS.ProcessEnv = process.env
): number | null {
  const raw = env.ORCA_NATIVE_CHAT_MAX_CONCURRENT
  if (raw === undefined || !/^\d+$/.test(raw.trim())) {
    return null
  }
  const value = Number(raw.trim())
  return Number.isSafeInteger(value) ? value : null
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
    occupiedSessionIds: () => sessionIdsWhere(store, sessionMayBeRunning),
    heldSessionIds: () => sessionIdsWhere(store, () => true)
  })
  governors.set(store, governor)
  return governor
}

/** A session whose process may still exist. A lease that is only reserved for a launch that has not
 *  reached the gate (`new-owner-proving`, no owner process) is the governor's in-flight entry, not an
 *  already-running chat, so it must not count against another simultaneous launch. */
export function sessionMayBeRunning(lease: AgentSessionLease): boolean {
  return (
    agentSessionOwnerObservationIsLive(lease) ||
    lease.unreconciled ||
    lease.handoffStage === 'recovering' ||
    (lease.handoffStage === 'new-owner-proving' && lease.ownerProcess !== null)
  )
}

function sessionIdsWhere(
  store: AgentSessionRecordStore,
  predicate: (lease: AgentSessionLease) => boolean
): ReadonlySet<string> {
  const ids = new Set<string>()
  for (const record of store.listLeaseHolders()) {
    if (predicate(record.lease)) {
      ids.add(record.sessionId)
    }
  }
  return ids
}
