import { describe, expect, it } from 'vitest'
import {
  evaluateTriggerGate,
  triggerGateAllows,
  triggerGateMode
} from './trigger-eval-gate'

const base = { allowlisted: false, addressesAgent: false, now: 1_000 }

describe('the trigger gate', () => {
  it('defaults to shadow, and only off or enforce are explicit', () => {
    expect(triggerGateMode({})).toBe('shadow')
    expect(triggerGateMode({ ORCA_TRIGGER_GATE: 'nonsense' })).toBe('shadow')
    expect(triggerGateMode({ ORCA_TRIGGER_GATE: ' OFF ' })).toBe('off')
    expect(triggerGateMode({ ORCA_TRIGGER_GATE: 'enforce' })).toBe('enforce')
  })

  it('passes an allowlisted sender and an event that addresses the agent', () => {
    const allowlisted = evaluateTriggerGate({ ...base, mode: 'enforce', allowlisted: true })
    expect(allowlisted).toMatchObject({ decision: 'would-pass', reason: 'allowlisted' })
    const addressed = evaluateTriggerGate({ ...base, mode: 'enforce', addressesAgent: true })
    expect(addressed).toMatchObject({ decision: 'would-pass', reason: 'addresses_agent' })
    expect(triggerGateAllows(allowlisted)).toBe(true)
    expect(triggerGateAllows(addressed)).toBe(true)
  })

  it('records a would-block in shadow but still lets it through', () => {
    const shadow = evaluateTriggerGate({ ...base, mode: 'shadow' })
    expect(shadow).toEqual({
      at: 1_000,
      mode: 'shadow',
      decision: 'would-block',
      reason: 'not_allowlisted_unaddressed',
      enforced: false
    })
    expect(triggerGateAllows(shadow)).toBe(true)
  })

  it('refuses the same event in enforce mode', () => {
    const enforced = evaluateTriggerGate({ ...base, mode: 'enforce' })
    expect(enforced).toMatchObject({ decision: 'would-block', enforced: true })
    expect(triggerGateAllows(enforced)).toBe(false)
  })

  it('is off by request, and deterministic for replay', () => {
    expect(evaluateTriggerGate({ ...base, mode: 'off' })).toMatchObject({
      decision: 'would-pass',
      reason: 'gate_off',
      enforced: false
    })
    expect(evaluateTriggerGate({ ...base, mode: 'shadow', now: 5 })).toEqual(
      evaluateTriggerGate({ ...base, mode: 'shadow', now: 5 })
    )
  })
})
