// Lifecycle frames can reject only unstarted sends; completed alone leaves delivery uncertain.

import {
  agentSessionFailureFact,
  type SubmissionRejectionKind
} from '#shared/agent-session/failures/agent-session-failure'
import {
  DISPATCH_DOUBT_PROVIDER_ENDED_UNANSWERED,
  DISPATCH_DOUBT_PROVIDER_IDLE
} from '../../../native-chat/agent-session-journal/projection/journal-dispatch-doubt-reasons'
import {
  rejectClaudeDispatchWaiters,
  releaseClaudeDispatchWaitersInDoubt
} from '../dispatch/claude-structured-dispatch'
import { readClaudeFrameString } from '../startup/claude-structured-init-proof'
import { claudeText } from '../journal/claude-structured-item-translation'
import { isRootClaudeFrame } from './claude-turn-opening'
import { forgetWaiter } from '../dispatch/claude-structured-dispatch-waiters'
import { claudeDispatchRejection } from '../dispatch/claude-structured-dispatch-content'
import type { ClaudeLateDispatchSettlement } from './claude-replay-turn-resolution'
import type {
  ClaudeLateDispatchOutcome,
  ClaudeStartedSend
} from '../claude-structured-dispatch-state'
import type { ClaudeSession } from '../claude-structured-session-state'

const UNSTARTED_VERDICT = {
  cancelled: 'cancelled',
  discarded: 'notDelivered',
  refused: 'providerRejected'
} satisfies Record<string, SubmissionRejectionKind>

/** A send Claude is done with; before `started`, it never ran. */
export function claudeSendEnded(state: unknown): boolean {
  return state === 'completed' || isTerminalState(state)
}

function isTerminalState(state: unknown): state is keyof typeof UNSTARTED_VERDICT {
  return state === 'cancelled' || state === 'discarded' || state === 'refused'
}

export function observeClaudeCommandLifecycle(
  session: ClaudeSession,
  message: Record<string, unknown>,
  onSettledLate?: ClaudeLateDispatchSettlement
): void {
  const commandUuid = readClaudeFrameString(message, 'command_uuid')
  // Echoed sends leave both lists and cannot be rejected here.
  const waiter = [...session.dispatchWaiters, ...session.retiredDispatchWaiters].find(
    (candidate) => candidate.sentUuid === commandUuid
  )
  if (!waiter) {
    return
  }
  const state = message.state
  if (state === 'started' || (state === 'queued' && waiter.commandLifecycle !== 'started')) {
    // Redelivery can emit queued again after started.
    waiter.commandLifecycle = state
  } else if (isTerminalState(state) && waiter.commandLifecycle === 'started') {
    releaseClaudeDispatchWaitersInDoubt(
      session,
      [waiter],
      DISPATCH_DOUBT_PROVIDER_ENDED_UNANSWERED,
      onSettledLate
    )
  } else if (isTerminalState(state)) {
    rejectClaudeDispatchWaiters(
      session,
      [waiter.sentUuid],
      agentSessionFailureFact(UNSTARTED_VERDICT[state]),
      onSettledLate
    )
  } else if (state === 'completed' && waiter.commandLifecycle !== 'started' && !waiter.retired) {
    releaseClaudeDispatchWaitersInDoubt(
      session,
      [waiter],
      DISPATCH_DOUBT_PROVIDER_ENDED_UNANSWERED,
      onSettledLate
    )
  }
}

/** Local commands such as `/goal` can output before their echo; bind them to the started send. */
export function claudeStartedUnechoedSend(session: ClaudeSession): ClaudeStartedSend | null {
  const waiter = session.dispatchWaiters.find(
    (candidate) => candidate.commandLifecycle === 'started' && candidate.clientMessageId !== null
  )
  return waiter?.clientMessageId
    ? {
        clientMessageId: waiter.clientMessageId,
        ...(waiter.requestedAt === null ? {} : { requestedAt: waiter.requestedAt })
      }
    : null
}

/** Claude also announces resume replays, hook titles and Orca's own renames; only a title inside the
 *  user's started rename send is the user's. */
function claudeUserRenamedSession(
  session: ClaudeSession | null,
  message: Record<string, unknown>
): string | null {
  if (
    !session ||
    message.type !== 'system' ||
    message.subtype !== 'session_title_changed' ||
    !isRootClaudeFrame(message) ||
    !session.dispatchWaiters.some(
      (waiter) => waiter.renamesSession && waiter.commandLifecycle === 'started'
    )
  ) {
    return null
  }
  return claudeText(message.title)
}

type ClaudeFrameSendFacts = { startedSend?: ClaudeStartedSend; renamedTo?: string }
// Most frames carry neither fact; this runs on every frame, streaming deltas included.
const NO_SEND_FACTS: ClaudeFrameSendFacts = Object.freeze({})

/** Send facts read when the frame arrives: its delivery can run after the send's echo settles it. */
export function claudeFrameSendFacts(
  session: ClaudeSession | null,
  message: Record<string, unknown>,
  startsTurn: boolean
): ClaudeFrameSendFacts {
  const startedSend = !startsTurn && session ? claudeStartedUnechoedSend(session) : null
  const renamedTo = claudeUserRenamedSession(session, message)
  if (!startedSend && !renamedTo) {
    return NO_SEND_FACTS
  }
  return { ...(startedSend ? { startedSend } : {}), ...(renamedTo ? { renamedTo } : {}) }
}

/** Include settlements until the host hears them, avoiding a gap in dispatch ownership. */
export function claudeHeldSends(session: ClaudeSession): ReadonlySet<string> {
  return new Set([
    ...session.dispatchWaiters.flatMap((waiter) => waiter.clientMessageId ?? []),
    ...(session.unreportedSettlements ?? [])
  ])
}

/** Pending lifecycle-tracked sends must keep the idle sweep from resting the child. */
export function claudeHoldsDispatch(session: ClaudeSession | undefined): boolean {
  return session?.dispatchWaiters.some((waiter) => waiter.commandLifecycle !== undefined) ?? false
}

/** Idle can precede reading or starting a send; release only sends Claude started, or read and passed over. */
export function releaseClaudeDispatchesUnansweredAtIdle(
  session: ClaudeSession,
  onSettledLate?: ClaudeLateDispatchSettlement
): void {
  const unanswered = session.dispatchWaiters.filter(
    (waiter) =>
      waiter.commandLifecycle === 'started' ||
      // CLIs without `command_lifecycle` never name a prompt a steer preempted.
      (waiter.commandLifecycle === undefined &&
        waiter.dispatchSequence < session.latestReadDispatchSequence)
  )
  releaseClaudeDispatchWaitersInDoubt(
    session,
    unanswered,
    DISPATCH_DOUBT_PROVIDER_IDLE,
    onSettledLate
  )
}

const POST_TURN_STALL_REASON = 'provider took the send but never started it'

/** Sends the CLI took but never started; its lifecycle says queued, or no frame has come back yet. */
export function claudeUnstartedSendStates(
  session: ClaudeSession | undefined
): ReadonlyMap<string, 'queued' | 'unknown'> | undefined {
  if (!session) {
    return undefined
  }
  const states = new Map<string, 'queued' | 'unknown'>()
  for (const waiter of session.dispatchWaiters) {
    if (waiter.clientMessageId !== null && waiter.commandLifecycle !== 'started') {
      const state = waiter.commandLifecycle === 'queued' ? 'queued' : 'unknown'
      states.set(waiter.clientMessageId, state)
    }
  }
  return states
}

/** Settle sends proven never started: resume requeues their cards, else their delivery stays unknown. */
export function abandonClaudeUnstartedSends(
  session: ClaudeSession,
  clientMessageIds: readonly string[],
  resume: boolean,
  onSettledLate?: ClaudeLateDispatchSettlement
): string[] {
  const wanted = new Set(clientMessageIds)
  const abandoned = session.dispatchWaiters.filter(
    (waiter) =>
      waiter.clientMessageId !== null &&
      wanted.has(waiter.clientMessageId) &&
      (resume ? waiter.commandLifecycle === 'queued' : waiter.commandLifecycle !== 'started')
  )
  for (const waiter of abandoned) {
    forgetWaiter(session, waiter)
    waiter.resolve(null)
  }
  for (const waiter of abandoned) {
    const clientMessageId = waiter.clientMessageId
    if (clientMessageId === null) {
      continue
    }
    onSettledLate?.(
      resume
        ? {
            clientMessageId,
            state: 'rejected',
            unrun: true,
            ...claudeDispatchRejection(
              agentSessionFailureFact('notDelivered', { neverReachedAgent: true })
            )
          }
        : { clientMessageId, state: 'unknown', reason: POST_TURN_STALL_REASON }
    )
  }
  return abandoned.flatMap((waiter) =>
    waiter.clientMessageId === null ? [] : [waiter.clientMessageId]
  )
}

export type ClaudeLateSettleDeps = {
  onDispatchSettledLate?: (
    input: { sessionId: string } & ClaudeLateDispatchOutcome
  ) => void | Promise<void>
}

/** Late settlements for sends proven never started; a missing session abandons nothing. */
export async function settleClaudeUnstarted(
  session: ClaudeSession | undefined,
  sessionId: string,
  clientMessageIds: readonly string[],
  resume: boolean,
  deps: ClaudeLateSettleDeps
): Promise<readonly string[]> {
  if (!session) {
    return []
  }
  const settlements: Promise<void>[] = []
  const abandoned = abandonClaudeUnstartedSends(session, clientMessageIds, resume, (settlement) => {
    settlements.push(Promise.resolve(deps.onDispatchSettledLate?.({ sessionId, ...settlement })))
  })
  await Promise.all(settlements)
  return abandoned
}
