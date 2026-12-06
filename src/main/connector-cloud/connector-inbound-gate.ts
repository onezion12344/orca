// The inbound gate decides, per connector delivery, whether a bot would refuse a message from someone
// it does not know. Shadow mode records every decision and never blocks; enforce mode refuses.
import type {
  ConnectorBot,
  ConnectorDelivery
} from '../../shared/connectors/connector-cloud-contract'
import type { ConnectorAsker } from '../../shared/connector-asker-contract'

export const CONNECTOR_INBOUND_GATE_MODES = ['off', 'shadow', 'enforce'] as const
export type ConnectorInboundGateMode = (typeof CONNECTOR_INBOUND_GATE_MODES)[number]

export type ConnectorInboundGateDecision = 'would-pass' | 'would-block'

export type ConnectorInboundGateReason =
  | 'owner'
  | 'whitelisted'
  | 'mentioned'
  | 'not_whitelisted_unmentioned'
  | 'no_identity'
  | 'not_a_person'

export type ConnectorInboundGateRecord = {
  at: number
  deliveryId: string
  source: string
  /** Where they wrote it: direct message, channel, issue, pull request… */
  surface: string
  senderId: string | null
  senderRole: 'owner' | 'member' | null
  mentioned: boolean
  decision: ConnectorInboundGateDecision
  reason: ConnectorInboundGateReason
  enforced: boolean
}

export type ConnectorInboundGateSummary = {
  since: number
  until: number
  total: number
  byDecision: { wouldPass: number; wouldBlock: number }
  bySource: Record<
    string,
    { pass: number; block: number; enforcedBlocks: number; reasons: Record<string, number> }
  >
}

/** How each connector names a person and whom the owner has let ask. */
export const CONNECTOR_INBOUND_IDENTITY_RULES = {
  slack: { identity: 'slack.user_id', whitelist: 'bot.members and slack workspaces' },
  discord: { identity: 'discord.user_id', whitelist: 'bot.members' },
  linear: { identity: 'linear.user_id', whitelist: 'linear workspaces' },
  github: { identity: 'github.user_id', whitelist: 'github installation workspaces' }
} as const

type GateableDelivery = Extract<ConnectorDelivery, { kind: 'start' | 'send' }>

/** `off` disables the gate; an unknown value is treated as `shadow`, never as enforcement. */
export function connectorInboundGateMode(
  env: NodeJS.ProcessEnv = process.env
): ConnectorInboundGateMode {
  const value = env.ORCA_CONNECTOR_INBOUND_GATE?.trim().toLowerCase()
  return value === 'off' || value === 'enforce' ? value : 'shadow'
}

export function isGateableDelivery(
  delivery: ConnectorDelivery
): delivery is GateableDelivery {
  return delivery.kind === 'start' || delivery.kind === 'send'
}

function mentioned(delivery: GateableDelivery): boolean {
  return delivery.mentioned === true || delivery.bareMention === true
}

function isWhitelisted(source: string, asker: ConnectorAsker, bots: readonly ConnectorBot[]) {
  const inWorkspaces = (bot: ConnectorBot) =>
    (bot.sharedAppWorkspaces ?? []).some(
      (workspace) => workspace.source === source && workspace.members.includes(asker.userId)
    )
  switch (source) {
    case 'slack':
    case 'discord':
      return bots.some((bot) => bot.members.includes(asker.userId) || inWorkspaces(bot))
    case 'linear':
    case 'github':
      return bots.some(inWorkspaces)
    default:
      return false
  }
}

/** The gate's decision for one delivery; null for deliveries that carry no person's message. */
export function evaluateConnectorInboundGate(
  delivery: ConnectorDelivery,
  bots: readonly ConnectorBot[],
  mode: ConnectorInboundGateMode,
  now = Date.now()
): ConnectorInboundGateRecord | null {
  if (!isGateableDelivery(delivery) || mode === 'off') {
    return null
  }
  const asker = delivery.asker
  const base = {
    at: now,
    deliveryId: delivery.deliveryId,
    source: delivery.conversation.source,
    surface: asker?.place.kind ?? 'unknown',
    senderId: asker?.userId ?? null,
    senderRole: asker?.role ?? null,
    mentioned: mentioned(delivery),
    enforced: mode === 'enforce'
  }
  const decided = (
    decision: ConnectorInboundGateDecision,
    reason: ConnectorInboundGateReason
  ): ConnectorInboundGateRecord => ({ ...base, decision, reason })
  if (!asker) {
    return decided('would-pass', 'no_identity')
  }
  if (asker.app) {
    return decided('would-pass', 'not_a_person')
  }
  if (asker.role === 'owner') {
    return decided('would-pass', 'owner')
  }
  if (isWhitelisted(delivery.conversation.source, asker, bots)) {
    return decided('would-pass', 'whitelisted')
  }
  if (mentioned(delivery)) {
    return decided('would-pass', 'mentioned')
  }
  return decided('would-block', 'not_whitelisted_unmentioned')
}

/** Whether the gate would refuse this delivery now: only in enforce mode, and only for a block. */
export function connectorInboundGateBlocks(
  record: ConnectorInboundGateRecord | null
): record is ConnectorInboundGateRecord & { decision: 'would-block'; enforced: true } {
  return record !== null && record.enforced && record.decision === 'would-block'
}
