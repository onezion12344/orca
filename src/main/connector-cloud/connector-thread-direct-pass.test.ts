import { describe, expect, it } from 'vitest'
import type { ConnectorDelivery } from '../../shared/connectors/connector-cloud-contract'
import { planThreadDirectPass } from './connector-thread-direct-pass'
import { replayThreadDirectPass } from './connector-thread-direct-pass-replay'
import { RECORDED_THREAD_FOLLOW_UPS } from './connector-thread-direct-pass-replay.fixture'

// Fixed timestamp: this test must not read the wall clock.
const EXPIRES_AT = 1_700_060_000_000

const followUp = (
  source: 'slack' | 'discord' | 'linear' | 'github' = 'github',
  externalId = 'example/orca#10'
): Extract<ConnectorDelivery, { kind: 'send' }> => ({
  kind: 'send',
  deliveryId: 'd1',
  expiresAt: EXPIRES_AT,
  conversation: { source, externalId },
  text: 'follow-up'
})

describe('thread-key direct pass', () => {
  const item = { uid: 'u1', number: 109, dispatchId: 'ctx_1', dispatchLive: true }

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
    expect(
      planThreadDirectPass(followUp(), () => ({ ...item, dispatchLive: false }))
    ).toMatchObject({ kind: 'triage', reason: 'no_worker' })
    expect(planThreadDirectPass(followUp('slack', 'C1:1.2'), () => item)).toMatchObject({
      kind: 'direct',
      threadKey: 'slack:C1:1.2'
    })
  })

  it('replays the 5-vs-5 comparison from deduplicated tokens', () => {
    const replay = replayThreadDirectPass(RECORDED_THREAD_FOLLOW_UPS)
    expect(replay.samples).toHaveLength(5)
    expect(replay.samples.every((sample) => sample.directRoute === 'direct:109')).toBe(true)
    expect(new Set(replay.samples.map((sample) => sample.baselineRoute))).toEqual(
      new Set(['triage:no_item'])
    )
    // The gross sum still counts each message once per content block; deduplication removes it.
    expect(replay.baseline).toMatchObject({
      samples: 5,
      inputTokens: 53_887_525,
      outputTokens: 180_604,
      tokens: 54_068_129,
      cacheReadTokens: 53_399_424,
      cacheReadShare: 0.9876,
      grossTokens: 124_187_653,
      totalLatencyMs: 6_398_354,
      medianLatencyMs: 1_020_235
    })
    expect(replay.direct).toMatchObject({
      inputTokens: 50_715_169,
      outputTokens: 162_529,
      tokens: 50_877_698,
      cacheReadTokens: 50_399_616,
      cacheReadShare: 0.9906,
      grossTokens: 117_216_798,
      totalLatencyMs: 6_099_047,
      medianLatencyMs: 982_831
    })
    expect(replay.saved).toMatchObject({
      inputTokens: 3_172_356,
      outputTokens: 18_075,
      tokens: 3_190_431,
      cacheReadTokens: 2_999_808,
      cacheReadShare: 0.9403,
      grossTokens: 6_970_855,
      totalLatencyMs: 299_307,
      medianLatencyMs: 37_404
    })
  })
})
