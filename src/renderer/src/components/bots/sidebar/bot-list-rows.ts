import { useMemo } from 'react'
import {
  projectBotListEntries,
  type BotListGroup,
  type BotListLayout,
  type BotListLayoutEntry,
  type BotListProjection
} from '#shared/bots/sidebar/bot-list-layout'

/** One drawn row: a bot or room's own row, a group heading, or the Hidden heading. */
export type BotListRow<E extends BotListLayoutEntry> =
  | { kind: 'entry'; id: string; entry: E }
  | { kind: 'list-group'; id: string; group: BotListGroup; count: number }
  | { kind: 'list-hidden'; id: 'list-hidden'; count: number }

/** The main list, then each heading (members folded when collapsed), then the Hidden list. */
export function botListRows<E extends BotListLayoutEntry>(
  projection: BotListProjection<E>
): BotListRow<E>[] {
  const rows: BotListRow<E>[] = projection.ungrouped.map((entry) => ({
    kind: 'entry',
    id: entry.id,
    entry
  }))
  for (const { group, entries } of projection.groups) {
    rows.push({ kind: 'list-group', id: `list-group:${group.id}`, group, count: entries.length })
    if (!group.collapsed) {
      rows.push(...entries.map((entry) => ({ kind: 'entry' as const, id: entry.id, entry })))
    }
  }
  if (projection.hidden.length > 0) {
    rows.push({ kind: 'list-hidden', id: 'list-hidden', count: projection.hidden.length })
    rows.push(
      ...projection.hidden.map((entry) => ({ kind: 'entry' as const, id: entry.id, entry }))
    )
  }
  return rows
}

/** Projects arranged entries and draws their rows, recomputed only when either changes. */
export function useBotListRows<E extends BotListLayoutEntry>(
  entries: readonly E[],
  layout: BotListLayout
): BotListRow<E>[] {
  return useMemo(() => botListRows(projectBotListEntries(entries, layout)), [entries, layout])
}

/** The entries those rows draw, in visual order, for drag order and reveal. */
export function botListRowEntries<E extends BotListLayoutEntry>(
  rows: readonly BotListRow<E>[]
): E[] {
  return rows.flatMap((row) => (row.kind === 'entry' ? [row.entry] : []))
}

/** Each drawn entry's index in the visual order, for drag previews. */
export function botListEntryIndexes<E extends BotListLayoutEntry>(
  entries: readonly E[]
): Map<string, number> {
  return new Map(entries.map((entry, index) => [entry.id, index]))
}
