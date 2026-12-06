import { describe, expect, it } from 'vitest'
import type {
  ConnectorBot,
  ConnectorDelivery
} from '../../shared/connectors/connector-cloud-contract'
import {
  connectorInboundGateBlocks,
  connectorInboundGateMode,
  evaluateConnectorInboundGate
} from './connector-inbound-gate'

const bot = (over: Partial<ConnectorBot> = {}): ConnectorBot => ({
  id: 'bot',
  name: 'COO',
  agent: 'claude',
  members: [],
  paused: false,
  ...over
})

const start = (
  over: Partial<Extract<ConnectorDelivery, { kind: 'start' }>> = {}
): Extract<ConnectorDelivery, { kind: 'start' }> => ({
  kind: 'start',
  deliveryId: 'd1',
  expiresAt: Date.now() + 60_000,
  conversation: { source: 'slack', externalId: 'C1:1.2' },
  agent: 'claude',
  placeId: 'bot',
  prompt: 'hello',
  ...over
})

const asker = (
  over: Partial<NonNullable<Extract<ConnectorDelivery, { kind: 'start' }>['asker']>> = {}
): NonNullable<Extract<ConnectorDelivery, { kind: 'start' }>['asker']> => ({
  userId: 'U1',
  role: 'member' as const,
  place: { kind: 'public_channel' as const, id: 'C1' },
  text: 'hello',
  context: [],
  ...over
})

describe('the inbound gate', () => {
  it('passes the owner and a whitelisted member without a mention', () => {
    const bots = [bot({ members: ['U1'] })]
    expect(
      evaluateConnectorInboundGate(start({ asker: asker({ role: 'owner' }) }), bots, 'shadow')
    ).toMatchObject({ decision: 'would-pass', reason: 'owner' })
    expect(evaluateConnectorInboundGate(start({ asker: asker() }), bots, 'shadow')).toMatchObject({
      decision: 'would-pass',
      reason: 'whitelisted'
    })
  })

  it('would block a stranger who did not mention the bot, in shadow only', () => {
    const record = evaluateConnectorInboundGate(start({ asker: asker() }), [bot()], 'shadow')
    expect(record).toMatchObject({
      decision: 'would-block',
      reason: 'not_whitelisted_unmentioned',
      enforced: false,
      senderId: 'U1',
      surface: 'public_channel',
      mentioned: false
    })
    expect(connectorInboundGateBlocks(record)).toBe(false)
  })

  it('enforces the same block only in enforce mode', () => {
    const record = evaluateConnectorInboundGate(start({ asker: asker() }), [bot()], 'enforce')
    expect(record?.enforced).toBe(true)
    expect(connectorInboundGateBlocks(record)).toBe(true)
  })

  it('passes a stranger who explicitly mentions the bot', () => {
    expect(
      evaluateConnectorInboundGate(
        start({ asker: asker(), mentioned: true }),
        [bot()],
        'enforce'
      )
    ).toMatchObject({ decision: 'would-pass', reason: 'mentioned' })
    expect(
      evaluateConnectorInboundGate(
        start({ asker: asker(), bareMention: true }),
        [bot()],
        'enforce'
      )
    ).toMatchObject({ decision: 'would-pass', reason: 'mentioned' })
  })

  it('reads each connector’s own whitelist', () => {
    const shared = (source: 'github' | 'linear', members: string[]) =>
      bot({ sharedAppWorkspaces: [{ source, workspaceId: 'w', members }] })
    const github = start({
      conversation: { source: 'github', externalId: 'o/r#1' },
      asker: asker({ userId: '42', place: { kind: 'pull_request', id: 'o/r#1' } })
    })
    expect(evaluateConnectorInboundGate(github, [shared('github', ['42'])], 'enforce')).toMatchObject(
      { decision: 'would-pass', reason: 'whitelisted' }
    )
    expect(evaluateConnectorInboundGate(github, [shared('linear', ['42'])], 'enforce')).toMatchObject(
      { decision: 'would-block', reason: 'not_whitelisted_unmentioned' }
    )
    const linear = start({
      conversation: { source: 'linear', externalId: 'ENG-42' },
      asker: asker({ userId: 'u-9', place: { kind: 'issue', id: 'ENG-42' } })
    })
    expect(evaluateConnectorInboundGate(linear, [shared('linear', ['u-9'])], 'enforce')).toMatchObject(
      { decision: 'would-pass', reason: 'whitelisted' }
    )
    const discord = start({
      conversation: { source: 'discord', externalId: 'g:c' },
      asker: asker({ userId: 'd-1' })
    })
    expect(
      evaluateConnectorInboundGate(discord, [bot({ members: ['d-1'] })], 'enforce')
    ).toMatchObject({ decision: 'would-pass', reason: 'whitelisted' })
  })

  it('never blocks a delivery it cannot identify', () => {
    expect(evaluateConnectorInboundGate(start(), [bot()], 'enforce')).toMatchObject({
      decision: 'would-pass',
      reason: 'no_identity'
    })
    expect(
      evaluateConnectorInboundGate(start({ asker: asker({ app: true }) }), [bot()], 'enforce')
    ).toMatchObject({ decision: 'would-pass', reason: 'not_a_person' })
  })

  it('defaults to shadow and never treats an unknown mode as enforcement', () => {
    expect(connectorInboundGateMode({})).toBe('shadow')
    expect(connectorInboundGateMode({ ORCA_CONNECTOR_INBOUND_GATE: 'enforce' })).toBe('enforce')
    expect(connectorInboundGateMode({ ORCA_CONNECTOR_INBOUND_GATE: 'off' })).toBe('off')
    expect(connectorInboundGateMode({ ORCA_CONNECTOR_INBOUND_GATE: 'yes' })).toBe('shadow')
    expect(evaluateConnectorInboundGate(start({ asker: asker() }), [bot()], 'off')).toBeNull()
  })
})
