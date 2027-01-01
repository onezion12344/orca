import type { WebhookEndReporter } from '../webhooks/webhook-call-ends'
import type { ConnectorTurnEvents } from './connector-turn-events'
import type {
  ConnectorBot,
  ConnectorDelivery,
  ConnectorDeliveryResult,
  ConnectorTrigger
} from '#shared/connectors/connector-cloud-contract'
import type { ConnectorTurnAutomation } from '#shared/connector-trigger-event-contract'
import type { ConnectorInboundGateRecord } from './connector-inbound-gate'
import type { ThreadDirectPassRoute } from './connector-thread-direct-pass'
import type { TriggerDelivery } from './connector-triggers'
import type { TurnAutomations } from './connector-turn-automations'
import type { RecordHandled, ThreadMuteOutcome } from './connector-thread-mute'
import type { ExternalConversationHost } from '../external-conversations/external-conversation-host'
import type { ExternalConversationSeam } from '../external-conversations/external-conversation-seam'
import type { ConnectorAccountTransport } from './connector-transport'
import type { ConnectorWakeSocketFactory } from './polling/connector-wake-socket'
import type { RequestDelivery } from './connector-deliveries'

export type ConnectorRuntimeKind = 'desktop' | 'serve'

/** What the connector needs from this Orca. */
export type ConnectorMachine = {
  /** The desktop app, or a server: Electron `orca serve` or orcad. */
  runtime: ConnectorRuntimeKind
  orcaVersion: string
  /** Read per hello: the computer's display name (Settings, else macOS ComputerName), never the raw hostname. */
  hostName: () => string
  /** Read per hello: the signed-in Orca account's display name, cut to the contract's length. */
  ownerName?: () => string
  seam: () => ExternalConversationSeam | null
  conversationHost: () => ExternalConversationHost
  bots: () => ConnectorBot[]
  previewBots?: () => (account: string | null) => ConnectorBot[]
  /** A bounded wait, never rejecting, for what `bots` reads asynchronously: the first hello is whole. */
  beforeFirstHello?: () => Promise<void>
  /** A matched event for one of this machine's bot automations; its conversation is the event's own. */
  /** Awaited before each hello: a share list still being written is not said yet. */
  sharesSaved?: () => Promise<void>
  triggers: () => ConnectorTrigger[]
  /** The inbound gate's decision for a person's message or a PR event: logged always, refused only
   *  in enforce mode and only for a person's message. `botId` overrides the delivery's own lookup,
   *  for a batch's later sends whose link the head start has not written yet. */
  inboundGate?: (
    delivery: Extract<ConnectorDelivery, { kind: 'start' | 'send' | 'pr_event' }>,
    botId?: string | null
  ) => ConnectorInboundGateRecord | null
  /** A follow-up whose thread an open item follows; null sends it through triage as usual. */
  threadDirectPass?: (
    delivery: Extract<ConnectorDelivery, { kind: 'start' | 'send' }>
  ) => ThreadDirectPassRoute | null
  /** Hands a direct-pass follow-up to the item's worker; absent until the live pilot turns it on. */
  deliverThreadDirect?: (
    route: Extract<ThreadDirectPassRoute, { kind: 'direct' }>,
    delivery: Extract<ConnectorDelivery, { kind: 'start' | 'send' }>
  ) => Promise<ConnectorDeliveryResult>
  /** Hands a matched event to its bot automation; false once the automation no longer takes it. */
  runTrigger: (delivery: TriggerDelivery) => Promise<boolean>
  /** The automations a bot's start or send also carries, run in that turn; null for none. */
  turnAutomations?: (entries: readonly ConnectorTurnAutomation[]) => TurnAutomations | null
  /** A request a bot thread's mute handles before the agent (accepted, no turn); null when it goes
   *  on now, 'send' when it goes on once its thread is linked. */
  threadMute?: (
    delivery: RequestDelivery,
    record: RecordHandled,
    carriedBefore?: Promise<boolean>
  ) => ThreadMuteOutcome | null
  /** Tells the bot's owner about one of its hooks; false when the hook isn't this machine's. */
  webhookNotice?: (
    delivery: Extract<ConnectorDelivery, { kind: 'webhook_notice' }>
  ) => Promise<boolean>
  /** Holds the event for the wake of the bot whose worker owns the pull request, if one here does. */
  prEvent?: (delivery: Extract<ConnectorDelivery, { kind: 'pr_event' }>) => Promise<void>
  /** An invite on a bot's share list signed in as an Orca account; false once the share isn't that email's. */
  shareResolved?: (
    delivery: Extract<ConnectorDelivery, { kind: 'share_resolved' }>
  ) => Promise<boolean>
  /** A teammate's device asked to reach a bot shared with them; false once the share isn't theirs. */
  shareAccept?: (delivery: Extract<ConnectorDelivery, { kind: 'share_accept' }>) => Promise<boolean>
  /** Whether `shareAccept` takes one from a teammate's phone with no computer. */
  takesSharePhones?: () => boolean
  /** A teammate declined a bot shared with them; false once the share isn't theirs. */
  shareDeclined?: (
    delivery: Extract<ConnectorDelivery, { kind: 'share_declined' }>
  ) => Promise<boolean>
  /** Teammates' messages held while this machine was away. `hostKey`, read per hello, is the key they
   *  are sealed to; null (no pairing identity) holds nothing. `deliver` settles once it is written. */
  shareSend?: {
    hostKey: () => string | null
    deliver: (
      delivery: Extract<ConnectorDelivery, { kind: 'share_send' }>
    ) => Promise<ConnectorDeliveryResult>
  }
  /** Records a Slack item-card answer directly on its item; never starts a chat turn. */
  itemAnswer?: (
    delivery: Extract<ConnectorDelivery, { kind: 'item_answer' }>
  ) => Promise<ConnectorDeliveryResult>
  /** The cloud took a hello: what it takes now, the hooks deleted while this machine was away, and
   *  where to report calls that end here without a run. */
  helloAnswered?: (
    answer: { webhookTombstones?: string[] },
    webhookEndsTo: WebhookEndReporter
  ) => void
  /** Signed out or switched account: drop what the linked conversations' cloud was last shown. */
  resetConversations?: () => void
  /** Whether the cloud can bring this machine work, so the connection is held: see hostNeedsConnector. */
  wantsConnection: () => boolean
  // Something a hello lists, or wantsConnection, may have changed: bots, automations or settings.
  onHelloInputsChanged: (listener: () => void) => void
}

/** How the client reaches the cloud as this machine; the credential behind it can change. */
export type ConnectorTransport = Pick<ConnectorAccountTransport, 'call'> &
  Partial<Pick<ConnectorAccountTransport, 'wakeToken'>>

export type ConnectorPollClientOptions = {
  transport: ConnectorTransport
  /** Owned by the caller across clients; this client only sends through it while running. */
  events: ConnectorTurnEvents
  seam: ExternalConversationSeam
  machine: ConnectorMachine
  random?: () => number
  /** Opens wake sockets; tests pass a fake. */
  wakeSocketFactory?: ConnectorWakeSocketFactory
  /** The wake socket said the account's shares changed. */
  onSharesChanged?: () => void
  /** The cloud asked this host to re-send open Slack item-ask cards. */
  onRefillItemAsks?: () => void
  /** The cloud stopped this client, for good. */
  onHalt?: (reason: string) => void
}
