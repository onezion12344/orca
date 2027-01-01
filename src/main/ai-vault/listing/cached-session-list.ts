import {
  clearAiVaultBackgroundRestartCircuit,
  resetAiVaultScannerBackgroundForTests,
  scanAiVaultSessionsInBackground
} from '../scan-service/session-scanner-background'
import {
  carryOverUnconfirmedWslSessions,
  resetAiVaultWslSessionCarryover,
  startAiVaultWslSessionScan
} from './ai-vault-wsl-session-carryover'
import {
  isAiVaultScanCancelledError,
  type AiVaultListArgs,
  type AiVaultListResult
} from '#shared/ai-vault/contracts/ai-vault-types'
import {
  aiVaultLocalScanKey,
  aiVaultLocalScanScopeKey
} from '#shared/ai-vault/scanning/ai-vault-local-scan-key'
import { AiVaultScanCoordinator } from '../scan-lifecycle/ai-vault-scan-coordinator'
import {
  resetAiVaultSessionSourcesForTests,
  resolveLocalAiVaultScanRoots
} from '../discovery/ai-vault-scan-roots'
import {
  archivedWorkerThreadsRevision,
  readArchivedWorkerThreadIds
} from '../../codex/history/archive/codex-archived-worker-threads'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  attachAiVaultScopeCwdAliases,
  resolveAiVaultScopeRealPaths
} from '../scope/session-scope-real-paths'
import {
  startLocalAiVaultScanProgress,
  type LocalAiVaultScanProgressHandle
} from '../scan-lifecycle/ai-vault-local-scan-progress'
import {
  aiVaultCachedDepthServes,
  requestedAiVaultSessionDepth,
  truncateAiVaultListResult,
  type AiVaultSessionDepth
} from '#shared/ai-vault/scanning/ai-vault-session-depth'
import { BoundedTtlCache } from '#shared/collections/bounded-ttl-cache'
import { errorMessage } from '#shared/errors/error-message'

// Desktop and runtime RPC share this cache to avoid duplicate scans when mobile and desktop open together.
const AI_VAULT_CACHE_TTL_MS = 60_000
// Why several: readers with other scopes (a plugin, the mobile app) must not evict the panel's list.
const AI_VAULT_CACHE_MAX_ENTRIES = 4
// Count alone lets four large histories pin tens of MB each; still admit one whole list per scope.
const AI_VAULT_LIST_CACHE_MAX_BYTES = 64 * 1024 * 1024

export class AiVaultLocalScanError extends Error {
  constructor(
    readonly scanId: string,
    readonly original: unknown
  ) {
    super(errorMessage(original))
  }
}

type CachedAiVaultList = {
  key: string
  depth: AiVaultSessionDepth
  result: AiVaultListResult
  archivedThreadsRevision: number
}

/** Retained heap for one list, walked once per cached scan instead of serializing its whole body. */
function estimateAiVaultListResultBytes(result: AiVaultListResult): number {
  const stack: unknown[] = [result]
  let bytes = 0
  while (stack.length > 0) {
    const value = stack.pop()
    bytes += 16
    if (typeof value === 'string') {
      bytes += value.length * 2
    } else if (Array.isArray(value)) {
      for (const child of value) {
        stack.push(child)
      }
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        bytes += key.length * 2
        stack.push(child)
      }
    }
  }
  return Math.min(bytes, Number.MAX_SAFE_INTEGER)
}

function aiVaultListCacheMaxBytes(): number {
  const raw = process.env.ORCA_AI_VAULT_LIST_CACHE_MAX_BYTES
  const parsed = raw === undefined ? Number.NaN : Number(raw)
  return Number.isSafeInteger(parsed) && parsed > 0
    ? Math.min(parsed, 512 * 1024 * 1024)
    : AI_VAULT_LIST_CACHE_MAX_BYTES
}

const cachedLists = new BoundedTtlCache<string, CachedAiVaultList>({
  maxEntries: AI_VAULT_CACHE_MAX_ENTRIES,
  maxBytes: aiVaultListCacheMaxBytes(),
  sizeOf: (entry) => estimateAiVaultListResultBytes(entry.result),
  defaultTtlMs: AI_VAULT_CACHE_TTL_MS
})
let scanCoordinator = new AiVaultScanCoordinator()
// Reject cache writes from scans that began before invalidation, or late results can resurrect deleted sessions.
let cacheGeneration = 0
// Advances on each forced refresh, so a scan that began before one cannot cache its older result.
let forcedRefreshEpoch = 0

export async function listAiVaultSessions(
  args?: AiVaultListArgs,
  options: { signal?: AbortSignal } = {}
): Promise<AiVaultListResult> {
  const key = aiVaultLocalScanScopeKey(args)
  const depth = requestedAiVaultSessionDepth(args)
  const scanKey = aiVaultLocalScanKey(args)
  if (args?.force === true) {
    clearAiVaultBackgroundRestartCircuit()
  }
  // A full list for the same paths holds every row a scope-only one would, so All -> Project needs no rescan.
  const fullKey = args?.scopeOnly ? aiVaultLocalScanScopeKey({ ...args, scopeOnly: false }) : key
  const cachedList =
    args?.force === true ? undefined : servingCachedList([key, fullKey], depth, args)
  if (cachedList) {
    return truncateAiVaultListResult(cachedList.result, depth, args?.scopePaths)
  }
  // Capture before the coordinator's start microtask so intervening invalidation still rejects the result.
  const startGeneration = cacheGeneration
  const startForcedRefresh = forcedRefreshEpoch
  const wslScan = startAiVaultWslSessionScan()
  let progress: LocalAiVaultScanProgressHandle | null = null
  return scanCoordinator.run({
    // Isolate invalidated scans without changing the key used by progress readers.
    key: JSON.stringify({ scanKey, generation: startGeneration }),
    force: args?.force,
    signal: options.signal,
    onCreate: (scanId) => {
      progress = startLocalAiVaultScanProgress(scanKey, scanId)
    },
    onError: () => progress?.fail(),
    onReject: (error, scanId) =>
      isAiVaultScanCancelledError(error) ? error : new AiVaultLocalScanError(scanId, error),
    start: async (scanSignal, scanId) => {
      const scanProgress = progress
      if (!scanProgress) {
        throw new Error('Local scan progress was not created.')
      }
      const scope = await resolveAiVaultScopeRealPaths(args?.scopePaths ?? [])
      const { roots, wslConfirmed } = await resolveLocalAiVaultScanRoots({
        includeAntigravitySummaryReaders: true,
        includeAntigravityIdeSessions: args?.includeAntigravityIdeSessions === true
      })
      const archivedThreadsRevision = archivedWorkerThreadsRevision()
      const archivedCodexThreadIds = await readArchivedWorkerThreadIds().then(
        (ids) => [...ids],
        (error: unknown) => {
          console.warn('[ai-vault] could not read the Codex workers Orca archived', error)
          return undefined
        }
      )
      const scanProgressWithAliases: LocalAiVaultScanProgressHandle = {
        ...scanProgress,
        partialSessions: (sessions) => {
          const aliased = attachAiVaultScopeCwdAliases(
            { sessions, issues: [], scannedAt: '' },
            scope
          ).sessions
          scanProgress.partialSessions?.(aliased)
        }
      }
      const scanned = await scanAiVaultSessionsInBackground(
        {
          includeAntigravityIdeSessions: args?.includeAntigravityIdeSessions,
          includeArchived: args?.includeArchived,
          limit: args?.limit,
          unlimited: args?.unlimited,
          scopePaths: args?.scopePaths ? scope.scanScopePaths : undefined,
          scopeOnly: args?.scopeOnly,
          ...roots,
          // Listing only: search has no conversation to index in these sessions.
          cursorAcpSessions: getStructuredAgentSessionHost()
            ? (
                await import('../structured-sessions/cursor-chat-acp-sessions')
              ).cursorChatAcpSessions()
            : undefined,
          archivedCodexThreadIds
        },
        scanSignal,
        scanProgressWithAliases
      )
      const result = carryOverUnconfirmedWslSessions(
        key,
        { ...attachAiVaultScopeCwdAliases(scanned, scope), scanId },
        wslConfirmed,
        wslScan
      )
      // Return pre-invalidation results to their caller, but never repopulate the cache with them.
      const preparingWslReader =
        result.wslReaderPreparing === true ||
        result.issues.some((issue) => issue.messageCode === 'openCodeWslReaderPreparing')
      if (
        !scanSignal.aborted &&
        startGeneration === cacheGeneration &&
        startForcedRefresh === forcedRefreshEpoch
      ) {
        const current = cachedLists.get(key)
        if (
          args?.force === true ||
          !current ||
          current.archivedThreadsRevision !== archivedWorkerThreadsRevision() ||
          !aiVaultCachedDepthServes(current.depth, depth, args?.scopePaths)
        ) {
          // A forced refresh supersedes every list: an older one for another scope (the
          // scope-only view a full list also serves) must not be served after it.
          if (args?.force === true) {
            forgetAllCachedLists()
            forcedRefreshEpoch++
          }
          // An archive during the scan can move a worker out of sight of both folders it read.
          const sawArchivedThreads =
            archivedCodexThreadIds !== undefined &&
            archivedThreadsRevision === archivedWorkerThreadsRevision()
          if (!preparingWslReader && sawArchivedThreads) {
            rememberCachedList({ key, depth, result, archivedThreadsRevision })
          }
        }
      }
      return result
    }
  })
}

/** The fresh entry for the first key that serves this depth; a hit becomes the most recent. */
function servingCachedList(
  keys: readonly string[],
  depth: AiVaultSessionDepth,
  args: AiVaultListArgs | undefined
): CachedAiVaultList | undefined {
  for (const key of keys) {
    // get() drops an expired entry and marks a hit most recently used.
    const entry = cachedLists.get(key)
    if (
      entry &&
      entry.archivedThreadsRevision === archivedWorkerThreadsRevision() &&
      aiVaultCachedDepthServes(entry.depth, depth, args?.scopePaths)
    ) {
      return entry
    }
  }
  return undefined
}

function forgetAllCachedLists(): void {
  cachedLists.clear()
}

function rememberCachedList(entry: CachedAiVaultList): void {
  // A list over the byte budget is served but not cached; the next request rescans instead.
  cachedLists.set(entry.key, entry, AI_VAULT_CACHE_TTL_MS)
}

export function aiVaultSessionListCacheGeneration(): number {
  return cacheGeneration
}

// Invalidate cached results and disarm in-flight cache writes after deletion.
export function invalidateAiVaultSessionListCache(): void {
  cacheGeneration++
  forgetAllCachedLists()
  // A deleted WSL session must not come back as a carried-over row.
  resetAiVaultWslSessionCarryover()
}

export function resetAiVaultSessionListCacheForTests(): void {
  invalidateAiVaultSessionListCache()
  scanCoordinator = new AiVaultScanCoordinator()
  resetAiVaultSessionSourcesForTests()
  resetAiVaultScannerBackgroundForTests()
}
