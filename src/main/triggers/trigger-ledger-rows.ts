// The trigger ledger's rows as SQLite holds them, and the row readers the store projects from.
import type { SqliteRow } from '../sqlite/sqlite-statement'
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

export function text(row: SqliteRow, column: string): string {
  const value = row[column]
  return typeof value === 'string' ? value : String(value ?? '')
}

export function nullableText(row: SqliteRow, column: string): string | null {
  const value = row[column]
  return value === null || value === undefined
    ? null
    : typeof value === 'string'
      ? value
      : String(value)
}

export function integer(row: SqliteRow, column: string): number | null {
  const value = row[column]
  return typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : null
}

export function sqliteFlag(value: boolean): number {
  return value ? 1 : 0
}

function parsePayload(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

function actorOf(row: SqliteRow): TriggerActor | null {
  const kind = row.actor_kind
  const id = nullableText(row, 'actor_id')
  if (!isTriggerActorKind(kind) || id === null) {
    return null
  }
  return { kind, id, name: nullableText(row, 'actor_name') }
}

function evalOf(row: SqliteRow): TriggerEval | null {
  const decision = row.eval_decision
  const mode = row.eval_mode
  const reason = nullableText(row, 'eval_reason')
  const at = integer(row, 'eval_at')
  if (
    !isTriggerGateDecision(decision) ||
    !isTriggerGateMode(mode) ||
    !isTriggerGateReason(reason) ||
    at === null
  ) {
    return null
  }
  return { at, mode, decision, reason, enforced: integer(row, 'eval_enforced') === 1 }
}

function executionOf(row: SqliteRow): TriggerExecutionRef | null {
  const kind = TRIGGER_EXECUTION_KINDS.find((entry) => entry === row.execution_kind)
  const id = nullableText(row, 'execution_id')
  if (!kind || id === null) {
    return null
  }
  const automationId = nullableText(row, 'execution_automation_id')
  return {
    kind,
    id,
    ...(automationId === null ? {} : { automationId }),
    threadKey: nullableText(row, 'execution_thread_key')
  }
}

export function triggerOf(row: SqliteRow): Trigger {
  const source = row.source
  if (!isTriggerSource(source)) {
    throw new Error('trigger_source_unknown')
  }
  const status = isTriggerStatus(row.status) ? row.status : 'received'
  return {
    id: text(row, 'id'),
    source,
    sourceEventId: text(row, 'source_event_id'),
    receivedAt: integer(row, 'received_at') ?? 0,
    actor: actorOf(row),
    threadKey: nullableText(row, 'thread_key'),
    human: integer(row, 'human') === 1,
    addressesAgent: integer(row, 'addresses_agent') === 1,
    payload: parsePayload(text(row, 'payload')),
    payloadRef: nullableText(row, 'payload_ref'),
    status,
    attempts: integer(row, 'attempts') ?? 0,
    eval: evalOf(row),
    execution: executionOf(row),
    createdAt: integer(row, 'created_at') ?? 0,
    updatedAt: integer(row, 'updated_at') ?? 0
  }
}

export function attemptOf(row: SqliteRow): TriggerAttempt | null {
  const status = TRIGGER_ATTEMPT_STATUSES.find((entry) => entry === row.status)
  const evalResult = evalOf(row)
  if (!status || !evalResult) {
    return null
  }
  return {
    attempt: integer(row, 'attempt') ?? 0,
    at: integer(row, 'at') ?? 0,
    status,
    reason: nullableText(row, 'reason'),
    eval: evalResult,
    execution: executionOf(row)
  }
}
