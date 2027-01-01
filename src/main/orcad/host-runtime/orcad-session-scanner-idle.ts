import { join } from 'node:path'
import { getAppEnvironment } from '#shared/app-lifecycle/app-environment'
import { configureSessionParseCachePersistence } from '../../ai-vault/parse-cache/session-parse-cache-options'
import { isWslHostOrcadProcess } from '../../wsl/filesystem/wsl-guest-windows-drive-path'
import { sessionScannerIdleTimeoutForMemory } from './orcad-session-scanner-idle-policy'

export * from './orcad-session-scanner-idle-policy'

/** Non-WSL hosts keep the 5-minute default so active scans stay warm while idle hosts still retire. */
export function orcadSessionScannerIdleTimeoutMs(
  isWslHost: () => boolean = isWslHostOrcadProcess,
  constrainedMemoryBytes: number = process.constrainedMemory()
): number | null {
  return sessionScannerIdleTimeoutForMemory(isWslHost(), constrainedMemoryBytes)
}

/** Must run before anything can spawn the scanner; loads its spawn module only to override the idle timeout. */
export async function configureOrcadSessionScanner(userDataPath: string): Promise<void> {
  configureSessionParseCachePersistence({
    filePath: join(userDataPath, 'ai-vault', 'session-parse-cache.json'),
    appVersion: getAppEnvironment().getVersion()
  })
  const timeoutMs = orcadSessionScannerIdleTimeoutMs()
  if (timeoutMs !== null) {
    const { setAiVaultServiceIdleTimeoutMs } =
      await import('../../ai-vault/scan-service/session-scanner-service-spawn')
    setAiVaultServiceIdleTimeoutMs(timeoutMs)
  }
}
