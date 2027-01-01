// A provider can take a handed-over send into its own queue and never start it, leaving the chat
// working with no live turn. After quiet, settle the unstarted send and restart the child so the
// queue drains; never act while a turn is live.

import type { AgentJournalSubmission } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionRecordStore } from '../../../runtime/agent-session/records/agent-session-record-store'
import type {
  StructuredAgentSessionHostDeps,
  StructuredAgentSessionHostSession
} from '../host/structured-agent-session-host-types'
import type { StructuredAgentSessionLogger } from '../host/structured-agent-session-logger'
import type { StructuredAgentSessionAdapter } from '../providers/structured-agent-session-adapter'
import { hostStructuredAgentSessionCurrentWork } from '../observations/structured-agent-session-host-current-work'

/** How long after the last provider/journal activity a working chat with no live turn may stay stuck. */
export const STRUCTURED_AGENT_SESSION_POST_TURN_STALL_MS = 30_000

const MAX_REMEMBERED_STALLS = 128
const MAX_RESUMED_CARDS = 256

export type PostTurnStallCandidate = {
  clientMessageId: string
  /** It came from a queued card and that card has not already been resumed by this recovery. */
  resume: boolean
  /** The card to remember once its send is resumed. */
  queuedMessageId: string | null
}

export type PostTurnStallFacts = {
  now: number
  stallMs: number
  lastActivityAt: number | undefined
  child: Pick<
    NonNullable<StructuredAgentSessionHostSession['child']>,
    'phase' | 'close' | 'fence'
  > | null
  /** The provider's live turn id; null when idle, undefined when it cannot say. */
  liveTurnId: string | null | undefined
  activeTurnId: string | null
  working: boolean
  hasActionablePrompt: boolean
  unstarted: ReadonlyMap<string, 'queued' | 'unknown'> | undefined
  submissions: readonly AgentJournalSubmission[]
  resumedCards: ReadonlySet<string>
}

/** The journal.fence is the child's because every unsettled submission was handed over by it. */
function postTurnStallCandidatesFor(
  facts: PostTurnStallFacts,
  fence: number
): PostTurnStallCandidate[] | null {
  const unstarted = facts.unstarted
  if (facts.liveTurnId !== null || facts.activeTurnId !== null) {
    return null
  }
  if (facts.hasActionablePrompt || !facts.working || !unstarted || unstarted.size === 0) {
    return null
  }
  if (facts.lastActivityAt !== undefined && facts.now - facts.lastActivityAt < facts.stallMs) {
    return null
  }
  const candidates = facts.submissions
    .filter(
      (send) =>
        send.fence === fence &&
        send.dispatchState === 'pending' &&
        send.handoverRecorded === true &&
        send.handedOverAt !== undefined &&
        facts.now - send.handedOverAt >= facts.stallMs &&
        unstarted.get(send.clientMessageId) === 'queued'
    )
    .sort((left, right) => (left.handedOverAt ?? 0) - (right.handedOverAt ?? 0))
    .map((send) => ({
      clientMessageId: send.clientMessageId,
      resume: send.queuedMessageId !== undefined && !facts.resumedCards.has(send.queuedMessageId),
      queuedMessageId: send.queuedMessageId ?? null
    }))
  return candidates.length > 0 ? candidates : null
}

/** Strictly a quiet chat that owes a send its provider took but never started. */
export function postTurnStallCandidates(
  facts: PostTurnStallFacts
): PostTurnStallCandidate[] | null {
  if (!facts.child || facts.child.phase !== 'ready' || facts.child.close !== undefined) {
    return null
  }
  return postTurnStallCandidatesFor(facts, facts.child.fence)
}

/** Bounds recovery to once per stall and resume to once per card, so a wedged provider cannot loop. */
export class PostTurnStallRecoveryLedger {
  private readonly recovered = new Map<string, string>()
  private readonly resumed = new Set<string>()

  shouldRecover(sessionId: string, key: string): boolean {
    return this.recovered.get(sessionId) !== key
  }

  markRecovered(sessionId: string, key: string): void {
    this.recovered.delete(sessionId)
    this.recovered.set(sessionId, key)
    while (this.recovered.size > MAX_REMEMBERED_STALLS) {
      const oldest = this.recovered.keys().next().value
      if (oldest === undefined) {
        return
      }
      this.recovered.delete(oldest)
    }
  }

  resumedCards(): ReadonlySet<string> {
    return this.resumed
  }

  tookResume(queuedMessageId: string): void {
    this.resumed.add(queuedMessageId)
    while (this.resumed.size > MAX_RESUMED_CARDS) {
      const oldest = this.resumed.values().next().value
      if (oldest === undefined) {
        return
      }
      this.resumed.delete(oldest)
    }
  }

  clear(): void {
    this.recovered.clear()
    this.resumed.clear()
  }
}

type StallVerdict = { candidates: PostTurnStallCandidate[]; key: string }

export type StructuredAgentSessionPostTurnStallWatchDeps = {
  sessions: ReadonlyMap<string, StructuredAgentSessionHostSession>
  lastActivityAt: (sessionId: string) => number | undefined
  store: Pick<AgentSessionRecordStore, 'getConversation' | 'replacedRuntime'>
  adapter: StructuredAgentSessionAdapter
  serialize: <T>(sessionId: string, task: () => Promise<T>) => Promise<T>
  /** Stop the wedged child without recording a person's Stop or pausing its queue. */
  stopAgent: (sessionId: string) => Promise<void>
  /** Publish the freed work, wake the queue drain, and let delivery start a fresh child. */
  recovered: (sessionId: string) => void
  logger: StructuredAgentSessionLogger
  now: () => number
  delayMs?: number
  setTimeoutImpl?: typeof setTimeout
  clearTimeoutImpl?: typeof clearTimeout
}

export class StructuredAgentSessionPostTurnStallWatch {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly ledger = new PostTurnStallRecoveryLedger()
  private disposed = false

  constructor(private readonly deps: StructuredAgentSessionPostTurnStallWatchDeps) {}

  /** A journal commit can be the handover that stalls; reset the quiet window on each one. */
  noteCommitted(sessionId: string): void {
    if (this.disposed || !this.deps.sessions.has(sessionId)) {
      return
    }
    this.clearTimer(sessionId)
    const timer = (this.deps.setTimeoutImpl ?? setTimeout)(() => {
      this.timers.delete(sessionId)
      void this.inspect(sessionId)
    }, this.deps.delayMs ?? STRUCTURED_AGENT_SESSION_POST_TURN_STALL_MS)
    timer.unref?.()
    this.timers.set(sessionId, timer)
  }

  dispose(): void {
    this.disposed = true
    for (const timer of this.timers.values()) {
      ;(this.deps.clearTimeoutImpl ?? clearTimeout)(timer)
    }
    this.timers.clear()
    this.ledger.clear()
  }

  private clearTimer(sessionId: string): void {
    const timer = this.timers.get(sessionId)
    if (timer !== undefined) {
      ;(this.deps.clearTimeoutImpl ?? clearTimeout)(timer)
      this.timers.delete(sessionId)
    }
  }

  private async inspect(sessionId: string): Promise<void> {
    if (this.disposed) {
      return
    }
    try {
      const verdict = await this.deps.serialize(sessionId, () => this.readVerdict(sessionId))
      if (!verdict || !this.ledger.shouldRecover(sessionId, verdict.key)) {
        return
      }
      // A provider that still declares work is not stalled; ask outside serialization so Stop stays free.
      if (await this.providerBusy(sessionId)) {
        return
      }
      await this.deps.serialize(sessionId, () => this.recover(sessionId, verdict))
    } catch (error) {
      // A closed journal or a test teardown racing the timer is not a delivery failure; retry next commit.
      if (!this.disposed) {
        this.deps.logger.warn('inspecting a possible post-turn stall failed', {
          scope: 'post-turn-stall',
          sessionId,
          error
        })
      }
    }
  }

  private async providerBusy(sessionId: string): Promise<boolean> {
    const ask = this.deps.adapter.confirmIdle?.(sessionId)
    if (!ask) {
      return false
    }
    try {
      return (await ask) !== 'idle'
    } catch {
      return true
    }
  }

  private async readVerdict(sessionId: string): Promise<StallVerdict | null> {
    const session = this.deps.sessions.get(sessionId)
    if (!session || this.disposed) {
      return null
    }
    const work = await hostStructuredAgentSessionCurrentWork(this.deps, sessionId)
    if (!work) {
      return null
    }
    const submissions = (await session.journal.reads.input({ kind: 'recoverable-submissions' }))
      .submissions
    const candidates = postTurnStallCandidates({
      now: this.deps.now(),
      stallMs: this.deps.delayMs ?? STRUCTURED_AGENT_SESSION_POST_TURN_STALL_MS,
      lastActivityAt: this.deps.lastActivityAt(sessionId),
      child: session.child ?? null,
      liveTurnId: this.deps.adapter.liveTurnId?.(sessionId),
      activeTurnId: work.activeTurnId(),
      working: work.working(),
      hasActionablePrompt: work.hasActionablePrompt(),
      unstarted: this.deps.adapter.unstartedSends?.(sessionId),
      submissions,
      resumedCards: this.ledger.resumedCards()
    })
    return candidates
      ? { candidates, key: candidates.map((candidate) => candidate.clientMessageId).join(',') }
      : null
  }

  private async recover(sessionId: string, expected: StallVerdict): Promise<void> {
    // The provider may have started the send while its idleness was asked; never settle a moved stall.
    const current = await this.readVerdict(sessionId)
    if (!current || current.key !== expected.key) {
      return
    }
    if (!this.ledger.shouldRecover(sessionId, current.key)) {
      return
    }
    const resume = current.candidates.filter((candidate) => candidate.resume)
    const spend = current.candidates.filter((candidate) => !candidate.resume)
    const abandoned: string[] = []
    if (resume.length > 0) {
      abandoned.push(
        ...((await this.deps.adapter.abandonUnstartedSends?.(
          sessionId,
          resume.map((candidate) => candidate.clientMessageId),
          true
        )) ?? [])
      )
    }
    if (spend.length > 0) {
      abandoned.push(
        ...((await this.deps.adapter.abandonUnstartedSends?.(
          sessionId,
          spend.map((candidate) => candidate.clientMessageId),
          false
        )) ?? [])
      )
    }
    if (abandoned.length === 0) {
      return
    }
    for (const candidate of resume) {
      if (candidate.queuedMessageId !== null) {
        this.ledger.tookResume(candidate.queuedMessageId)
      }
    }
    this.ledger.markRecovered(sessionId, current.key)
    this.deps.logger.warn('recovered a post-turn stall: settled unstarted sends and restarted', {
      scope: 'post-turn-stall',
      sessionId,
      messages: abandoned.length,
      resumed: resume.length,
      spent: spend.length
    })
    try {
      await this.deps.stopAgent(sessionId)
    } catch (error) {
      this.deps.logger.warn('stopping a stalled child failed', {
        scope: 'post-turn-stall',
        sessionId,
        error
      })
    }
    this.deps.recovered(sessionId)
  }
}

type PostTurnStallWatchHost = {
  sessions: ReadonlyMap<string, StructuredAgentSessionHostSession>
  serialize: <T>(sessionId: string, task: () => Promise<T>) => Promise<T>
  stopAgent: (sessionId: string, ending: { cause: 'evict'; resting: true }) => Promise<void>
  lastActivityAt?: (sessionId: string) => number | undefined
  clientDelivery: { publishStatusAndSettlement: (sessionId: string) => void }
}

/** Build the watch from the host's delivery collaborators; one call keeps the host file in budget. */
export function createStructuredAgentSessionPostTurnStallWatch(
  host: PostTurnStallWatchHost,
  delivery: { wake: (sessionId: string) => Promise<void> },
  deps: Pick<StructuredAgentSessionHostDeps, 'store' | 'adapter' | 'logger' | 'now'>
): StructuredAgentSessionPostTurnStallWatch {
  return new StructuredAgentSessionPostTurnStallWatch({
    sessions: host.sessions,
    lastActivityAt: host.lastActivityAt ?? (() => undefined),
    store: deps.store,
    adapter: deps.adapter,
    serialize: host.serialize,
    stopAgent: (sessionId) => host.stopAgent(sessionId, { cause: 'evict', resting: true }),
    recovered: (sessionId) => {
      host.clientDelivery.publishStatusAndSettlement(sessionId)
      void delivery.wake(sessionId)
    },
    logger: deps.logger,
    now: () => deps.now?.() ?? Date.now()
  })
}
