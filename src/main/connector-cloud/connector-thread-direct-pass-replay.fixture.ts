// Recorded A1 turns replayed by connector-thread-direct-pass-replay.test.ts. Each baseline is a COO
// triage turn that received a routed message; each direct is a worker follow-up turn. Only token,
// latency and transcript coordinates are kept; no message text or prompt content.
import type { RecordedThreadFollowUp } from './connector-thread-direct-pass-replay'

export const ITEM_109 = {
  uid: 'e7fc4405-5e48-4042-a266-8eb38bb1ec00',
  number: 109,
  dispatchId: 'ctx_63ca8e7e90b1'
} as const

// Set to the pull request this experiment opens; Stage B stores it on the live item.
export const ITEM_109_THREAD = {
  source: 'github',
  externalId: 'light-sheep/orca#109'
} as const

export const RECORDED_THREAD_FOLLOW_UPS: RecordedThreadFollowUp[] = [
  {
    id: 'follow-up-1',
    recordedFrom: { baseline: 'coo/0b31a29c#0', direct: 'worker/bot-rename#1' },
    ...ITEM_109_THREAD,
    item: ITEM_109,
    baseline: { inputTokens: 119_332, outputTokens: 2_036, latencyMs: 37_404 },
    direct: { inputTokens: 12_648_788, outputTokens: 54_582, latencyMs: 982_831 }
  },
  {
    id: 'follow-up-2',
    recordedFrom: { baseline: 'coo/805ad01d#0', direct: 'worker/bot-create-policy#1' },
    ...ITEM_109_THREAD,
    item: ITEM_109,
    baseline: { inputTokens: 897_968, outputTokens: 28_820, latencyMs: 174_561 },
    direct: { inputTokens: 41_002_078, outputTokens: 121_070, latencyMs: 2_402_202 }
  },
  {
    id: 'follow-up-3',
    recordedFrom: { baseline: 'coo/d375f52f#208', direct: 'worker/fork-workflow#1' },
    ...ITEM_109_THREAD,
    item: ITEM_109,
    baseline: { inputTokens: 3_903_253, outputTokens: 4_764, latencyMs: 36_099 },
    direct: { inputTokens: 3_880_325, outputTokens: 28_728, latencyMs: 226_311 }
  },
  {
    id: 'follow-up-4',
    recordedFrom: { baseline: 'coo/d375f52f#209', direct: 'worker/fork-workflow#2' },
    ...ITEM_109_THREAD,
    item: ITEM_109,
    baseline: { inputTokens: 1_118_538, outputTokens: 118, latencyMs: 7_750 },
    direct: { inputTokens: 1_044_668, outputTokens: 4_002, latencyMs: 42_667 }
  },
  {
    id: 'follow-up-5',
    recordedFrom: { baseline: 'coo/babf5eea#2', direct: 'worker/restart-auto-resume#1' },
    ...ITEM_109_THREAD,
    item: ITEM_109,
    baseline: { inputTokens: 891_702, outputTokens: 4_324, latencyMs: 43_493 },
    direct: { inputTokens: 58_235_723, outputTokens: 196_834, latencyMs: 2_445_036 }
  }
]
