import { afterEach, describe, expect, it } from 'vitest'
import type { BotItemBotActor } from './bot-items-input'
import { BotItemsStore } from './bot-items-store'
import { parseThreadKey, threadKeyOfConversation } from './bot-items-thread-key'

const OWNER: BotItemBotActor = { kind: 'bot', botId: 'owner', chatId: 'owner-chat' }
const THREAD = 'github:light-sheep/orca#109'

describe('thread keys', () => {
  const stores: BotItemsStore[] = []
  afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

  function storeWithItem(): { store: BotItemsStore; uid: string } {
    const store = BotItemsStore.open(':memory:')
    stores.push(store)
    const { uid } = store.add(
      {
        ownerBotId: OWNER.botId,
        chatId: OWNER.chatId,
        source: { kind: 'home', title: null },
        title: 'Item',
        status: 'working',
        links: []
      },
      OWNER
    )
    return { store, uid }
  }

  it('parses source:externalId, keeping colons in the external id', () => {
    expect(parseThreadKey('github:light-sheep/orca#109')).toEqual({
      source: 'github',
      externalId: 'light-sheep/orca#109'
    })
    expect(parseThreadKey('slack:C1:1.2')).toEqual({ source: 'slack', externalId: 'C1:1.2' })
    expect(parseThreadKey('webhook:x')).toBeNull()
    expect(parseThreadKey('slack:')).toBeNull()
    expect(parseThreadKey('')).toBeNull()
    expect(threadKeyOfConversation({ source: 'linear', externalId: 'ENG-42' })).toBe(
      'linear:ENG-42'
    )
  })

  it('stores one open item per thread and frees it on close', () => {
    const { store, uid } = storeWithItem()
    expect(store.byThreadKey(THREAD)).toBeNull()
    store.setThreadKey(uid, THREAD, OWNER)
    expect(store.get(uid)?.threadKey).toBe(THREAD)
    expect(store.byThreadKey(THREAD)?.uid).toBe(uid)
    expect(store.setThreadKey(uid, THREAD, OWNER)).toMatchObject({ unchanged: true })

    const second = store.add(
      {
        ownerBotId: OWNER.botId,
        chatId: OWNER.chatId,
        source: { kind: 'home', title: null },
        title: 'Second',
        status: 'working',
        links: []
      },
      OWNER
    )
    expect(() => store.setThreadKey(second.uid, THREAD, OWNER)).toThrow(/already routes to item/)
    store.close(uid, 'done', undefined, OWNER)
    store.setThreadKey(second.uid, THREAD, OWNER)
    expect(store.byThreadKey(THREAD)?.uid).toBe(second.uid)
    store.setThreadKey(second.uid, null, OWNER)
    expect(store.byThreadKey(THREAD)).toBeNull()
  })
})
