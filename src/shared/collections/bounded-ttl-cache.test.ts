import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BoundedTtlCache } from './bounded-ttl-cache'

describe('BoundedTtlCache', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('evicts the least recently used entry past the count bound', () => {
    const evicted: string[] = []
    const cache = new BoundedTtlCache<string, string>({
      maxEntries: 2,
      defaultTtlMs: 1_000,
      onEvict: (_value, key) => evicted.push(key)
    })
    cache.set('a', 'a')
    cache.set('b', 'b')
    expect(cache.get('a')).toBe('a')
    cache.set('c', 'c')

    expect(cache.get('b')).toBeUndefined()
    expect(cache.get('a')).toBe('a')
    expect(cache.get('c')).toBe('c')
    expect(evicted).toEqual(['b'])
  })

  it('rejects an entry over the byte budget without displacing the stored one', () => {
    const cache = new BoundedTtlCache<string, string>({
      maxEntries: 4,
      maxBytes: 4,
      sizeOf: (value) => value.length,
      defaultTtlMs: 1_000
    })
    expect(cache.set('a', 'aa')).toBe(true)
    expect(cache.set('b', 'bbbbb')).toBe(false)

    expect(cache.get('a')).toBe('aa')
    expect(cache.get('b')).toBeUndefined()
    expect(cache.retainedBytes).toBe(2)
  })

  it('never serves a value past its ttl and drops it from the map', () => {
    const cache = new BoundedTtlCache<string, string>({
      maxEntries: 2,
      defaultTtlMs: 100
    })
    cache.set('a', 'a')

    vi.advanceTimersByTime(99)
    expect(cache.get('a')).toBe('a')
    vi.advanceTimersByTime(2)
    expect(cache.get('a')).toBeUndefined()
    expect(cache.size).toBe(0)
  })

  it('re-arms a replaced entry instead of expiring it at the original deadline', () => {
    const cache = new BoundedTtlCache<string, string>({ maxEntries: 2, defaultTtlMs: 100 })
    cache.set('a', 'first')
    vi.advanceTimersByTime(60)
    cache.set('a', 'second')

    vi.advanceTimersByTime(60)
    expect(cache.get('a')).toBe('second')
    vi.advanceTimersByTime(41)
    expect(cache.get('a')).toBeUndefined()
  })

  it('expires lazy values even when their timer has not run', () => {
    let now = 0
    const cache = new BoundedTtlCache<string, string>({
      maxEntries: 2,
      defaultTtlMs: 100,
      now: () => now
    })
    cache.set('a', 'a')
    now = 101

    expect(cache.peek('a')).toBeUndefined()
    expect(cache.size).toBe(0)
  })

  it('clears every entry and disarms its timer', () => {
    const cache = new BoundedTtlCache<string, string>({ maxEntries: 4, defaultTtlMs: 100 })
    cache.set('a', 'a')
    cache.set('b', 'b')
    cache.clear()

    expect(cache.size).toBe(0)
    vi.advanceTimersByTime(1_000)
    expect(cache.size).toBe(0)
  })
})
