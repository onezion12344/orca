import { describe, expect, it } from 'vitest'
import { agentSessionOrcaStopCauseForRuntimeEnd } from './agent-session-host-stop'

describe('agentSessionOrcaStopCauseForRuntimeEnd', () => {
  it('reports a host-stopped runtime as a reboot, not a person quit', () => {
    expect(agentSessionOrcaStopCauseForRuntimeEnd('quit', true)).toBe('reboot')
  })

  it('keeps a person quit and an update as they are', () => {
    expect(agentSessionOrcaStopCauseForRuntimeEnd('quit', false)).toBe('quit')
    expect(agentSessionOrcaStopCauseForRuntimeEnd('update', true)).toBe('update')
    expect(agentSessionOrcaStopCauseForRuntimeEnd('update', false)).toBe('update')
  })
})
