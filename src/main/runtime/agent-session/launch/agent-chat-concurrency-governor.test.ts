import { describe, expect, it } from 'vitest'
import { nativeChatConcurrencyLimit } from '../../../../shared/native-chat/settings/native-chat-concurrency-governor'
import { isAgentSessionPreSpawnError } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import {
  AgentChatConcurrencyGovernor,
  agentChatConcurrencyLimitFromEnv
} from './agent-chat-concurrency-governor'

function harness(options: { limit: number; live?: string[]; now?: () => number }) {
  const live = new Set(options.live ?? [])
  const governor = new AgentChatConcurrencyGovernor({
    limit: () => options.limit,
    liveSessionIds: () => live,
    ...(options.now ? { now: options.now } : {})
  })
  return { governor, live }
}

async function refusal(promise: Promise<void>): Promise<Error> {
  try {
    await promise
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
  throw new Error('expected the launch to be refused')
}

async function expectRefused(promise: Promise<void>): Promise<void> {
  expect(isAgentSessionPreSpawnError(await refusal(promise))).toBe(true)
}

describe('AgentChatConcurrencyGovernor', () => {
  it('off admits every launch and keeps no in-flight state', async () => {
    const { governor, live } = harness({ limit: 0 })
    for (let index = 0; index < 20; index += 1) {
      await expect(governor.admit(`s${index}`)).resolves.toBeUndefined()
    }
    live.add('s0')
    governor.setLimit(() => 1)
    await expectRefused(governor.admit('later'))
  })

  it('refuses a launch past the limit of live plus admitted-not-yet-live sessions', async () => {
    const { governor } = harness({ limit: 2, live: ['running'] })
    await expect(governor.admit('first')).resolves.toBeUndefined()
    const error = await refusal(governor.admit('second'))
    expect(isAgentSessionPreSpawnError(error)).toBe(true)
    expect(error.message).toContain('limit of 2')
  })

  it('serializes simultaneous launches so no more than the limit pass', async () => {
    const { governor } = harness({ limit: 2 })
    const results = await Promise.allSettled(
      ['a', 'b', 'c', 'd'].map((sessionId) => governor.admit(sessionId))
    )
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(2)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(2)
  })

  it('drops an in-flight admission once the store reports that session live', async () => {
    const { governor, live } = harness({ limit: 2 })
    await governor.admit('a')
    live.add('a')
    await expect(governor.admit('b')).resolves.toBeUndefined()
    // a is live, b is in flight: the next launch would be the third.
    await expectRefused(governor.admit('c'))
    // Both are live now, still at the cap of two; a third needs a higher limit.
    live.add('b')
    governor.setLimit(() => 3)
    await expect(governor.admit('c')).resolves.toBeUndefined()
  })

  it('forgets an admission whose spawn never became live', async () => {
    let now = 0
    const { governor } = harness({ limit: 1, now: () => now })
    await governor.admit('abandoned')
    now = 120_001
    await expect(governor.admit('next')).resolves.toBeUndefined()
  })
})

describe('nativeChatConcurrencyLimit', () => {
  it('is off for absent or unusable persisted values', () => {
    expect(nativeChatConcurrencyLimit(undefined)).toBe(0)
    expect(nativeChatConcurrencyLimit({})).toBe(0)
    expect(nativeChatConcurrencyLimit({ nativeChatMaxConcurrent: -1 })).toBe(0)
    expect(nativeChatConcurrencyLimit({ nativeChatMaxConcurrent: 2.5 })).toBe(0)
    expect(nativeChatConcurrencyLimit({ nativeChatMaxConcurrent: '4' })).toBe(0)
    expect(nativeChatConcurrencyLimit({ nativeChatMaxConcurrent: 3 })).toBe(3)
  })
})

describe('agentChatConcurrencyLimitFromEnv', () => {
  it('reads a whole non-negative override and ignores anything else', () => {
    expect(agentChatConcurrencyLimitFromEnv({})).toBeNull()
    expect(agentChatConcurrencyLimitFromEnv({ ORCA_NATIVE_CHAT_MAX_CONCURRENT: '  ' })).toBeNull()
    expect(agentChatConcurrencyLimitFromEnv({ ORCA_NATIVE_CHAT_MAX_CONCURRENT: '3' })).toBe(3)
    expect(agentChatConcurrencyLimitFromEnv({ ORCA_NATIVE_CHAT_MAX_CONCURRENT: '0' })).toBe(0)
    expect(agentChatConcurrencyLimitFromEnv({ ORCA_NATIVE_CHAT_MAX_CONCURRENT: '1.5' })).toBeNull()
    expect(agentChatConcurrencyLimitFromEnv({ ORCA_NATIVE_CHAT_MAX_CONCURRENT: '-2' })).toBeNull()
    expect(agentChatConcurrencyLimitFromEnv({ ORCA_NATIVE_CHAT_MAX_CONCURRENT: 'many' })).toBeNull()
  })
})
