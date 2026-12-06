// One immutable inbound event: a Source declares who sent it, whether that was a person, whether it
// addresses the agent, and the thread it belongs to. Retries append attempts; they never rewrite the
// payload or an earlier decision.
import type { TriggerGateDecision, TriggerGateMode, TriggerGateReason } from './trigger-eval-gate'

export const TRIGGER_SOURCES = ['slack', 'discord', 'linear', 'github', 'webhook'] as const
export type TriggerSource = (typeof TRIGGER_SOURCES)[number]

export function isTriggerSource(value: unknown): value is TriggerSource {
  return TRIGGER_SOURCES.some((entry) => entry === value)
}

export const TRIGGER_ACTOR_KINDS = ['human', 'bot', 'service'] as const
export type TriggerActorKind = (typeof TRIGGER_ACTOR_KINDS)[number]

export type TriggerActor = {
  kind: TriggerActorKind
  /** The source's own id for who sent it. */
  id: string
  name: string | null
}

export const TRIGGER_STATUSES = [
  'received',
  'blocked',
  'skipped',
  'failed',
  'executed',
  'exhausted'
] as const
export type TriggerStatus = (typeof TRIGGER_STATUSES)[number]

export const TRIGGER_ATTEMPT_STATUSES = ['blocked', 'skipped', 'failed', 'executed'] as const
export type TriggerAttemptStatus = (typeof TRIGGER_ATTEMPT_STATUSES)[number]

export const TRIGGER_EXECUTION_KINDS = [
  'automation_run',
  'webhook_call',
  'dispatch',
  'item'
] as const
export type TriggerExecutionKind = (typeof TRIGGER_EXECUTION_KINDS)[number]

export type TriggerExecutionRef = {
  kind: TriggerExecutionKind
  /** The run, call, dispatch or item this Trigger executed through. */
  id: string
  automationId?: string
  threadKey?: string | null
}

export type TriggerEval = {
  at: number
  mode: TriggerGateMode
  decision: TriggerGateDecision
  reason: TriggerGateReason
  enforced: boolean
}

/** One append-only evaluation/execution cycle. */
export type TriggerAttempt = {
  attempt: number
  at: number
  status: TriggerAttemptStatus
  reason: string | null
  eval: TriggerEval
  execution: TriggerExecutionRef | null
}

/** What a source adapter hands the ledger. The payload is the source's normalized event. */
export type TriggerEnvelope = {
  source: TriggerSource
  /** The source's own id for this inbound delivery; `(source, sourceEventId)` is unique. */
  sourceEventId: string
  receivedAt: number
  actor: TriggerActor | null
  threadKey: string | null
  human: boolean
  addressesAgent: boolean
  /** Immutable after ingest, and the only thing replay reads to re-decide. */
  payload: unknown
  /** A location for the raw event when it is too large to copy. */
  payloadRef?: string | null
}

/** A Trigger as the ledger reads it; `attempts` is the count, its history is append-only. */
export type Trigger = {
  id: string
  source: TriggerSource
  sourceEventId: string
  receivedAt: number
  actor: TriggerActor | null
  threadKey: string | null
  human: boolean
  addressesAgent: boolean
  payload: unknown
  payloadRef: string | null
  status: TriggerStatus
  attempts: number
  eval: TriggerEval | null
  execution: TriggerExecutionRef | null
  createdAt: number
  updatedAt: number
}

export function isTriggerStatus(value: unknown): value is TriggerStatus {
  return TRIGGER_STATUSES.some((entry) => entry === value)
}

export function isTriggerActorKind(value: unknown): value is TriggerActorKind {
  return TRIGGER_ACTOR_KINDS.some((entry) => entry === value)
}
