// A provider can take a handed-over send into its own queue and never start it; the host may only
// settle one it reported as queued.

import type { StructuredAgentSessionAdapterControls } from './structured-agent-session-adapter-account'

export type UnstartedIds = readonly string[]

/** Sends a provider took into its queue without starting; `queued` is its proof, `unknown` lacks it. */
export type UnstartedSends = {
  unstartedSends?(sessionId: string): ReadonlyMap<string, 'queued' | 'unknown'> | undefined
  /** Settle sends proven never started; resume returns their queued cards to the queue. */
  abandonUnstartedSends?(id: string, ids: UnstartedIds, resume: boolean): Promise<UnstartedIds>
}

/** The adapter surface every provider shares plus the sends the host may reclaim after a stall. */
export type StructuredAgentSessionAdapterBase = StructuredAgentSessionAdapterControls &
  UnstartedSends
