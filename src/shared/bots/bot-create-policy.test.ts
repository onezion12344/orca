import { describe, expect, it } from 'vitest'
import {
  BOT_CREATE_GLOBAL_REFUSAL,
  BOT_CREATE_POLICY_OFF_REFUSAL,
  botCreatePolicyOf,
  botDirectCreateCheck,
  botInSubtree,
  botParentChain,
  resolveBotCreateScope
} from './bot-create-policy'

const bots = [
  { id: 'head', name: 'Head' },
  { id: 'child', name: 'Child', parentBotId: 'head' },
  { id: 'grandchild', name: 'Grandchild', parentBotId: 'child' },
  { id: 'other', name: 'Other' }
]

describe('bot create policy', () => {
  it('is off for a profile that never set it', () => {
    expect(botCreatePolicyOf({})).toBe('off')
    expect(botCreatePolicyOf(null)).toBe('off')
    expect(botCreatePolicyOf({ botCreatePolicy: 'off' })).toBe('off')
  })

  it('is on only when the owner sets under-parent', () => {
    expect(botCreatePolicyOf({ botCreatePolicy: 'under-parent' })).toBe('under-parent')
  })

  it('names the owner setting in the refusal', () => {
    expect(BOT_CREATE_POLICY_OFF_REFUSAL).toContain('Settings › Bots')
  })
})

describe('what a bot’s own create may do', () => {
  const on = { botCreatePolicy: 'under-parent' } as const

  it('is refused by default, even under a parent it would own', () => {
    expect(botDirectCreateCheck(bots, 'head', {}, 'head')).toEqual({
      ok: false,
      refusal: BOT_CREATE_POLICY_OFF_REFUSAL
    })
    expect(botDirectCreateCheck(bots, 'head', undefined, 'head')).toMatchObject({ ok: false })
  })

  it('is refused without --under, so global creation stays the owner’s', () => {
    expect(botDirectCreateCheck(bots, 'head', on, undefined)).toEqual({
      ok: false,
      refusal: BOT_CREATE_GLOBAL_REFUSAL
    })
  })

  it('is allowed within the caller’s subtree when the owner turned it on', () => {
    expect(botDirectCreateCheck(bots, 'head', on, 'head')).toMatchObject({
      ok: true,
      parent: { id: 'head' },
      parentChain: ['head']
    })
    expect(botDirectCreateCheck(bots, 'child', on, 'grandchild')).toMatchObject({
      ok: true,
      parentChain: ['head', 'child', 'grandchild']
    })
  })

  it('is refused outside the caller’s subtree when the owner turned it on', () => {
    expect(botDirectCreateCheck(bots, 'head', on, 'other')).toMatchObject({ ok: false })
    expect(botDirectCreateCheck(bots, 'child', on, 'head')).toMatchObject({ ok: false })
  })
})

describe('bot subtree containment', () => {
  it('records the chain root first', () => {
    expect(botParentChain(bots, 'grandchild')?.map((bot) => bot.id)).toEqual([
      'head',
      'child',
      'grandchild'
    ])
  })

  it('treats a bot as inside its own subtree', () => {
    expect(botInSubtree(bots, 'head', 'head')).toBe(true)
    expect(botInSubtree(bots, 'head', 'grandchild')).toBe(true)
    expect(botInSubtree(bots, 'child', 'grandchild')).toBe(true)
  })

  it('refuses a parent outside the caller’s subtree, in either direction', () => {
    expect(botInSubtree(bots, 'head', 'other')).toBe(false)
    expect(resolveBotCreateScope(bots, 'head', 'other')).toMatchObject({ ok: false })
    expect(resolveBotCreateScope(bots, 'child', 'head')).toMatchObject({ ok: false })
    expect(resolveBotCreateScope(bots, 'grandchild', 'child')).toMatchObject({ ok: false })
  })

  it('allows the caller itself, a descendant, and id:/name: selectors', () => {
    expect(resolveBotCreateScope(bots, 'head', 'head')).toMatchObject({
      ok: true,
      parent: { id: 'head' },
      parentChain: ['head']
    })
    expect(resolveBotCreateScope(bots, 'head', 'grandchild')).toMatchObject({
      ok: true,
      parentChain: ['head', 'child', 'grandchild']
    })
    expect(resolveBotCreateScope(bots, 'child', 'id:grandchild')).toMatchObject({ ok: true })
    expect(resolveBotCreateScope(bots, 'head', 'name:Child')).toMatchObject({ ok: true })
  })

  it('refuses a missing or ambiguous parent', () => {
    expect(resolveBotCreateScope(bots, 'head', 'nobody')).toMatchObject({ ok: false })
    const sameName = [...bots, { id: 'twin', name: 'Head' }]
    expect(resolveBotCreateScope(sameName, 'head', 'head')).toMatchObject({ ok: false })
  })

  it('refuses a parent whose chain is broken or loops', () => {
    expect(botParentChain([{ id: 'x', name: 'X', parentBotId: 'gone' }], 'x')).toBeNull()
    expect(
      botParentChain(
        [
          { id: 'a', name: 'A', parentBotId: 'b' },
          { id: 'b', name: 'B', parentBotId: 'a' }
        ],
        'a'
      )
    ).toBeNull()
  })
})
