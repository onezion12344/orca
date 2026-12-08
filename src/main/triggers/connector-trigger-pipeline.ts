// Opens the connector's Trigger ledger next to this host's other bot files. A ledger that cannot
// open returns null, and runTriggerDelivery also falls back when a write fails, so a broken ledger
// never stops bots working.
import { join } from 'node:path'
import { triggerGateMode } from '../../shared/triggers/trigger-eval-gate'
import { connectorTriggerAllowlisted } from './connector-trigger-source'
import { TriggerLedger } from './trigger-ledger'
import { TriggerPipeline } from './trigger-pipeline'

export const TRIGGER_LEDGER_FILE = 'triggers.jsonl'

export function openConnectorTriggerPipeline(userDataPath: string): TriggerPipeline | null {
  try {
    const ledger = TriggerLedger.open(join(userDataPath, TRIGGER_LEDGER_FILE))
    return new TriggerPipeline({
      ledger,
      mode: () => triggerGateMode(),
      isAllowlisted: connectorTriggerAllowlisted
    })
  } catch (error) {
    console.warn(
      '[triggers] could not open the trigger ledger; inbound triggers run ungated',
      error
    )
    return null
  }
}
