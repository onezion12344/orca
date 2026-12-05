// Set synchronously once the host commits to shutting down (Electron will-quit, orcad shutdown admission).
let hostShuttingDown = false
// A headless runtime stopped by its host (systemd SIGTERM, reboot, OOM unit stop) is not a person
// quitting Orca. SIGINT stays a person's stop; SIGHUP may be a hangup the runtime survives.
let hostStopSignal = false

export function markHostShuttingDown(signal?: string): void {
  hostShuttingDown = true
  if (signal === 'SIGTERM') {
    hostStopSignal = true
  }
}

export function isHostShuttingDown(): boolean {
  return hostShuttingDown
}

export function markHostStopSignal(): void {
  hostStopSignal = true
}

export function isHostStopSignal(): boolean {
  return hostStopSignal
}
