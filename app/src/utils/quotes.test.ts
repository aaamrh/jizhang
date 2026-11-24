import { describe, expect, it } from 'vitest'
import { QUOTES, quoteOfDay } from './quotes'

describe('开屏古话', () => {
  it('每类 3–5 句，每句都有白话', () => {
    for (const list of Object.values(QUOTES)) {
      expect(list.length).toBeGreaterThanOrEqual(3)
      expect(list.length).toBeLessThanOrEqual(5)
      for (const q of list) expect(q.plain.length).toBeGreaterThan(0)
    }
  })

  it('同一天同一句，相邻两天不同', () => {
    expect(quoteOfDay('2026-11-24')).toBe(quoteOfDay('2026-11-24'))
    expect(quoteOfDay('2026-11-24')).not.toBe(quoteOfDay('2026-11-25'))
  })
})
