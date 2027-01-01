import React from 'react'
import { ChevronRight, EyeOff } from 'lucide-react'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  setBotListGroupCollapsed,
  setBotListShowHidden,
  type BotListGroup
} from '#shared/bots/sidebar/bot-list-layout'

const HEADING_ROW =
  'group/bot-list-heading flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground hover:bg-worktree-sidebar-accent focus-visible:ring-2 focus-visible:ring-inset'

/** A saved group's heading in the Bots list; clicking it folds or unfolds its member rows. */
export function BotListGroupRow({
  group,
  count
}: {
  group: BotListGroup
  count: number
}): React.JSX.Element {
  // The saved layout is the source of truth, so a click updates the chevron even if the parent
  // has not drawn this heading again yet.
  const layout = useAppStoreKey('botListLayout')
  const collapsed = layout.groups.find((saved) => saved.id === group.id)?.collapsed ?? group.collapsed
  const toggle = (): void => {
    const state = useAppStore.getState()
    state.setBotListLayout(setBotListGroupCollapsed(state.botListLayout, group.id, !collapsed))
  }
  return (
    <div
      role="button"
      tabIndex={0}
      aria-expanded={!collapsed}
      className={HEADING_ROW}
      onClick={toggle}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          toggle()
        }
      }}
    >
      <ChevronRight
        aria-hidden
        className={cn('size-3.5 shrink-0 transition-transform', !collapsed && 'rotate-90')}
      />
      <span className="min-w-0 truncate">{group.name}</span>
      <span className="ml-auto shrink-0 text-3xs tabular-nums opacity-70">{count}</span>
    </div>
  )
}

/** Why the list is empty while bots exist: all of them hidden, or none matching the filters. */
export function BotListEmptyNote({ allHidden }: { allHidden: boolean }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="px-4 text-xs text-muted-foreground">
      {allHidden
        ? t(
            'bots.listGroups.allHidden',
            'All bots are hidden. Turn on Show hidden bots in Bot options.'
          )
        : t('bots.options.noneMatch', 'No bots match these filters.')}
    </div>
  )
}

/** The Hidden heading shown while hidden bots are revealed; clicking it hides them again. */
export function BotListHiddenRow({ count }: { count: number }): React.JSX.Element {
  const t = useTranslate()
  const hideAgain = (): void => {
    const state = useAppStore.getState()
    state.setBotListLayout(setBotListShowHidden(state.botListLayout, false))
  }
  return (
    <div
      role="button"
      tabIndex={0}
      aria-expanded
      className={HEADING_ROW}
      onClick={hideAgain}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          hideAgain()
        }
      }}
    >
      <EyeOff aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{t('bots.listGroups.hidden', 'Hidden')}</span>
      <span className="ml-auto shrink-0 text-3xs tabular-nums opacity-70">{count}</span>
    </div>
  )
}
