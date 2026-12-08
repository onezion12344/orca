// `orca bot gate report`: the inbound gate's shadow decisions over a period, aggregated per connector.
import path from 'node:path'
import type { CommandHandler } from '../dispatch/dispatch'
import { getOptionalStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  readConnectorInboundGateRecords,
  summarizeConnectorInboundGate
} from '../../main/connector-cloud/connector-inbound-gate-log'
import type { ConnectorInboundGateSummary } from '../../main/connector-cloud/connector-inbound-gate'

const GATE_LOG_NAME = 'connector-inbound-gate.ndjson'
const DAY_MS = 86_400_000
const RELATIVE = /^(\d+)([mhd])$/

function parseBoundary(value: string | undefined, fallback: number, now: number): number {
  if (value === undefined) {
    return fallback
  }
  const relative = RELATIVE.exec(value.trim())
  if (relative) {
    const amount = Number(relative[1])
    const unit = relative[2] === 'm' ? 60_000 : relative[2] === 'h' ? 3_600_000 : DAY_MS
    return now - amount * unit
  }
  // `Date.parse('3')` is 2001-03-01, which would silently widen the window.
  if (/^\d+$/.test(value.trim())) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--since and --until take 3d, 12h, 30m or an ISO timestamp.'
    )
  }
  const parsed = Date.parse(value)
  if (Number.isFinite(parsed)) {
    return parsed
  }
  throw new RuntimeClientError(
    'invalid_argument',
    '--since and --until take 3d, 12h, 30m or an ISO timestamp.'
  )
}

function formatSummary(summary: ConnectorInboundGateSummary): string {
  const lines = [
    `Inbound gate shadow (${new Date(summary.since).toISOString()} → ${new Date(summary.until).toISOString()}): ${summary.total} decisions, ${summary.byDecision.wouldBlock} would-block.`
  ]
  const sources = Object.entries(summary.bySource).sort(([, a], [, b]) => b.block - a.block)
  for (const [source, counts] of sources) {
    const reasons = Object.entries(counts.reasons)
      .sort(([, a], [, b]) => b - a)
      .map(([reason, count]) => `${reason} ${count}`)
      .join(', ')
    lines.push(
      `  ${source}: pass ${counts.pass}, block ${counts.block}, enforced ${counts.enforcedBlocks} (${reasons})`
    )
  }
  if (sources.length === 0) {
    lines.push('  No decisions in this period.')
  }
  return lines.join('\n')
}

export const BOT_GATE_HANDLERS: Record<string, CommandHandler> = {
  'bot gate report': async ({ client, flags, json }) => {
    const now = Date.now()
    const since = parseBoundary(getOptionalStringFlag(flags, 'since'), now - 3 * DAY_MS, now)
    const until = parseBoundary(getOptionalStringFlag(flags, 'until'), now, now)
    if (since > until) {
      throw new RuntimeClientError('invalid_argument', '--since is later than --until.')
    }
    const logPath =
      getOptionalStringFlag(flags, 'log') ?? path.join(client.userDataPath, GATE_LOG_NAME)
    const result = summarizeConnectorInboundGate(
      await readConnectorInboundGateRecords(logPath),
      since,
      until
    )
    printResult(
      {
        id: 'local',
        ok: true,
        // The log is the only truth here: this process's mode is not the runtime's.
        result: { ...result, logPath },
        _meta: { runtimeId: 'local' }
      },
      json,
      () => formatSummary(result)
    )
  }
}
