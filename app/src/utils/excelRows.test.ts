import { describe, expect, it } from 'vitest'
import { excelRows } from './excelRows'

const t = (o: Partial<Parameters<typeof excelRows>[0]['transactions'][number]>) => ({
  type: 'expense',
  amountCents: 3250,
  categoryId: 'c1',
  walletId: 'w1',
  toWalletId: null,
  date: '2026-11-18',
  note: '',
  review: null,
  deletedAt: null,
  createdAt: 1,
  ...o,
})

describe('导出 Excel 的表格', () => {
  it('一笔一行，新的在前，支出是负数，删掉的不导出，名字对上', () => {
    const rows = excelRows({
      transactions: [
        t({ date: '2026-11-17', type: 'income', amountCents: 800000, categoryId: 'c2', note: '工资' }),
        t({ review: 'unnecessary', tags: '["云南旅行","报销"]' }),
        t({ type: 'transfer', categoryId: null, toWalletId: 'w2', amountCents: 10000, date: '2026-11-16' }),
        t({ deletedAt: 5, note: '删掉的' }),
      ],
      categories: [
        { id: 'c1', name: '外出就餐' },
        { id: 'c2', name: '工资' },
      ],
      wallets: [
        { id: 'w1', name: '现金' },
        { id: 'w2', name: '储钱罐' },
      ],
    })
    expect(rows).toHaveLength(4)
    expect(rows[1]).toEqual(['2026-11-18', '支出', '外出就餐', -32.5, '', '现金', '', '', '', '云南旅行、报销', '非必要'])
    expect(rows[2]![3]).toBe(8000)
    // 转账不计收支：金额列空着，放在“不计收支”列，求和才等于结余
    expect(rows[3]!.slice(1, 7)).toEqual(['转账', '', '', -100, '现金', '储钱罐'])
  })

  it('借还：借出、收回算进金额列（求和＝结余），借入、还钱放不计收支；写上对方', () => {
    const rows = excelRows({
      transactions: [
        t({ type: 'lend', categoryId: null, amountCents: 100000, person: '张三', createdAt: 4 }),
        t({ type: 'collect', categoryId: null, amountCents: 60000, person: '张三', createdAt: 3 }),
        t({ type: 'borrow', categoryId: null, amountCents: 50000, person: '李四', createdAt: 2 }),
        t({ type: 'repay', categoryId: null, amountCents: 50000, person: '李四', createdAt: 1 }),
      ],
      categories: [],
      wallets: [{ id: 'w1', name: '现金' }],
    })
    const body = rows.slice(1)
    expect(body.map((r) => [r[1], r[3], r[4], r[7]])).toEqual([
      ['借出', -1000, '', '张三'],
      ['收回', 600, '', '张三'],
      ['借入', '', 500, '李四'],
      ['还钱', '', -500, '李四'],
    ])
    expect(body.reduce((a, r) => a + (typeof r[3] === 'number' ? r[3] : 0), 0)).toBe(-400) // 借出 1000 收回 600：结余少 400
  })
})
