import { formatPlain } from './money'

type Item = { type: string; amountCents: number; backCents?: number; backState?: string | null }

/**
 * 一组账的支出和收入，和月合计同一口径：退款冲减支出；借出没收回的算支出（收回的从借出那天减掉）；
 * 转账、借入、收回、还钱不算。mayReturnCents：支出里能回来的（借出还没收回、也没算烂账的）。
 * 支出可能是负数（当天退回的比花的多）
 */
export function dayTotals(items: readonly Item[]) {
  let expenseCents = 0
  let incomeCents = 0
  let mayReturnCents = 0
  for (const t of items) {
    if (t.type === 'expense') expenseCents += t.amountCents
    else if (t.type === 'refund') expenseCents -= t.amountCents
    else if (t.type === 'income') incomeCents += t.amountCents
    else if (t.type === 'lend') {
      const left = t.amountCents - (t.backCents ?? 0)
      expenseCents += left
      if (t.backState === 'pending') mayReturnCents += left
    }
  }
  return { expenseCents, incomeCents, mayReturnCents }
}

/** 日期标题后面的合计：“　支出 1,080（其中能回来 1,000）　收入 100”；当天退回的比花的多写“退回 30”；都没有就是空串 */
export function dayTotalsText(expenseCents: number, incomeCents: number, mayReturnCents = 0) {
  const parts: string[] = []
  if (expenseCents > 0) parts.push(`支出 ${formatPlain(expenseCents)}${mayReturnCents > 0 ? `（其中能回来 ${formatPlain(mayReturnCents)}）` : ''}`)
  else if (expenseCents < 0) parts.push(`退回 ${formatPlain(-expenseCents)}`)
  if (incomeCents > 0) parts.push(`收入 ${formatPlain(incomeCents)}`)
  return parts.map((p) => `　${p}`).join('')
}
