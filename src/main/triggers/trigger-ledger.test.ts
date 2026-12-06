import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import SyncDatabase from '../sqlite/sync-database'
import type { TriggerEnvelope, TriggerEval } from '../../shared/triggers/trigger'
import { TriggerLedger } from './trigger-ledger'

const ENVELOPE: TriggerEnvelope = {
  source: 'slack',
  sourceEventId: 'delivery-1',
  receivedAt: 1_000,
  actor: { kind: 'human', id: 'U123', name: 'Dana' },
  threadKey: 'slack:T1:C1:111.222',
  human: true,
  addressesAgent: true,
  payload: { text: 'please look' },
  payloadRef: 'https://slack.test/archives/C1/p111'
}

const EVAL: TriggerEval = {
  at: 2_000,
  mode: 'shadow',
  decision: 'would-pass',
  reason: 'addresses_agent',
  enforced: false
}

const dirs: string[] = []
const ledgers: TriggerLedger[] = []

function open(path = ':memory:'): TriggerLedger {
  const ledger = TriggerLedger.open(path)
  ledgers.push(ledger)
  return ledger
}

function tempPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'trigger-ledger-'))
  dirs.push(dir)
  return join(dir, 'triggers.sqlite')
}

afterEach(() => {
  ledgers.splice(0).forEach((ledger) => ledger.dispose())
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
})

describe('the trigger ledger', () => {
  it('stores a Trigger with its declared facts', () => {
    const trigger = open().ingest(ENVELOPE).trigger
    expect(trigger).toMatchObject({
      source: 'slack',
      sourceEventId: 'delivery-1',
      actor: { kind: 'human', id: 'U123', name: 'Dana' },
      threadKey: 'slack:T1:C1:111.222',
      human: true,
      addressesAgent: true,
      payload: { text: 'please look' },
      status: 'received',
      attempts: 0,
      eval: null,
      execution: null
    })
  })

  it('dedupes on (source, sourceEventId) and never rewrites the payload', () => {
    const ledger = open()
    const first = ledger.ingest(ENVELOPE).trigger
    const again = ledger.ingest({ ...ENVELOPE, payload: { text: 'a resend' } })
    expect(again.duplicate).toBe(true)
    expect(again.trigger.id).toBe(first.id)
    expect(again.trigger.payload).toEqual({ text: 'please look' })
    expect(again.trigger.attempts).toBe(0)
    expect(ledger.list()).toHaveLength(1)
  })

  it('appends attempts and keeps earlier history when the projection moves', () => {
    const ledger = open()
    const { trigger } = ledger.ingest(ENVELOPE)
    const executed = ledger.appendAttempt(trigger.id, {
      at: 2_000,
      status: 'executed',
      reason: null,
      eval: EVAL,
      execution: { kind: 'automation_run', id: 'run-1', threadKey: 'slack:T1:C1:111.222' }
    })
    expect(executed).toMatchObject({
      status: 'executed',
      attempts: 1,
      eval: EVAL,
      execution: { kind: 'automation_run', id: 'run-1' }
    })
    ledger.appendAttempt(trigger.id, {
      at: 3_000,
      status: 'failed',
      reason: 'agent_crashed',
      eval: EVAL,
      execution: null
    })
    const attempts = ledger.attemptsOf(trigger.id)
    expect(attempts.map((attempt) => attempt.status)).toEqual(['executed', 'failed'])
    expect(ledger.get(trigger.id)).toMatchObject({ status: 'failed', attempts: 2 })
  })

  it('filters by source, status and thread key', () => {
    const ledger = open()
    const one = ledger.ingest(ENVELOPE).trigger
    ledger.ingest({
      ...ENVELOPE,
      source: 'github',
      sourceEventId: 'delivery-2',
      threadKey: 'github:owner/repo#7',
      payload: {}
    })
    ledger.appendAttempt(one.id, {
      at: 2_000,
      status: 'blocked',
      reason: 'not_allowlisted_unaddressed',
      eval: {
        ...EVAL,
        decision: 'would-block',
        reason: 'not_allowlisted_unaddressed',
        enforced: true
      },
      execution: null
    })
    expect(ledger.list({ source: 'github' })).toHaveLength(1)
    expect(ledger.list({ status: 'blocked' }).map((entry) => entry.id)).toEqual([one.id])
    expect(ledger.list({ threadKey: 'github:owner/repo#7' })).toHaveLength(1)
    expect(ledger.list({ limit: 1 })).toHaveLength(1)
  })

  it('refuses payload updates and every delete at the database level', () => {
    const path = tempPath()
    const ledger = open(path)
    const { trigger } = ledger.ingest(ENVELOPE)
    ledger.appendAttempt(trigger.id, {
      at: 2_000,
      status: 'executed',
      reason: null,
      eval: EVAL,
      execution: null
    })
    ledger.dispose()
    ledgers.splice(ledgers.indexOf(ledger), 1)

    const raw = new SyncDatabase(path)
    try {
      expect(() => raw.exec('DELETE FROM triggers')).toThrow(/append-only/)
      expect(() =>
        raw.prepare('UPDATE triggers SET payload = ? WHERE id = ?').run('{}', trigger.id)
      ).toThrow(/immutable/)
      expect(() => raw.exec('DELETE FROM trigger_attempts')).toThrow(/append-only/)
      expect(() => raw.exec('UPDATE trigger_attempts SET status = ?')).toThrow(/append-only/)
    } finally {
      raw.close()
    }
  })
})
