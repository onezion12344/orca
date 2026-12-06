// The bot-trigger event source: an Orca Cloud trigger delivery (a Slack/GitHub/Linear match, or a
// bot webhook's call) becomes one immutable Trigger, declaring whether a person sent it and whether
// it explicitly addresses the agent. A new source adds its id to TRIGGER_SOURCES, an addressing table
// here, its thread-key source if it has threads, and an envelope function beside this one.
import type { AutomationRunEvent } from '../../shared/automation-event-triggers'
import type { ConnectorDelivery } from '../../shared/connectors/connector-cloud-contract'
import { hookIdOfActor } from '../../shared/connector-webhook-contract'
import {
  isTriggerSource,
  type Trigger,
  type TriggerActor,
  type TriggerEnvelope,
  type TriggerSource
} from '../../shared/triggers/trigger'
import { threadKeyOfConversation } from '../../shared/triggers/trigger-thread-key'

export type ConnectorTriggerDelivery = Extract<ConnectorDelivery, { kind: 'trigger' }>

export type ConnectorTriggerPayload = {
  delivery: ConnectorTriggerDelivery
  /** Null when no local rule takes the event any more; the delivery is still recorded. */
  event: AutomationRunEvent | null
}

/** Events that explicitly address the agent, per source's own identity rules. */
export const TRIGGER_ADDRESSING_EVENTS: Partial<Record<TriggerSource, readonly string[]>> = {
  slack: ['mentioned'],
  github: ['mentioned', 'review_requested', 'assigned'],
  linear: ['mentioned', 'assigned'],
  discord: ['mentioned'],
  // A hook exists to call its bot.
  webhook: ['call']
}

export function triggerAddressesAgent(source: TriggerSource, event: string): boolean {
  return TRIGGER_ADDRESSING_EVENTS[source]?.includes(event) ?? false
}

function actorOf(delivery: ConnectorTriggerDelivery, source: TriggerSource): TriggerActor {
  const actorId = delivery.event.actorId
  const name = delivery.event.actor ?? null
  if (source === 'webhook') {
    return { kind: 'service', id: hookIdOfActor(actorId) ?? actorId, name }
  }
  return { kind: 'human', id: actorId, name }
}

/** Null only when the delivery's source has no Trigger source yet. */
export function connectorTriggerEnvelope(
  delivery: ConnectorTriggerDelivery,
  event: AutomationRunEvent | null,
  receivedAt: number
): TriggerEnvelope | null {
  const source = delivery.conversation.source
  if (!isTriggerSource(source)) {
    return null
  }
  return {
    source,
    // The delivery, not the underlying event, is one inbound thing: two automations listening to
    // the same message are two Triggers, while a resend of one delivery is the same Trigger.
    sourceEventId: delivery.deliveryId,
    receivedAt,
    actor: actorOf(delivery, source),
    threadKey: threadKeyOfConversation(delivery.conversation),
    human: source !== 'webhook',
    addressesAgent:
      event !== null ? triggerAddressesAgent(source, event.event) : source === 'webhook',
    payload: { delivery, event } satisfies ConnectorTriggerPayload,
    payloadRef: delivery.event.url ?? null
  }
}

export function readConnectorTriggerPayload(trigger: Trigger): ConnectorTriggerPayload | null {
  const payload = trigger.payload
  if (typeof payload !== 'object' || payload === null) {
    return null
  }
  // SAFETY: the ledger stores what connectorTriggerEnvelope wrote and never rewrites it.
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: see the line above; only the object and delivery checks are read here.
  const { delivery, event } = payload as Partial<ConnectorTriggerPayload>
  if (typeof delivery !== 'object' || delivery === null) {
    return null
  }
  if (event !== null && event !== undefined && typeof event !== 'object') {
    return null
  }
  // SAFETY: shape checked just above; the ledger stores this exact payload.
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the object, delivery and event shapes were checked.
  return payload as ConnectorTriggerPayload
}

/** The bot's owner triggered it: the owner is the one sender the source already trusts. */
export function connectorTriggerAllowlisted(trigger: Trigger): boolean {
  return readConnectorTriggerPayload(trigger)?.event?.fromOwner === true
}
