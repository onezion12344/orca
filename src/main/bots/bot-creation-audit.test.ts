import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BotCreationAuditLog, type BotCreationAuditEntry } from './bot-creation-audit'

let directory: string | null = null

afterEach(async () => {
  if (directory) {
    await rm(directory, { recursive: true, force: true })
    directory = null
  }
})

const entry = (newBotId: string): BotCreationAuditEntry => ({
  ts: 1_780_000_000_000,
  event: 'bot-created-by-bot',
  actorBotId: 'head',
  actorBotName: 'Head',
  newBotId,
  newBotName: 'Scout',
  parentBotId: 'head',
  parentChain: ['head'],
  policy: 'under-parent',
  callerSessionId: 'session-1'
})

describe('bot creation audit log', () => {
  it('appends one durable JSON line per bot a bot creates', async () => {
    directory = await mkdtemp(join(tmpdir(), 'bot-creation-audit-'))
    const file = join(directory, 'bot-creation-audit.log')
    const log = new BotCreationAuditLog(file)

    await log.record(entry('new-1'))
    await log.record(entry('new-2'))
    await log.flush()

    const lines = (await readFile(file, 'utf8')).trim().split('\n')
    expect(lines).toHaveLength(2)
    expect(JSON.parse(lines[0]!)).toEqual(entry('new-1'))
    expect(JSON.parse(lines[1]!)).toEqual(entry('new-2'))
  })

  it('keeps the actor, new bot, parent and policy the owner needs', async () => {
    directory = await mkdtemp(join(tmpdir(), 'bot-creation-audit-'))
    const file = join(directory, 'bot-creation-audit.log')
    const log = new BotCreationAuditLog(file)

    await log.record(entry('new-1'))
    await log.flush()

    const [record] = (await readFile(file, 'utf8')).trim().split('\n')
    expect(JSON.parse(record!)).toMatchObject({
      event: 'bot-created-by-bot',
      actorBotId: 'head',
      newBotId: 'new-1',
      parentBotId: 'head',
      parentChain: ['head'],
      policy: 'under-parent'
    })
  })
})
