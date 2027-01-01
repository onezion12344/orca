// Every bot a bot creates is written to a durable append-only log beside the profile, so the owner can
// see who made whom even after the new bot is renamed or deleted. JSON Lines, one record per creation.
import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import type { BotCreatePolicy } from '../../shared/bots/bot-create-policy'
import { isFileMissing } from '../../shared/errors/errno-code'

export type BotCreationAuditEntry = {
  ts: number
  event: 'bot-created-by-bot'
  actorBotId: string
  actorBotName: string
  newBotId: string
  newBotName: string
  parentBotId: string
  /** Root first, the new bot's parent last. */
  parentChain: string[]
  policy: BotCreatePolicy
  callerSessionId: string
}

export function botCreationAuditFile(userDataPath: string = getProfileUserDataPath()): string {
  return join(userDataPath, 'bot-creation-audit.log')
}

export class BotCreationAuditLog {
  private readonly rotatedFilePath: string
  private writeChain: Promise<void> = Promise.resolve()
  private fileBytes: number | null = null

  constructor(
    private readonly filePath: string,
    private readonly maxBytes: number = 10 * 1024 * 1024
  ) {
    this.rotatedFilePath = `${filePath}.1`
  }

  record(entry: BotCreationAuditEntry): Promise<void> {
    const write = this.writeChain.then(async () => {
      await mkdir(dirname(this.filePath), { recursive: true })
      const line = `${JSON.stringify(entry)}\n`
      if (this.fileBytes === null) {
        this.fileBytes = await stat(this.filePath).then(
          (file) => file.size,
          () => 0
        )
      }
      const lineBytes = Buffer.byteLength(line, 'utf8')
      if (this.fileBytes > 0 && this.fileBytes + lineBytes > this.maxBytes) {
        await rm(this.rotatedFilePath, { force: true })
        await rename(this.filePath, this.rotatedFilePath).catch((error: unknown) => {
          if (!isFileMissing(error)) {
            throw error
          }
        })
        this.fileBytes = 0
      }
      await appendFile(this.filePath, line, 'utf8')
      this.fileBytes += lineBytes
    })
    // Report this failure to the caller without poisoning later appends.
    this.writeChain = write.catch(() => undefined)
    return write
  }

  async flush(): Promise<void> {
    await this.writeChain
  }
}

let auditLog: BotCreationAuditLog | null = null

export function recordBotCreation(entry: BotCreationAuditEntry): Promise<void> {
  auditLog ??= new BotCreationAuditLog(botCreationAuditFile())
  return auditLog.record(entry)
}
