// The eval/policy gate an inbound Trigger passes before it may execute. Shadow mode (the default)
// records what enforcement would do and lets everything through; enforce mode refuses a block.
export const TRIGGER_GATE_MODES = ['off', 'shadow', 'enforce'] as const
export type TriggerGateMode = (typeof TRIGGER_GATE_MODES)[number]

export type TriggerGateDecision = 'would-pass' | 'would-block'

export const TRIGGER_GATE_REASONS = [
  'gate_off',
  'allowlisted',
  'addresses_agent',
  'not_allowlisted_unaddressed'
] as const
export type TriggerGateReason = (typeof TRIGGER_GATE_REASONS)[number]

export type TriggerGateResult = {
  at: number
  mode: TriggerGateMode
  decision: TriggerGateDecision
  reason: TriggerGateReason
  /** Only an enforced block refuses; a shadow would-block still executes. */
  enforced: boolean
}

export function isTriggerGateMode(value: unknown): value is TriggerGateMode {
  return TRIGGER_GATE_MODES.some((entry) => entry === value)
}

export function isTriggerGateDecision(value: unknown): value is TriggerGateDecision {
  return value === 'would-pass' || value === 'would-block'
}

export function isTriggerGateReason(value: unknown): value is TriggerGateReason {
  return TRIGGER_GATE_REASONS.some((entry) => entry === value)
}

/** Unknown or unset reads as shadow: an operator must opt in to enforcement. */
export function triggerGateMode(env: NodeJS.ProcessEnv = process.env): TriggerGateMode {
  const value = env.ORCA_TRIGGER_GATE?.trim().toLowerCase()
  return value === 'off' || value === 'enforce' ? value : 'shadow'
}

/** A sender the source allowlists passes; so does an event the source says addresses the agent. */
export function evaluateTriggerGate(input: {
  mode: TriggerGateMode
  allowlisted: boolean
  addressesAgent: boolean
  now?: number
}): TriggerGateResult {
  const at = input.now ?? Date.now()
  if (input.mode === 'off') {
    return { at, mode: 'off', decision: 'would-pass', reason: 'gate_off', enforced: false }
  }
  const reason: TriggerGateReason = input.allowlisted
    ? 'allowlisted'
    : input.addressesAgent
      ? 'addresses_agent'
      : 'not_allowlisted_unaddressed'
  return {
    at,
    mode: input.mode,
    decision: reason === 'not_allowlisted_unaddressed' ? 'would-block' : 'would-pass',
    reason,
    enforced: input.mode === 'enforce'
  }
}

/** Whether this decision lets the Trigger execute now. */
export function triggerGateAllows(result: TriggerGateResult): boolean {
  return result.decision === 'would-pass' || !result.enforced
}
