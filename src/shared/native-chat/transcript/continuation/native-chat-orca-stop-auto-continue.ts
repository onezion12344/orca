// Continue once, on reconnect, a turn a runtime restart cut; a quit is the person closing Orca.

import type { AgentSessionOrcaStopCause } from '../../../agent-session/lifecycle/stopping/agent-session-orca-stop'
import type { NativeChatOrcaStopCut } from './native-chat-orca-stop-cut'

/** The runtime went away by itself: crash, update restart, or machine reboot. */
export const NATIVE_CHAT_AUTO_CONTINUE_ORCA_STOP_CAUSES = ['crash', 'reboot', 'update'] as const

export type NativeChatAutoContinueOrcaStopCause =
  (typeof NATIVE_CHAT_AUTO_CONTINUE_ORCA_STOP_CAUSES)[number]

export function isNativeChatAutoContinueOrcaStopCause(
  cause: AgentSessionOrcaStopCause | null | undefined
): cause is NativeChatAutoContinueOrcaStopCause {
  return NATIVE_CHAT_AUTO_CONTINUE_ORCA_STOP_CAUSES.some((candidate) => candidate === cause)
}

/** The cut to continue by itself, at most once and only while Continue still offers it. */
export function nativeChatOrcaStopAutoContinue(input: {
  cut: NativeChatOrcaStopCut | null
  /** The cut Continue currently offers, from `nativeChatInterruptedContinueState`. */
  offeredTurnItemId: string | null
  /** The chat is reachable again after an outage, not merely still open. */
  reconnected: boolean
  /** The cut this client already continued by itself or by the person's tap. */
  autoContinuedTurnItemId: string | null
}): string | null {
  const turnItemId = input.offeredTurnItemId
  if (
    !input.reconnected ||
    input.cut === null ||
    turnItemId === null ||
    input.cut.turnItemId !== turnItemId ||
    input.cut.turnItemId === input.autoContinuedTurnItemId ||
    !isNativeChatAutoContinueOrcaStopCause(input.cut.cause)
  ) {
    return null
  }
  return turnItemId
}
