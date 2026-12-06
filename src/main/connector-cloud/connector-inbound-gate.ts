// The inbound gate decides, per connector delivery, whether a bot would refuse a message from someone
// it does not know. Shadow mode records every decision and never blocks; enforce mode refuses.
import type {
  ConnectorBot,
  ConnectorConversation,
  ConnectorDelivery
} from '../../shared/connectors/connector-cloud-contract'
import type { ConnectorAsker } from '../../shared/connector-asker-contract'

export const CONNECTOR_INBOUND_GATE_MODES = ['off', 'shadow', 'enforce'] as const
export type ConnectorInboundGateMode = (typeof CONNECTOR_INBOUND_GATE_MODES)[number]

export type ConnectorInboundGateDecision = 'would-pass' | 'would-block'

export const CONNECTOR_INBOUND_GATE_REASONS = [
  'owner',
  'whitelisted',
  'mentioned',
  'not_whitelisted_unmentioned',
  'no_identity',
  'not_a_person',
  /** A PR event: a change on the owner's pull request, not a person's message. */
  'event'
] as const
export type ConnectorInboundGateReason = (typeof CONNECTOR_INBOUND_GATE_REASONS)[number]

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
  slack: { identity: 'slack.user_id', whitelist: 'slack workspaces, else bot.members' },
  discord: { identity: 'discord.user_id', whitelist: 'discord workspaces' },
  linear: { identity: 'linear.user_id', whitelist: 'linear workspaces' },
  github: { identity: 'github.user_id', whitelist: 'github installation workspaces' }
} as const

type GateableDelivery = Extract<ConnectorDelivery, { kind: 'start' | 'send' | 'pr_event' }>
type PersonDelivery = Extract<ConnectorDelivery, { kind: 'start' | 'send' }>

/** Deliveries the gate records: a person's message, or a PR event Stage B observes. `off` disables
 *  the gate; an unknown value is treated as `shadow`, never as enforcement. */
export function connectorInboundGateMode(
  env: NodeJS.ProcessEnv = process.env
): ConnectorInboundGateMode {
  const value = env.ORCA_CONNECTOR_INBOUND_GATE?.trim().toLowerCase()
  return value === 'off' || value === 'enforce' ? value : 'shadow'
}

export function isGateableDelivery(delivery: ConnectorDelivery): delivery is GateableDelivery {
  return delivery.kind === 'start' || delivery.kind === 'send' || delivery.kind === 'pr_event'
}

export function isPersonDelivery(delivery: ConnectorDelivery): delivery is PersonDelivery {
  return delivery.kind === 'start' || delivery.kind === 'send'
}

function mentioned(delivery: PersonDelivery): boolean {
  return delivery.mentioned === true || delivery.bareMention === true
}

/** A Slack conversation id is `team:channel:ts:botUser`; the team is the workspace its people
 *  belong to. Other sources carry no workspace id in the delivery. */
function workspaceIdOf(source: string, conversation: ConnectorConversation): string | null {
  if (source !== 'slack') {
    return null
  }
  const team = conversation.externalId.split(':')[0]
  return team ? team : null
}

function inWorkspace(bot: ConnectorBot, source: string, asker: ConnectorAsker): boolean {
  return (bot.sharedAppWorkspaces ?? []).some(
    (workspace) => workspace.source === source && workspace.members.includes(asker.userId)
  )
}

/** Whether the named bot's owner has let this person ask, read only from that bot's lists: never
 *  another bot's, and for Slack never another team's when its per-workspace row is known. */
function isWhitelisted(
  source: string,
  asker: ConnectorAsker,
  bot: ConnectorBot | null,
  conversation: ConnectorConversation
): boolean {
  if (!bot) {
    return false
  }
  switch (source) {
    case 'slack': {
      const team = workspaceIdOf(source, conversation)
      const teamRow = (bot.sharedAppWorkspaces ?? []).find(
        (workspace) => workspace.source === 'slack' && workspace.workspaceId === team
      )
      return teamRow ? teamRow.members.includes(asker.userId) : bot.members.includes(asker.userId)
    }
    case 'discord':
      return inWorkspace(bot, source, asker)
    case 'linear':
    case 'github':
      return inWorkspace(bot, source, asker)
    default:
      return false
  }
}

/** The gate's decision for one delivery; null for deliveries that carry no person's message.
 *  `botId` names the bot the delivery is for (a start's place, or a send's linked chat), so one
 *  bot's whitelist never admits a stranger to another's. */
export function evaluateConnectorInboundGate(
  delivery: ConnectorDelivery,
  bots: readonly ConnectorBot[],
  mode: ConnectorInboundGateMode,
  botId: string | null,
  now = Date.now()
): ConnectorInboundGateRecord | null {
  if (!isGateableDelivery(delivery) || mode === 'off') {
    return null
  }
  const bot = botId === null ? null : (bots.find((entry) => entry.id === botId) ?? null)
  const base = {
    at: now,
    deliveryId: delivery.deliveryId,
    source: delivery.conversation.source,
    surface:
      delivery.kind === 'pr_event' ? 'pull_request' : (delivery.asker?.place.kind ?? 'unknown'),
    senderId: delivery.kind === 'pr_event' ? null : (delivery.asker?.userId ?? null),
    senderRole: delivery.kind === 'pr_event' ? null : (delivery.asker?.role ?? null),
    mentioned: delivery.kind !== 'pr_event' && mentioned(delivery),
    enforced: mode === 'enforce'
  }
  const decided = (
    decision: ConnectorInboundGateDecision,
    reason: ConnectorInboundGateReason
  ): ConnectorInboundGateRecord => ({ ...base, decision, reason })
  if (delivery.kind === 'pr_event') {
    return decided('would-pass', 'event')
  }
  const asker = delivery.asker
  if (!asker) {
    return decided('would-pass', 'no_identity')
  }
  if (asker.app) {
    return decided('would-pass', 'not_a_person')
  }
  if (asker.role === 'owner') {
    return decided('would-pass', 'owner')
  }
  if (isWhitelisted(delivery.conversation.source, asker, bot, delivery.conversation)) {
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
