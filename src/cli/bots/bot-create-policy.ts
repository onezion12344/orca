import {
  BOT_CREATE_POLICIES,
  botCreatePolicyOf,
  isBotCreatePolicy,
  type BotCreatePolicy
} from '../../shared/bots/bot-create-policy'
import { readInjectedAgentSessionId } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'

type SettingsReply = { settings: { botCreatePolicy?: BotCreatePolicy } }

function policyFlag(value: string | undefined): BotCreatePolicy | undefined {
  if (value === undefined) {
    return undefined
  }
  if (!isBotCreatePolicy(value)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--policy is one of: ${BOT_CREATE_POLICIES.join(', ')}`
    )
  }
  return value
}

/** `orca bot create-policy`: show or set whether a bot may create a bot under its own subtree. */
export const BOT_CREATE_POLICY_HANDLERS: Record<string, CommandHandler> = {
  'bot create-policy': async ({ flags, client, json }) => {
    const policy = policyFlag(getOptionalStringFlag(flags, 'policy'))
    if (policy === undefined) {
      const response = await client.call<SettingsReply>('settings.get')
      printResult(
        response,
        json,
        (value) => `Bot creation policy: ${botCreatePolicyOf(value.settings)}`
      )
      return
    }
    // The policy is the owner's switch; a bot asking through its own CLI must not flip it.
    if (readInjectedAgentSessionId()) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Only your owner sets this, outside a bot’s chat.'
      )
    }
    const response = await client.call<SettingsReply>('settings.update', {
      botCreatePolicy: policy
    })
    printResult(
      response,
      json,
      (value) => `Bot creation policy set to ${botCreatePolicyOf(value.settings)}.`
    )
  }
}
