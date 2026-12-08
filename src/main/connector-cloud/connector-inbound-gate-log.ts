// The gate's shadow log: one JSON line per decision, bounded by size, and the aggregate a CLI reads
// for a period. Sender ids and surfaces are kept; message bodies never are.
import { readFile } from 'node:fs/promises'
import * as z from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { createBoundedLogFileWriter } from '../observability/bounded-log-file-writer'
import {
  CONNECTOR_INBOUND_GATE_REASONS,
  type ConnectorInboundGateRecord,
  type ConnectorInboundGateSummary
} from './connector-inbound-gate'

const MAX_BYTES = 16 * 1024 * 1024
const MAX_FILES = 3
const BATCH_WINDOW_MS = 250
const MAX_READ_FILES = MAX_FILES

/** A decision line, not the writer's `{dropped}` marker or a partial write. */
const GateRecord = lazyZodSchema(() =>
  z.object({
    at: z.number(),
    deliveryId: z.string(),
    source: z.string(),
    surface: z.string(),
    senderId: z.string().nullable(),
    senderRole: z.enum(['owner', 'member']).nullable(),
    mentioned: z.boolean(),
    decision: z.enum(['would-pass', 'would-block']),
    reason: z.enum(CONNECTOR_INBOUND_GATE_REASONS),
    enforced: z.boolean()
  })
) satisfies z.ZodType<ConnectorInboundGateRecord>

export type ConnectorInboundGateLog = {
  record: (entry: ConnectorInboundGateRecord) => void
  close: () => void
}

export function createConnectorInboundGateLog(filePath: string): ConnectorInboundGateLog {
  const writer = createBoundedLogFileWriter({
    filePath,
    maxBytes: MAX_BYTES,
    maxFiles: MAX_FILES,
    batchWindowMs: BATCH_WINDOW_MS,
    formatDroppedLine: (dropped) => `${JSON.stringify({ at: Date.now(), dropped })}\n`
  })
  return {
    record: (entry) => writer.write(`${JSON.stringify(entry)}\n`),
    close: () => writer.close()
  }
}

/** Every line in the log's files, oldest first; a malformed line is skipped. */
export async function readConnectorInboundGateRecords(
  filePath: string
): Promise<ConnectorInboundGateRecord[]> {
  const records: ConnectorInboundGateRecord[] = []
  // Rotated files are older: the highest suffix first, the active file last.
  for (let index = MAX_READ_FILES; index >= 1; index--) {
    const path = index === 1 ? filePath : `${filePath}.${index - 1}`
    let text: string
    try {
      text = await readFile(path, 'utf8')
    } catch {
      continue
    }
    for (const line of text.split('\n')) {
      if (!line.trim()) {
        continue
      }
      try {
        const parsed = GateRecord.safeParse(JSON.parse(line))
        if (parsed.success) {
          records.push(parsed.data)
        }
      } catch {
        // A partial last line after a crash is not a decision.
      }
    }
  }
  return records
}

export function summarizeConnectorInboundGate(
  records: readonly ConnectorInboundGateRecord[],
  sinceMs: number,
  untilMs: number
): ConnectorInboundGateSummary {
  const bySource: ConnectorInboundGateSummary['bySource'] = {}
  let wouldPass = 0
  let wouldBlock = 0
  for (const record of records) {
    if (record.at < sinceMs || record.at > untilMs) {
      continue
    }
    if (record.decision === 'would-block') {
      wouldBlock++
    } else {
      wouldPass++
    }
    const source = (bySource[record.source] ??= {
      pass: 0,
      block: 0,
      enforcedBlocks: 0,
      reasons: {}
    })
    if (record.decision === 'would-block') {
      source.block++
      if (record.enforced) {
        source.enforcedBlocks++
      }
    } else {
      source.pass++
    }
    source.reasons[record.reason] = (source.reasons[record.reason] ?? 0) + 1
  }
  return {
    since: sinceMs,
    until: untilMs,
    total: wouldPass + wouldBlock,
    byDecision: { wouldPass, wouldBlock },
    bySource
  }
}
