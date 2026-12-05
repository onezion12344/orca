// Whether a bot may create another bot directly, and how far its scope reaches: only under a parent in
// its own subtree, never upward and never a global bot (those stay the owner's, from a create card).
import type { Bot } from '../bot-types'
import type { GlobalSettings } from '../settings/global-settings-types'

export const BOT_CREATE_POLICIES = ['off', 'under-parent'] as const
export type BotCreatePolicy = (typeof BOT_CREATE_POLICIES)[number]

export function isBotCreatePolicy(value: string): value is BotCreatePolicy {
  return BOT_CREATE_POLICIES.some((policy) => policy === value)
}

export const BOT_CREATE_POLICY_OFF_REFUSAL =
  'Bots can’t create bots. Your owner can allow scoped creation (orca bot create --under <parent>) in Settings › Bots.'

export const BOT_CREATE_GLOBAL_REFUSAL =
  'A bot creates a bot only with --under <parent>; a global bot stays your owner’s, from a create card.'

/** The owner's policy; a profile saved before it reads as off. */
export function botCreatePolicyOf(
  settings: Pick<GlobalSettings, 'botCreatePolicy'> | null | undefined
): BotCreatePolicy {
  return settings?.botCreatePolicy === 'under-parent' ? 'under-parent' : 'off'
}

type BotParentNode = Pick<Bot, 'id' | 'name' | 'parentBotId'>

/** The bots from the root down to `botId`, or null when it is missing or its chain loops. */
export function botParentChain(
  bots: readonly BotParentNode[],
  botId: string
): BotParentNode[] | null {
  const byId = new Map(bots.map((bot) => [bot.id, bot]))
  if (!byId.has(botId)) {
    return null
  }
  const chain: BotParentNode[] = []
  const seen = new Set<string>()
  let current = byId.get(botId)
  while (current) {
    if (seen.has(current.id)) {
      return null
    }
    seen.add(current.id)
    chain.unshift(current)
    if (current.parentBotId && !byId.has(current.parentBotId)) {
      return null
    }
    current = current.parentBotId ? byId.get(current.parentBotId) : undefined
  }
  return chain
}

/** Whether `candidateId` is `ancestorId` or one of its descendants. */
export function botInSubtree(
  bots: readonly BotParentNode[],
  ancestorId: string,
  candidateId: string
): boolean {
  return botParentChain(bots, candidateId)?.some((bot) => bot.id === ancestorId) ?? false
}

export type BotCreateParent =
  | { ok: true; parent: BotParentNode; parentChain: string[] }
  | { ok: false; refusal: string }

/** The bot a create names by id or name (`id:<id>`, `name:<name>`, or either bare). */
export function resolveBotParent(
  bots: readonly BotParentNode[],
  selector: string
): BotCreateParent {
  const value = selector.replace(/^(id|name):/, '')
  const matches = bots.filter((bot) =>
    selector.startsWith('id:')
      ? bot.id === value
      : selector.startsWith('name:')
        ? bot.name === value
        : bot.id === value || bot.name.toLowerCase() === value.toLowerCase()
  )
  if (matches.length === 0) {
    return { ok: false, refusal: `No bot named ${selector} to create under.` }
  }
  if (matches.length > 1) {
    return { ok: false, refusal: `More than one bot is named ${selector}; pass id:<id>.` }
  }
  const parent = matches[0]!
  const chain = botParentChain(bots, parent.id)
  if (!chain) {
    return { ok: false, refusal: 'That bot is in a broken parent chain; its owner must repair it.' }
  }
  return { ok: true, parent, parentChain: chain.map((bot) => bot.id) }
}

/** The parent a bot may create under: its own subtree only, so no bot can climb or escape sideways. */
export function resolveBotCreateScope(
  bots: readonly BotParentNode[],
  callerBotId: string,
  selector: string
): BotCreateParent {
  const resolved = resolveBotParent(bots, selector)
  if (!resolved.ok) {
    return resolved
  }
  if (!resolved.parentChain.includes(callerBotId)) {
    return {
      ok: false,
      refusal: `${resolved.parent.name} is outside your subtree. A bot can only create bots under itself.`
    }
  }
  return resolved
}

/** Whether a bot's own create may proceed: policy on, a parent named, and that parent in its subtree. */
export function botDirectCreateCheck(
  bots: readonly BotParentNode[],
  callerBotId: string,
  settings: Pick<GlobalSettings, 'botCreatePolicy'> | null | undefined,
  under: string | undefined
): BotCreateParent {
  if (botCreatePolicyOf(settings) !== 'under-parent') {
    return { ok: false, refusal: BOT_CREATE_POLICY_OFF_REFUSAL }
  }
  if (under === undefined) {
    return { ok: false, refusal: BOT_CREATE_GLOBAL_REFUSAL }
  }
  return resolveBotCreateScope(bots, callerBotId, under)
}
