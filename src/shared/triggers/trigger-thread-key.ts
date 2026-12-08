// A trigger's thread key names the external conversation it arrived in (`source:externalId`): a
// Slack thread, a GitHub pull request, a Linear issue. It is the reference execution records carry.
export const TRIGGER_THREAD_SOURCES = ['slack', 'discord', 'linear', 'github'] as const
export type TriggerThreadSource = (typeof TRIGGER_THREAD_SOURCES)[number]

export type TriggerThreadKey = { source: TriggerThreadSource; externalId: string }

const MAX_EXTERNAL_ID = 512

/** Null for a source with no thread (a webhook), an empty id, or one too long to store. */
export function triggerThreadKeyOf(source: string, externalId: string): string | null {
  const known = TRIGGER_THREAD_SOURCES.find((entry) => entry === source)
  const id = externalId.trim()
  if (!known || !id || id.length > MAX_EXTERNAL_ID) {
    return null
  }
  // GitHub names are case-insensitive, so one thread has one spelling.
  return `${known}:${known === 'github' ? id.toLowerCase() : id}`
}

export function threadKeyOfConversation(conversation: {
  source: string
  externalId: string
}): string | null {
  return triggerThreadKeyOf(conversation.source, conversation.externalId)
}

export function parseTriggerThreadKey(value: string): TriggerThreadKey | null {
  const match = /^([a-z]+):(.+)$/.exec(value.trim())
  if (!match) {
    return null
  }
  const source = TRIGGER_THREAD_SOURCES.find((entry) => entry === match[1])
  const externalId = match[2]?.trim()
  if (!source || !externalId || externalId.length > MAX_EXTERNAL_ID) {
    return null
  }
  return { source, externalId: source === 'github' ? externalId.toLowerCase() : externalId }
}
