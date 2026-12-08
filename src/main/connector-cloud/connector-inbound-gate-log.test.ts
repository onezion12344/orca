import { appendFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ConnectorInboundGateRecord } from './connector-inbound-gate'
import {
  createConnectorInboundGateLog,
  readConnectorInboundGateRecords,
  summarizeConnectorInboundGate
} from './connector-inbound-gate-log'

const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))

const record = (over: Partial<ConnectorInboundGateRecord> = {}): ConnectorInboundGateRecord => ({
  at: 1_000,
  deliveryId: 'd1',
  source: 'slack',
  surface: 'public_channel',
  senderId: 'U1',
  senderRole: 'member',
  mentioned: false,
  decision: 'would-block',
  reason: 'not_whitelisted_unmentioned',
  enforced: false,
  ...over
})

describe('the inbound gate shadow log', () => {
  it('records decisions and aggregates them per connector and reason', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gate-log-'))
    dirs.push(dir)
    const logPath = join(dir, 'gate.ndjson')
    const log = createConnectorInboundGateLog(logPath)
    log.record(record({ at: 1_000 }))
    log.record(record({ at: 2_000, decision: 'would-pass', reason: 'owner', senderRole: 'owner' }))
    log.record(
      record({
        at: 3_000,
        source: 'github',
        reason: 'mentioned',
        mentioned: true,
        decision: 'would-pass'
      })
    )
    log.record(record({ at: 9_000, source: 'github', enforced: true }))
    log.close()

    const all = await readConnectorInboundGateRecords(logPath)
    expect(all).toHaveLength(4)
    expect(all[0]).toMatchObject({ source: 'slack', senderId: 'U1', decision: 'would-block' })

    const summary = summarizeConnectorInboundGate(all, 1_000, 3_000)
    expect(summary.total).toBe(3)
    expect(summary.byDecision).toEqual({ wouldPass: 2, wouldBlock: 1 })
    expect(summary.bySource.slack).toEqual({
      pass: 1,
      block: 1,
      enforcedBlocks: 0,
      reasons: { not_whitelisted_unmentioned: 1, owner: 1 }
    })
    expect(summary.bySource.github).toEqual({
      pass: 1,
      block: 0,
      enforcedBlocks: 0,
      reasons: { mentioned: 1 }
    })

    expect(summarizeConnectorInboundGate(all, 8_000, 10_000).bySource.github.enforcedBlocks).toBe(1)
  })

  it('skips a malformed line and an absent file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gate-log-'))
    dirs.push(dir)
    const logPath = join(dir, 'gate.ndjson')
    const log = createConnectorInboundGateLog(logPath)
    log.record(record())
    log.close()
    // The writer's dropped-line marker is not a decision, and neither is a partial line.
    appendFileSync(logPath, `${JSON.stringify({ at: 4_000, dropped: 2 })}\n{"at":5`)
    expect(await readConnectorInboundGateRecords(join(dir, 'missing.ndjson'))).toEqual([])
    expect(await readConnectorInboundGateRecords(logPath)).toHaveLength(1)
  })
})
