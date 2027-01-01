import { describe, expect, it } from 'vitest'
import {
  addBotListGroup,
  DEFAULT_BOT_LIST_LAYOUT,
  projectBotListEntries,
  setBotListBotGroup,
  setBotListBotHidden,
  setBotListGroupCollapsed,
  setBotListShowHidden
} from '#shared/bots/sidebar/bot-list-layout'
import { botListRowEntries, botListRows } from './bot-list-rows'

type Entry = { kind: 'bot'; id: string } | { kind: 'group'; id: string }

const entries: Entry[] = [
  { kind: 'bot', id: 'local/a' },
  { kind: 'group', id: 'local/room' },
  { kind: 'bot', id: 'local/b' },
  { kind: 'bot', id: 'local/c' }
]

describe('Bots list rows', () => {
  it('draws groups after the main list, folds their members and keeps saved order', () => {
    let layout = addBotListGroup(DEFAULT_BOT_LIST_LAYOUT, { id: 'g1', name: 'Academic' })
    layout = addBotListGroup(layout, { id: 'g2', name: 'Ops' })
    layout = setBotListBotGroup(layout, 'local/a', 'g1')
    layout = setBotListBotGroup(layout, 'local/c', 'g2')
    const open = botListRows(projectBotListEntries(entries, layout))
    expect(open.map((row) => (row.kind === 'entry' ? row.entry.id : row.id))).toEqual([
      'local/room',
      'local/b',
      'list-group:g1',
      'local/a',
      'list-group:g2',
      'local/c'
    ])
    expect(botListRowEntries(open).map((entry) => entry.id)).toEqual([
      'local/room',
      'local/b',
      'local/a',
      'local/c'
    ])

    const folded = botListRows(
      projectBotListEntries(entries, setBotListGroupCollapsed(layout, 'g1', true))
    )
    expect(folded.map((row) => (row.kind === 'entry' ? row.entry.id : row.id))).toEqual([
      'local/room',
      'local/b',
      'list-group:g1',
      'list-group:g2',
      'local/c'
    ])
    expect(folded.find((row) => row.kind === 'list-group' && row.group.id === 'g1')).toMatchObject({
      count: 1
    })
  })

  it('draws hidden bots only in the Hidden list, below every group', () => {
    const layout = setBotListShowHidden(
      setBotListBotHidden(DEFAULT_BOT_LIST_LAYOUT, 'local/b', true),
      true
    )
    const rows = botListRows(projectBotListEntries(entries, layout))
    expect(rows.map((row) => (row.kind === 'entry' ? row.entry.id : row.id))).toEqual([
      'local/a',
      'local/room',
      'local/c',
      'list-hidden',
      'local/b'
    ])
    expect(rows.at(-2)).toMatchObject({ kind: 'list-hidden', count: 1 })
  })
})
