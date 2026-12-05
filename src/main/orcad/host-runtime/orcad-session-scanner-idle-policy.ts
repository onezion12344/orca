/** WSL hosts hold a per-distro memory budget; a retire there costs the next scan ~1.5x on a big history. */
export const WSL_HOST_SESSION_SCANNER_IDLE_TIMEOUT_MS = 3 * 60_000

/** A runtime this small shares its cgroup with agents and builds, so an idle scanner's heap is worth reclaiming. */
export const CONSTRAINED_HOST_MEMORY_BYTES = 12 * 1024 ** 3
export const CONSTRAINED_HOST_SESSION_SCANNER_IDLE_TIMEOUT_MS = 3 * 60_000

/** SSH hosts keep the 10-minute default unless their cgroup is small enough to notice the idle scanner. */
export function sessionScannerIdleTimeoutForMemory(
  isWsl: boolean,
  constrainedMemoryBytes: number
): number | null {
  if (isWsl) {
    return WSL_HOST_SESSION_SCANNER_IDLE_TIMEOUT_MS
  }
  if (constrainedMemoryBytes <= 0 || constrainedMemoryBytes > CONSTRAINED_HOST_MEMORY_BYTES) {
    return null
  }
  return CONSTRAINED_HOST_SESSION_SCANNER_IDLE_TIMEOUT_MS
}
