import type { SqlAgentSessionJournal as AgentSessionJournal } from '../../agent-session-journal/journal-sql-store'
import type {
  StructuredAgentSessionHostDeps,
  StructuredAgentSessionHostSession
} from '../host/structured-agent-session-host-types'
import { hostStructuredAgentSessionCurrentWork } from '../observations/structured-agent-session-host-current-work'
import { structuredAgentSessionCommandRunning } from '../operations/structured-agent-session-command-turn'
import type { StructuredAgentSessionDeliveryOrder } from './structured-agent-session-delivery-order'
import { selectableStructuredSubmission } from './structured-agent-session-input-selection'

export function createHostDeliveryAfterCommit(input: {
  deps: StructuredAgentSessionHostDeps
  sessions: ReadonlyMap<string, StructuredAgentSessionHostSession>
  serialize: <T>(sessionId: string, task: () => Promise<T>) => Promise<T>
  deliveryOrder: StructuredAgentSessionDeliveryOrder
  commitPendingProviderSwitch: (sessionId: string) => Promise<boolean>
  wakeLoop: (sessionId: string) => void
  /** Observe the commit even when the wake below is coalesced; used by the post-turn stall watch. */
  onCommit?: (sessionId: string) => void
}) {
  const wakesQueued = new Set<string>()
  return (sessionId: string, journal: AgentSessionJournal): void => {
    input.onCommit?.(sessionId)
    if (wakesQueued.has(sessionId)) {
      return
    }
    wakesQueued.add(sessionId)
    void input
      .serialize(sessionId, async () => {
        wakesQueued.delete(sessionId)
        await input.deliveryOrder.reconcile(sessionId, journal)
        if (await input.commitPendingProviderSwitch(sessionId)) {
          return
        }
        const work = await hostStructuredAgentSessionCurrentWork(
          { store: input.deps.store, sessions: input.sessions },
          sessionId
        )
        if (
          work &&
          !structuredAgentSessionCommandRunning(work) &&
          (await selectableStructuredSubmission(journal, work))
        ) {
          input.wakeLoop(sessionId)
        }
      })
      .catch((error: unknown) => {
        wakesQueued.delete(sessionId)
        input.deps.logger.warn('waking the delivery loop after a commit failed', {
          scope: 'delivery-wake',
          sessionId,
          error
        })
      })
  }
}
