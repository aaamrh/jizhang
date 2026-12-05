// 导出 Excel 的表格内容（纯计算）：一笔账一行，按日期从新到旧。
// “金额”列带正负号，只放算进收支的钱（支出、退款、收入、借出、收回），直接求和就是结余；
// 转账、借入、还钱只是挪地方，金额放在“不计收支”列（以前转账也放在金额列，求和对不上结余）
import type { Cell } from './xlsx'
import { parseTags } from './tags'

type T = { type: string; amountCents: number; categoryId: string | null; walletId: string; toWalletId: string | null; date: string; note: string; review: string | null; tags?: string | null; person?: string | null; deletedAt: number | null; createdAt: number }
type Named = { id: string; name: string }

const TYPE_LABEL: Record<string, string> = { expense: '支出', income: '收入', transfer: '转账', refund: '退款', lend: '借出', borrow: '借入', collect: '收回', repay: '还钱' }
/** 算进收支的方向：+1 进、−1 出；不在这里的（转账、借入、还钱）放“不计收支”列 */
const SIGN: Record<string, number> = { expense: -1, lend: -1, income: 1, refund: 1, collect: 1 }
/** 不计收支的方向：借入钱进来 +，还钱、转账（从转出钱袋看）− */
const MOVE_SIGN: Record<string, number> = { borrow: 1, repay: -1, transfer: -1 }
const REVIEW_LABEL: Record<string, string> = { necessary: '必要', unnecessary: '非必要' }

export const EXCEL_HEADER = ['日期', '类型', '分类', '金额（元）', '不计收支（元）', '钱袋', '转入钱袋', '对方', '备注', '标签', '细算']
export const EXCEL_WIDTHS = [12, 6, 12, 12, 14, 12, 12, 10, 30, 16, 8]

export function excelRows(f: { transactions: T[]; categories: Named[]; wallets: Named[] }): Cell[][] {
  const cat = new Map(f.categories.map((c) => [c.id, c.name]))
  const wal = new Map(f.wallets.map((w) => [w.id, w.name]))
  const rows = f.transactions
    .filter((t) => t.deletedAt === null)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
    .map((t): Cell[] => [
      t.date,
      TYPE_LABEL[t.type] ?? t.type,
      t.categoryId ? (cat.get(t.categoryId) ?? '') : '',
      SIGN[t.type] ? SIGN[t.type]! * (t.amountCents / 100) : '',
      MOVE_SIGN[t.type] ? MOVE_SIGN[t.type]! * (t.amountCents / 100) : '',
      wal.get(t.walletId) ?? '',
      t.toWalletId ? (wal.get(t.toWalletId) ?? '') : '',
      t.person ?? '',
      t.note,
      parseTags(t.tags).join('、'),
      t.review ? (REVIEW_LABEL[t.review] ?? '') : '',
    ])
  return [EXCEL_HEADER, ...rows]
}
