// Recorded A1 turns, measured with connector-transcript-turn-usage.ts: billed input and output
// deduplicated by `message.id` (Claude Code writes one line per content block, each repeating its
// message's usage), plus the transcript's gross per-line sum, the cache-read part, and the wall clock
// from prompt to last token. `recordedFrom` names the transcript and 0-based prompt index. Only
// numbers and coordinates are kept; no message text or prompt content.
import type { RecordedThreadFollowUp } from './connector-thread-direct-pass-replay'

export const ITEM_109 = {
  uid: 'e7fc4405-5e48-4042-a266-8eb38bb1ec00',
  number: 109,
  dispatchId: 'ctx_63ca8e7e90b1',
  dispatchLive: true
} as const

// Set to the pull request this experiment opens; Stage B stores it on the live item.
export const ITEM_109_THREAD = {
  source: 'github',
  externalId: 'example/orca#10'
} as const

export const RECORDED_THREAD_FOLLOW_UPS: RecordedThreadFollowUp[] = [
  {
    id: 'follow-up-1',
    recordedFrom: { baseline: 'coo/0b31a29c#0', direct: 'worker/bot-rename#1' },
    ...ITEM_109_THREAD,
    item: ITEM_109,
    baseline: {
      inputTokens: 59_666,
      outputTokens: 1_018,
      cacheReadTokens: 33_280,
      grossTokens: 121_368,
      latencyMs: 37_404
    },
    direct: {
      inputTokens: 6_342_268,
      outputTokens: 28_260,
      cacheReadTokens: 6_295_808,
      grossTokens: 12_703_370,
      latencyMs: 982_831
    }
  },
  {
    id: 'follow-up-2',
    recordedFrom: { baseline: 'coo/805ad01d#0', direct: 'worker/bot-create-policy#1' },
    ...ITEM_109_THREAD,
    item: ITEM_109,
    baseline: {
      inputTokens: 434_725,
      outputTokens: 12_941,
      cacheReadTokens: 296_448,
      grossTokens: 926_788,
      latencyMs: 174_561
    },
    direct: {
      inputTokens: 18_919_094,
      outputTokens: 51_455,
      cacheReadTokens: 18_813_056,
      grossTokens: 41_123_148,
      latencyMs: 2_402_202
    }
  },
  {
    id: 'follow-up-3',
    recordedFrom: { baseline: 'coo/d375f52f#193', direct: 'worker/fork-workflow#1' },
    ...ITEM_109_THREAD,
    item: ITEM_109,
    baseline: {
      inputTokens: 1_672_845,
      outputTokens: 1_895,
      cacheReadTokens: 1_670_144,
      grossTokens: 3_908_017,
      latencyMs: 36_099
    },
    direct: {
      inputTokens: 1_897_083,
      outputTokens: 13_372,
      cacheReadTokens: 1_877_504,
      grossTokens: 3_909_053,
      latencyMs: 226_311
    }
  },
  {
    id: 'follow-up-4',
    recordedFrom: { baseline: 'coo/d375f52f#194', direct: 'worker/fork-workflow#2' },
    ...ITEM_109_THREAD,
    item: ITEM_109,
    baseline: {
      inputTokens: 559_269,
      outputTokens: 59,
      cacheReadTokens: 558_848,
      grossTokens: 1_118_656,
      latencyMs: 7_750
    },
    direct: {
      inputTokens: 522_334,
      outputTokens: 2_001,
      cacheReadTokens: 519_424,
      grossTokens: 1_048_670,
      latencyMs: 42_667
    }
  },
  {
    id: 'follow-up-5',
    recordedFrom: { baseline: 'coo/babf5eea#1', direct: 'worker/restart-auto-resume#1' },
    ...ITEM_109_THREAD,
    item: ITEM_109,
    baseline: {
      inputTokens: 445_851,
      outputTokens: 2_162,
      cacheReadTokens: 441_088,
      grossTokens: 896_026,
      latencyMs: 43_493
    },
    direct: {
      inputTokens: 23_034_390,
      outputTokens: 67_441,
      cacheReadTokens: 22_893_824,
      grossTokens: 58_432_557,
      latencyMs: 2_445_036
    }
  }
]
