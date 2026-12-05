import { describe, expect, it } from 'vitest'
import {
  CONSTRAINED_HOST_MEMORY_BYTES,
  CONSTRAINED_HOST_SESSION_SCANNER_IDLE_TIMEOUT_MS,
  WSL_HOST_SESSION_SCANNER_IDLE_TIMEOUT_MS,
  sessionScannerIdleTimeoutForMemory
} from './orcad-session-scanner-idle-policy'

const GIB = 1024 ** 3

describe('sessionScannerIdleTimeoutForMemory', () => {
  it('retires an idle scanner on a memory-constrained host', () => {
    expect(sessionScannerIdleTimeoutForMemory(false, 8 * GIB)).toBe(
      CONSTRAINED_HOST_SESSION_SCANNER_IDLE_TIMEOUT_MS
    )
    expect(sessionScannerIdleTimeoutForMemory(false, CONSTRAINED_HOST_MEMORY_BYTES)).toBe(
      CONSTRAINED_HOST_SESSION_SCANNER_IDLE_TIMEOUT_MS
    )
  })

  it('keeps the scanner for an unconstrained or roomy host', () => {
    expect(sessionScannerIdleTimeoutForMemory(false, 64 * GIB)).toBeNull()
    // 0 means Node reported no cgroup memory limit.
    expect(sessionScannerIdleTimeoutForMemory(false, 0)).toBeNull()
  })

  it('always retires a WSL host scanner', () => {
    expect(sessionScannerIdleTimeoutForMemory(true, 64 * GIB)).toBe(
      WSL_HOST_SESSION_SCANNER_IDLE_TIMEOUT_MS
    )
  })
})
