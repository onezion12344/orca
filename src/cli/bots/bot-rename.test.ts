import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../shared/bots/core/bot.test-fixture'
import type { HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import { BOT_HANDLERS } from './bot'

function fakeClient(call: ReturnType<typeof vi.fn>): HandlerContext['client'] {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: rename tests only invoke client.call.
  return { call } as unknown as HandlerContext['client']
}

const flags = (entries: Record<string, string | boolean>) =>
  new Map<string, string | boolean>(Object.entries(entries))

const roster = (bots: ReturnType<typeof makeTestBot>[]) => ({
  id: 'list',
  ok: true,
  result: { bots, threadReplies: false },
  _meta: { runtimeId: 'host' }
})

const renamed = (bot: ReturnType<typeof makeTestBot>, name: string) => ({
  id: 'update',
  ok: true,
  result: { bot: { ...bot, name } },
  _meta: { runtimeId: 'host' }
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('orca bot rename', () => {
  it('renames through bots.update, the same call the Orca UI makes', async () => {
    const bot = makeTestBot()
    const calls: { method: string; params: unknown }[] = []
    const client = fakeClient(
      vi.fn(async (method: string, params: unknown) => {
        calls.push({ method, params })
        return method === 'bots.list' ? roster([bot]) : renamed(bot, 'Scout')
      })
    )
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    await BOT_HANDLERS['bot rename']!({
      flags: flags({ bot: 'Reviewer', name: ' Scout ' }),
      client,
      cwd: '/',
      json: false
    })

    expect(calls).toEqual([
      { method: 'bots.list', params: undefined },
      { method: 'bots.update', params: { botId: bot.id, updates: { name: 'Scout' } } }
    ])
    expect(log).toHaveBeenCalledWith('Renamed "Reviewer" to "Scout".')
  })

  it('refuses a bot the host does not list, before any update', async () => {
    const calls: { method: string; params: unknown }[] = []
    const client = fakeClient(
      vi.fn(async (method: string, params: unknown) => {
        calls.push({ method, params })
        return roster([])
      })
    )

    await expect(
      BOT_HANDLERS['bot rename']!({
        flags: flags({ bot: 'Ghost', name: 'Scout' }),
        client,
        cwd: '/',
        json: true
      })
    ).rejects.toMatchObject({ code: 'invalid_argument', message: 'No bot named Ghost' })
    expect(calls.map((call) => call.method)).toEqual(['bots.list'])
  })

  it('reports a name another bot holds as a refusal, not a raw wire code', async () => {
    const bot = makeTestBot()
    const client = fakeClient(
      vi.fn(async (method: string) => {
        if (method === 'bots.list') {
          return roster([bot])
        }
        throw new RuntimeClientError('bot_name_taken', 'bot_name_taken')
      })
    )

    await expect(
      BOT_HANDLERS['bot rename']!({
        flags: flags({ bot: 'Reviewer', name: 'Scout' }),
        client,
        cwd: '/',
        json: true
      })
    ).rejects.toMatchObject({
      code: 'invalid_argument',
      message: 'Another bot already has that name.'
    })
  })

  it('rejects an empty or overlong name before asking the host', async () => {
    const calls: { method: string; params: unknown }[] = []
    const client = fakeClient(
      vi.fn(async (method: string, params: unknown) => {
        calls.push({ method, params })
        return roster([makeTestBot()])
      })
    )

    await expect(
      BOT_HANDLERS['bot rename']!({
        flags: flags({ bot: 'Reviewer', name: '   ' }),
        client,
        cwd: '/',
        json: true
      })
    ).rejects.toMatchObject({ code: 'invalid_argument' })
    await expect(
      BOT_HANDLERS['bot rename']!({
        flags: flags({ bot: 'Reviewer', name: 'x'.repeat(65) }),
        client,
        cwd: '/',
        json: true
      })
    ).rejects.toMatchObject({ code: 'invalid_argument' })
    expect(calls).toEqual([])
  })
})
