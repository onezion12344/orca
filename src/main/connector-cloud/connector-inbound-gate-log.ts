// The gate's shadow log: one JSON line per decision, bounded by size, and the aggregate a CLI reads
// for a period. Sender ids and surfaces are kept; message bodies never are.
import { readFileSync } from 'node:fs'
import { createBoundedLogFileWriter } from '../observability/bounded-log-file-writer'
import type {
  ConnectorInboundGateRecord,
  ConnectorInboundGateSummary
} from './connector-inbound-gate'

export type { ConnectorInboundGateSummary } from './connector-inbound-gate'

const MAX_BYTES = 16 * 1024 * 1024
const MAX_FILES = 3
const BATCH_WINDOW_MS = 250
const MAX_READ_FILES = MAX_FILES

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
export function readConnectorInboundGateRecords(filePath: string): ConnectorInboundGateRecord[] {
  const records: ConnectorInboundGateRecord[] = []
  // Rotated files are older: the highest suffix first, the active file last.
  for (let index = MAX_READ_FILES; index >= 1; index--) {
    const path = index === 1 ? filePath : `${filePath}.${index - 1}`
    let text: string
    try {
      text = readFileSync(path, 'utf8')
    } catch {
      continue
    }
    for (const line of text.split('\n')) {
      if (!line.trim()) {
        continue
      }
      try {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this file wrote the line in the record's shape.
        records.push(JSON.parse(line) as ConnectorInboundGateRecord)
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
