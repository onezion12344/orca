import { afterEach, describe, expect, it } from 'vitest'
import type { BotItemBotActor } from './bot-items-input'
import { BotItemsStore } from './bot-items-store'
import { parseThreadKey, threadKeyOfConversation } from './bot-items-thread-key'

const OWNER: BotItemBotActor = { kind: 'bot', botId: 'owner', chatId: 'owner-chat' }
const THREAD = 'github:example/orca#10'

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
    expect(parseThreadKey('github:example/orca#10')).toEqual({
      source: 'github',
      externalId: 'example/orca#10'
    })
    expect(parseThreadKey('slack:C1:1.2')).toEqual({ source: 'slack', externalId: 'C1:1.2' })
    expect(parseThreadKey('webhook:x')).toBeNull()
    expect(parseThreadKey('slack:')).toBeNull()
    expect(parseThreadKey('')).toBeNull()
    expect(threadKeyOfConversation({ source: 'linear', externalId: 'ENG-42' })).toBe(
      'linear:ENG-42'
    )
  })

  it('spells a GitHub thread key one way, as the connector lower-cases its places', () => {
    expect(parseThreadKey('github:Example/Orca#10')).toEqual({
      source: 'github',
      externalId: 'example/orca#10'
    })
    expect(threadKeyOfConversation({ source: 'github', externalId: 'Example/Orca#10' })).toBe(
      'github:example/orca#10'
    )
    // Slack ids keep their case: channels and teams are upper-case and case-sensitive.
    expect(threadKeyOfConversation({ source: 'slack', externalId: 'T1:C1:1.0:UBOT' })).toBe(
      'slack:T1:C1:1.0:UBOT'
    )
  })

  it('stores the parsed spelling, so a raw caller cannot store a key that never matches', () => {
    const { store, uid } = storeWithItem()
    store.setThreadKey(uid, ' github:Example/Orca#10 ', OWNER)
    expect(store.get(uid)?.threadKey).toBe('github:example/orca#10')
    expect(store.byThreadKey('github:example/orca#10')?.uid).toBe(uid)
    expect(() => store.setThreadKey(uid, 'webhook:x', OWNER)).toThrow(/source:externalId/)
  })

  it('stores one open item per thread and frees it on close', () => {
    const { store, uid } = storeWithItem()
    expect(store.byThreadKey(THREAD)).toBeNull()
    store.setThreadKey(uid, THREAD, OWNER)
    expect(store.get(uid)?.threadKey).toBe(THREAD)
    expect(store.byThreadKey(THREAD)?.uid).toBe(uid)
    expect(store.setThreadKey(uid, THREAD, OWNER)).toMatchObject({ unchanged: true })
    // The change shows as an ordinary edit, which the CLI and the item view can read.
    expect(store.events(uid, 0, 10).find((event) => event.kind === 'edited')?.data).toEqual({
      fields: { threadKey: { from: null, to: THREAD } }
    })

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

  it('clears a closed item’s key rather than reopening into a unique-constraint failure', () => {
    const { store, uid } = storeWithItem()
    store.setThreadKey(uid, THREAD, OWNER)
    store.close(uid, 'done', undefined, OWNER)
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
    // The closed item's key does not hold the thread; another open item may take it.
    store.setThreadKey(second.uid, THREAD, OWNER)
    expect(() => store.set(uid, { status: 'working' }, OWNER)).toThrow(/now routes to item 2/)
    // Its own bot may still clear it while closed, then reopen.
    store.setThreadKey(uid, null, OWNER)
    expect(store.get(uid)?.threadKey).toBeNull()
    store.set(uid, { status: 'working' }, OWNER)
    expect(store.get(uid)?.status).toBe('working')
  })
})
