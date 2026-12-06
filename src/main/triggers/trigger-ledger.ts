// The append-only Trigger ledger: one JSON Lines journal beside the profile. Ingest is idempotent on
// `(source, source_event_id)`; an attempt line is only ever appended, and nothing here deletes.
import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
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
import {
  parseTriggerJournalLine,
  serializeTriggerJournalEntry,
  type TriggerJournalEntry
} from './trigger-ledger-journal'
import { cloneActor, clonePayload, deepFreeze } from './trigger-ledger-immutability'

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

function eventKey(source: string, sourceEventId: string): string {
  return `${source}\u0000${sourceEventId}`
}

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

export class TriggerLedger {
  private readonly triggers = new Map<string, Trigger>()
  private readonly byEvent = new Map<string, string>()
  private readonly attempts = new Map<string, TriggerAttempt[]>()
  private writeChain: Promise<void> = Promise.resolve()
  private directoryReady: Promise<void> | null = null
  private needsLeadingNewline = false
  private readonly ready: Promise<void>

  private constructor(private readonly path: string) {
    this.ready = this.load()
  }

  /** Reads are available once `ready` settles; every write and read here awaits it. */
  static open(path: string): TriggerLedger {
    return new TriggerLedger(path)
  }

  private async load(): Promise<void> {
    if (this.path === ':memory:') {
      return
    }
    let contents: string
    try {
      contents = await readFile(this.path, 'utf8')
    } catch (error) {
      if (!isMissingFile(error)) {
        console.warn('[triggers] the ledger was unreadable; starting empty', error)
      }
      return
    }
    // A crash can leave a line with no newline; the next append must start its own line.
    this.needsLeadingNewline = contents.length > 0 && !contents.endsWith('\n')
    for (const line of contents.split('\n')) {
      if (!line.trim()) {
        continue
      }
      const entry = parseTriggerJournalLine(line)
      if (!entry) {
        console.warn('[triggers] skipping an unreadable ledger line')
        continue
      }
      this.applyEntry(entry)
    }
  }

  /** Waits for the journal to be read and every queued append to land. */
  async flush(): Promise<void> {
    await this.ready
    await this.writeChain
  }

  private applyEntry(entry: TriggerJournalEntry): void {
    if (entry.kind === 'ingest') {
      if (this.triggers.has(entry.trigger.id)) {
        return
      }
      this.triggers.set(entry.trigger.id, deepFreeze(entry.trigger))
      this.byEvent.set(
        eventKey(entry.trigger.source, entry.trigger.sourceEventId),
        entry.trigger.id
      )
      return
    }
    const trigger = this.triggers.get(entry.triggerId)
    if (!trigger) {
      return
    }
    if (entry.kind === 'exhausted') {
      this.triggers.set(
        entry.triggerId,
        deepFreeze({ ...trigger, status: 'exhausted', updatedAt: entry.at })
      )
      return
    }
    const attempt = entry.attempt
    const history = this.attempts.get(entry.triggerId) ?? []
    if (history.some((known) => known.attempt === attempt.attempt)) {
      return
    }
    history.push(deepFreeze(attempt))
    this.attempts.set(entry.triggerId, history)
    this.triggers.set(
      entry.triggerId,
      deepFreeze({
        ...trigger,
        status: attempt.status,
        attempts: attempt.attempt,
        eval: attempt.eval,
        execution: attempt.execution,
        updatedAt: attempt.at
      })
    )
  }

  /** A Trigger already stored under the same source event is returned untouched; its payload never changes. */
  async ingest(envelope: TriggerEnvelope): Promise<TriggerIngestResult> {
    await this.ready
    return await this.serial(async () => {
      const known = this.findBySourceEvent(envelope.source, envelope.sourceEventId)
      if (known) {
        return { trigger: known, duplicate: true }
      }
      const at = envelope.receivedAt
      const trigger: Trigger = {
        id: randomUUID(),
        source: envelope.source,
        sourceEventId: envelope.sourceEventId,
        receivedAt: envelope.receivedAt,
        actor: cloneActor(envelope.actor),
        threadKey: envelope.threadKey,
        human: envelope.human,
        addressesAgent: envelope.addressesAgent,
        payload: clonePayload(envelope.payload),
        payloadRef: envelope.payloadRef ?? null,
        status: 'received',
        attempts: 0,
        eval: null,
        execution: null,
        createdAt: at,
        updatedAt: at
      }
      await this.appendEntry({ kind: 'ingest', at, trigger })
      this.applyEntry({ kind: 'ingest', at, trigger })
      return { trigger: this.triggers.get(trigger.id) ?? trigger, duplicate: false }
    })
  }

  /** Appends one attempt and moves the current-state projection to it. */
  async appendAttempt(triggerId: string, input: TriggerAttemptInput): Promise<Trigger> {
    await this.ready
    return await this.serial(async () => {
      const trigger = this.triggers.get(triggerId)
      if (!trigger) {
        throw new Error('trigger_not_found')
      }
      const attempt: TriggerAttempt = {
        attempt: trigger.attempts + 1,
        at: input.at,
        status: input.status,
        reason: input.reason,
        eval: input.eval,
        execution: input.execution
      }
      await this.appendEntry({ kind: 'attempt', at: input.at, triggerId, attempt })
      this.applyEntry({ kind: 'attempt', at: input.at, triggerId, attempt })
      return this.triggers.get(triggerId) ?? trigger
    })
  }

  /** The retry budget is spent: its status says so, but no attempt runs and no history is added. */
  async markExhausted(triggerId: string, at: number): Promise<Trigger> {
    await this.ready
    return await this.serial(async () => {
      const trigger = this.triggers.get(triggerId)
      if (!trigger) {
        throw new Error('trigger_not_found')
      }
      await this.appendEntry({ kind: 'exhausted', at, triggerId })
      this.applyEntry({ kind: 'exhausted', at, triggerId })
      return this.triggers.get(triggerId) ?? trigger
    })
  }

  async get(triggerId: string): Promise<Trigger | null> {
    await this.ready
    return this.triggers.get(triggerId) ?? null
  }

  async bySourceEvent(source: string, sourceEventId: string): Promise<Trigger | null> {
    await this.ready
    return this.findBySourceEvent(source, sourceEventId)
  }

  async list(filter: TriggerListFilter = {}): Promise<Trigger[]> {
    await this.ready
    const limit = Math.min(Math.max(filter.limit ?? DEFAULT_LIST_LIMIT, 1), MAX_LIST_LIMIT)
    return [...this.triggers.values()]
      .filter(
        (trigger) =>
          (filter.source === undefined || trigger.source === filter.source) &&
          (filter.status === undefined || trigger.status === filter.status) &&
          (filter.threadKey === undefined || trigger.threadKey === filter.threadKey)
      )
      .sort((a, b) => b.receivedAt - a.receivedAt || a.id.localeCompare(b.id))
      .slice(0, limit)
  }

  async attemptsOf(triggerId: string): Promise<TriggerAttempt[]> {
    await this.ready
    return [...(this.attempts.get(triggerId) ?? [])]
  }

  private findBySourceEvent(source: string, sourceEventId: string): Trigger | null {
    const id = this.byEvent.get(eventKey(source, sourceEventId))
    return id ? (this.triggers.get(id) ?? null) : null
  }

  /** One append at a time, so two identical deliveries cannot both write an ingest line. */
  private serial<T>(write: () => Promise<T>): Promise<T> {
    const run = this.writeChain.then(write, write)
    this.writeChain = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private async appendEntry(entry: TriggerJournalEntry): Promise<void> {
    if (this.path === ':memory:') {
      return
    }
    this.directoryReady ??= mkdir(dirname(this.path), { recursive: true }).then(() => undefined)
    await this.directoryReady
    const line = `${this.needsLeadingNewline ? '\n' : ''}${serializeTriggerJournalEntry(entry)}`
    await appendFile(this.path, line, 'utf8')
    this.needsLeadingNewline = false
  }
}
