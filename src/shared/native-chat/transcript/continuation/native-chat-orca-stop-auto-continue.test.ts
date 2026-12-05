import { describe, expect, it } from 'vitest'
import type { AgentSessionOrcaStopCause } from '../../../agent-session/lifecycle/stopping/agent-session-orca-stop'
import {
  isNativeChatAutoContinueOrcaStopCause,
  nativeChatOrcaStopAutoContinue
} from './native-chat-orca-stop-auto-continue'

const TURN = 'turn-1'

function decision(
  cause: AgentSessionOrcaStopCause | null,
  overrides: Partial<Parameters<typeof nativeChatOrcaStopAutoContinue>[0]> = {}
): string | null {
  return nativeChatOrcaStopAutoContinue({
    cut: cause === null ? null : { turnItemId: TURN, cause },
    offeredTurnItemId: TURN,
    reconnected: true,
    autoContinuedTurnItemId: null,
    ...overrides
  })
}

describe('nativeChatOrcaStopAutoContinue', () => {
  it('continues a turn cut off by a host restart, update, or crash', () => {
    expect(decision('crash')).toBe(TURN)
    expect(decision('reboot')).toBe(TURN)
    expect(decision('update')).toBe(TURN)
  })

  it('never continues a quit, which is the person closing Orca', () => {
    expect(decision('quit')).toBeNull()
    expect(isNativeChatAutoContinueOrcaStopCause('quit')).toBe(false)
  })

  it('does nothing when a user stop or a newer message left no cut to continue', () => {
    expect(decision(null)).toBeNull()
    expect(decision(null, { offeredTurnItemId: null })).toBeNull()
  })

  it('waits for the chat to reconnect before continuing', () => {
    expect(decision('crash', { reconnected: false })).toBeNull()
  })

  it('continues each cut at most once', () => {
    expect(decision('crash', { autoContinuedTurnItemId: TURN })).toBeNull()
  })

  it('leaves a cut alone when Continue no longer offers it', () => {
    expect(decision('crash', { offeredTurnItemId: null })).toBeNull()
    expect(decision('crash', { offeredTurnItemId: 'turn-2' })).toBeNull()
  })
})
