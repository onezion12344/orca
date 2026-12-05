import type { AvatarImageAgent } from './avatar-generation/avatar-generation-contract'
import type { BotCreatePolicy } from './bots/bot-create-policy'

/** Settings › Bots. */
export type BotsGlobalSettings = {
  /** Bots (Settings › Bots), on unless turned off. Off hides every bot surface and skips bot runs; bot folders stay on disk. */
  botsEnabled?: boolean
  /** Whether a bot may create another bot directly, only under a parent in its own subtree (`orca bot create --under`). Off (absent), bots can only propose one on the owner's card. */
  botCreatePolicy?: BotCreatePolicy
  /** New Home Chat starts without asking, once the owner ticked Don't ask again. */
  skipNewHomeChatConfirm?: boolean
  /** The sidebar's first-bot card stays hidden once Skip or its menu's Hide from sidebar was picked. */
  botsOnboardingCardHidden?: boolean
  /** The agent the avatar Generate tab used last; it opens on that agent while it can still run. */
  avatarGenerationAgent?: AvatarImageAgent
  /** The description that made a bot's saved picture, by `host|bot|avatar`; shown as its caption. */
  generatedAvatarDescriptions?: Record<string, string>
}
