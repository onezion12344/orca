// A headless runtime stopped by its host (systemd SIGTERM, reboot, OOM unit stop) is not a person
// quitting Orca. SIGINT stays a person's stop; SIGHUP may be a hangup the runtime survives.
let hostStopRequested = false

export function markHostStopSignal(): void {
  hostStopRequested = true
}

export function isHostStopSignal(): boolean {
  return hostStopRequested
}
