import { describe, expect, it } from 'vitest'
import {
  computeBalancedRowCounts,
  estimateFilterButtonWidth,
  FILTER_LABEL_BREAKPOINT,
  splitIntoBalancedRows,
  TRAY_HORIZONTAL_INSET,
  TRAY_ITEM_GAP,
} from './balanced-rows'

describe('computeBalancedRowCounts', () => {
  it('handles empty, single-item, and unmeasured containers', () => {
    expect(computeBalancedRowCounts([], 400)).toEqual([])
    expect(computeBalancedRowCounts([80], 400)).toEqual([1])
    expect(computeBalancedRowCounts([80, 80, 80], 0)).toEqual([3])
    expect(computeBalancedRowCounts([80, 80, 80], -10)).toEqual([3])
  })

  it('keeps all items on one row when they fit', () => {
    // 7 items * 80px + 6 * 2px gaps = 572px
    expect(computeBalancedRowCounts(Array.from<number>({ length: 7 }).fill(80), 572)).toEqual([7])
    expect(computeBalancedRowCounts(Array.from<number>({ length: 5 }).fill(80), 420)).toEqual([5])
  })

  it('splits evenly into balanced rows instead of greedy orphan rows', () => {
    // 7 items where 6 would fit greedily (6 * 80 + 10 = 490 <= 500), must balance to [4, 3]
    expect(computeBalancedRowCounts(Array.from<number>({ length: 7 }).fill(80), 500)).toEqual([4, 3])

    // 5 items where 4 would fit greedily (4 * 80 + 6 = 326 <= 360), must balance to [3, 2]
    expect(computeBalancedRowCounts(Array.from<number>({ length: 5 }).fill(80), 360)).toEqual([3, 2])

    // 6 items where 5 would fit greedily (5 * 80 + 8 = 408 <= 440), must balance to [3, 3]
    expect(computeBalancedRowCounts(Array.from<number>({ length: 6 }).fill(80), 440)).toEqual([3, 3])

    // 8 items where 7 would fit greedily (7 * 80 + 12 = 572 <= 600), must balance to [4, 4]
    expect(computeBalancedRowCounts(Array.from<number>({ length: 8 }).fill(80), 600)).toEqual([4, 4])

    // 4 items where 3 would fit greedily (3 * 80 + 4 = 244 <= 260), must balance to [2, 2]
    expect(computeBalancedRowCounts(Array.from<number>({ length: 4 }).fill(80), 260)).toEqual([2, 2])
  })

  it('balances into 3 rows cleanly without orphans (e.g. 7 -> 3+2+2, not 3+3+1)', () => {
    // 4 items = 326px > 260px, 3 items = 244px <= 260px -> [3, 2, 2]
    expect(computeBalancedRowCounts(Array.from<number>({ length: 7 }).fill(80), 260)).toEqual([3, 2, 2])
  })

  it('falls back to one item per row when container is narrower than a single item', () => {
    expect(computeBalancedRowCounts([100, 100, 100], 50)).toEqual([1, 1, 1])
  })
})

describe('splitIntoBalancedRows', () => {
  it('preserves item order while splitting into balanced sub-arrays', () => {
    const items = [
      'Repos',
      'Inbox',
      'Unread',
      'Mentions',
      'Active',
      'Pinned',
      'Dismissed',
    ]
    const widths = items.map(label => estimateFilterButtonWidth(label, 120, true))

    // At 543px sidebar (505px inner), 7 labeled mode tabs must split into 4 + 3
    const rows = splitIntoBalancedRows(items, widths, 543 - TRAY_HORIZONTAL_INSET, TRAY_ITEM_GAP)
    expect(rows).toEqual([
      ['Repos', 'Inbox', 'Unread', 'Mentions'],
      ['Active', 'Pinned', 'Dismissed'],
    ])
  })
})

describe('sidebar filter trays across full 260px–800px resize range', () => {
  const modeTabs = [
    { label: 'Repos', count: 109 },
    { label: 'Inbox', count: 443 },
    { label: 'Unread', count: 306 },
    { label: 'Mentions', count: 108 },
    { label: 'Active', count: 148 },
    { label: 'Pinned', count: 0 },
    { label: 'Dismissed', count: 500 },
  ]

  const sevenCategories = [
    { label: 'All', count: 443 },
    { label: 'PRs', count: 234 },
    { label: 'Issues', count: 125 },
    { label: 'Discussions', count: 31 },
    { label: 'Releases', count: 20 },
    { label: 'Security', count: 28 },
    { label: 'Others', count: 5 },
  ]

  const fiveCategories = [
    { label: 'All', count: 443 },
    { label: 'PRs', count: 234 },
    { label: 'Issues', count: 125 },
    { label: 'Security', count: 28 },
    { label: 'Others', count: 5 },
  ]

  function computeRowsAtSidebarWidth(
    items: readonly { label: string, count: number }[],
    sidebarWidth: number,
  ): number[] {
    const showLabel = sidebarWidth >= FILTER_LABEL_BREAKPOINT
    const widths = items.map(item => estimateFilterButtonWidth(item.label, item.count, showLabel))
    return computeBalancedRowCounts(widths, sidebarWidth - TRAY_HORIZONTAL_INSET, TRAY_ITEM_GAP)
  }

  it('never produces an orphan row of 1 for mode tabs or category trays from 260px to 800px', () => {
    const scenarios = [
      modeTabs,
      sevenCategories,
      fiveCategories,
      fiveCategories.map(item => ({ ...item, count: 4500 })),
    ]

    for (const items of scenarios) {
      for (let width = 260; width <= 800; width += 5) {
        const rows = computeRowsAtSidebarWidth(items, width)
        const total = rows.reduce((sum, count) => sum + count, 0)
        expect(total).toBe(items.length)
        for (const count of rows)
          expect(count).toBeGreaterThanOrEqual(2)
        expect(Math.max(...rows) - Math.min(...rows)).toBeLessThanOrEqual(1)
      }
    }
  })

  it('matches expected breakpoints for 7 mode tabs', () => {
    // Narrow compact (<330px): balanced 4 + 3
    expect(computeRowsAtSidebarWidth(modeTabs, 260)).toEqual([4, 3])
    // Compact single row (340px–479px): 1 row of 7
    expect(computeRowsAtSidebarWidth(modeTabs, 340)).toEqual([7])
    expect(computeRowsAtSidebarWidth(modeTabs, 479)).toEqual([7])
    // Medium labeled (480px–650px, including 543px screenshot): balanced 4 + 3
    expect(computeRowsAtSidebarWidth(modeTabs, 480)).toEqual([4, 3])
    expect(computeRowsAtSidebarWidth(modeTabs, 543)).toEqual([4, 3])
    expect(computeRowsAtSidebarWidth(modeTabs, 650)).toEqual([4, 3])
    // Wide labeled (680px+): 1 row of 7
    expect(computeRowsAtSidebarWidth(modeTabs, 680)).toEqual([7])
  })

  it('handles both 7-item and T41 5-item category trays cleanly', () => {
    expect(computeRowsAtSidebarWidth(sevenCategories, 543)).toEqual([4, 3])
    expect(computeRowsAtSidebarWidth(sevenCategories, 680)).toEqual([7])
    expect(computeRowsAtSidebarWidth(fiveCategories, 260)).toEqual([5])
    expect(computeRowsAtSidebarWidth(fiveCategories, 480)).toEqual([5])
    expect(computeRowsAtSidebarWidth(fiveCategories, 543)).toEqual([5])
  })
})
