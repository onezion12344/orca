// The append-only Trigger ledger. Ingest is idempotent on `(source, source_event_id)`; evaluations
// and executions are attempt rows that are only ever appended. Nothing here deletes.
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import SyncDatabase from '../sqlite/sync-database'
import type { SqliteBindings } from '../sqlite/sqlite-statement'
import { hardenSqliteDatabaseFiles } from '../sqlite/harden-database-files'
import type {
  Trigger,
  TriggerAttempt,
  TriggerAttemptStatus,
  TriggerEnvelope,
  TriggerEval,
  TriggerExecutionRef,
  TriggerSource,
  TriggerStatus
} from '../../shared/triggers/trigger'
import { migrateTriggerLedger } from './trigger-ledger-schema'
import { attemptOf, integer, sqliteFlag, triggerOf } from './trigger-ledger-rows'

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
        sqliteFlag(envelope.human),
        sqliteFlag(envelope.addressesAgent),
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
      const current = this.db.prepare('SELECT attempts FROM triggers WHERE id = ?').get(triggerId)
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
          sqliteFlag(evalResult.enforced),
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
          sqliteFlag(evalResult.enforced),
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
