import { describe, expect, it } from 'vitest'
import { computeVirtualWindow } from './useVirtualList'

function buildOffsets(heights: number[]): { offsets: number[], totalHeight: number } {
  const offsets = [0]
  let total = 0
  for (const h of heights) {
    total += h
    offsets.push(total)
  }
  return { offsets, totalHeight: total }
}

describe('computeVirtualWindow', () => {
  it('returns an empty window when there are no items', () => {
    expect(computeVirtualWindow({
      offsets: [0],
      totalHeight: 0,
      scrollTop: 0,
      viewportHeight: 500,
    })).toEqual({
      startIndex: 0,
      endIndex: 0,
      topPadding: 0,
      bottomPadding: 0,
      totalHeight: 0,
    })
  })

  it('computes visible slice with overscan and accurate spacers for 500 variable-height rows', () => {
    const heights = Array.from({ length: 500 }, (_, i) => (i % 2 === 0
      ? 50
      : 70))
    const { offsets, totalHeight } = buildOffsets(heights)

    // Scroll to row ~200 (average height 60 => offset 12000)
    const win = computeVirtualWindow({
      offsets,
      totalHeight,
      scrollTop: offsets[200],
      viewportHeight: 600,
      overscan: 5,
    })

    expect(win.startIndex).toBe(195)
    expect(win.endIndex).toBe(215)
    expect(win.topPadding).toBe(offsets[195])
    expect(win.bottomPadding).toBe(totalHeight - offsets[215])
    expect(win.endIndex - win.startIndex).toBe(20)
  })

  it('clamps cleanly at the top and bottom of the list', () => {
    const { offsets, totalHeight } = buildOffsets(Array.from<number>({ length: 100 }).fill(60))

    const top = computeVirtualWindow({
      offsets,
      totalHeight,
      scrollTop: 0,
      viewportHeight: 300,
      overscan: 4,
    })
    expect(top.startIndex).toBe(0)
    expect(top.topPadding).toBe(0)
    expect(top.endIndex).toBe(9)

    const bottom = computeVirtualWindow({
      offsets,
      totalHeight,
      scrollTop: totalHeight - 300,
      viewportHeight: 300,
      overscan: 4,
    })
    expect(bottom.endIndex).toBe(100)
    expect(bottom.bottomPadding).toBe(0)
    expect(bottom.startIndex).toBe(91)
  })
})
