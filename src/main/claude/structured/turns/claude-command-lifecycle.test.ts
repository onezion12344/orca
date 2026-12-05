import { expect, it } from 'vitest'
import type { AgentJournalSubmission } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type {
  ClaudeDispatchWaiter,
  ClaudeLateDispatchOutcome
} from '../claude-structured-dispatch-state'
import type { ClaudeSession } from '../claude-structured-session-state'
import { rejectedCardTransition } from '../../../native-chat/agent-session-journal/queued-messages/journal-queue-fold'
import type { QueuedMessageRow } from '../../../native-chat/agent-session-journal/queued-messages/queued-message-table'
import { abandonClaudeUnstartedSends, claudeUnstartedSendStates } from './claude-command-lifecycle'

type Tracked = { waiter: ClaudeDispatchWaiter; resolved: (string | null)[] }

function tracked(clientMessageId: string | null, commandLifecycle?: 'queued' | 'started'): Tracked {
  const resolved: (string | null)[] = []
  return {
    resolved,
    waiter: {
      acceptsResult: true,
      clientMessageId,
      sentUuid: `uuid-${clientMessageId ?? 'control'}`,
      dispatchSequence: 1,
      requestedAt: null,
      replayContentKey: 'key',
      resolve: (uuid) => resolved.push(uuid),
      ...(commandLifecycle ? { commandLifecycle } : {})
    }
  }
}

function sessionWith(waiters: readonly Tracked[]): ClaudeSession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these functions read only dispatch waiters.
  return { dispatchWaiters: waiters.map((entry) => entry.waiter) } as unknown as ClaudeSession
}

function card(): QueuedMessageRow {
  return {
    messageId: 'card-1',
    position: 1,
    body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'hello' }] },
    fingerprint: 'fingerprint',
    state: 'dispatched',
    holdReason: null,
    returnedReason: null,
    returnedRejection: null,
    consumedAs: 'stuck',
    queuedAt: null
  }
}

function rejected(
  settlement: Extract<ClaudeLateDispatchOutcome, { state: 'rejected' }>
): AgentJournalSubmission {
  return {
    clientMessageId: settlement.clientMessageId,
    fence: 7,
    payloadFingerprint: 'fingerprint',
    dispatchState: 'rejected',
    providerItemId: null,
    reason: settlement.reason,
    rejection: settlement.rejection,
    submittedAt: 1,
    resolvedAt: 2,
    handoverRecorded: true,
    handedOverAt: 1
  }
}

it('counts queued and unanswered sends as unstarted, never a started one', () => {
  const queued = tracked('queued', 'queued')
  const started = tracked('started', 'started')
  const silent = tracked('silent')
  expect(claudeUnstartedSendStates(sessionWith([queued, started, silent]))).toEqual(
    new Map([
      ['queued', 'queued'],
      ['silent', 'unknown']
    ])
  )
})

it('abandons only unstarted sends and requeues their cards on resume', () => {
  const queued = tracked('stuck', 'queued')
  const started = tracked('running', 'started')
  const untouched = tracked('other', 'queued')
  const settlements: ClaudeLateDispatchOutcome[] = []
  const session = sessionWith([queued, started, untouched])

  const abandoned = abandonClaudeUnstartedSends(session, ['stuck'], true, (settlement) =>
    settlements.push(settlement)
  )

  expect(abandoned).toEqual(['stuck'])
  expect(queued.resolved).toEqual([null])
  expect(started.resolved).toEqual([])
  expect(session.dispatchWaiters.map((waiter) => waiter.clientMessageId)).toEqual([
    'running',
    'other'
  ])
  expect(settlements).toHaveLength(1)
  const settlement = settlements[0]
  if (!settlement || !('state' in settlement) || settlement.state !== 'rejected') {
    throw new Error('resume must settle a rejection')
  }
  expect(settlement.unrun).toBe(true)
  expect(settlement.rejection).toMatchObject({ kind: 'notDelivered', neverReachedAgent: true })
  expect(rejectedCardTransition(card(), rejected(settlement), false).state).toBe('waiting')
})

it('spends a repeat instead of resuming its card again', () => {
  const queued = tracked('stuck', 'queued')
  const settlements: ClaudeLateDispatchOutcome[] = []
  abandonClaudeUnstartedSends(sessionWith([queued]), ['stuck'], false, (settlement) =>
    settlements.push(settlement)
  )
  expect(settlements).toEqual([
    { clientMessageId: 'stuck', state: 'unknown', reason: expect.any(String) }
  ])
})

it('never resumes a send without the provider proof that it queued it', () => {
  const silent = tracked('silent')
  const settlements: ClaudeLateDispatchOutcome[] = []
  expect(
    abandonClaudeUnstartedSends(sessionWith([silent]), ['silent'], true, (settlement) =>
      settlements.push(settlement)
    )
  ).toEqual([])
  expect(silent.resolved).toEqual([])
  expect(settlements).toEqual([])
})

it('never abandons a send the provider already started', () => {
  const started = tracked('running', 'started')
  const settlements: ClaudeLateDispatchOutcome[] = []
  expect(
    abandonClaudeUnstartedSends(sessionWith([started]), ['running'], true, (settlement) =>
      settlements.push(settlement)
    )
  ).toEqual([])
  expect(started.resolved).toEqual([])
  expect(settlements).toEqual([])
})
