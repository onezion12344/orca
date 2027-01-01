// A follow-up that arrives on a thread an open item already follows goes straight to that item's
// worker; without a thread key it re-enters the bot's triage, as every inbound message does today.
import type {
  ConnectorDelivery,
  ConnectorDeliveryResult
} from '../../shared/connectors/connector-cloud-contract'
import { refused } from '../external-conversations/external-conversation-types'
import type { ExternalConversationSeam } from '../external-conversations/external-conversation-seam'
import { threadKeyOfConversation } from '../bots/items/bot-items-thread-key'

export type ThreadDirectPassItem = {
  uid: string
  number: number
  dispatchId: string | null
  /** Whether that worker can still take a message; a finished one must not be routed to. */
  dispatchLive: boolean
}

export type ThreadDirectPassLookup = (threadKey: string) => ThreadDirectPassItem | null

export type ThreadDirectPassRoute =
  | {
      kind: 'direct'
      threadKey: string
      itemUid: string
      itemNumber: number
      dispatchId: string
    }
  | {
      kind: 'triage'
      threadKey: string | null
      reason: 'not_gateable' | 'no_thread_key' | 'no_item' | 'no_worker'
    }

type FollowUpDelivery = Extract<ConnectorDelivery, { kind: 'start' | 'send' }>

export function isFollowUpDelivery(delivery: ConnectorDelivery): delivery is FollowUpDelivery {
  return delivery.kind === 'start' || delivery.kind === 'send'
}

/**
 * Where one inbound follow-up goes. Only a person's message can be routed: a trigger, PR event,
 * answer or cancel keeps its own path. A thread key with no open item, or an item with no live
 * worker, falls back to triage rather than dropping the message.
 */
export function planThreadDirectPass(
  delivery: ConnectorDelivery,
  lookup: ThreadDirectPassLookup
): ThreadDirectPassRoute {
  if (!isFollowUpDelivery(delivery)) {
    return { kind: 'triage', threadKey: null, reason: 'not_gateable' }
  }
  const threadKey = threadKeyOfConversation(delivery.conversation)
  if (!threadKey) {
    return { kind: 'triage', threadKey: null, reason: 'no_thread_key' }
  }
  const item = lookup(threadKey)
  if (!item) {
    return { kind: 'triage', threadKey, reason: 'no_item' }
  }
  if (!item.dispatchId || !item.dispatchLive) {
    return { kind: 'triage', threadKey, reason: 'no_worker' }
  }
  return {
    kind: 'direct',
    threadKey,
    itemUid: item.uid,
    itemNumber: item.number,
    dispatchId: item.dispatchId
  }
}

/**
 * Hands a follow-up to its worker under the delivery's own receipt, so a resend replays it instead
 * of delivering again. A worker that refuses or fails falls back to the bot's triage path, whose
 * `triage` call records the delivery instead.
 */
export async function deliverThreadDirectRecorded(
  seam: ExternalConversationSeam,
  delivery: Extract<ConnectorDelivery, { kind: 'start' | 'send' }>,
  route: Extract<ThreadDirectPassRoute, { kind: 'direct' }>,
  deliver: (
    route: Extract<ThreadDirectPassRoute, { kind: 'direct' }>,
    delivery: Extract<ConnectorDelivery, { kind: 'start' | 'send' }>
  ) => Promise<ConnectorDeliveryResult>,
  receiptPayload: unknown,
  triage: () => Promise<ConnectorDeliveryResult>
): Promise<ConnectorDeliveryResult> {
  const method = delivery.kind === 'start' ? 'connector.start' : 'connector.send'
  const outcome = await seam.receipts.run(
    delivery.conversation,
    delivery.deliveryId,
    method,
    receiptPayload,
    async () => {
      try {
        const result = await deliver(route, delivery)
        // A receipt records only accepted or unknown; a receipt's unknown reason is its own enum.
        if (result.outcome === 'accepted') {
          return result
        }
        return result.outcome === 'unknown'
          ? ({ outcome: 'unknown', reason: 'writer_failed' } as const)
          : refused('conversation_cancelled')
      } catch {
        return refused('conversation_cancelled')
      }
    }
  )
  return outcome.outcome === 'refused' ? triage() : outcome
}
