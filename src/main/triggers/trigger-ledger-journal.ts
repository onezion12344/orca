// One JSON Lines journal for the Trigger ledger: an `ingest` line carries the immutable payload, and
// each later line appends an attempt. A malformed trailing line (a crash mid-write) is skipped.
import {
  TRIGGER_ATTEMPT_STATUSES,
  TRIGGER_EXECUTION_KINDS,
  isTriggerActorKind,
  isTriggerSource,
  isTriggerStatus,
  type Trigger,
  type TriggerActor,
  type TriggerAttempt,
  type TriggerEval,
  type TriggerExecutionRef
} from '../../shared/triggers/trigger'
import {
  isTriggerGateDecision,
  isTriggerGateMode,
  isTriggerGateReason
} from '../../shared/triggers/trigger-eval-gate'

export type TriggerJournalEntry =
  | { kind: 'ingest'; at: number; trigger: Trigger }
  | { kind: 'attempt'; at: number; triggerId: string; attempt: TriggerAttempt }
  | { kind: 'exhausted'; at: number; triggerId: string }

function recordOf(value: unknown): Record<string, unknown> | null {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the object and non-null test holds, and every field read below is re-validated.
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

function stringOf(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function nullableStringOf(value: unknown): string | null {
  return value === null || value === undefined ? null : typeof value === 'string' ? value : null
}

function numberOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function actorOf(value: unknown): TriggerActor | null {
  const actor = recordOf(value)
  const kind = actor?.kind
  const id = stringOf(actor?.id)
  if (!actor || !isTriggerActorKind(kind) || id === null) {
    return null
  }
  return { kind, id, name: nullableStringOf(actor.name) }
}

function evalOf(value: unknown): TriggerEval | null {
  const result = recordOf(value)
  const at = numberOf(result?.at)
  const reason = result?.reason
  if (
    !result ||
    at === null ||
    !isTriggerGateMode(result.mode) ||
    !isTriggerGateDecision(result.decision) ||
    !isTriggerGateReason(reason)
  ) {
    return null
  }
  return {
    at,
    mode: result.mode,
    decision: result.decision,
    reason,
    enforced: result.enforced === true
  }
}

function executionOf(value: unknown): TriggerExecutionRef | null {
  const execution = recordOf(value)
  const id = stringOf(execution?.id)
  if (!execution || id === null) {
    return null
  }
  const kind = TRIGGER_EXECUTION_KINDS.find((entry) => entry === execution.kind)
  if (!kind) {
    return null
  }
  const automationId = nullableStringOf(execution.automationId)
  return {
    kind,
    id,
    ...(automationId === null ? {} : { automationId }),
    threadKey: nullableStringOf(execution.threadKey)
  }
}

export function triggerFromJson(value: unknown): Trigger | null {
  const trigger = recordOf(value)
  const id = stringOf(trigger?.id)
  const sourceEventId = stringOf(trigger?.sourceEventId)
  const receivedAt = numberOf(trigger?.receivedAt)
  const createdAt = numberOf(trigger?.createdAt)
  const updatedAt = numberOf(trigger?.updatedAt)
  const attempts = numberOf(trigger?.attempts)
  if (
    !trigger ||
    id === null ||
    !isTriggerSource(trigger.source) ||
    sourceEventId === null ||
    receivedAt === null ||
    createdAt === null ||
    updatedAt === null ||
    attempts === null ||
    !isTriggerStatus(trigger.status) ||
    (trigger.actor !== null && actorOf(trigger.actor) === null) ||
    (trigger.eval !== null && evalOf(trigger.eval) === null) ||
    (trigger.execution !== null && executionOf(trigger.execution) === null)
  ) {
    return null
  }
  return {
    id,
    source: trigger.source,
    sourceEventId,
    receivedAt,
    actor: trigger.actor === null ? null : actorOf(trigger.actor),
    threadKey: nullableStringOf(trigger.threadKey),
    human: trigger.human === true,
    addressesAgent: trigger.addressesAgent === true,
    payload: trigger.payload,
    payloadRef: nullableStringOf(trigger.payloadRef),
    status: trigger.status,
    attempts,
    eval: trigger.eval === null ? null : evalOf(trigger.eval),
    execution: trigger.execution === null ? null : executionOf(trigger.execution),
    createdAt,
    updatedAt
  }
}

export function attemptFromJson(value: unknown): TriggerAttempt | null {
  const attempt = recordOf(value)
  const number = numberOf(attempt?.attempt)
  const at = numberOf(attempt?.at)
  const status = TRIGGER_ATTEMPT_STATUSES.find((entry) => entry === attempt?.status)
  const evalResult = evalOf(attempt?.eval)
  if (!attempt || number === null || at === null || !status || !evalResult) {
    return null
  }
  return {
    attempt: number,
    at,
    status,
    reason: nullableStringOf(attempt.reason),
    eval: evalResult,
    execution: attempt.execution === null ? null : executionOf(attempt.execution)
  }
}

export function parseTriggerJournalLine(line: string): TriggerJournalEntry | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return null
  }
  const entry = recordOf(parsed)
  const at = numberOf(entry?.at)
  if (!entry || at === null) {
    return null
  }
  switch (entry.kind) {
    case 'ingest': {
      const trigger = triggerFromJson(entry.trigger)
      return trigger ? { kind: 'ingest', at, trigger } : null
    }
    case 'attempt': {
      const triggerId = stringOf(entry.triggerId)
      const attempt = attemptFromJson(entry.attempt)
      return triggerId && attempt ? { kind: 'attempt', at, triggerId, attempt } : null
    }
    case 'exhausted': {
      const triggerId = stringOf(entry.triggerId)
      return triggerId ? { kind: 'exhausted', at, triggerId } : null
    }
    default:
      return null
  }
}

export function serializeTriggerJournalEntry(entry: TriggerJournalEntry): string {
  return `${JSON.stringify(entry)}\n`
}
