import { describe, expect, it } from 'vitest'
import {
  CONSTRAINED_HOST_TRACE_MAX_FILES,
  DEFAULT_MAX_FILES,
  traceMaxFilesFor
} from './local-file-sink'

const GIB = 1024 ** 3

describe('traceMaxFilesFor', () => {
  it('keeps fewer rotated traces on a memory-constrained host', () => {
    expect(traceMaxFilesFor(undefined, 8 * GIB)).toBe(CONSTRAINED_HOST_TRACE_MAX_FILES)
  })

  it('keeps the full rotation on an unconstrained host', () => {
    expect(traceMaxFilesFor(undefined, 64 * GIB)).toBe(DEFAULT_MAX_FILES)
    expect(traceMaxFilesFor(undefined, 0)).toBe(DEFAULT_MAX_FILES)
  })

  it('lets the environment override either default', () => {
    expect(traceMaxFilesFor('7', 8 * GIB)).toBe(7)
    expect(traceMaxFilesFor('7', 64 * GIB)).toBe(7)
  })

  it('ignores an invalid override', () => {
    expect(traceMaxFilesFor('0', 8 * GIB)).toBe(CONSTRAINED_HOST_TRACE_MAX_FILES)
    expect(traceMaxFilesFor('many', 64 * GIB)).toBe(DEFAULT_MAX_FILES)
  })
})
