import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ConnectorDelivery } from '../../shared/connectors/connector-cloud-contract'
import { webhookActorId, webhookRuleId } from '../../shared/connector-webhook-contract'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRunEvent } from '../../shared/automation-event-triggers'
import { triggerRunEvent, runTriggerDelivery } from '../connector-cloud/connector-triggers'
import {
  connectorTriggerAllowlisted,
  connectorTriggerEnvelope,
  readConnectorTriggerPayload
} from './connector-trigger-source'
import { TriggerLedger } from './trigger-ledger'
import { TriggerPipeline } from './trigger-pipeline'

const AUTOMATION: Pick<Automation, 'id' | 'bot' | 'on'> = {
  id: 'auto-1',
  bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
  on: [{ id: 'rule-1', source: 'slack', event: 'mentioned' }]
}
const BOT = { id: 'bot-1' }

function slackDelivery() {
  const parsed = ConnectorDelivery.parse({
    kind: 'trigger',
    deliveryId: 'delivery-1',
    expiresAt: 2_000_000,
    conversation: { source: 'slack', externalId: 'T1:C1:111.222:U9' },
    automationId: 'auto-1',
    triggerId: 'rule-1',
    botId: 'bot-1',
    event: {
      key: 'slack:T1:C1:111.222',
      occurredAt: 1_000_000,
      actorId: 'U123',
      actor: 'Dana',
      text: 'hey',
      url: 'https://slack.test/archives/C1/p111'
    }
  })
  if (parsed.kind !== 'trigger') {
    throw new Error('not a trigger delivery')
  }
  return parsed
}

const ledgers: TriggerLedger[] = []
const dirs: string[] = []
afterEach(() => {
  ledgers.splice(0)
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
})

describe('the connector trigger source', () => {
  it('declares a person, an addressing mention, and the thread', () => {
    const delivery = slackDelivery()
    const event = triggerRunEvent([AUTOMATION], [BOT], delivery)
    const envelope = connectorTriggerEnvelope(delivery, event, 5_000)
    expect(envelope).toMatchObject({
      source: 'slack',
      sourceEventId: 'delivery-1',
      receivedAt: 5_000,
      actor: { kind: 'human', id: 'U123', name: 'Dana' },
      threadKey: 'slack:T1:C1:111.222:U9',
      human: true,
      addressesAgent: true,
      payloadRef: 'https://slack.test/archives/C1/p111'
    })
  })

  it('still records a delivery no local rule takes', () => {
    const envelope = connectorTriggerEnvelope(slackDelivery(), null, 5_000)
    expect(envelope).toMatchObject({
      source: 'slack',
      human: true,
      addressesAgent: false,
      payload: { event: null }
    })
  })

  it('reads a webhook call as a service that addresses its bot', () => {
    const hookId = 'wh_0123456789abcdef'
    const callId = 'call_0123456789abcdefghij'
    const parsed = ConnectorDelivery.parse({
      kind: 'trigger',
      deliveryId: 'delivery-2',
      expiresAt: 2_000_000,
      conversation: { source: 'webhook', externalId: callId },
      automationId: 'auto-1',
      triggerId: webhookRuleId(hookId),
      botId: 'bot-1',
      event: {
        key: callId,
        actorId: webhookActorId(hookId),
        occurredAt: 1_000_000,
        webhook: { callId, epoch: 1 }
      }
    })
    if (parsed.kind !== 'trigger') {
      throw new Error('not a trigger delivery')
    }
    const envelope = connectorTriggerEnvelope(parsed, null, 5_000)
    expect(envelope).toMatchObject({
      source: 'webhook',
      actor: { kind: 'service', id: hookId, name: null },
      threadKey: null,
      human: false,
      addressesAgent: true
    })
  })

  it('allowlists the owner when the source says the event is theirs', async () => {
    const event: AutomationRunEvent = {
      triggerId: 'rule-1',
      source: 'github',
      event: 'pr_opened',
      key: 'pr:1',
      occurredAt: 1_000,
      actorId: 'U123',
      fromOwner: true
    }
    const envelope = connectorTriggerEnvelope(slackDelivery(), event, 5_000)
    if (!envelope) {
      throw new Error('no envelope')
    }
    const ledger = TriggerLedger.open(':memory:')
    ledgers.push(ledger)
    const { trigger } = await ledger.ingest(envelope)
    expect(readConnectorTriggerPayload(trigger)?.event).toEqual(event)
    expect(connectorTriggerAllowlisted(trigger)).toBe(true)
  })

  it('hands an accepted Trigger to the automation run path and records the run', async () => {
    const ledger = TriggerLedger.open(':memory:')
    ledgers.push(ledger)
    const pipeline = new TriggerPipeline({
      ledger,
      mode: () => 'shadow',
      isAllowlisted: connectorTriggerAllowlisted,
      now: () => 6_000
    })
    const runs: { automationId: string; event: AutomationRunEvent }[] = []
    const accepted = await runTriggerDelivery(
      {
        automations: [AUTOMATION],
        bots: [BOT],
        webhook: async () => false,
        run: async (automationId, event) => {
          runs.push({ automationId, event })
          return { id: 'run-42' }
        },
        triggers: pipeline
      },
      slackDelivery()
    )
    expect(accepted).toBe(true)
    expect(runs).toHaveLength(1)
    expect(runs[0]?.automationId).toBe('auto-1')
    const [trigger] = await ledger.list()
    expect(trigger).toMatchObject({
      status: 'executed',
      threadKey: 'slack:T1:C1:111.222:U9',
      execution: {
        kind: 'automation_run',
        id: 'run-42',
        automationId: 'auto-1',
        threadKey: 'slack:T1:C1:111.222:U9'
      }
    })

    await runTriggerDelivery(
      {
        automations: [AUTOMATION],
        bots: [BOT],
        webhook: async () => false,
        run: async (automationId, event) => {
          runs.push({ automationId, event })
          return { id: 'run-42' }
        },
        triggers: pipeline
      },
      slackDelivery()
    )
    expect(runs).toHaveLength(1)
    expect(await ledger.list()).toHaveLength(1)
  })

  it('records a delivery whose rule is gone as skipped without running', async () => {
    const ledger = TriggerLedger.open(':memory:')
    ledgers.push(ledger)
    const pipeline = new TriggerPipeline({
      ledger,
      mode: () => 'shadow',
      isAllowlisted: connectorTriggerAllowlisted,
      now: () => 6_000
    })
    let ran = false
    const accepted = await runTriggerDelivery(
      {
        automations: [],
        bots: [BOT],
        webhook: async () => false,
        run: async () => {
          ran = true
          return { id: 'run-42' }
        },
        triggers: pipeline
      },
      slackDelivery()
    )
    expect(accepted).toBe(false)
    expect(ran).toBe(false)
    const [trigger] = await ledger.list()
    expect(trigger).toMatchObject({ status: 'skipped' })
    expect((await ledger.attemptsOf(trigger!.id))[0]).toMatchObject({
      status: 'skipped',
      reason: 'no_rule'
    })
  })

  it('runs the legacy path when the ledger cannot be written', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trigger-ledger-unwritable-'))
    dirs.push(dir)
    const blocker = join(dir, 'not-a-directory')
    writeFileSync(blocker, 'x')
    const ledger = TriggerLedger.open(join(blocker, 'triggers.jsonl'))
    ledgers.push(ledger)
    const pipeline = new TriggerPipeline({
      ledger,
      mode: () => 'shadow',
      isAllowlisted: connectorTriggerAllowlisted,
      now: () => 6_000
    })
    const runs: string[] = []
    const accepted = await runTriggerDelivery(
      {
        automations: [AUTOMATION],
        bots: [BOT],
        webhook: async () => false,
        run: async (automationId) => {
          runs.push(automationId)
          return { id: 'run-legacy' }
        },
        triggers: pipeline
      },
      slackDelivery()
    )
    expect(accepted).toBe(true)
    expect(runs).toEqual(['auto-1'])
  })
})
