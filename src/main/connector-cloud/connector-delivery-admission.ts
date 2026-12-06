// What happens to an inbound connector delivery before it is routed: the gate may refuse it, and a
// followed thread may send it straight to an item's worker. `dispatchDelivery` only acts on the answer.
import type {
  ConnectorDelivery,
  ConnectorDeliveryResult
} from '../../shared/connectors/connector-cloud-contract'
import type { ConnectorMachine } from './connector-machine'
import { connectorInboundGateBlocks, isGateableDelivery } from './connector-inbound-gate'
import { isFollowUpDelivery, type ThreadDirectPassRoute } from './connector-thread-direct-pass'

export type InboundAdmission =
  | { kind: 'refuse'; result: ConnectorDeliveryResult }
  | {
      kind: 'direct'
      route: Extract<ThreadDirectPassRoute, { kind: 'direct' }>
      delivery: Extract<ConnectorDelivery, { kind: 'start' | 'send' }>
    }
  | { kind: 'continue' }

type AdmissionMachine = Pick<ConnectorMachine, 'inboundGate' | 'threadDirectPass'>

export function admitInboundDelivery(
  machine: AdmissionMachine,
  delivery: ConnectorDelivery
): InboundAdmission {
  // Shadow mode only records; enforce mode refuses a stranger's unmentioned message here, before
  // any routing, mute or automation reads it.
  if (isGateableDelivery(delivery)) {
    const gate = machine.inboundGate?.(delivery) ?? null
    if (connectorInboundGateBlocks(gate)) {
      return {
        kind: 'refuse',
        result: { outcome: 'refused', reason: `inbound_gate_blocked:${gate.reason}` }
      }
    }
  }
  // A follow-up whose thread an open item follows skips triage and goes to that item's worker.
  if (machine.threadDirectPass && isFollowUpDelivery(delivery)) {
    const route = machine.threadDirectPass(delivery)
    if (route?.kind === 'direct') {
      return { kind: 'direct', route, delivery }
    }
  }
  return { kind: 'continue' }
}
