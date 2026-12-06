// Ingest → eval/policy gate → execute, with retry and replay bounded by an attempt budget. Every
// cycle appends an attempt; the payload is only ever read back, never rewritten.
import type {
  Trigger,
  TriggerAttemptStatus,
  TriggerEnvelope,
  TriggerEval,
  TriggerExecutionRef
} from '../../shared/triggers/trigger'
import {
  evaluateTriggerGate,
  triggerGateAllows,
  type TriggerGateMode
} from '../../shared/triggers/trigger-eval-gate'
import type { TriggerLedger } from './trigger-ledger'

export const DEFAULT_TRIGGER_MAX_ATTEMPTS = 3

export type TriggerExecutionOutcome =
  | { kind: 'executed'; execution: TriggerExecutionRef; reason?: string }
  | { kind: 'skipped'; reason: string }
  | { kind: 'failed'; reason: string }

export type TriggerExecutor = (trigger: Trigger) => Promise<TriggerExecutionOutcome>

export type TriggerRunResult = {
  trigger: Trigger
  executed: boolean
  /** Ingest only: the `(source, sourceEventId)` pair was already stored, so nothing ran. */
  duplicate: boolean
  /** The gate refused it; only an enforced block does. */
  blocked: boolean
  /** Its retry budget was already spent. */
  exhausted: boolean
  /** A retry or replay that this Trigger's state does not allow. */
  refused: string | null
}

export type TriggerPipelineDeps = {
  ledger: TriggerLedger
  mode: () => TriggerGateMode
  /** Per-source identity: the sender is someone the source's rules already allow. */
  isAllowlisted: (trigger: Trigger) => boolean
  maxAttempts?: number
  now?: () => number
}

function result(trigger: Trigger, patch: Partial<TriggerRunResult> = {}): TriggerRunResult {
  return {
    trigger,
    executed: false,
    duplicate: false,
    blocked: false,
    exhausted: false,
    refused: null,
    ...patch
  }
}

/** A Trigger no attempt finished: a redelivery may try it again (downstream event keys dedupe). */
function isResumable(trigger: Trigger): boolean {
  return (
    trigger.status === 'received' || trigger.status === 'failed' || trigger.status === 'skipped'
  )
}

export class TriggerPipeline {
  private readonly now: () => number
  readonly maxAttempts: number

  constructor(private readonly deps: TriggerPipelineDeps) {
    this.now = deps.now ?? Date.now
    this.maxAttempts = Math.max(1, deps.maxAttempts ?? DEFAULT_TRIGGER_MAX_ATTEMPTS)
  }

  /** Stores the event if it is new, then evaluates and (when the gate allows) executes it once. */
  async intake(envelope: TriggerEnvelope, execute: TriggerExecutor): Promise<TriggerRunResult> {
    const { trigger, duplicate } = await this.deps.ledger.ingest(envelope)
    if (duplicate && !isResumable(trigger)) {
      return result(trigger, {
        executed: trigger.status === 'executed',
        duplicate: true,
        blocked: trigger.status === 'blocked',
        exhausted: trigger.status === 'exhausted'
      })
    }
    const outcome = await this.attempt(trigger, execute)
    return duplicate ? { ...outcome, duplicate: true } : outcome
  }

  /** Re-runs a failed or skipped Trigger with the decision it already passed. */
  async retry(triggerId: string, execute: TriggerExecutor): Promise<TriggerRunResult> {
    const trigger = await this.require(triggerId)
    if (trigger.status === 'blocked' || trigger.status === 'executed') {
      return result(trigger, { refused: 'not_retryable' })
    }
    const last = (await this.deps.ledger.attemptsOf(triggerId)).at(-1)
    return await this.attempt(trigger, execute, last?.eval ?? undefined)
  }

  /** Re-evaluates the stored payload under the current policy, then executes when allowed. */
  async replay(triggerId: string, execute: TriggerExecutor): Promise<TriggerRunResult> {
    return await this.attempt(await this.require(triggerId), execute)
  }

  private async attempt(
    trigger: Trigger,
    execute: TriggerExecutor,
    fixedEval?: TriggerEval
  ): Promise<TriggerRunResult> {
    const now = this.now()
    if (trigger.attempts >= this.maxAttempts) {
      const exhausted =
        trigger.status === 'exhausted'
          ? trigger
          : await this.deps.ledger.markExhausted(trigger.id, now)
      return result(exhausted, { exhausted: true, refused: 'retry_exhausted' })
    }
    const evalResult =
      fixedEval ??
      evaluateTriggerGate({
        mode: this.deps.mode(),
        allowlisted: this.deps.isAllowlisted(trigger),
        addressesAgent: trigger.addressesAgent,
        now
      })
    if (!triggerGateAllows(evalResult)) {
      const blocked = await this.deps.ledger.appendAttempt(trigger.id, {
        at: now,
        status: 'blocked',
        reason: evalResult.reason,
        eval: evalResult,
        execution: null
      })
      return result(blocked, { blocked: true })
    }
    let outcome: TriggerExecutionOutcome
    try {
      outcome = await execute(trigger)
    } catch (error) {
      // An executor that throws must still move the Trigger out of 'received', or no redelivery
      // could ever recover it.
      console.warn('[triggers] trigger execution failed', error)
      const failed = await this.deps.ledger.appendAttempt(trigger.id, {
        at: this.now(),
        status: 'failed',
        reason: error instanceof Error && error.message ? error.message : 'executor_threw',
        eval: evalResult,
        execution: null
      })
      return result(failed)
    }
    const status: TriggerAttemptStatus =
      outcome.kind === 'executed' ? 'executed' : outcome.kind === 'skipped' ? 'skipped' : 'failed'
    const updated = await this.deps.ledger.appendAttempt(trigger.id, {
      at: this.now(),
      status,
      reason: outcome.kind === 'executed' ? (outcome.reason ?? null) : outcome.reason,
      eval: evalResult,
      execution: outcome.kind === 'executed' ? outcome.execution : null
    })
    return result(updated, { executed: status === 'executed' })
  }

  private async require(triggerId: string): Promise<Trigger> {
    const trigger = await this.deps.ledger.get(triggerId)
    if (!trigger) {
      throw new Error('trigger_not_found')
    }
    return trigger
  }
}
