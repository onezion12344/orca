// Per-turn token usage and latency from a Claude Code transcript. It writes one line per content
// block, and every line repeats its message's `usage`, so the per-line sum counts a message once per
// block; this reports that gross sum beside the total deduplicated by `message.id`.
export type TranscriptTurnUsage = {
  /** 0-based index of the prompt that began the turn. */
  turn: number
  /** The transcript's own sum, one repeated usage per block. */
  grossInputTokens: number
  grossOutputTokens: number
  /** Billed input deduplicated by message id, cache reads and writes included. */
  inputTokens: number
  outputTokens: number
  /** The part of `inputTokens` the provider served from its prompt cache. */
  cacheReadTokens: number
  /** Prompt timestamp to the last assistant token; null when the turn has no answer. */
  latencyMs: number | null
}

type TranscriptEntry = {
  type?: string
  isMeta?: boolean
  isSidechain?: boolean
  timestamp?: string
  uuid?: string
  message?: {
    id?: string
    content?: unknown
    usage?: {
      input_tokens?: number
      output_tokens?: number
      cache_read_input_tokens?: number
      cache_creation_input_tokens?: number
    }
  }
}

/** A content block's `type`, when it names one. */
function blockType(block: unknown): string | null {
  return typeof block === 'object' &&
    block !== null &&
    'type' in block &&
    typeof block.type === 'string'
    ? block.type
    : null
}

function isPrompt(entry: TranscriptEntry): boolean {
  if (entry.type !== 'user' || entry.isMeta || entry.isSidechain) {
    return false
  }
  const content = entry.message?.content
  if (typeof content === 'string') {
    return true
  }
  return (
    Array.isArray(content) &&
    content.some((block) => blockType(block) === 'text') &&
    !content.some((block) => blockType(block) === 'tool_result')
  )
}

function millis(at: string | undefined): number | null {
  const parsed = at === undefined ? Number.NaN : Date.parse(at)
  return Number.isFinite(parsed) ? parsed : null
}

type Turn = {
  start: number | null
  last: number | null
  grossInput: number
  grossOutput: number
  byMessage: Map<string, { input: number; output: number; cacheRead: number }>
}

/** One measurement per prompt in the transcript, oldest first. Undefined JSON lines are skipped. */
export function transcriptTurnUsage(lines: readonly string[]): TranscriptTurnUsage[] {
  const turns: Turn[] = []
  let current: Turn | null = null
  for (const line of lines) {
    if (!line.trim()) {
      continue
    }
    let entry: TranscriptEntry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (entry === null || typeof entry !== 'object') {
      continue
    }
    if (isPrompt(entry)) {
      current = {
        start: millis(entry.timestamp),
        last: null,
        grossInput: 0,
        grossOutput: 0,
        byMessage: new Map()
      }
      turns.push(current)
      continue
    }
    if (!current || entry.type !== 'assistant' || entry.isSidechain) {
      continue
    }
    const usage = entry.message?.usage
    if (!usage) {
      continue
    }
    const input =
      (usage.input_tokens ?? 0) +
      (usage.cache_read_input_tokens ?? 0) +
      (usage.cache_creation_input_tokens ?? 0)
    const output = usage.output_tokens ?? 0
    current.grossInput += input
    current.grossOutput += output
    // A message streamed as several blocks repeats its usage; keep the fullest reading of that id.
    const id = entry.message?.id ?? entry.uuid ?? ''
    const previous = current.byMessage.get(id)
    if (!previous || output >= previous.output) {
      current.byMessage.set(id, {
        input,
        output,
        cacheRead: usage.cache_read_input_tokens ?? 0
      })
    }
    current.last = millis(entry.timestamp)
  }
  return turns.map((turn, index) => {
    const measured = [...turn.byMessage.values()].reduce(
      (sum, message) => ({
        input: sum.input + message.input,
        output: sum.output + message.output,
        cacheRead: sum.cacheRead + message.cacheRead
      }),
      { input: 0, output: 0, cacheRead: 0 }
    )
    return {
      turn: index,
      grossInputTokens: turn.grossInput,
      grossOutputTokens: turn.grossOutput,
      inputTokens: measured.input,
      outputTokens: measured.output,
      cacheReadTokens: measured.cacheRead,
      latencyMs:
        turn.start !== null && turn.last !== null && turn.last >= turn.start
          ? turn.last - turn.start
          : null
    }
  })
}
