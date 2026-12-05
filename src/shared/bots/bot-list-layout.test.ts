import { describe, expect, it } from 'vitest'
import {
  addBotListGroup,
  DEFAULT_BOT_LIST_LAYOUT,
  deleteBotListGroup,
  isBotListBotHidden,
  listedBotListEntries,
  normalizeBotListLayout,
  projectBotListEntries,
  renameBotListGroup,
  setBotListBotGroup,
  setBotListBotHidden,
  setBotListGroupCollapsed,
  setBotListShowHidden
} from './bot-list-layout'
import { BotListLayoutParam } from '../rpc-contract/client-ui/client-ui-bot-params'

type Entry =
  | { kind: 'bot'; id: string }
  | { kind: 'group'; id: string }

const bot = (id: string): Entry => ({ kind: 'bot', id })
const room = (id: string): Entry => ({ kind: 'group', id })

describe('Bot list layout saved values', () => {
  it('reads a profile from before groups and junk as the default, keeping valid fields', () => {
    expect(normalizeBotListLayout(undefined)).toEqual(DEFAULT_BOT_LIST_LAYOUT)
    expect(normalizeBotListLayout({ groups: 'x', hiddenBotKeys: [1] })).toEqual(
      DEFAULT_BOT_LIST_LAYOUT
    )
    const saved = normalizeBotListLayout({
      groups: [
        { id: 'g1', name: '  Academic  ', collapsed: true },
        { id: 'g1', name: 'Duplicate' },
        { id: 'g2', name: '   ' },
        { id: 'g3', name: 'Ops', collapsed: 'yes' }
      ],
      botGroups: { 'local/a': 'g1', 'local/b': 'gone', 'local/c': 7 },
      hiddenBotKeys: ['local/z', 'local/z', ''],
      showHidden: true
    })
    expect(saved).toEqual({
      groups: [
        { id: 'g1', name: 'Academic', collapsed: true },
        { id: 'g3', name: 'Ops', collapsed: false }
      ],
      botGroups: { 'local/a': 'g1' },
      hiddenBotKeys: ['local/z'],
      showHidden: true
    })
    // A host from before this field still writes its UI state.
    expect(BotListLayoutParam.safeParse(saved).success).toBe(true)
    expect(BotListLayoutParam.safeParse(undefined).success).toBe(false)
  })

  it('creates, renames, folds and deletes headings without touching bots', () => {
    let layout = addBotListGroup(DEFAULT_BOT_LIST_LAYOUT, { id: 'g1', name: ' Academic ' })
    expect(layout.groups).toEqual([{ id: 'g1', name: 'Academic', collapsed: false }])
    layout = addBotListGroup(layout, { id: 'g1', name: 'Again' })
    layout = addBotListGroup(layout, { id: 'g2', name: ' ' })
    expect(layout.groups).toHaveLength(1)
    layout = renameBotListGroup(layout, 'g1', 'Research')
    expect(layout.groups[0]?.name).toBe('Research')
    layout = setBotListGroupCollapsed(layout, 'g1', true)
    expect(layout.groups[0]?.collapsed).toBe(true)
    layout = setBotListBotGroup(layout, 'local/a', 'g1')
    expect(layout.botGroups).toEqual({ 'local/a': 'g1' })
    layout = deleteBotListGroup(layout, 'g1')
    expect(layout.groups).toEqual([])
    expect(layout.botGroups).toEqual({})
  })

  it('moves a bot out of a group and keeps unknown groups out', () => {
    const grouped = setBotListBotGroup(
      addBotListGroup(DEFAULT_BOT_LIST_LAYOUT, { id: 'g1', name: 'Income' }),
      'local/a',
      'g1'
    )
    expect(setBotListBotGroup(grouped, 'local/a', null).botGroups).toEqual({})
    expect(setBotListBotGroup(grouped, 'local/a', 'missing')).toEqual(
      setBotListBotGroup(grouped, 'local/a', null)
    )
  })

  it('hides and shows one bot, and the hidden list only when asked', () => {
    const hidden = setBotListBotHidden(DEFAULT_BOT_LIST_LAYOUT, 'local/a', true)
    expect(isBotListBotHidden(hidden, 'local/a')).toBe(true)
    expect(isBotListBotHidden(hidden, 'local/b')).toBe(false)
    expect(setBotListBotHidden(hidden, 'local/a', false).hiddenBotKeys).toEqual([])
    expect(setBotListShowHidden(hidden, true)).toMatchObject({
      hiddenBotKeys: ['local/a'],
      showHidden: true
    })
  })
})

describe('Bot list layout projection', () => {
  const layout = setBotListBotHidden(
    setBotListBotGroup(
      addBotListGroup(
        addBotListGroup(DEFAULT_BOT_LIST_LAYOUT, { id: 'g1', name: 'Academic' }),
        { id: 'g2', name: 'Ops' }
      ),
      'local/a',
      'g1'
    ),
    'local/hidden',
    true
  )

  it('splits grouped, ungrouped and room rows in saved order, hidden ones aside', () => {
    const entries = [bot('local/a'), room('local/room'), bot('local/b'), bot('local/hidden')]
    const shown = projectBotListEntries(entries, layout)
    expect(shown.ungrouped.map((entry) => entry.id)).toEqual(['local/room', 'local/b'])
    expect(
      shown.groups.map(({ group, entries: members }) => [group.name, members.map((e) => e.id)])
    ).toEqual([
      ['Academic', ['local/a']],
      ['Ops', []]
    ])
    expect(shown.hidden).toEqual([])

    const revealing = projectBotListEntries(entries, setBotListShowHidden(layout, true))
    expect(revealing.hidden.map((entry) => entry.id)).toEqual(['local/hidden'])
    // Hiding is separate from grouping: the saved assignment survives, so showing it returns it.
    expect(revealing.groups[0]?.entries.map((entry) => entry.id)).toEqual(['local/a'])
  })

  it('keeps hidden bots out of the list until the reveal is on', () => {
    const entries = [bot('local/a'), bot('local/hidden')]
    expect(listedBotListEntries(entries, layout).map((entry) => entry.id)).toEqual(['local/a'])
    expect(
      listedBotListEntries(entries, setBotListShowHidden(layout, true)).map((entry) => entry.id)
    ).toEqual(['local/a', 'local/hidden'])
  })
})
