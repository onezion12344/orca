import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const BOT_GATE_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'gate', 'report'],
    hidden: true,
    summary: "Aggregate the inbound gate's shadow decisions per connector over a period",
    usage: 'orca bot gate report [--since 3d] [--until <iso>] [--log <path>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'since', 'until', 'log'],
    notes: [
      'Reads the shadow log beside this computer’s Orca data (connector-inbound-gate.ndjson); message bodies are never recorded.',
      'Enforcement is off by default; set ORCA_CONNECTOR_INBOUND_GATE=enforce to refuse would-block messages, or off to stop recording.'
    ]
  }
]
