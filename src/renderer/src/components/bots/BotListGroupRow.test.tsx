// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import {
  DEFAULT_BOT_LIST_LAYOUT,
  type BotListLayout
} from '../../../../shared/bots/bot-list-layout'
import { BotListGroupRow, BotListHiddenRow } from './BotListGroupRow'

beforeEach(() => {
  useAppStore.setState({
    botListLayout: {
      ...DEFAULT_BOT_LIST_LAYOUT,
      groups: [{ id: 'g1', name: 'Academic', collapsed: false }],
      showHidden: true
    },
    setBotListLayout: (botListLayout: BotListLayout) => useAppStore.setState({ botListLayout })
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it('folds and unfolds a group heading, saving the choice in the layout', () => {
  render(<BotListGroupRow group={useAppStore.getState().botListLayout.groups[0]!} count={3} />)

  fireEvent.click(screen.getByRole('button', { name: /Academic/ }))
  expect(useAppStore.getState().botListLayout.groups[0]?.collapsed).toBe(true)
  expect(screen.getByRole('button', { name: /Academic/ }).getAttribute('aria-expanded')).toBe(
    'false'
  )

  fireEvent.click(screen.getByRole('button', { name: /Academic/ }))
  expect(useAppStore.getState().botListLayout.groups[0]?.collapsed).toBe(false)
})

it('hides revealed bots again from the Hidden heading', () => {
  render(<BotListHiddenRow count={2} />)

  fireEvent.click(screen.getByRole('button', { name: /Hidden/ }))
  expect(useAppStore.getState().botListLayout.showHidden).toBe(false)
})
