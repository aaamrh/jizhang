// 借还的说法和状态小标（docs/需求.md §2.3）。说法一律带方向，不单写“借”（用户：“借李四 1,000 不要出现这种不明确的话”）

type LoanType = 'lend' | 'borrow' | 'collect' | 'repay'
export const isLoanType = (t: string): t is LoanType => t === 'lend' || t === 'borrow' || t === 'collect' || t === 'repay'

/** 一笔借还的标题：借给张三 / 张三借给我 / 张三还我 / 还给张三 */
export function loanTitle(type: LoanType, person: string | null) {
  const p = person?.trim() || '别人'
  return type === 'lend' ? `借给${p}` : type === 'borrow' ? `${p}借给我` : type === 'collect' ? `${p}还我` : `还给${p}`
}

/**
 * 借出、借入后面的小标：tone back＝海棠红（能回来的钱），owe＝靛青（要还的钱），null 不着色。
 * 收回、还钱本身没有小标
 */
export function loanMark(t: { type: string; backState: string | null; backCents: number; amountCents: number }): { label: string; tone: 'back' | 'owe' | null } | null {
  if (t.type === 'lend') {
    if (t.backState === 'lost') return { label: '收不回', tone: 'back' }
    if (t.backState === 'done' || t.backCents >= t.amountCents) return { label: '已收回', tone: null }
    return { label: t.backCents > 0 ? '收回一部分' : '待收', tone: 'back' }
  }
  if (t.type === 'borrow') {
    if (t.backState === 'forgiven') return { label: '不用还了', tone: null }
    if (t.backState === 'done' || t.backCents >= t.amountCents) return { label: '已还清', tone: null }
    return { label: t.backCents > 0 ? '还了一部分' : '待还', tone: 'owe' }
  }
  return null
}

/** 约定的日子：没到写“约定 12月31日还”，过了写“约定 12月31日，过了 3 天”（不写“逾期”） */
export function dueText(dueOn: string, today: string) {
  const [, m, d] = dueOn.split('-').map(Number)
  const label = `${m}月${d}日`
  if (dueOn >= today) return `约定 ${label}还`
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueOn}T00:00:00Z`)) / 86_400_000)
  return `约定 ${label}，过了 ${days} 天`
}

/** 约定还款那天早上的提醒：借出“张三借的 ¥1,000，约定今天还”；借入“今天约定还给李四 ¥1,000” */
export function dueReminderText(kind: 'lend' | 'borrow', person: string, yuan: string) {
  return kind === 'lend' ? `${person}借的 ${yuan}，约定今天还。` : `今天约定还给${person} ${yuan}。`
}
