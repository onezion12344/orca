import { expect, it } from 'vitest'
import type { AgentJournalSubmission } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  PostTurnStallRecoveryLedger,
  postTurnStallCandidates,
  type PostTurnStallFacts
} from './structured-agent-session-post-turn-stall'

const NOW = 1_800_000_000_000

function send(id: string, extra: Partial<AgentJournalSubmission> = {}): AgentJournalSubmission {
  return {
    clientMessageId: id,
    fence: 7,
    payloadFingerprint: 'fingerprint',
    dispatchState: 'pending',
    providerItemId: null,
    reason: null,
    submittedAt: NOW - 120_000,
    resolvedAt: null,
    handoverRecorded: true,
    handedOverAt: NOW - 60_000,
    ...extra
  }
}

function states(
  entries: Array<[string, 'queued' | 'unknown']> = []
): ReadonlyMap<string, 'queued' | 'unknown'> {
  return new Map(entries)
}

function facts(extra: Partial<PostTurnStallFacts> = {}): PostTurnStallFacts {
  return {
    now: NOW,
    stallMs: 30_000,
    lastActivityAt: NOW - 60_000,
    child: { phase: 'ready', fence: 7 },
    liveTurnId: null,
    activeTurnId: null,
    working: true,
    hasActionablePrompt: false,
    unstarted: states([['stuck', 'queued']]),
    submissions: [send('stuck')],
    resumedCards: new Set(),
    ...extra
  }
}

it('finds the quiet pending send the provider took but never started', () => {
  expect(postTurnStallCandidates(facts())).toEqual([
    { clientMessageId: 'stuck', queuedMessageId: null, resume: false }
  ])
})

it('never treats a live or journalled turn as stalled', () => {
  expect(postTurnStallCandidates(facts({ liveTurnId: 'turn-1' }))).toBeNull()
  expect(postTurnStallCandidates(facts({ activeTurnId: 'turn-1' }))).toBeNull()
})

it('waits out recent activity, prompts, and a starting child', () => {
  expect(postTurnStallCandidates(facts({ lastActivityAt: NOW - 1_000 }))).toBeNull()
  expect(postTurnStallCandidates(facts({ hasActionablePrompt: true }))).toBeNull()
  expect(postTurnStallCandidates(facts({ child: { phase: 'starting', fence: 7 } }))).toBeNull()
})

it('ignores sends the provider started, sends another generation handed over, and young sends', () => {
  expect(postTurnStallCandidates(facts({ unstarted: states() }))).toBeNull()
  expect(
    postTurnStallCandidates(facts({ submissions: [send('stuck', { fence: 6 })] }))
  ).toBeNull()
  expect(
    postTurnStallCandidates(facts({ submissions: [send('stuck', { handedOverAt: NOW - 1_000 })] }))
  ).toBeNull()
})

it('resumes a card-backed send once, then spends its repeat', () => {
  const card = send('stuck', { queuedMessageId: 'card-1' })
  expect(postTurnStallCandidates(facts({ submissions: [card] }))?.[0]?.resume).toBe(true)
  expect(
    postTurnStallCandidates(facts({ submissions: [card], resumedCards: new Set(['card-1']) }))?.[0]
      ?.resume
  ).toBe(false)
})

it('never resumes an unproven send or a direct send without a card', () => {
  const card = send('stuck', { queuedMessageId: 'card-1' })
  expect(
    postTurnStallCandidates(
      facts({ submissions: [card], unstarted: states([['stuck', 'unknown']]) })
    )?.[0]?.resume
  ).toBe(false)
  expect(postTurnStallCandidates(facts())?.[0]?.resume).toBe(false)
})

it('orders candidates oldest first and recovers one stall once', () => {
  const oldest = send('old', { handedOverAt: NOW - 90_000 })
  const newest = send('new')
  const unordered = facts({
    submissions: [newest, oldest],
    unstarted: states([
      ['old', 'queued'],
      ['new', 'queued']
    ])
  })
  expect(postTurnStallCandidates(unordered)?.map((candidate) => candidate.clientMessageId)).toEqual(
    ['old', 'new']
  )

  const ledger = new PostTurnStallRecoveryLedger()
  expect(ledger.shouldRecover('chat', 'old,new')).toBe(true)
  ledger.markRecovered('chat', 'old,new')
  expect(ledger.shouldRecover('chat', 'old,new')).toBe(false)
  expect(ledger.shouldRecover('chat', 'newer')).toBe(true)
  expect(ledger.shouldRecover('other-chat', 'old,new')).toBe(true)
  ledger.tookResume('card-1')
  expect(ledger.resumedCards().has('card-1')).toBe(true)
  ledger.clear()
  expect(ledger.shouldRecover('chat', 'old,new')).toBe(true)
})
