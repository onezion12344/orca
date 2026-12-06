import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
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

function tempPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'trigger-ledger-'))
  dirs.push(dir)
  return join(dir, 'triggers.jsonl')
}

function journalLines(path: string): string[] {
  return readFileSync(path, 'utf8').trim().split('\n')
}

afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))

describe('the trigger ledger', () => {
  it('stores a Trigger with its declared facts', async () => {
    const trigger = (await TriggerLedger.open(':memory:').ingest(ENVELOPE)).trigger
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

  it('dedupes on (source, sourceEventId) without appending or rewriting the payload', async () => {
    const path = tempPath()
    const ledger = TriggerLedger.open(path)
    const first = (await ledger.ingest(ENVELOPE)).trigger
    const again = await ledger.ingest({ ...ENVELOPE, payload: { text: 'a resend' } })
    expect(again.duplicate).toBe(true)
    expect(again.trigger.id).toBe(first.id)
    expect(again.trigger.payload).toEqual({ text: 'please look' })
    expect(again.trigger.attempts).toBe(0)
    expect(await ledger.list()).toHaveLength(1)
    await ledger.flush()
    expect(journalLines(path)).toHaveLength(1)
  })

  it('appends attempts and keeps earlier history when the projection moves', async () => {
    const ledger = TriggerLedger.open(':memory:')
    const { trigger } = await ledger.ingest(ENVELOPE)
    const executed = await ledger.appendAttempt(trigger.id, {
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
    await ledger.appendAttempt(trigger.id, {
      at: 3_000,
      status: 'failed',
      reason: 'agent_crashed',
      eval: EVAL,
      execution: null
    })
    expect((await ledger.attemptsOf(trigger.id)).map((attempt) => attempt.status)).toEqual([
      'executed',
      'failed'
    ])
    expect(await ledger.get(trigger.id)).toMatchObject({ status: 'failed', attempts: 2 })
  })

  it('filters by source, status and thread key', async () => {
    const ledger = TriggerLedger.open(':memory:')
    const one = (await ledger.ingest(ENVELOPE)).trigger
    await ledger.ingest({
      ...ENVELOPE,
      source: 'github',
      sourceEventId: 'delivery-2',
      threadKey: 'github:owner/repo#7',
      payload: {}
    })
    await ledger.appendAttempt(one.id, {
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
    expect(await ledger.list({ source: 'github' })).toHaveLength(1)
    expect((await ledger.list({ status: 'blocked' })).map((entry) => entry.id)).toEqual([one.id])
    expect(await ledger.list({ threadKey: 'github:owner/repo#7' })).toHaveLength(1)
    expect(await ledger.list({ limit: 1 })).toHaveLength(1)
  })

  it('rehydrates its journal on reopen, including attempt history', async () => {
    const path = tempPath()
    const first = TriggerLedger.open(path)
    const { trigger } = await first.ingest(ENVELOPE)
    await first.appendAttempt(trigger.id, {
      at: 2_000,
      status: 'executed',
      reason: null,
      eval: EVAL,
      execution: { kind: 'automation_run', id: 'run-1' }
    })
    await first.markExhausted(trigger.id, 3_000)
    await first.flush()

    const reopened = TriggerLedger.open(path)
    expect(await reopened.get(trigger.id)).toMatchObject({
      status: 'exhausted',
      attempts: 1,
      payload: { text: 'please look' },
      execution: { kind: 'automation_run', id: 'run-1' }
    })
    expect(await reopened.attemptsOf(trigger.id)).toHaveLength(1)
    await reopened.flush()
    expect(journalLines(path)).toHaveLength(3)
  })

  it('keeps the in-memory payload isolated from the caller and frozen', async () => {
    const payload = { text: 'please look' }
    const { trigger } = await TriggerLedger.open(':memory:').ingest({ ...ENVELOPE, payload })

    payload.text = 'mutated after ingest'
    expect(trigger.payload).toEqual({ text: 'please look' })
    expect(Object.isFrozen(trigger)).toBe(true)
    expect(Object.isFrozen(trigger.payload)).toBe(true)
  })

  it('starts the first append on its own line after a torn trailing line', async () => {
    const path = tempPath()
    const torn = '{"kind":"ingest","at":1,"trig'
    writeFileSync(path, torn)

    const first = TriggerLedger.open(path)
    const { trigger } = await first.ingest(ENVELOPE)
    await first.flush()

    const reopened = TriggerLedger.open(path)
    expect(await reopened.get(trigger.id)).toMatchObject({
      status: 'received',
      payload: { text: 'please look' }
    })
    expect(await reopened.bySourceEvent('slack', 'delivery-1')).not.toBeNull()
    await reopened.flush()
    const lines = journalLines(path)
    expect(lines[0]).toBe(torn)
    expect(lines[1]).toContain(trigger.id)
  })
})
