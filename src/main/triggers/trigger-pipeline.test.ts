import { afterEach, describe, expect, it } from 'vitest'
import type { TriggerEnvelope } from '../../shared/triggers/trigger'
import type { TriggerGateMode } from '../../shared/triggers/trigger-eval-gate'
import {
  DEFAULT_TRIGGER_MAX_ATTEMPTS,
  TriggerPipeline,
  type TriggerExecutionOutcome
} from './trigger-pipeline'
import { TriggerLedger } from './trigger-ledger'

const ENVELOPE: TriggerEnvelope = {
  source: 'slack',
  sourceEventId: 'delivery-1',
  receivedAt: 1_000,
  actor: { kind: 'human', id: 'U123', name: 'Dana' },
  threadKey: 'slack:T1:C1:111.222',
  human: true,
  addressesAgent: true,
  payload: { text: 'hi' }
}

const ledgers: TriggerLedger[] = []

function harness(options: { mode?: TriggerGateMode; allowlisted?: boolean } = {}) {
  const ledger = TriggerLedger.open(':memory:')
  ledgers.push(ledger)
  let mode: TriggerGateMode = options.mode ?? 'shadow'
  let allowlisted = options.allowlisted ?? false
  let now = 2_000
  const calls: string[] = []
  const executed: TriggerExecutionOutcome = {
    kind: 'executed',
    execution: { kind: 'automation_run', id: 'run-1', threadKey: 'slack:T1:C1:111.222' }
  }
  let outcome: TriggerExecutionOutcome = executed
  let throwError: Error | null = null
  const pipeline = new TriggerPipeline({
    ledger,
    mode: () => mode,
    isAllowlisted: () => allowlisted,
    maxAttempts: DEFAULT_TRIGGER_MAX_ATTEMPTS,
    now: () => (now += 1)
  })
  return {
    ledger,
    pipeline,
    calls,
    setMode: (next: TriggerGateMode) => (mode = next),
    setAllowlisted: (next: boolean) => (allowlisted = next),
    setOutcome: (next: TriggerExecutionOutcome) => (outcome = next),
    setThrow: (next: Error | null) => (throwError = next),
    execute: async (trigger: { id: string }) => {
      calls.push(trigger.id)
      if (throwError) {
        throw throwError
      }
      return outcome
    }
  }
}

afterEach(() => ledgers.splice(0))

describe('the trigger pipeline', () => {
  it('executes an accepted Trigger and records its execution reference', async () => {
    const h = harness()
    const result = await h.pipeline.intake(ENVELOPE, h.execute)
    expect(result).toMatchObject({ executed: true, duplicate: false, blocked: false })
    expect(result.trigger).toMatchObject({
      status: 'executed',
      attempts: 1,
      eval: { mode: 'shadow', decision: 'would-pass', reason: 'addresses_agent' },
      execution: { kind: 'automation_run', id: 'run-1', threadKey: 'slack:T1:C1:111.222' }
    })
    expect(h.calls).toHaveLength(1)
  })

  it('passes an allowlisted sender even without an addressing event', async () => {
    const h = harness({ mode: 'enforce', allowlisted: true })
    const result = await h.pipeline.intake({ ...ENVELOPE, addressesAgent: false }, h.execute)
    expect(result.executed).toBe(true)
    expect(result.trigger.eval).toMatchObject({ decision: 'would-pass', reason: 'allowlisted' })
  })

  it('refuses a block only in enforce mode', async () => {
    const h = harness({ mode: 'enforce' })
    const blocked = await h.pipeline.intake({ ...ENVELOPE, addressesAgent: false }, h.execute)
    expect(blocked).toMatchObject({ executed: false, blocked: true })
    expect(blocked.trigger).toMatchObject({
      status: 'blocked',
      attempts: 1,
      eval: { decision: 'would-block', enforced: true }
    })
    expect(h.calls).toHaveLength(0)
  })

  it('logs a shadow would-block but still executes it', async () => {
    const h = harness({ mode: 'shadow' })
    const result = await h.pipeline.intake({ ...ENVELOPE, addressesAgent: false }, h.execute)
    expect(result).toMatchObject({ executed: true, blocked: false })
    expect(result.trigger.eval).toMatchObject({
      decision: 'would-block',
      reason: 'not_allowlisted_unaddressed',
      enforced: false
    })
    expect(h.calls).toHaveLength(1)
  })

  it('never executes a redelivered source event twice', async () => {
    const h = harness()
    await h.pipeline.intake(ENVELOPE, h.execute)
    const again = await h.pipeline.intake({ ...ENVELOPE, payload: { text: 'changed' } }, h.execute)
    expect(again).toMatchObject({ duplicate: true, executed: true })
    expect(again.trigger.payload).toEqual({ text: 'hi' })
    expect(h.calls).toHaveLength(1)
  })

  it('retries a failure until the budget is spent, then stops', async () => {
    const h = harness()
    h.setOutcome({ kind: 'failed', reason: 'agent_crashed' })
    const first = await h.pipeline.intake(ENVELOPE, h.execute)
    expect(first.trigger.status).toBe('failed')
    for (let attempt = 2; attempt <= DEFAULT_TRIGGER_MAX_ATTEMPTS; attempt++) {
      const retried = await h.pipeline.retry(first.trigger.id, h.execute)
      expect(retried.trigger.attempts).toBe(attempt)
    }
    const exhausted = await h.pipeline.retry(first.trigger.id, h.execute)
    expect(exhausted).toMatchObject({
      executed: false,
      exhausted: true,
      refused: 'retry_exhausted'
    })
    expect(exhausted.trigger.status).toBe('exhausted')
    expect(h.calls).toHaveLength(DEFAULT_TRIGGER_MAX_ATTEMPTS)
  })

  it('does not retry an executed Trigger', async () => {
    const h = harness()
    const { trigger } = await h.pipeline.intake(ENVELOPE, h.execute)
    const refused = await h.pipeline.retry(trigger.id, h.execute)
    expect(refused).toMatchObject({ refused: 'not_retryable', executed: false })
    expect(h.calls).toHaveLength(1)
  })

  it('replays the stored payload under the current policy', async () => {
    const h = harness({ mode: 'shadow' })
    const first = await h.pipeline.intake({ ...ENVELOPE, addressesAgent: false }, h.execute)
    expect(first.executed).toBe(true)

    h.setMode('enforce')
    const blocked = await h.pipeline.replay(first.trigger.id, h.execute)
    expect(blocked).toMatchObject({ executed: false, blocked: true })
    expect(blocked.trigger.attempts).toBe(2)
    expect(h.calls).toHaveLength(1)

    h.setMode('shadow')
    h.setAllowlisted(true)
    const allowed = await h.pipeline.replay(first.trigger.id, h.execute)
    expect(allowed.executed).toBe(true)
    expect(allowed.trigger.eval).toMatchObject({ reason: 'allowlisted' })
    expect(h.calls).toHaveLength(2)
  })

  it('records an executor throw as failed, and a redelivery recovers it', async () => {
    const h = harness()
    h.setThrow(new Error('boom'))
    const failed = await h.pipeline.intake(ENVELOPE, h.execute)
    expect(failed).toMatchObject({ executed: false, duplicate: false })
    expect(failed.trigger).toMatchObject({ status: 'failed', attempts: 1 })
    expect((await h.ledger.attemptsOf(failed.trigger.id))[0]).toMatchObject({
      status: 'failed',
      reason: 'boom'
    })

    h.setThrow(null)
    const recovered = await h.pipeline.intake(ENVELOPE, h.execute)
    expect(recovered).toMatchObject({ duplicate: true, executed: true })
    expect(recovered.trigger).toMatchObject({ status: 'executed', attempts: 2 })
    expect(h.calls).toHaveLength(2)
  })

  it('attempts a Trigger a crash left received between ingest and attempt', async () => {
    const h = harness()
    const { trigger } = await h.ledger.ingest(ENVELOPE)
    expect(trigger).toMatchObject({ status: 'received', attempts: 0 })

    const recovered = await h.pipeline.intake(ENVELOPE, h.execute)
    expect(recovered).toMatchObject({ duplicate: true, executed: true })
    expect(recovered.trigger).toMatchObject({ status: 'executed', attempts: 1 })
    expect(h.calls).toHaveLength(1)
  })

  it('tries a failed or skipped redelivery again while budget remains', async () => {
    const h = harness()
    h.setOutcome({ kind: 'failed', reason: 'transient' })
    const failed = await h.pipeline.intake(ENVELOPE, h.execute)
    expect(failed.trigger.status).toBe('failed')
    h.setOutcome({ kind: 'executed', execution: { kind: 'automation_run', id: 'run-2' } })
    const recovered = await h.pipeline.intake(ENVELOPE, h.execute)
    expect(recovered).toMatchObject({ duplicate: true, executed: true })
    expect(recovered.trigger).toMatchObject({ status: 'executed', attempts: 2 })

    const skipped = harness()
    skipped.setOutcome({ kind: 'skipped', reason: 'automation_not_listening' })
    const skippedOnce = await skipped.pipeline.intake(ENVELOPE, skipped.execute)
    expect(skippedOnce.trigger.status).toBe('skipped')
    skipped.setOutcome({ kind: 'executed', execution: { kind: 'automation_run', id: 'run-3' } })
    const skippedAgain = await skipped.pipeline.intake(ENVELOPE, skipped.execute)
    expect(skippedAgain).toMatchObject({ duplicate: true, executed: true })
    expect(skippedAgain.trigger.attempts).toBe(2)
  })

  it('keeps executed, blocked and exhausted Triggers final on redelivery', async () => {
    const executed = harness()
    await executed.pipeline.intake(ENVELOPE, executed.execute)
    const executedAgain = await executed.pipeline.intake(ENVELOPE, executed.execute)
    expect(executedAgain).toMatchObject({ duplicate: true, executed: true })
    expect(executed.calls).toHaveLength(1)

    const blocked = harness({ mode: 'enforce' })
    const unaddressed = { ...ENVELOPE, addressesAgent: false }
    await blocked.pipeline.intake(unaddressed, blocked.execute)
    const blockedAgain = await blocked.pipeline.intake(unaddressed, blocked.execute)
    expect(blockedAgain).toMatchObject({ duplicate: true, blocked: true, executed: false })
    expect(blocked.calls).toHaveLength(0)

    const exhausted = harness()
    exhausted.setOutcome({ kind: 'failed', reason: 'nope' })
    let last = await exhausted.pipeline.intake(ENVELOPE, exhausted.execute)
    for (let attempt = 2; attempt <= DEFAULT_TRIGGER_MAX_ATTEMPTS; attempt++) {
      last = await exhausted.pipeline.retry(last.trigger.id, exhausted.execute)
    }
    expect(last.trigger).toMatchObject({ status: 'failed', attempts: DEFAULT_TRIGGER_MAX_ATTEMPTS })
    const atBudget = await exhausted.pipeline.intake(ENVELOPE, exhausted.execute)
    expect(atBudget).toMatchObject({ duplicate: true, exhausted: true, executed: false })
    expect(atBudget.trigger.status).toBe('exhausted')
    const final = await exhausted.pipeline.intake(ENVELOPE, exhausted.execute)
    expect(final).toMatchObject({ duplicate: true, exhausted: true, executed: false })
    expect(exhausted.calls).toHaveLength(DEFAULT_TRIGGER_MAX_ATTEMPTS)
  })
})
