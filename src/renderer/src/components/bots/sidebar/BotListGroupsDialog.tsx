import React, { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { createNonSecureContextUuid } from '#shared/identifiers/non-secure-context-uuid'
import {
  addBotListGroup,
  deleteBotListGroup,
  renameBotListGroup
} from '#shared/bots/sidebar/bot-list-layout'

/** Create, rename and delete the Bots section's sidebar groups. */
export function BotListGroupsDialog({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const layout = useAppStoreKey('botListLayout')
  const setLayout = appStoreActions.setBotListLayout
  const [newName, setNewName] = useState('')
  const add = (): void => {
    if (!newName.trim()) {
      return
    }
    setLayout(addBotListGroup(layout, { id: createNonSecureContextUuid(), name: newName }))
    setNewName('')
  }
  const commitRename = (id: string, name: string): void => {
    const next = renameBotListGroup(layout, id, name)
    if (next !== layout) {
      setLayout(next)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('bots.listGroups.title', 'Sidebar groups')}</DialogTitle>
          <DialogDescription>
            {t(
              'bots.listGroups.description',
              'Sidebar groups sit under the main bot list and fold their bots away. Hiding a bot only changes this list.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {layout.groups.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t('bots.listGroups.empty', 'No groups yet.')}
            </p>
          ) : (
            layout.groups.map((group) => (
              <div key={group.id} className="flex items-center gap-2">
                <Input
                  defaultValue={group.name}
                  aria-label={t('bots.listGroups.rename', 'Group name')}
                  maxLength={60}
                  onBlur={(event) => commitRename(group.id, event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.currentTarget.blur()
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('bots.listGroups.delete', 'Delete group')}
                  onClick={() => setLayout(deleteBotListGroup(layout, group.id))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))
          )}
          <div className="flex items-center gap-2">
            <Input
              value={newName}
              placeholder={t('bots.listGroups.newPlaceholder', 'New group name')}
              aria-label={t('bots.listGroups.newPlaceholder', 'New group name')}
              maxLength={60}
              onChange={(event) => setNewName(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  add()
                }
              }}
            />
            <Button type="button" size="sm" onClick={add} disabled={!newName.trim()}>
              <Plus className="size-4" />
              {t('bots.listGroups.add', 'Add')}
            </Button>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {t('bots.listGroups.done', 'Done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
