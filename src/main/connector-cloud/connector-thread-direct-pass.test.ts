import { describe, expect, it } from 'vitest'
import type { ConnectorDelivery } from '../../shared/connectors/connector-cloud-contract'
import { planThreadDirectPass } from './connector-thread-direct-pass'
import { replayThreadDirectPass } from './connector-thread-direct-pass-replay'
import { RECORDED_THREAD_FOLLOW_UPS } from './connector-thread-direct-pass-replay.fixture'

const followUp = (
  source: 'slack' | 'discord' | 'linear' | 'github' = 'github',
  externalId = 'example/orca#10'
): Extract<ConnectorDelivery, { kind: 'send' }> => ({
  kind: 'send',
  deliveryId: 'd1',
  expiresAt: Date.now() + 60_000,
  conversation: { source, externalId },
  text: 'follow-up'
})

describe('thread-key direct pass', () => {
  const item = { uid: 'u1', number: 109, dispatchId: 'ctx_1' }

  it('routes a follow-up on a followed thread to the item worker', () => {
    expect(planThreadDirectPass(followUp(), () => item)).toEqual({
      kind: 'direct',
      threadKey: 'github:example/orca#10',
      itemUid: 'u1',
      itemNumber: 109,
      dispatchId: 'ctx_1'
    })
  })

  it('falls back to triage when the thread, item or worker is missing', () => {
    expect(planThreadDirectPass(followUp(), () => null)).toMatchObject({
      kind: 'triage',
      reason: 'no_item'
    })
    expect(planThreadDirectPass(followUp(), () => ({ ...item, dispatchId: null }))).toMatchObject({
      kind: 'triage',
      reason: 'no_worker'
    })
    expect(planThreadDirectPass(followUp('slack', 'C1:1.2'), () => item)).toMatchObject({
      kind: 'direct',
      threadKey: 'slack:C1:1.2'
    })
  })

  it('skips the triage turn in the recorded 5-vs-5 replay', () => {
    const replay = replayThreadDirectPass(RECORDED_THREAD_FOLLOW_UPS)
    expect(replay.samples).toHaveLength(5)
    expect(replay.samples.every((sample) => sample.directRoute === 'direct:109')).toBe(true)
    expect(new Set(replay.samples.map((sample) => sample.baselineRoute))).toEqual(
      new Set(['triage:no_item'])
    )
    expect(replay.baseline).toMatchObject({
      samples: 5,
      inputTokens: 123_742_375,
      outputTokens: 445_278,
      tokens: 124_187_653,
      totalLatencyMs: 6_398_354,
      medianLatencyMs: 1_020_235
    })
    expect(replay.direct).toMatchObject({
      samples: 5,
      inputTokens: 116_811_582,
      outputTokens: 405_216,
      tokens: 117_216_798,
      totalLatencyMs: 6_099_047,
      medianLatencyMs: 982_831
    })
    expect(replay.saved).toMatchObject({
      inputTokens: 6_930_793,
      outputTokens: 40_062,
      tokens: 6_970_855,
      totalLatencyMs: 299_307,
      medianLatencyMs: 37_404
    })
  })
})
