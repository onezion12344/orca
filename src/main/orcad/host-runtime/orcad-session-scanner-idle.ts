import { isWslHostOrcadProcess } from '../../wsl/filesystem/wsl-guest-windows-drive-path'
import { sessionScannerIdleTimeoutForMemory } from './orcad-session-scanner-idle-policy'

export * from './orcad-session-scanner-idle-policy'

export function orcadSessionScannerIdleTimeoutMs(
  isWslHost: () => boolean = isWslHostOrcadProcess,
  constrainedMemoryBytes: number = process.constrainedMemory()
): number | null {
  return sessionScannerIdleTimeoutForMemory(isWslHost(), constrainedMemoryBytes)
}

/** Loads the scanner spawn module only when this host overrides its idle timeout. */
export async function applyOrcadSessionScannerIdleTimeout(): Promise<void> {
  const timeoutMs = orcadSessionScannerIdleTimeoutMs()
  if (timeoutMs !== null) {
    const { setAiVaultServiceIdleTimeoutMs } =
      await import('../../ai-vault/scan-service/session-scanner-service-spawn')
    setAiVaultServiceIdleTimeoutMs(timeoutMs)
  }
}
