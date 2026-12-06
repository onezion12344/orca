// A thread key names an external conversation (`source:externalId`) that a bot item follows: a Slack
// thread, a GitHub pull request, a Linear issue. One open item owns a key, so a follow-up there can
// reach that item's worker without asking the bot to triage it again.
export const THREAD_KEY_SOURCES = ['slack', 'discord', 'linear', 'github'] as const
export type ThreadKeySource = (typeof THREAD_KEY_SOURCES)[number]

export type ThreadKey = { source: ThreadKeySource; externalId: string }

const MAX_EXTERNAL_ID = 512
const SOURCE = new RegExp(`^(${THREAD_KEY_SOURCES.join('|')}):(.+)$`)

/** `source:externalId`; the external id may itself contain colons (a GitHub ref does). GitHub names
 *  are case-insensitive, so one thread key has one spelling, as connector places do. */
export function threadKeyOf(source: string, externalId: string): string {
  return `${source}:${source === 'github' ? externalId.toLowerCase() : externalId}`
}

export function parseThreadKey(value: string): ThreadKey | null {
  const match = SOURCE.exec(value.trim())
  if (!match) {
    return null
  }
  const source = THREAD_KEY_SOURCES.find((entry) => entry === match[1])
  const externalId = match[2]?.trim()
  if (!source || !externalId || externalId.length > MAX_EXTERNAL_ID) {
    return null
  }
  return { source, externalId: source === 'github' ? externalId.toLowerCase() : externalId }
}

export function threadKeyOfConversation(conversation: {
  source: string
  externalId: string
}): string | null {
  return parseThreadKey(threadKeyOf(conversation.source, conversation.externalId))
    ? threadKeyOf(conversation.source, conversation.externalId)
    : null
}
