import { describe, expect, it } from 'vitest'
import { nightlyKind } from './reminders'

const base = { i: 0, sunday: false, counted: false, record: true, weekly: true, review: true, pending: 3, reviewPlanned: false }

describe('每晚最多一条提醒', () => {
  it('今天没记账：只提醒记账', () => {
    expect(nightlyKind(base)).toBe('record')
    expect(nightlyKind({ ...base, sunday: true })).toBe('record')
  })
  it('今天记过了：周日看这周的账，平时有待细算的提醒细算', () => {
    expect(nightlyKind({ ...base, counted: true, sunday: true })).toBe('weekly')
    expect(nightlyKind({ ...base, counted: true })).toBe('review')
    expect(nightlyKind({ ...base, counted: true, pending: 0 })).toBeNull()
  })
  it('以后的日子先按没记排；细算只排一条', () => {
    expect(nightlyKind({ ...base, i: 1, counted: true })).toBe('record')
    expect(nightlyKind({ ...base, record: false, reviewPlanned: true })).toBeNull()
    expect(nightlyKind({ ...base, record: false, i: 3, sunday: true })).toBe('weekly')
  })
  it('开关都关着：不发', () => {
    expect(nightlyKind({ ...base, record: false, weekly: false, review: false })).toBeNull()
  })
})
