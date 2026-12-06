// The append-only Trigger ledger. Ingest is idempotent on `(source, source_event_id)`; evaluations
// and executions are attempt rows that are only ever appended. Nothing here deletes.
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import SyncDatabase from '../sqlite/sync-database'
import type { SqliteBindings, SqliteRow } from '../sqlite/sqlite-statement'
import { hardenSqliteDatabaseFiles } from '../sqlite/harden-database-files'
import {
  TRIGGER_ATTEMPT_STATUSES,
  TRIGGER_EXECUTION_KINDS,
  isTriggerActorKind,
  isTriggerSource,
  isTriggerStatus,
  type Trigger,
  type TriggerActor,
  type TriggerAttempt,
  type TriggerAttemptStatus,
  type TriggerEnvelope,
  type TriggerEval,
  type TriggerExecutionRef,
  type TriggerSource,
  type TriggerStatus
} from '../../shared/triggers/trigger'
import {
  isTriggerGateDecision,
  isTriggerGateMode,
  isTriggerGateReason
} from '../../shared/triggers/trigger-eval-gate'
import { migrateTriggerLedger } from './trigger-ledger-schema'

export type TriggerIngestResult = { trigger: Trigger; duplicate: boolean }

export type TriggerAttemptInput = {
  at: number
  status: TriggerAttemptStatus
  reason: string | null
  eval: TriggerEval
  execution: TriggerExecutionRef | null
}

export type TriggerListFilter = {
  source?: TriggerSource
  status?: TriggerStatus
  threadKey?: string
  /** Newest first; defaults to 100, capped at 1000. */
  limit?: number
}

const DEFAULT_LIST_LIMIT = 100
const MAX_LIST_LIMIT = 1000

function text(row: SqliteRow, column: string): string {
  const value = row[column]
  return typeof value === 'string' ? value : String(value ?? '')
}

function nullableText(row: SqliteRow, column: string): string | null {
  const value = row[column]
  return value === null || value === undefined ? null : typeof value === 'string' ? value : String(value)
}

function integer(row: SqliteRow, column: string): number | null {
  const value = row[column]
  return typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : null
}

function flag(value: boolean): number {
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

function triggerOf(row: SqliteRow): Trigger {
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

function attemptOf(row: SqliteRow): TriggerAttempt | null {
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

export class TriggerLedger {
  private constructor(
    private readonly db: SyncDatabase,
    private readonly readOnly: boolean
  ) {}

  static open(path: string): TriggerLedger {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true })
    }
    const db = new SyncDatabase(path)
    db.pragma('journal_mode = WAL')
    db.pragma('busy_timeout = 5000')
    const access = migrateTriggerLedger(db)
    if (path !== ':memory:') {
      hardenSqliteDatabaseFiles(path)
    }
    return new TriggerLedger(db, access === 'read-only')
  }

  dispose(): void {
    this.db.close()
  }

  /** A Trigger already stored under the same source event is returned untouched; its payload never changes. */
  ingest(envelope: TriggerEnvelope): TriggerIngestResult {
    const known = this.bySourceEvent(envelope.source, envelope.sourceEventId)
    if (known) {
      return { trigger: known, duplicate: true }
    }
    this.assertWritable()
    const id = randomUUID()
    const at = envelope.receivedAt
    this.db
      .prepare(
        `INSERT INTO triggers (
          id, source, source_event_id, received_at, actor_kind, actor_id, actor_name,
          thread_key, human, addresses_agent, payload, payload_ref, status, attempts,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', 0, ?, ?)`
      )
      .run(
        id,
        envelope.source,
        envelope.sourceEventId,
        envelope.receivedAt,
        envelope.actor?.kind ?? null,
        envelope.actor?.id ?? null,
        envelope.actor?.name ?? null,
        envelope.threadKey,
        flag(envelope.human),
        flag(envelope.addressesAgent),
        JSON.stringify(envelope.payload ?? null),
        envelope.payloadRef ?? null,
        at,
        at
      )
    const stored = this.get(id)
    if (!stored) {
      throw new Error('trigger_ingest_failed')
    }
    return { trigger: stored, duplicate: false }
  }

  /** Appends one attempt and moves the current-state projection to it, all in one transaction. */
  appendAttempt(triggerId: string, input: TriggerAttemptInput): Trigger {
    this.assertWritable()
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const current = this.db
        .prepare('SELECT attempts FROM triggers WHERE id = ?')
        .get(triggerId)
      if (!current) {
        throw new Error('trigger_not_found')
      }
      const attempt = (integer(current, 'attempts') ?? 0) + 1
      const evalResult = input.eval
      this.db
        .prepare(
          `INSERT INTO trigger_attempts (
            trigger_id, attempt, at, status, reason,
            eval_decision, eval_reason, eval_mode, eval_enforced, eval_at,
            execution_kind, execution_id, execution_automation_id, execution_thread_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          triggerId,
          attempt,
          input.at,
          input.status,
          input.reason,
          evalResult.decision,
          evalResult.reason,
          evalResult.mode,
          flag(evalResult.enforced),
          evalResult.at,
          input.execution?.kind ?? null,
          input.execution?.id ?? null,
          input.execution?.automationId ?? null,
          input.execution?.threadKey ?? null
        )
      this.db
        .prepare(
          `UPDATE triggers SET attempts = ?, status = ?,
            eval_decision = ?, eval_reason = ?, eval_mode = ?, eval_enforced = ?, eval_at = ?,
            execution_kind = ?, execution_id = ?, execution_automation_id = ?,
            execution_thread_key = ?, updated_at = ?
          WHERE id = ?`
        )
        .run(
          attempt,
          input.status,
          evalResult.decision,
          evalResult.reason,
          evalResult.mode,
          flag(evalResult.enforced),
          evalResult.at,
          input.execution?.kind ?? null,
          input.execution?.id ?? null,
          input.execution?.automationId ?? null,
          input.execution?.threadKey ?? null,
          input.at,
          triggerId
        )
      this.db.exec('COMMIT')
    } catch (error) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK')
      }
      throw error
    }
    const stored = this.get(triggerId)
    if (!stored) {
      throw new Error('trigger_not_found')
    }
    return stored
  }

  /** The retry budget is spent: its status says so, but no attempt runs and no history is added. */
  markExhausted(triggerId: string, at: number): Trigger {
    this.assertWritable()
    this.db
      .prepare(`UPDATE triggers SET status = 'exhausted', updated_at = ? WHERE id = ?`)
      .run(at, triggerId)
    const stored = this.get(triggerId)
    if (!stored) {
      throw new Error('trigger_not_found')
    }
    return stored
  }

  get(triggerId: string): Trigger | null {
    const row = this.db.prepare('SELECT * FROM triggers WHERE id = ?').get(triggerId)
    return row ? triggerOf(row) : null
  }

  bySourceEvent(source: string, sourceEventId: string): Trigger | null {
    const row = this.db
      .prepare('SELECT * FROM triggers WHERE source = ? AND source_event_id = ?')
      .get(source, sourceEventId)
    return row ? triggerOf(row) : null
  }

  list(filter: TriggerListFilter = {}): Trigger[] {
    const where: string[] = []
    const bindings: SqliteBindings = []
    if (filter.source !== undefined) {
      where.push('source = ?')
      bindings.push(filter.source)
    }
    if (filter.status !== undefined) {
      where.push('status = ?')
      bindings.push(filter.status)
    }
    if (filter.threadKey !== undefined) {
      where.push('thread_key = ?')
      bindings.push(filter.threadKey)
    }
    const limit = Math.min(Math.max(filter.limit ?? DEFAULT_LIST_LIMIT, 1), MAX_LIST_LIMIT)
    bindings.push(limit)
    const sql = `SELECT * FROM triggers${
      where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''
    } ORDER BY received_at DESC, id LIMIT ?`
    return this.db
      .prepare(sql)
      .all(...bindings)
      .map(triggerOf)
  }

  attemptsOf(triggerId: string): TriggerAttempt[] {
    return this.db
      .prepare('SELECT * FROM trigger_attempts WHERE trigger_id = ? ORDER BY attempt')
      .all(triggerId)
      .flatMap((row) => {
        const attempt = attemptOf(row)
        return attempt ? [attempt] : []
      })
  }

  private assertWritable(): void {
    if (this.readOnly) {
      throw new Error('trigger_ledger_read_only')
    }
  }
}
