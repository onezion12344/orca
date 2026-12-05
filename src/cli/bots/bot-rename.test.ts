import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import { RuntimeClientError } from '../runtime/connection/types'
import { BOT_HANDLERS } from './bot'

type RenameParams = { botId: string; updates: { name: string } }

/** `orca bot rename` against a host whose roster is `bots`; `update` answers `bots.update`. */
function renameOn(
  bots: ReturnType<typeof makeTestBot>[],
  update: (params: RenameParams) => unknown
) {
  const calls: { method: string; params: unknown }[] = []
  const call = async (method: string, params?: RenameParams) => {
    calls.push({ method, params })
    if (method === 'bots.list') {
      return {
        id: 'list',
        ok: true,
        result: { bots, threadReplies: false },
        _meta: { runtimeId: 'host' }
      }
    }
    if (method === 'bots.update' && params) {
      return update(params)
    }
    throw new Error(`Unexpected ${method}`)
  }
  const run = (flags: [string, string][], json = true) =>
    BOT_HANDLERS['bot rename']({
      flags: new Map<string, string | boolean>(flags),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: rename reads only client.call.
      client: { call } as never,
      cwd: '/',
      json,
      rawArgs: []
    })
  return { calls, run }
}

function renamed(bot: ReturnType<typeof makeTestBot>, params: RenameParams) {
  return {
    id: 'update',
    ok: true,
    result: { bot: { ...bot, name: params.updates.name } },
    _meta: { runtimeId: 'host' }
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('orca bot rename', () => {
  it('renames through bots.update, the same call the Orca UI makes', async () => {
    const bot = makeTestBot()
    const { calls, run } = renameOn([bot], (params) => renamed(bot, params))
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)

    await run([['bot', 'Reviewer'], ['name', ' Scout ']], false)

    expect(calls).toEqual([
      { method: 'bots.list', params: undefined },
      { method: 'bots.update', params: { botId: bot.id, updates: { name: 'Scout' } } }
    ])
    expect(log).toHaveBeenCalledWith('Renamed "Reviewer" to "Scout".')
  })

  it('refuses a bot the host does not list, before any update', async () => {
    const { calls, run } = renameOn([], () => {
      throw new Error('Unexpected bots.update')
    })

    await expect(run([['bot', 'Ghost'], ['name', 'Scout']])).rejects.toMatchObject({
      code: 'invalid_argument',
      message: 'No bot named Ghost'
    })
    expect(calls.map((call) => call.method)).toEqual(['bots.list'])
  })

  it('reports a name another bot holds as a refusal, not a raw wire code', async () => {
    const bot = makeTestBot()
    const { run } = renameOn([bot], () => {
      throw new RuntimeClientError('bot_name_taken', 'bot_name_taken')
    })

    await expect(run([['bot', 'Reviewer'], ['name', 'Scout']])).rejects.toMatchObject({
      code: 'invalid_argument',
      message: 'Another bot already has that name.'
    })
  })

  it('rejects an empty or overlong name before asking the host', async () => {
    const { calls, run } = renameOn([makeTestBot()], () => {
      throw new Error('Unexpected bots.update')
    })

    await expect(run([['bot', 'Reviewer'], ['name', '   ']])).rejects.toMatchObject({
      code: 'invalid_argument'
    })
    await expect(run([['bot', 'Reviewer'], ['name', 'x'.repeat(65)]])).rejects.toMatchObject({
      code: 'invalid_argument'
    })
    expect(calls).toEqual([])
  })
})
