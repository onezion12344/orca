import { BoundedMap } from './bounded-map'

export type BoundedTtlCacheOptions<K, V> = {
  maxEntries: number
  maxBytes?: number
  maxEntryBytes?: number
  sizeOf?: (value: V, key: K) => number
  /** Applies when a set does not pass its own ttl. */
  defaultTtlMs: number
  /** Injectable clock so expiry is testable without real timers. */
  now?: () => number
  /** Capacity eviction only, like BoundedMap. */
  onEvict?: (value: V, key: K) => void
}

type Entry<V> = { value: V; expiresAt: number }

function unrefTimer(timer: { unref?: () => void } | number): void {
  if (typeof timer !== 'number') {
    timer.unref?.()
  }
}

/** BoundedMap plus per-entry expiry: an expired value is never served, and its timer is disarmed on eviction. */
export class BoundedTtlCache<K, V> {
  private readonly entries: BoundedMap<K, Entry<V>>
  private readonly timers = new Map<K, ReturnType<typeof setTimeout>>()
  private readonly defaultTtlMs: number
  private readonly now: () => number
  private readonly onEvict?: (value: V, key: K) => void

  constructor(options: BoundedTtlCacheOptions<K, V>) {
    if (!(options.defaultTtlMs > 0)) {
      throw new RangeError('BoundedTtlCache defaultTtlMs must be positive')
    }
    this.defaultTtlMs = options.defaultTtlMs
    this.now = options.now ?? Date.now
    this.onEvict = options.onEvict
    this.entries = new BoundedMap<K, Entry<V>>({
      maxEntries: options.maxEntries,
      ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }),
      ...(options.maxEntryBytes === undefined ? {} : { maxEntryBytes: options.maxEntryBytes }),
      ...(options.sizeOf === undefined
        ? {}
        : { sizeOf: (entry: Entry<V>, key: K) => options.sizeOf!(entry.value, key) }),
      onEvict: (entry, key) => {
        this.disarm(key)
        this.onEvict?.(entry.value, key)
      }
    })
  }

  get size(): number {
    return this.entries.size
  }

  get retainedBytes(): number {
    return this.entries.retainedBytes
  }

  /** Marks the key most recently used; expired entries are dropped rather than returned. */
  get(key: K): V | undefined {
    const entry = this.entries.get(key)
    if (entry === undefined) {
      return undefined
    }
    if (entry.expiresAt <= this.now()) {
      this.delete(key)
      return undefined
    }
    return entry.value
  }

  peek(key: K): V | undefined {
    const entry = this.entries.peek(key)
    if (entry === undefined) {
      return undefined
    }
    if (entry.expiresAt <= this.now()) {
      this.delete(key)
      return undefined
    }
    return entry.value
  }

  /** Returns false when the value is rejected; a rejected value never displaces the existing one. */
  set(key: K, value: V, ttlMs = this.defaultTtlMs): boolean {
    if (ttlMs <= 0) {
      this.delete(key)
      return false
    }
    const expiresAt = Number.isFinite(ttlMs) ? this.now() + ttlMs : Number.POSITIVE_INFINITY
    if (!this.entries.set(key, { value, expiresAt })) {
      return false
    }
    // A replacement leaves the old timer armed; rearm after the map admitted the new value.
    this.disarm(key)
    if (Number.isFinite(expiresAt)) {
      const timer = setTimeout(() => this.delete(key), ttlMs)
      unrefTimer(timer)
      this.timers.set(key, timer)
    }
    return true
  }

  delete(key: K): boolean {
    this.disarm(key)
    return this.entries.delete(key)
  }

  clear(): void {
    for (const key of this.timers.keys()) {
      this.disarm(key)
    }
    this.entries.clear()
  }

  private disarm(key: K): void {
    const timer = this.timers.get(key)
    if (timer === undefined) {
      return
    }
    clearTimeout(timer)
    this.timers.delete(key)
  }
}
