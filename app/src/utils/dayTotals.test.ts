import { describe, expect, it } from 'vitest'
import { dayTotals, dayTotalsText } from './dayTotals'

describe('按天合计', () => {
  it('退款冲减支出，转账不算', () => {
    const items = [
      { type: 'expense', amountCents: 5000 },
      { type: 'refund', amountCents: 2000 },
      { type: 'income', amountCents: 10000 },
      { type: 'transfer', amountCents: 99900 },
    ]
    expect(dayTotals(items)).toEqual({ expenseCents: 3000, incomeCents: 10000, mayReturnCents: 0 })
    expect(dayTotalsText(3000, 10000)).toBe('　支出 30　收入 100')
  })
  it('当天只有退款：写“退回”，不写成支出', () => {
    const t = dayTotals([{ type: 'refund', amountCents: 5000 }])
    expect(t.expenseCents).toBe(-5000)
    expect(dayTotalsText(t.expenseCents, t.incomeCents)).toBe('　退回 50')
  })
  it('借出没收回的算支出，标出能回来的；收回的减掉；烂账照样算但不算能回来；借入、收回、还钱不算', () => {
    const t = dayTotals([
      { type: 'lend', amountCents: 100000, backCents: 40000, backState: 'pending' },
      { type: 'lend', amountCents: 5000, backCents: 0, backState: 'lost' },
      { type: 'borrow', amountCents: 99900 },
      { type: 'collect', amountCents: 40000 },
      { type: 'repay', amountCents: 100 },
    ])
    expect(t).toEqual({ expenseCents: 65000, incomeCents: 0, mayReturnCents: 60000 })
    expect(dayTotalsText(t.expenseCents, t.incomeCents, t.mayReturnCents)).toBe('　支出 650（其中能回来 600）')
  })
  it('一分没花也没收：空串', () => {
    expect(dayTotalsText(0, 0)).toBe('')
  })
})
