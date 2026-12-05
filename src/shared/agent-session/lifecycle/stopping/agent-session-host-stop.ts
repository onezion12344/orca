import type { AgentSessionResumeTrigger } from '../resume/agent-session-resume-marker'

/**
 * A headless runtime stopped by its host (systemd SIGTERM, a reboot, or an OOM unit stop) is not a
 * person quitting Orca. Report the cut as a reboot so a client may continue it by itself.
 */
export function agentSessionOrcaStopCauseForRuntimeEnd(
  trigger: AgentSessionResumeTrigger,
  hostStopped: boolean
): AgentSessionResumeTrigger | 'reboot' {
  return trigger === 'quit' && hostStopped ? 'reboot' : trigger
}
