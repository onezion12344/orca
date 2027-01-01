import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '#shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionLatestTurn } from '#shared/agent-session/agent-session-wire'
import { latestNativeChatOrcaStopCut } from '#shared/native-chat/transcript/continuation/native-chat-orca-stop-cut'
import {
  failNativeChatInterruptedContinue,
  nativeChatInterruptedContinueState,
  NO_NATIVE_CHAT_INTERRUPTED_CONTINUE_ATTEMPT,
  nativeChatInterruptedContinueAccepted,
  type NativeChatInterruptedContinueAttempt
} from '#shared/native-chat/transcript/continuation/native-chat-interrupted-continue'
import { nativeChatOrcaStopAutoContinue } from '#shared/native-chat/transcript/continuation/native-chat-orca-stop-auto-continue'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import { callAgentSession } from '../../agent-session/mobile-structured-agent-session-rpc'
import { useRouteRelaysCapability } from '../../../../worktree/execution-hosts/workspace-server-context'
import { AGENT_SESSION_PHONE_CONTINUE_INTERRUPTED_RUNTIME_CAPABILITY } from '#shared/agent-session/lifecycle/stopping/agent-session-continue-interrupted-capability'
import type { StructuredAgentSessionHostSupport } from '../../agent-session/mobile-structured-agent-session-host-support'

export type MobileStructuredInterruptedContinue = {
  continueAvailable: boolean
  offeredTurnItemId: string | null
  continueNow: () => void
  failed: boolean
  dismissFailure: () => void
  /** A Continue this client asked for is in flight, or one is about to be: queued sends wait. */
  autoContinuing: boolean
}

// Desktop's Continue on an Orca-stopped turn; the host rechecks the cut before it sends anything.
export function useMobileStructuredInterruptedContinue(
  input: {
    client: RpcClient | null
    sessionId: string | null
    /** Separates sessions so a late answer cannot mark another chat's cut. */
    sessionKey: string
    hostSupport: StructuredAgentSessionHostSupport | null
    /** A host-restart cut is continued by itself only after the chat is reachable again. */
    connected: boolean
    items: readonly AgentJournalRenderItem[]
    submissions: readonly AgentJournalSubmission[]
    latestTurn?: AgentSessionLatestTurn | null
  },
  /** Also true while the host may take no turn: Continue starts one. */
  isWorking: boolean
): MobileStructuredInterruptedContinue {
  const { client, sessionId, sessionKey, items, submissions, latestTurn } = input
  const [held, setHeld] = useState({
    sessionKey,
    attempt: NO_NATIVE_CHAT_INTERRUPTED_CONTINUE_ATTEMPT
  })
  const attempt =
    held.sessionKey === sessionKey ? held.attempt : NO_NATIVE_CHAT_INTERRUPTED_CONTINUE_ATTEMPT
  // An older paired desktop relaying to a newer server refuses the method from a phone.
  const relayed = useRouteRelaysCapability(
    AGENT_SESSION_PHONE_CONTINUE_INTERRUPTED_RUNTIME_CAPABILITY
  )
  const cut = useMemo(
    () => latestNativeChatOrcaStopCut(items, submissions, undefined, latestTurn),
    [items, submissions, latestTurn]
  )
  const { continueAvailable, offeredTurnItemId, failed } = nativeChatInterruptedContinueState({
    capability: !input.hostSupport
      ? 'unknown'
      : input.hostSupport.continueInterrupted && relayed
        ? 'supported'
        : 'unsupported',
    cut,
    isWorking,
    resuming: false,
    attempt
  })
  // Late answers only touch the session they were asked for.
  const updateAttempt = useCallback(
    (
      next: (current: NativeChatInterruptedContinueAttempt) => NativeChatInterruptedContinueAttempt
    ) =>
      setHeld((current) =>
        current.sessionKey === sessionKey ? { sessionKey, attempt: next(current.attempt) } : current
      ),
    [sessionKey]
  )
  const [continued, setContinued] = useState<{
    sessionKey: string
    attempted: string | null
    resuming: boolean
  }>({ sessionKey, attempted: null, resuming: false })
  const attemptedTurnItemId = continued.sessionKey === sessionKey ? continued.attempted : null
  const resuming = continued.sessionKey === sessionKey ? continued.resuming : false
  // A chat that dropped and came back since the cut: only then is the runtime reachable again.
  const outages = useRef(new Set<string>())
  useEffect(() => {
    if (!input.connected) {
      outages.current.add(sessionKey)
    }
  }, [input.connected, sessionKey])
  const sawOutage = outages.current.has(sessionKey)
  const startContinue = useCallback(
    (turnItemId: string) => {
      if (!client || !sessionId) {
        return
      }
      setHeld({ sessionKey, attempt: { asked: turnItemId, failedOn: null } })
      setContinued({ sessionKey, attempted: turnItemId, resuming: true })
      void nativeChatInterruptedContinueAccepted(
        callAgentSession<{ outcome?: string }>(client, 'agentSession.continueInterrupted', {
          sessionId,
          turnItemId
        })
      )
        .then((accepted) => {
          if (!accepted) {
            updateAttempt((current) => failNativeChatInterruptedContinue(current, turnItemId))
          }
        })
        .finally(() => {
          setContinued((current) =>
            current.sessionKey === sessionKey ? { ...current, resuming: false } : current
          )
        })
    },
    [client, sessionId, sessionKey, updateAttempt]
  )
  // The turn a host restart cut, once, after the chat is back; the person's own quit never qualifies.
  const autoContinue = nativeChatOrcaStopAutoContinue({
    cut,
    offeredTurnItemId,
    reconnected: input.connected && sawOutage,
    autoContinuedTurnItemId: attemptedTurnItemId
  })
  const autoStartable = client !== null && sessionId !== null
  useEffect(() => {
    if (autoContinue === null || !autoStartable) {
      return
    }
    outages.current.delete(sessionKey)
    startContinue(autoContinue)
  }, [autoContinue, autoStartable, sessionKey, startContinue])
  const continueNow = useCallback(() => {
    if (offeredTurnItemId === null) {
      return
    }
    startContinue(offeredTurnItemId)
  }, [offeredTurnItemId, startContinue])
  const dismissFailure = useCallback(
    () => updateAttempt((current) => ({ ...current, failedOn: null })),
    [updateAttempt]
  )
  return useMemo(
    () => ({
      continueAvailable,
      offeredTurnItemId,
      continueNow,
      failed,
      dismissFailure,
      autoContinuing: resuming || (autoStartable && autoContinue !== null)
    }),
    [
      continueAvailable,
      offeredTurnItemId,
      continueNow,
      failed,
      dismissFailure,
      resuming,
      autoStartable,
      autoContinue
    ]
  )
}
