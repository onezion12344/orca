// A cost model over recorded follow-ups, not a re-run of routing: each sample's routing is checked
// once (its thread key must reach its item), then the recorded turn measurements are aggregated for
// the baseline (bot triage turn + worker turn) and the direct path (worker turn alone). The turns are
// matched recorded samples from different messages, measured by connector-transcript-turn-usage.ts.
import type { ConnectorDelivery } from '../../shared/connectors/connector-cloud-contract'
import type { ThreadKeySource } from '../bots/items/bot-items-thread-key'
import { planThreadDirectPass, type ThreadDirectPassItem } from './connector-thread-direct-pass'

/** One recorded turn: billed input (cache included) and output deduplicated by message id, the gross
 *  per-line sum the transcript writes, and wall-clock from prompt to last token. */
export type RecordedTurnMeasurement = {
  inputTokens: number
  outputTokens: number
  /** The part of `inputTokens` served from the prompt cache. */
  cacheReadTokens: number
  /** The transcript's per-line sum, which repeats each message's usage once per content block. */
  grossTokens: number
  latencyMs: number
}

export type RecordedThreadFollowUp = {
  id: string
  /** The recorded transcripts the two measurements came from (no message text). */
  recordedFrom: { baseline: string; direct: string }
  source: ThreadKeySource
  externalId: string
  item: (ThreadDirectPassItem & { dispatchId: string }) | null
  /** The bot's triage turn the follow-up entered today. */
  baseline: RecordedTurnMeasurement
  /** The item worker's recorded follow-up turn. */
  direct: RecordedTurnMeasurement
}

export type ThreadPathAggregate = {
  samples: number
  inputTokens: number
  outputTokens: number
  tokens: number
  cacheReadTokens: number
  /** Cache reads as a share of `tokens`; how much of the total is cheap cached input. */
  cacheReadShare: number
  grossTokens: number
  totalLatencyMs: number
  medianLatencyMs: number
}

export type ThreadDirectPassReplay = {
  baseline: ThreadPathAggregate
  direct: ThreadPathAggregate
  /** What direct-pass removes: the triage turn in front of the worker. */
  saved: ThreadPathAggregate
  samples: {
    id: string
    baselineRoute: string
    directRoute: string
    baseline: ThreadPathAggregate
    direct: ThreadPathAggregate
  }[]
}

function aggregate(measurements: readonly RecordedTurnMeasurement[]): ThreadPathAggregate {
  const latencies = measurements.map((turn) => turn.latencyMs).toSorted((a, b) => a - b)
  const middle = Math.floor(latencies.length / 2)
  const median =
    latencies.length === 0
      ? 0
      : latencies.length % 2 === 1
        ? latencies[middle]!
        : Math.round((latencies[middle - 1]! + latencies[middle]!) / 2)
  const inputTokens = measurements.reduce((sum, turn) => sum + turn.inputTokens, 0)
  const outputTokens = measurements.reduce((sum, turn) => sum + turn.outputTokens, 0)
  const cacheReadTokens = measurements.reduce((sum, turn) => sum + turn.cacheReadTokens, 0)
  const grossTokens = measurements.reduce((sum, turn) => sum + turn.grossTokens, 0)
  const tokens = inputTokens + outputTokens
  return {
    samples: measurements.length,
    inputTokens,
    outputTokens,
    tokens,
    cacheReadTokens,
    cacheReadShare: tokens === 0 ? 0 : Number((cacheReadTokens / tokens).toFixed(4)),
    grossTokens,
    totalLatencyMs: latencies.reduce((sum, latency) => sum + latency, 0),
    medianLatencyMs: median
  }
}

function deliveryOf(sample: RecordedThreadFollowUp): Extract<ConnectorDelivery, { kind: 'send' }> {
  return {
    kind: 'send',
    deliveryId: `replay-${sample.id}`,
    expiresAt: Date.now() + 60_000,
    conversation: { source: sample.source, externalId: sample.externalId },
    text: 'recorded follow-up'
  }
}

/** Each follow-up's triage cost is the bot turn plus the worker turn that followed it. */
export function replayThreadDirectPass(
  samples: readonly RecordedThreadFollowUp[]
): ThreadDirectPassReplay {
  const baselineTurns: RecordedTurnMeasurement[] = []
  const directTurns: RecordedTurnMeasurement[] = []
  const savedTurns: RecordedTurnMeasurement[] = []
  const rows: ThreadDirectPassReplay['samples'] = []
  for (const sample of samples) {
    const delivery = deliveryOf(sample)
    const triage = planThreadDirectPass(delivery, () => null)
    const direct = planThreadDirectPass(delivery, (key) => {
      const item = sample.item
      return item && key === `${sample.source}:${sample.externalId}` ? item : null
    })
    if (direct.kind !== 'direct') {
      throw new Error(`Replay sample ${sample.id} does not route directly: ${direct.reason}`)
    }
    // The baseline path the bot takes today: its triage turn, then the same worker turn.
    const baselineCost = {
      inputTokens: sample.baseline.inputTokens + sample.direct.inputTokens,
      outputTokens: sample.baseline.outputTokens + sample.direct.outputTokens,
      cacheReadTokens: sample.baseline.cacheReadTokens + sample.direct.cacheReadTokens,
      grossTokens: sample.baseline.grossTokens + sample.direct.grossTokens,
      latencyMs: sample.baseline.latencyMs + sample.direct.latencyMs
    }
    baselineTurns.push(baselineCost)
    directTurns.push(sample.direct)
    savedTurns.push(sample.baseline)
    rows.push({
      id: sample.id,
      baselineRoute: `${triage.kind}:${triage.kind === 'triage' ? triage.reason : ''}`,
      directRoute: `direct:${direct.itemNumber}`,
      baseline: aggregate([baselineCost]),
      direct: aggregate([sample.direct])
    })
  }
  return {
    baseline: aggregate(baselineTurns),
    direct: aggregate(directTurns),
    saved: aggregate(savedTurns),
    samples: rows
  }
}
