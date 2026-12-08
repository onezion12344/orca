// The PR gate's whole saving hangs on `selected` applying to every pull request; draft status is not an input.
import { describe, expect, it } from 'vitest'
import { planUnitSelection } from './ci-unit-selection.mjs'

const FILES = ['src/a.test.ts', 'src/b.test.ts']

function graph() {
  return {
    files: new Set(['src/a.ts', 'src/b.ts', 'src/a.test.ts', 'src/b.test.ts']),
    reverse: new Map([
      ['src/a.ts', ['src/a.test.ts']],
      ['src/a.test.ts', []],
      ['src/b.ts', ['src/b.test.ts']],
      ['src/b.test.ts', []]
    ]),
    opaque: new Set()
  }
}

const plan = (mode, changed = ['src/a.ts'], extra = {}) =>
  planUnitSelection({
    files: FILES,
    changed,
    graph: graph(),
    timings: {},
    mode,
    fullShardCount: 2,
    ...extra
  })

describe('planUnitSelection', () => {
  it('applies selection on a non-draft pull request', () => {
    const result = plan('selected', undefined, { event: { pull_request: { draft: false } } })
    expect(result.mode).toBe('selected')
    expect(result.executionFiles).toEqual(['src/a.test.ts'])
    expect(result.shards).toEqual([{ index: 1, count: 1 }])
  })

  it('applies selection on a draft pull request', () => {
    const result = plan('selected', undefined, { event: { pull_request: { draft: true } } })
    expect(result.mode).toBe('selected')
    expect(result.executionFiles).toEqual(['src/a.test.ts'])
  })

  it('keeps the full inventory in shadow mode', () => {
    const result = plan('shadow')
    expect(result.mode).toBe('shadow')
    expect(result.executionFiles).toEqual(FILES)
    expect(result.candidateFiles).toEqual(['src/a.test.ts'])
    expect(result.shards).toEqual([
      { index: 1, count: 2 },
      { index: 2, count: 2 }
    ])
  })

  it('falls back to the full inventory when an input has no proven coverage', () => {
    const result = plan('selected', ['docs/readme.md'])
    expect(result.mode).toBe('shadow')
    expect(result.selectionAvailable).toBe(false)
    expect(result.executionFiles).toEqual(FILES)
    expect(result.shards).toHaveLength(2)
  })
})
