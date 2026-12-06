// What happens to an inbound connector delivery before it is routed: the gate may refuse it, and a
// followed thread may send it straight to an item's worker. `dispatchDelivery` only acts on the answer.
import type {
  ConnectorDelivery,
  ConnectorDeliveryResult
} from '../../shared/connectors/connector-cloud-contract'
import type { ExternalConversationSeam } from '../external-conversations/external-conversation-seam'
import type { ConnectorMachine } from './connector-machine'
import { connectorInboundGateBlocks, isGateableDelivery } from './connector-inbound-gate'
import {
  deliverThreadDirectRecorded,
  isFollowUpDelivery,
  type ThreadDirectPassRoute
} from './connector-thread-direct-pass'

export type InboundAdmission =
  | { kind: 'refuse'; result: ConnectorDeliveryResult }
  | { kind: 'continue' }

export type DirectDelivery = {
  route: Extract<ThreadDirectPassRoute, { kind: 'direct' }>
  delivery: Extract<ConnectorDelivery, { kind: 'start' | 'send' }>
}

type GateMachine = Pick<ConnectorMachine, 'inboundGate'>

/** The enforce decision for one delivery, before any routing, mute or automation reads it. Shadow
 *  mode only records; `skip` suppresses a second record for a resend or a re-entered delivery.
 *  `botId` is the batch head's bot for a later send whose link does not exist yet. */
export function admitInboundDelivery(
  machine: GateMachine,
  delivery: ConnectorDelivery,
  skip: boolean,
  botId?: string | null
): InboundAdmission {
  if (!isGateableDelivery(delivery) || skip) {
    return { kind: 'continue' }
  }
  const gate = machine.inboundGate?.(delivery, botId) ?? null
  return connectorInboundGateBlocks(gate)
    ? {
        kind: 'refuse',
        result: { outcome: 'refused', reason: `inbound_gate_blocked:${gate.reason}` }
      }
    : { kind: 'continue' }
}

/** A follow-up whose thread an open item follows, once its mute and receipt checks are done. A
 *  delivery carrying later sends cannot go direct: only the head reaches `deliverThreadDirect`, so
 *  the later ones would be acknowledged and lost. Without a delivery half it stays triage. */
export function planDirectDelivery(
  machine: Pick<ConnectorMachine, 'threadDirectPass' | 'deliverThreadDirect'>,
  delivery: ConnectorDelivery,
  allow: boolean
): DirectDelivery | null {
  if (!allow || !machine.deliverThreadDirect || !isFollowUpDelivery(delivery)) {
    return null
  }
  const route = machine.threadDirectPass?.(delivery)
  return route?.kind === 'direct' ? { route, delivery } : null
}

/** The delivery's work: the item's worker when the route is direct and wired, else the bot's own
 *  path. The caller wraps the result in a receipt. */
export function directOrTriage(
  seam: ExternalConversationSeam,
  direct: DirectDelivery | null,
  deliver: ConnectorMachine['deliverThreadDirect'],
  receiptPayload: unknown,
  triage: () => Promise<ConnectorDeliveryResult>
): () => Promise<ConnectorDeliveryResult> {
  return direct && deliver
    ? () =>
        deliverThreadDirectRecorded(
          seam,
          direct.delivery,
          direct.route,
          deliver,
          receiptPayload,
          triage
        )
    : triage
}
