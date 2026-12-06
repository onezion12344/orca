// A follow-up that arrives on a thread an open item already follows goes straight to that item's
// worker; without a thread key it re-enters the bot's triage, as every inbound message does today.
import type { ConnectorDelivery } from '../../shared/connectors/connector-cloud-contract'
import { threadKeyOfConversation } from '../bots/bot-items-thread-key'

export type ThreadDirectPassItem = {
  uid: string
  number: number
  dispatchId: string | null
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
 * answer or cancel keeps its own path. A thread key with no open item, or an item with no worker,
 * falls back to triage rather than dropping the message.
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
  if (!item.dispatchId) {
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
