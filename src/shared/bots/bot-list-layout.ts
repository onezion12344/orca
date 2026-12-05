// The Bots section's sidebar-only groups, hiding and folds. Bots keep their identity and store;
// this layout only decides where a row is drawn, so the CLI, orchestration and automations ignore it.

export type BotListGroup = {
  id: string
  name: string
  /** Members fold under the heading until it is opened again. */
  collapsed: boolean
}

export type BotListLayout = {
  /** In the order the headings sit under the main list. */
  groups: BotListGroup[]
  /** Host-qualified bot key (`hostId/id`) -> group id. */
  botGroups: Record<string, string>
  /** Host-qualified bot keys left out of the main list; they stay selectable everywhere else. */
  hiddenBotKeys: string[]
  /** While true, hidden bots list under a Hidden heading so they can be shown again. */
  showHidden: boolean
}

export const BOT_LIST_GROUP_NAME_MAX_LENGTH = 60
export const BOT_LIST_GROUPS_MAX = 50
export const BOT_LIST_HIDDEN_MAX = 500

export const DEFAULT_BOT_LIST_LAYOUT: BotListLayout = {
  groups: [],
  botGroups: {},
  hiddenBotKeys: [],
  showHidden: false
}

/** A heading's name as saved: trimmed, never empty, capped. */
export function normalizeBotListGroupName(value: string): string {
  return value.trim().slice(0, BOT_LIST_GROUP_NAME_MAX_LENGTH)
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** Saved or relayed layout, any missing or unknown field read as its default. */
export function normalizeBotListLayout(value: unknown): BotListLayout {
  const saved: Record<string, unknown> =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  const groups: BotListGroup[] = []
  const seenGroupIds = new Set<string>()
  if (Array.isArray(saved.groups)) {
    for (const item of saved.groups) {
      if (groups.length >= BOT_LIST_GROUPS_MAX) {
        break
      }
      if (typeof item !== 'object' || item === null) {
        continue
      }
      const group = item as Record<string, unknown>
      const id = stringOrNull(group.id)
      const name = typeof group.name === 'string' ? normalizeBotListGroupName(group.name) : ''
      if (!id || !name || seenGroupIds.has(id)) {
        continue
      }
      seenGroupIds.add(id)
      groups.push({ id, name, collapsed: group.collapsed === true })
    }
  }
  const groupIds = new Set(groups.map((group) => group.id))
  const botGroups: Record<string, string> = {}
  if (
    typeof saved.botGroups === 'object' &&
    saved.botGroups !== null &&
    !Array.isArray(saved.botGroups)
  ) {
    for (const [botKey, groupId] of Object.entries(saved.botGroups)) {
      // A missing group ungroups its bots rather than inventing a heading.
      if (botKey && typeof groupId === 'string' && groupIds.has(groupId)) {
        botGroups[botKey] = groupId
      }
    }
  }
  const hiddenBotKeys: string[] = []
  const seenHidden = new Set<string>()
  if (Array.isArray(saved.hiddenBotKeys)) {
    for (const key of saved.hiddenBotKeys) {
      if (hiddenBotKeys.length >= BOT_LIST_HIDDEN_MAX) {
        break
      }
      if (typeof key === 'string' && key && !seenHidden.has(key)) {
        seenHidden.add(key)
        hiddenBotKeys.push(key)
      }
    }
  }
  return { groups, botGroups, hiddenBotKeys, showHidden: saved.showHidden === true }
}

/** Adds a heading at the end; a duplicate id or an empty name changes nothing. */
export function addBotListGroup(
  layout: BotListLayout,
  group: { id: string; name: string }
): BotListLayout {
  const name = normalizeBotListGroupName(group.name)
  if (
    !name ||
    !group.id ||
    layout.groups.length >= BOT_LIST_GROUPS_MAX ||
    layout.groups.some((saved) => saved.id === group.id)
  ) {
    return layout
  }
  return { ...layout, groups: [...layout.groups, { id: group.id, name, collapsed: false }] }
}

export function renameBotListGroup(layout: BotListLayout, id: string, name: string): BotListLayout {
  const normalized = normalizeBotListGroupName(name)
  if (!normalized) {
    return layout
  }
  let changed = false
  const groups = layout.groups.map((group) => {
    if (group.id !== id || group.name === normalized) {
      return group
    }
    changed = true
    return { ...group, name: normalized }
  })
  return changed ? { ...layout, groups } : layout
}

/** Dropping a heading returns its bots to the main list; the bots themselves are untouched. */
export function deleteBotListGroup(layout: BotListLayout, id: string): BotListLayout {
  if (!layout.groups.some((group) => group.id === id)) {
    return layout
  }
  const botGroups = Object.fromEntries(
    Object.entries(layout.botGroups).filter(([, groupId]) => groupId !== id)
  )
  return { ...layout, groups: layout.groups.filter((group) => group.id !== id), botGroups }
}

export function setBotListGroupCollapsed(
  layout: BotListLayout,
  id: string,
  collapsed: boolean
): BotListLayout {
  let changed = false
  const groups = layout.groups.map((group) => {
    if (group.id !== id || group.collapsed === collapsed) {
      return group
    }
    changed = true
    return { ...group, collapsed }
  })
  return changed ? { ...layout, groups } : layout
}

/** Null moves a bot out of its group; an unknown group also leaves it ungrouped. */
export function setBotListBotGroup(
  layout: BotListLayout,
  botKey: string,
  groupId: string | null
): BotListLayout {
  const botGroups = { ...layout.botGroups }
  if (!groupId || !layout.groups.some((group) => group.id === groupId)) {
    if (!Object.hasOwn(botGroups, botKey)) {
      return layout
    }
    delete botGroups[botKey]
    return { ...layout, botGroups }
  }
  if (botGroups[botKey] === groupId) {
    return layout
  }
  botGroups[botKey] = groupId
  return { ...layout, botGroups }
}

export function setBotListBotHidden(
  layout: BotListLayout,
  botKey: string,
  hidden: boolean
): BotListLayout {
  const isHidden = layout.hiddenBotKeys.includes(botKey)
  if (hidden === isHidden) {
    return layout
  }
  return {
    ...layout,
    hiddenBotKeys: hidden
      ? [...layout.hiddenBotKeys, botKey].slice(0, BOT_LIST_HIDDEN_MAX)
      : layout.hiddenBotKeys.filter((key) => key !== botKey)
  }
}

export function setBotListShowHidden(layout: BotListLayout, showHidden: boolean): BotListLayout {
  return layout.showHidden === showHidden ? layout : { ...layout, showHidden }
}

export function botListGroupOf(layout: BotListLayout, botKey: string): BotListGroup | null {
  const groupId = layout.botGroups[botKey]
  return groupId ? (layout.groups.find((group) => group.id === groupId) ?? null) : null
}

export function isBotListBotHidden(layout: BotListLayout, botKey: string): boolean {
  return layout.hiddenBotKeys.includes(botKey)
}

/** One row in the Bots section: bots can be grouped or hidden, room groups never are. */
export type BotListLayoutEntry = { id: string; kind: 'bot' | 'group' }

export type BotListGroupListing<E> = { group: BotListGroup; entries: E[] }

export type BotListProjection<E> = {
  /** Bots with no group, then room groups, in their arranged order. */
  ungrouped: E[]
  /** Every saved heading, empty ones included, in saved order. */
  groups: BotListGroupListing<E>[]
  /** Only while Show hidden bots is on. */
  hidden: E[]
}

/** Splits arranged entries into the main list, the group headings and the hidden list. */
export function projectBotListEntries<E extends BotListLayoutEntry>(
  entries: readonly E[],
  layout: BotListLayout
): BotListProjection<E> {
  const hiddenKeys = new Set(layout.hiddenBotKeys)
  const groupsById = new Map(layout.groups.map((group) => [group.id, group]))
  const membersByGroup = new Map<string, E[]>(layout.groups.map((group) => [group.id, []]))
  const ungrouped: E[] = []
  const hidden: E[] = []
  for (const entry of entries) {
    if (entry.kind !== 'bot') {
      ungrouped.push(entry)
    } else if (hiddenKeys.has(entry.id)) {
      hidden.push(entry)
    } else {
      const group = groupsById.get(layout.botGroups[entry.id] ?? '')
      if (group) {
        membersByGroup.get(group.id)!.push(entry)
      } else {
        ungrouped.push(entry)
      }
    }
  }
  return {
    ungrouped,
    groups: layout.groups.map((group) => ({
      group,
      entries: membersByGroup.get(group.id)!
    })),
    hidden: layout.showHidden ? hidden : []
  }
}

/** The entries the main list may draw: hidden bots stay out until Show hidden bots is on. */
export function listedBotListEntries<E extends BotListLayoutEntry>(
  entries: readonly E[],
  layout: BotListLayout
): E[] {
  if (layout.showHidden) {
    return [...entries]
  }
  const hiddenKeys = new Set(layout.hiddenBotKeys)
  return entries.filter((entry) => entry.kind !== 'bot' || !hiddenKeys.has(entry.id))
}
