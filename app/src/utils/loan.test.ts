import { describe, expect, it } from 'vitest'
import { dueReminderText, dueText, loanMark, loanTitle } from './loan'

describe('借还的说法', () => {
  it('一律带方向', () => {
    expect(loanTitle('lend', '张三')).toBe('借给张三')
    expect(loanTitle('borrow', '李四')).toBe('李四借给我')
    expect(loanTitle('collect', '张三')).toBe('张三还我')
    expect(loanTitle('repay', '李四')).toBe('还给李四')
  })
  it('小标：借出待收、收回一部分是海棠红；借入待还是靛青；了结的不着色', () => {
    expect(loanMark({ type: 'lend', backState: 'pending', backCents: 0, amountCents: 100 })).toEqual({ label: '待收', tone: 'back' })
    expect(loanMark({ type: 'lend', backState: 'pending', backCents: 40, amountCents: 100 })).toEqual({ label: '收回一部分', tone: 'back' })
    expect(loanMark({ type: 'lend', backState: 'lost', backCents: 0, amountCents: 100 })).toEqual({ label: '收不回', tone: 'back' })
    expect(loanMark({ type: 'lend', backState: 'done', backCents: 100, amountCents: 100 })).toEqual({ label: '已收回', tone: null })
    expect(loanMark({ type: 'borrow', backState: 'pending', backCents: 0, amountCents: 100 })).toEqual({ label: '待还', tone: 'owe' })
    expect(loanMark({ type: 'borrow', backState: 'forgiven', backCents: 0, amountCents: 100 })).toEqual({ label: '不用还了', tone: null })
    expect(loanMark({ type: 'collect', backState: null, backCents: 0, amountCents: 100 })).toBeNull()
  })
  it('约定那天的提醒带方向', () => {
    expect(dueReminderText('lend', '张三', '¥1,000')).toBe('张三借的 ¥1,000，约定今天还。')
    expect(dueReminderText('borrow', '李四', '¥1,000')).toBe('今天约定还给李四 ¥1,000。')
  })
  it('约定的日子：没到、到了、过了', () => {
    expect(dueText('2026-12-31', '2026-12-03')).toBe('约定 12月31日还')
    expect(dueText('2026-12-31', '2026-12-31')).toBe('约定 12月31日还')
    expect(dueText('2026-12-31', '2027-01-03')).toBe('约定 12月31日，过了 3 天')
  })
})
