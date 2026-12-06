import { describe, expect, it } from 'vitest'
import { transcriptTurnUsage } from './connector-transcript-turn-usage'

const line = (entry: unknown): string => JSON.stringify(entry)

const prompt = line({
  type: 'user',
  message: { role: 'user', content: [{ type: 'text', text: 'hi' }] },
  timestamp: '2026-12-04T00:00:00.000Z'
})
const toolResult = line({
  type: 'user',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1' }] },
  timestamp: '2026-12-04T00:00:01.500Z'
})
// One API message, written twice: once for its thinking block and once for its text block. Each line
// repeats the same usage, so summing lines doubles the message.
const firstBlock = line({
  type: 'assistant',
  message: {
    id: 'm1',
    usage: {
      input_tokens: 100,
      cache_read_input_tokens: 1_000,
      cache_creation_input_tokens: 0,
      output_tokens: 50
    },
    content: [{ type: 'thinking' }]
  },
  timestamp: '2026-12-04T00:00:01.000Z'
})
const firstText = line({
  type: 'assistant',
  message: {
    id: 'm1',
    usage: {
      input_tokens: 100,
      cache_read_input_tokens: 1_000,
      cache_creation_input_tokens: 0,
      output_tokens: 50
    },
    content: [{ type: 'text' }]
  },
  timestamp: '2026-12-04T00:00:02.000Z'
})
const second = line({
  type: 'assistant',
  message: {
    id: 'm2',
    usage: {
      input_tokens: 10,
      cache_read_input_tokens: 200,
      cache_creation_input_tokens: 0,
      output_tokens: 5
    },
    content: [{ type: 'text' }]
  },
  timestamp: '2026-12-04T00:00:03.000Z'
})

describe('transcript turn usage', () => {
  it('counts each message once, not once per content block', () => {
    const [turn, ...rest] = transcriptTurnUsage([prompt, firstBlock, firstText, toolResult, second])
    expect(rest).toEqual([])
    expect(turn).toEqual({
      turn: 0,
      grossInputTokens: 2_410,
      grossOutputTokens: 105,
      inputTokens: 1_310,
      outputTokens: 55,
      cacheReadTokens: 1_200,
      latencyMs: 3_000
    })
    // The transcript's gross sum double-counts the repeated message; the deduplicated total doesn't.
    expect(turn!.grossInputTokens).toBeGreaterThan(turn!.inputTokens)
  })
})
