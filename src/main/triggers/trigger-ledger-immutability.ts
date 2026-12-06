// Keeps the ledger's in-memory copy isolated from callers and frozen, so a returned Trigger cannot
// change what an in-process replay reads.
import type { TriggerActor } from '../../shared/triggers/trigger'

export function clonePayload(value: unknown): unknown {
  try {
    return structuredClone(value)
  } catch {
    return value
  }
}

export function cloneActor(actor: TriggerActor | null): TriggerActor | null {
  return actor === null ? null : { kind: actor.kind, id: actor.id, name: actor.name }
}

export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) {
      deepFreeze(child)
    }
  }
  return value
}
