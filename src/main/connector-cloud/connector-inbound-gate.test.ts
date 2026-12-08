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
import { withDiscordWhitelists } from './connector-places'

// Fixed timestamps: these tests must not read the wall clock.
const EXPIRES_AT = 1_700_060_000_000
const OCCURRED_AT = 1_700_000_000_000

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
  expiresAt: EXPIRES_AT,
  conversation: { source: 'slack', externalId: 'T1:C1:1.2:UBOT' },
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

const prEvent = (): Extract<ConnectorDelivery, { kind: 'pr_event' }> => ({
  kind: 'pr_event',
  deliveryId: 'p1',
  expiresAt: EXPIRES_AT,
  conversation: { source: 'github', externalId: 'example/orca#10' },
  event: {
    key: 'k1',
    type: 'comment',
    ref: 'github:1:2:10',
    repo: { id: '2', fullName: 'example/orca' },
    number: 10,
    headRef: 'main',
    headSha: 'abc',
    occurredAt: OCCURRED_AT
  }
})

describe('the inbound gate', () => {
  it('passes the owner and a whitelisted member without a mention', () => {
    const bots = [bot({ members: ['U1'] })]
    expect(
      evaluateConnectorInboundGate(
        start({ asker: asker({ role: 'owner' }) }),
        bots,
        'shadow',
        'bot'
      )
    ).toMatchObject({ decision: 'would-pass', reason: 'owner' })
    expect(
      evaluateConnectorInboundGate(start({ asker: asker() }), bots, 'shadow', 'bot')
    ).toMatchObject({ decision: 'would-pass', reason: 'whitelisted' })
  })

  it('would block a stranger who did not mention the bot, in shadow only', () => {
    const record = evaluateConnectorInboundGate(start({ asker: asker() }), [bot()], 'shadow', 'bot')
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
    const record = evaluateConnectorInboundGate(
      start({ asker: asker() }),
      [bot()],
      'enforce',
      'bot'
    )
    expect(record?.enforced).toBe(true)
    expect(connectorInboundGateBlocks(record)).toBe(true)
  })

  it('passes a stranger who explicitly mentions the bot', () => {
    expect(
      evaluateConnectorInboundGate(
        start({ asker: asker(), mentioned: true }),
        [bot()],
        'enforce',
        'bot'
      )
    ).toMatchObject({ decision: 'would-pass', reason: 'mentioned' })
    expect(
      evaluateConnectorInboundGate(
        start({ asker: asker(), bareMention: true }),
        [bot()],
        'enforce',
        'bot'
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
    expect(
      evaluateConnectorInboundGate(github, [shared('github', ['42'])], 'enforce', 'bot')
    ).toMatchObject({ decision: 'would-pass', reason: 'whitelisted' })
    expect(
      evaluateConnectorInboundGate(github, [shared('linear', ['42'])], 'enforce', 'bot')
    ).toMatchObject({ decision: 'would-block', reason: 'not_whitelisted_unmentioned' })
    const linear = start({
      conversation: { source: 'linear', externalId: 'ENG-42' },
      asker: asker({ userId: 'u-9', place: { kind: 'issue', id: 'ENG-42' } })
    })
    expect(
      evaluateConnectorInboundGate(linear, [shared('linear', ['u-9'])], 'enforce', 'bot')
    ).toMatchObject({ decision: 'would-pass', reason: 'whitelisted' })
    // Discord people travel in a workspace row; bot.members holds Slack ids only.
    const discord = start({
      conversation: { source: 'discord', externalId: 'g:c' },
      asker: asker({ userId: 'd-1' })
    })
    const discordBot = bot({
      members: ['S1'],
      sharedAppWorkspaces: [{ source: 'discord', workspaceId: 'g1', members: ['d-1'] }]
    })
    expect(evaluateConnectorInboundGate(discord, [discordBot], 'enforce', 'bot')).toMatchObject({
      decision: 'would-pass',
      reason: 'whitelisted'
    })
    expect(
      evaluateConnectorInboundGate(discord, [bot({ members: ['d-1'] })], 'enforce', 'bot')
    ).toMatchObject({ decision: 'would-block', reason: 'not_whitelisted_unmentioned' })
  })

  it('never unions one bot’s whitelist into another’s delivery', () => {
    const allowedOnA = bot({ id: 'a', members: ['U1'] })
    const other = bot({ id: 'b', members: [] })
    expect(
      evaluateConnectorInboundGate(start({ asker: asker() }), [allowedOnA, other], 'enforce', 'b')
    ).toMatchObject({ decision: 'would-block', reason: 'not_whitelisted_unmentioned' })
  })

  it('reads a Slack person from their own team’s row', () => {
    const teams = bot({
      members: [],
      sharedAppWorkspaces: [
        { source: 'slack', workspaceId: 'T1', members: ['U1'] },
        { source: 'slack', workspaceId: 'T2', members: ['U2'] }
      ]
    })
    expect(
      evaluateConnectorInboundGate(start({ asker: asker() }), [teams], 'enforce', 'bot')
    ).toMatchObject({ decision: 'would-pass', reason: 'whitelisted' })
    expect(
      evaluateConnectorInboundGate(
        start({ conversation: { source: 'slack', externalId: 'T2:C1:1.2:UBOT' }, asker: asker() }),
        [teams],
        'enforce',
        'bot'
      )
    ).toMatchObject({ decision: 'would-block', reason: 'not_whitelisted_unmentioned' })
  })

  it('records a PR event as a pass, so Stage B can see GitHub’s events', () => {
    expect(evaluateConnectorInboundGate(prEvent(), [bot()], 'enforce', null)).toMatchObject({
      decision: 'would-pass',
      reason: 'event',
      source: 'github',
      surface: 'pull_request',
      senderId: null,
      enforced: true
    })
  })

  it('adds Discord people for the gate without changing the hello payload', () => {
    const hello = bot({ members: ['S1'] })
    const gate = withDiscordWhitelists(
      [hello],
      [{ id: 'bot', members: [{ id: 'd-1', name: 'D', source: 'discord' }] }]
    )
    // The wire object is untouched; only the gate's copy carries the Discord row.
    expect(hello.sharedAppWorkspaces).toBeUndefined()
    expect(gate[0]?.sharedAppWorkspaces).toContainEqual({
      source: 'discord',
      workspaceId: 'discord',
      members: ['d-1']
    })
    expect(withDiscordWhitelists([hello], [{ id: 'bot', members: [] }])[0]).toBe(hello)
  })

  it('never blocks a delivery it cannot identify', () => {
    expect(evaluateConnectorInboundGate(start(), [bot()], 'enforce', 'bot')).toMatchObject({
      decision: 'would-pass',
      reason: 'no_identity'
    })
    expect(
      evaluateConnectorInboundGate(
        start({ asker: asker({ app: true }) }),
        [bot()],
        'enforce',
        'bot'
      )
    ).toMatchObject({ decision: 'would-pass', reason: 'not_a_person' })
  })

  it('defaults to shadow and never treats an unknown mode as enforcement', () => {
    expect(connectorInboundGateMode({})).toBe('shadow')
    expect(connectorInboundGateMode({ ORCA_CONNECTOR_INBOUND_GATE: 'enforce' })).toBe('enforce')
    expect(connectorInboundGateMode({ ORCA_CONNECTOR_INBOUND_GATE: 'off' })).toBe('off')
    expect(connectorInboundGateMode({ ORCA_CONNECTOR_INBOUND_GATE: 'yes' })).toBe('shadow')
    expect(
      evaluateConnectorInboundGate(start({ asker: asker() }), [bot()], 'off', 'bot')
    ).toBeNull()
  })
})
