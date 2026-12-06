import { describe, expect, it } from 'vitest'
import { nativeChatConcurrencyLimit } from '../../../../shared/native-chat/settings/native-chat-concurrency-governor'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { AgentSessionLease } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { agentSessionRecordFixture } from '../../../native-chat/testing/agent-session-record-test-fixture'
import { isAgentSessionPreSpawnError } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import {
  AgentChatConcurrencyGovernor,
  agentChatConcurrencyLimitFromEnv,
  sessionMayBeRunning
} from './agent-chat-concurrency-governor'

function harness(options: { limit: number; occupied?: string[]; held?: string[] }) {
  const occupied = new Set(options.occupied ?? [])
  const held = new Set(options.held ?? options.occupied ?? [])
  const governor = new AgentChatConcurrencyGovernor({
    limit: () => options.limit,
    occupiedSessionIds: () => occupied,
    heldSessionIds: () => held
  })
  return { governor, occupied, held }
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
    const { governor, held } = harness({ limit: 0 })
    const admitted: string[] = []
    for (let index = 0; index < 20; index += 1) {
      const sessionId = `s${index}`
      admitted.push(sessionId)
      await expect(governor.admit(sessionId)).resolves.toBeUndefined()
    }
    // If off had kept those admissions, their held leases would count against the cap below.
    for (const sessionId of admitted) {
      held.add(sessionId)
    }
    governor.setLimit(() => 1)
    await expect(governor.admit('later')).resolves.toBeUndefined()
  })

  it('refuses a launch past the cap of occupied plus admitted-not-yet-running sessions', async () => {
    const { governor, held } = harness({ limit: 2, occupied: ['running'] })
    await expect(governor.admit('first')).resolves.toBeUndefined()
    held.add('first')
    const error = await refusal(governor.admit('second'))
    expect(isAgentSessionPreSpawnError(error)).toBe(true)
    expect(error.message).toContain('limit of 2')
  })

  it('does not count a relaunch against its own earlier admission', async () => {
    const { governor, held } = harness({ limit: 1 })
    await expect(governor.admit('A')).resolves.toBeUndefined()
    held.add('A')
    // A's first attempt is still admitted but its reservation is held, not running.
    await expect(governor.admit('A')).resolves.toBeUndefined()
  })

  it('admits a relaunch of a session that is already running', async () => {
    const { governor } = harness({ limit: 1, occupied: ['A'] })
    await expect(governor.admit('A')).resolves.toBeUndefined()
  })

  it('frees a slot as soon as the admitted session lease is released', async () => {
    const { governor } = harness({ limit: 1 })
    await expect(governor.admit('A')).resolves.toBeUndefined()
    // No held lease for A: it failed or stopped, so B may start without waiting.
    await expect(governor.admit('B')).resolves.toBeUndefined()
  })

  it('counts a session recovery has not resolved yet (conservative after a crash)', async () => {
    const { governor } = harness({ limit: 1, occupied: ['recovering'] })
    await expectRefused(governor.admit('new'))
  })

  it('keeps counting an admission while its reservation is held, however slow the start', async () => {
    const { governor, held } = harness({ limit: 1 })
    await expect(governor.admit('slow')).resolves.toBeUndefined()
    held.add('slow')
    await expectRefused(governor.admit('next'))
  })

  it('admits exactly one of two simultaneous reservations with a cap of one', async () => {
    // Both launches reserved before either reached the gate, as the acquisition path does.
    const { governor } = harness({ limit: 1, held: ['a', 'b'] })
    const results = await Promise.allSettled(
      ['a', 'b'].map((sessionId) => governor.admit(sessionId))
    )
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1)
  })

  it('admits at most the cap across simultaneous launches', async () => {
    // Reservations are held but not running, so they count only once admitted.
    const { governor } = harness({ limit: 2, held: ['a', 'b', 'c', 'd'] })
    const results = await Promise.allSettled(
      ['a', 'b', 'c', 'd'].map((sessionId) => governor.admit(sessionId))
    )
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(2)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(2)
  })
})

describe('sessionMayBeRunning', () => {
  const base = agentSessionRecordFixture({ sessionId: 's' }).lease
  const lease = (overrides: Partial<AgentSessionLease>): AgentSessionLease => ({
    ...base,
    ...overrides
  })
  const ownerProcess = {
    hostId: LOCAL_EXECUTION_HOST_ID,
    pid: 1234,
    processStartTimeMs: null,
    spawnToken: 'spawn-token'
  }

  it('counts a live owner', () => {
    expect(sessionMayBeRunning(lease({ claimStatus: 'live', ownerProcess }))).toBe(true)
  })

  it('counts a lease recovery has not resolved', () => {
    expect(sessionMayBeRunning(lease({ unreconciled: true }))).toBe(true)
  })

  it('counts a recovering handoff', () => {
    expect(sessionMayBeRunning(lease({ handoffStage: 'recovering' }))).toBe(true)
  })

  it('does not count a reservation that has not reached the gate', () => {
    expect(
      sessionMayBeRunning(
        lease({
          claimStatus: 'reserved',
          handoffStage: 'new-owner-proving',
          reservedSpawnToken: 'spawn-token'
        })
      )
    ).toBe(false)
  })

  it('counts a proving handoff once it has an owner process', () => {
    expect(
      sessionMayBeRunning(
        lease({
          claimStatus: 'reserved',
          handoffStage: 'new-owner-proving',
          ownerProcess
        })
      )
    ).toBe(true)
  })

  it('does not count a released lease', () => {
    expect(sessionMayBeRunning(base)).toBe(false)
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
  it('reads a whole decimal override and ignores anything else', () => {
    expect(agentChatConcurrencyLimitFromEnv({})).toBeNull()
    expect(agentChatConcurrencyLimitFromEnv({ ORCA_NATIVE_CHAT_MAX_CONCURRENT: '  ' })).toBeNull()
    expect(agentChatConcurrencyLimitFromEnv({ ORCA_NATIVE_CHAT_MAX_CONCURRENT: '3' })).toBe(3)
    expect(agentChatConcurrencyLimitFromEnv({ ORCA_NATIVE_CHAT_MAX_CONCURRENT: ' 3 ' })).toBe(3)
    expect(agentChatConcurrencyLimitFromEnv({ ORCA_NATIVE_CHAT_MAX_CONCURRENT: '0' })).toBe(0)
    expect(agentChatConcurrencyLimitFromEnv({ ORCA_NATIVE_CHAT_MAX_CONCURRENT: '1.5' })).toBeNull()
    expect(agentChatConcurrencyLimitFromEnv({ ORCA_NATIVE_CHAT_MAX_CONCURRENT: '-2' })).toBeNull()
    expect(agentChatConcurrencyLimitFromEnv({ ORCA_NATIVE_CHAT_MAX_CONCURRENT: '0x10' })).toBeNull()
    expect(agentChatConcurrencyLimitFromEnv({ ORCA_NATIVE_CHAT_MAX_CONCURRENT: '1e1' })).toBeNull()
    expect(agentChatConcurrencyLimitFromEnv({ ORCA_NATIVE_CHAT_MAX_CONCURRENT: 'many' })).toBeNull()
  })
})
