import { beforeEach, describe, expect, it } from 'vitest'
import type { DB } from './core'
import { dueLoans, forgive, listPeople, loanTotals, outstanding, recordLoan, reopenLoan, settleLoan, updateLoan, writeOff } from './loanRepo'
import { monthSummary } from './statsRepo'
import { makeTestDb } from './testDb'
import { deleteBlocker, deleteTxn, getTxn, personTxns } from './txnRepo'
import { listWallets } from './walletRepo'

let db: DB
let L: string
let bank: string
let wechat: string
const bal = (id: string) => listWallets(db, L).find((w) => w.id === id)!.balanceCents

beforeEach(async () => {
  ;({ db, ledgerId: L } = await makeTestDb())
  bank = listWallets(db, L).find((w) => w.name === '银行卡')!.id
  wechat = listWallets(db, L).find((w) => w.name === '微信')!.id
})

describe('借出', () => {
  it('先算支出、标能回来；收回一部分从借出那天减掉，钱回到钱袋，不算收入', () => {
    const id = recordLoan(db, L, 'lend', { person: '张三', amountCents: 100_000, walletId: bank, date: '2026-11-18', dueOn: '2026-12-31' })
    expect(bal(bank)).toBe(-100_000)
    let s = monthSummary(db, L, '2026-11')
    expect(s).toMatchObject({ expenseCents: 100_000, mayReturnCents: 100_000, incomeCents: 0 })
    expect(s.categories[0]).toMatchObject({ categoryId: 'lend', name: '借出', cents: 100_000 })

    settleLoan(db, L, 'lend', { person: '张三', amountCents: 60_000, walletId: wechat, date: '2026-12-05' })
    expect(bal(wechat)).toBe(60_000)
    s = monthSummary(db, L, '2026-11')
    expect(s).toMatchObject({ expenseCents: 40_000, mayReturnCents: 40_000, incomeCents: 0 })
    expect(s.lend).toEqual({ lentCents: 100_000, backCents: 60_000, pendingCents: 40_000, lostCents: 0 })
    expect(monthSummary(db, L, '2026-12')).toMatchObject({ expenseCents: 0, incomeCents: 0 }) // 收回那个月不多出收入
    expect(getTxn(db, id)).toMatchObject({ backCents: 60_000, backState: 'pending' })
    expect(outstanding(db, L, 'lend', '张三')).toBe(40_000)
  })

  it('收回的比借的多：多出来的记成利息收入；按日期从早到晚分到每一笔', () => {
    const a = recordLoan(db, L, 'lend', { person: '张三', amountCents: 30_000, walletId: bank, date: '2026-11-01' })
    const b = recordLoan(db, L, 'lend', { person: '张三', amountCents: 20_000, walletId: bank, date: '2026-11-10' })
    const r = settleLoan(db, L, 'lend', { person: '张三', amountCents: 55_000, walletId: bank, date: '2026-11-20' })
    expect(r.extraCents).toBe(5_000)
    expect(getTxn(db, a)).toMatchObject({ backCents: 30_000, backState: 'done' })
    expect(getTxn(db, b)).toMatchObject({ backCents: 20_000, backState: 'done' })
    const s = monthSummary(db, L, '2026-11')
    expect(s).toMatchObject({ expenseCents: 0, incomeCents: 5_000, mayReturnCents: 0 })
    expect(s.incomeCategories[0]).toMatchObject({ name: '利息', cents: 5_000 })
    expect(bal(bank)).toBe(5_000)
    expect(personTxns(db, L, '张三').map((x) => x.type).sort()).toEqual(['collect', 'income', 'lend', 'lend'])
  })

  it('删掉收回：分出去的钱退回去，借出回到没了结；后面有收回的借出不能删', () => {
    const id = recordLoan(db, L, 'lend', { person: '张三', amountCents: 10_000, walletId: bank, date: '2026-11-01' })
    const r = settleLoan(db, L, 'lend', { person: '张三', amountCents: 10_000, walletId: bank, date: '2026-11-02' })
    expect(deleteBlocker(db, id)).toMatch('先删掉那几笔收回')
    expect(() => deleteTxn(db, id)).toThrow()
    deleteTxn(db, r.id)
    expect(getTxn(db, id)).toMatchObject({ backCents: 0, backState: 'pending' })
    expect(deleteBlocker(db, id)).toBeNull()
  })

  it('收不回来了：只改状态，钱照样算支出，不再算能回来；撤销后回到待收', () => {
    const id = recordLoan(db, L, 'lend', { person: '张三', amountCents: 10_000, walletId: bank, date: '2026-11-01' })
    writeOff(db, L, '张三', '2026-11-30')
    const s = monthSummary(db, L, '2026-11')
    expect(s).toMatchObject({ expenseCents: 10_000, mayReturnCents: 0 })
    expect(s.lend.lostCents).toBe(10_000)
    expect(listPeople(db, L)[0]).toMatchObject({ person: '张三', receivableCents: 0, lostCents: 10_000, settled: true })
    reopenLoan(db, id)
    expect(loanTotals(db, L).receivableCents).toBe(10_000)
  })

  it('改金额不能比收回的少；没人欠时收回报错', () => {
    const id = recordLoan(db, L, 'lend', { person: '张三', amountCents: 10_000, walletId: bank, date: '2026-11-01' })
    settleLoan(db, L, 'lend', { person: '张三', amountCents: 4_000, walletId: bank, date: '2026-11-02' })
    expect(() => updateLoan(db, id, { person: '张三', amountCents: 3_000, walletId: bank, date: '2026-11-01' })).toThrow('金额不能比它少')
    expect(() => settleLoan(db, L, 'lend', { person: '李四', amountCents: 1, walletId: bank, date: '2026-11-02' })).toThrow('没有要还你的钱')
  })
})

describe('借入', () => {
  it('不算收入；还钱不算支出；还多了的记成利息支出', () => {
    recordLoan(db, L, 'borrow', { person: '李四', amountCents: 100_000, walletId: wechat, date: '2026-11-18' })
    expect(bal(wechat)).toBe(100_000)
    expect(monthSummary(db, L, '2026-11')).toMatchObject({ incomeCents: 0, expenseCents: 0 })
    expect(loanTotals(db, L)).toEqual({ receivableCents: 0, payableCents: 100_000 })
    const r = settleLoan(db, L, 'borrow', { person: '李四', amountCents: 102_000, walletId: wechat, date: '2026-11-28' })
    expect(r.extraCents).toBe(2_000)
    expect(monthSummary(db, L, '2026-11')).toMatchObject({ incomeCents: 0, expenseCents: 2_000 })
    expect(bal(wechat)).toBe(-2_000)
    expect(loanTotals(db, L).payableCents).toBe(0)
  })

  it('对方说不用还了：剩下的那天算收入', () => {
    recordLoan(db, L, 'borrow', { person: '李四', amountCents: 50_000, walletId: wechat, date: '2026-11-18' })
    settleLoan(db, L, 'borrow', { person: '李四', amountCents: 20_000, walletId: wechat, date: '2026-11-20' })
    forgive(db, L, '李四', '2026-12-01')
    expect(monthSummary(db, L, '2026-11').incomeCents).toBe(0)
    const d = monthSummary(db, L, '2026-12')
    expect(d.incomeCents).toBe(30_000)
    expect(d.incomeCategories[0]).toMatchObject({ categoryId: 'forgiven', cents: 30_000 })
    expect(loanTotals(db, L).payableCents).toBe(0)
  })
})

describe('约定还款的提醒', () => {
  it('只列没了结、约定在这几天的；同一天同一个人合在一起，减掉已经回来的', () => {
    recordLoan(db, L, 'lend', { person: '张三', amountCents: 10_000, walletId: bank, date: '2026-11-01', dueOn: '2026-12-10' })
    recordLoan(db, L, 'lend', { person: '张三', amountCents: 5_000, walletId: bank, date: '2026-11-02', dueOn: '2026-12-10' })
    settleLoan(db, L, 'lend', { person: '张三', amountCents: 3_000, walletId: bank, date: '2026-11-03' })
    recordLoan(db, L, 'borrow', { person: '李四', amountCents: 8_000, walletId: bank, date: '2026-11-01', dueOn: '2027-03-01' })
    expect(dueLoans(db, L, '2026-12-01', '2026-12-31')).toEqual([{ kind: 'lend', person: '张三', dueOn: '2026-12-10', cents: 12_000 }])
  })
})

describe('按人列', () => {
  it('没了结的在前、约定日子近的在前；名字不能空、太长', () => {
    recordLoan(db, L, 'lend', { person: '王五', amountCents: 100, walletId: bank, date: '2026-11-01', dueOn: '2026-12-31' })
    recordLoan(db, L, 'lend', { person: '张三', amountCents: 100, walletId: bank, date: '2026-11-02', dueOn: '2026-12-10' })
    const done = recordLoan(db, L, 'borrow', { person: '李四', amountCents: 100, walletId: bank, date: '2026-11-03' })
    settleLoan(db, L, 'borrow', { person: '李四', amountCents: 100, walletId: bank, date: '2026-11-04' })
    expect(getTxn(db, done)?.backState).toBe('done')
    expect(listPeople(db, L).map((p) => p.person)).toEqual(['张三', '王五', '李四'])
    expect(() => recordLoan(db, L, 'lend', { person: ' ', amountCents: 100, walletId: bank, date: '2026-11-01' })).toThrow('是谁')
    expect(() => recordLoan(db, L, 'lend', { person: '张三', amountCents: 100, walletId: bank, date: '2026-11-05', dueOn: '2026-11-01' })).toThrow('不能早于')
  })
})
