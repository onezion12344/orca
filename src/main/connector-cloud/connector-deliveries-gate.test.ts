import { describe, expect, it, vi } from 'vitest'
import type { ConnectorDelivery } from '../../shared/connectors/connector-cloud-contract'
import type { ConnectorInboundGateRecord } from './connector-inbound-gate'
import type { ThreadDirectPassRoute } from './connector-thread-direct-pass'
import { dispatchDelivery } from './connector-deliveries'
import { dispatchBatch } from './connector-delivery-batches'
import { fakeSeam } from './fake-connector-seam.test-fixture'

// Fixed timestamps: these tests must not read the wall clock.
const EXPIRES_AT = 1_700_060_000_000

const send = (
  over: Partial<Extract<ConnectorDelivery, { kind: 'send' }>> = {}
): Extract<ConnectorDelivery, { kind: 'send' }> => ({
  kind: 'send',
  deliveryId: 'd1',
  expiresAt: EXPIRES_AT,
  conversation: { source: 'github', externalId: 'example/orca#10' },
  text: 'follow-up',
  asker: {
    userId: '42',
    role: 'member',
    place: { kind: 'pull_request', id: 'example/orca#10' },
    text: 'follow-up',
    context: []
  },
  ...over
})

const blocked: ConnectorInboundGateRecord = {
  at: 1,
  deliveryId: 'd1',
  source: 'github',
  surface: 'pull_request',
  senderId: '42',
  senderRole: 'member',
  mentioned: false,
  decision: 'would-block',
  reason: 'not_whitelisted_unmentioned',
  enforced: true
}

const direct: ThreadDirectPassRoute = {
  kind: 'direct',
  threadKey: 'github:example/orca#10',
  itemUid: 'e7fc4405-5e48-4042-a266-8eb38bb1ec00',
  itemNumber: 109,
  dispatchId: 'ctx_63ca8e7e90b1'
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: dispatchDelivery never reads its host here.
const host = {} as Parameters<typeof dispatchDelivery>[1]

describe('dispatchDelivery with the inbound gate and thread direct-pass', () => {
  it('refuses a blocked message before it reaches the seam', async () => {
    const seam = fakeSeam()
    const machine = { runTrigger: async () => false, inboundGate: () => blocked }
    const dispatched = dispatchDelivery(seam.seam, host, machine, send(), () => 60_000)
    expect(await dispatched?.done).toEqual({
      outcome: 'refused',
      reason: 'inbound_gate_blocked:not_whitelisted_unmentioned'
    })
    expect(seam.calls.send).not.toHaveBeenCalled()
  })

  it('lets the same message through in shadow mode', async () => {
    const seam = fakeSeam()
    const machine = {
      runTrigger: async () => false,
      inboundGate: () => ({ ...blocked, enforced: false })
    }
    const dispatched = dispatchDelivery(seam.seam, host, machine, send(), () => 60_000)
    expect(await dispatched?.done).toEqual({ outcome: 'accepted' })
    expect(seam.calls.send).toHaveBeenCalledTimes(1)
  })

  it('delivers a thread follow-up directly instead of to the bot chat', async () => {
    const seam = fakeSeam()
    const delivered = vi.fn(async () => ({ outcome: 'accepted' as const }))
    const machine = {
      runTrigger: async () => false,
      threadDirectPass: () => direct,
      deliverThreadDirect: delivered
    }
    const dispatched = dispatchDelivery(seam.seam, host, machine, send(), () => 60_000)
    expect(await dispatched?.done).toEqual({ outcome: 'accepted' })
    expect(delivered).toHaveBeenCalledWith(direct, expect.objectContaining({ deliveryId: 'd1' }))
    expect(seam.calls.send).not.toHaveBeenCalled()
  })

  it('falls back to the bot chat when the thread has no item', async () => {
    const seam = fakeSeam()
    const machine = {
      runTrigger: async () => false,
      threadDirectPass: (): ThreadDirectPassRoute => ({
        kind: 'triage',
        threadKey: 'github:example/orca#10',
        reason: 'no_item'
      })
    }
    const dispatched = dispatchDelivery(seam.seam, host, machine, send(), () => 60_000)
    expect(await dispatched?.done).toEqual({ outcome: 'accepted' })
    expect(seam.calls.send).toHaveBeenCalledTimes(1)
  })

  it('keeps triage when the direct delivery half is not wired', async () => {
    const seam = fakeSeam()
    const machine = { runTrigger: async () => false, threadDirectPass: () => direct }
    const dispatched = dispatchDelivery(seam.seam, host, machine, send(), () => 60_000)
    expect(await dispatched?.done).toEqual({ outcome: 'accepted' })
    expect(seam.calls.send).toHaveBeenCalledTimes(1)
  })

  it('falls back to the bot chat when the worker refuses the follow-up', async () => {
    const seam = fakeSeam()
    const delivered = vi.fn(async () => ({
      outcome: 'refused' as const,
      reason: 'worker_gone'
    }))
    const machine = {
      runTrigger: async () => false,
      threadDirectPass: () => direct,
      deliverThreadDirect: delivered
    }
    const dispatched = dispatchDelivery(seam.seam, host, machine, send(), () => 60_000)
    expect(await dispatched?.done).toEqual({ outcome: 'accepted' })
    expect(delivered).toHaveBeenCalledTimes(1)
    expect(seam.calls.send).toHaveBeenCalledTimes(1)
  })

  it('gates a batch’s later send with the head start’s bot, before its link exists', () => {
    const seam = fakeSeam()
    const conversation = { source: 'github' as const, externalId: 'example/orca#10' }
    const asker = {
      userId: '42',
      role: 'member' as const,
      place: { kind: 'pull_request' as const, id: 'example/orca#10' },
      text: 'hello',
      context: []
    }
    const start = {
      kind: 'start' as const,
      deliveryId: 's1',
      expiresAt: EXPIRES_AT,
      conversation,
      agent: 'claude',
      placeId: Buffer.from(JSON.stringify(['bot', 'b1'])).toString('base64url'),
      prompt: 'start',
      asker
    }
    const followUp = send({ deliveryId: 's2', conversation, asker, text: 'and this' })
    const gated: { deliveryId: string; botId?: string | null }[] = []
    const machine = {
      runTrigger: async () => false,
      inboundGate: (delivery: { deliveryId: string }, botId?: string | null) => {
        gated.push({ deliveryId: delivery.deliveryId, botId })
        return {
          ...blocked,
          deliveryId: delivery.deliveryId,
          enforced: false,
          decision: 'would-pass' as const,
          reason: 'owner' as const
        }
      }
    }
    dispatchBatch(seam.seam, host, machine, [start, followUp], () => 60_000)
    // The head resolves its bot from its place; the later send is handed that same bot, because its
    // own link is only written when the head runs.
    const byId = new Map(gated.map(({ deliveryId, botId }) => [deliveryId, botId]))
    expect([...byId.keys()].sort()).toEqual(['s1', 's2'])
    expect(byId.get('s1')).toBeUndefined()
    expect(byId.get('s2')).toBe('b1')
  })

  it('does not mark turn automations in-turn when the worker takes the follow-up', async () => {
    const seam = fakeSeam()
    const record = vi.fn(async () => undefined)
    const machine = {
      runTrigger: async () => false,
      turnAutomations: () => ({ note: 'run it', record }),
      threadDirectPass: () => direct,
      deliverThreadDirect: async () => ({ outcome: 'accepted' as const })
    }
    const dispatched = dispatchDelivery(
      seam.seam,
      host,
      machine,
      send({
        automations: [
          {
            automationId: 'a1',
            triggerId: 't1',
            botId: 'b1',
            event: { key: 'k1', actorId: 'U1', occurredAt: 1 }
          }
        ]
      }),
      () => 60_000
    )
    expect(await dispatched?.done).toEqual({ outcome: 'accepted' })
    expect(record).not.toHaveBeenCalled()
  })

  it('still records turn automations in-turn when the direct pass falls back to triage', async () => {
    const seam = fakeSeam()
    const record = vi.fn(async () => undefined)
    const machine = {
      runTrigger: async () => false,
      turnAutomations: () => ({ note: 'run it', record }),
      threadDirectPass: () => direct,
      deliverThreadDirect: async () => ({ outcome: 'refused' as const, reason: 'worker_gone' })
    }
    const dispatched = dispatchDelivery(
      seam.seam,
      host,
      machine,
      send({
        automations: [
          {
            automationId: 'a1',
            triggerId: 't1',
            botId: 'b1',
            event: { key: 'k1', actorId: 'U1', occurredAt: 1 }
          }
        ]
      }),
      () => 60_000
    )
    expect(await dispatched?.done).toEqual({ outcome: 'accepted', inTurn: true })
    expect(record).toHaveBeenCalledTimes(1)
  })
})
