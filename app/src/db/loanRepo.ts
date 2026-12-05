// 借还（docs/需求.md §2.3）：按人记的借出、借入、收回、还钱。
// - 借出（lend）是“可能回来的支出”：先算支出（记在借出那天），收回的钱从原来那天减掉（backCents），收不回来（烂账）只改状态
// - 借入（borrow）是借来的钱：不算收入；还钱（repay）是挪地方、不算支出；对方说不用还了，剩下的那天算收入
// - 收回（collect）、还钱按日期从早到晚分到这个人没了结的借出 / 借入上，分法记在 links 里，删掉这笔时退回去
// - 收回的、还的比欠的多，多出来的记成一笔“利息”收入 / 支出
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm'
import type { BackState } from '../types/domain'
import { DomainError, inLedger, newId, now, removed, touched, type DB } from './core'
import { transactions as t, wallets } from './schema'
import { ensureInterestCategory } from './seed'

export type LoanKind = 'lend' | 'borrow'
const SETTLE: Record<LoanKind, 'collect' | 'repay'> = { lend: 'collect', borrow: 'repay' }
export const PERSON_MAX = 20

export interface LoanInput {
  person: string
  amountCents: number
  walletId: string
  date: string
  dueOn?: string | null
  note?: string
}

type Link = { id: string; cents: number }
const parseLinks = (s: string | null): Link[] => {
  try {
    const v = JSON.parse(s || '[]') as Link[]
    return Array.isArray(v) ? v.filter((x) => typeof x?.id === 'string' && Number.isInteger(x?.cents)) : []
  } catch {
    return []
  }
}

function check(db: DB, ledgerId: string, v: LoanInput) {
  const person = v.person.trim()
  if (!person) throw new DomainError('请写上是谁')
  if (Array.from(person).length > PERSON_MAX) throw new DomainError(`名字最多 ${PERSON_MAX} 个字`)
  if (!Number.isInteger(v.amountCents) || v.amountCents <= 0) throw new DomainError('请输入大于 0 的金额')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) throw new DomainError('日期不正确')
  if (v.dueOn && (!/^\d{4}-\d{2}-\d{2}$/.test(v.dueOn) || v.dueOn < v.date)) throw new DomainError('约定还的日子不能早于借的那天')
  if (Array.from(v.note ?? '').length > 100) throw new DomainError('备注最多 100 个字')
  const w = db.select({ id: wallets.id }).from(wallets).where(and(inLedger(wallets, ledgerId), eq(wallets.id, v.walletId))).get()
  if (!w) throw new DomainError('请选择钱袋')
  return person
}

/** 借出 / 借入一笔。createdBy：登录后为当前用户 id */
export function recordLoan(db: DB, ledgerId: string, kind: LoanKind, v: LoanInput, createdBy: string | null = null): string {
  const person = check(db, ledgerId, v)
  const id = newId()
  db.insert(t)
    .values({
      id,
      ledgerId,
      ...touched(),
      createdAt: now(),
      createdBy,
      type: kind,
      amountCents: v.amountCents,
      categoryId: null,
      walletId: v.walletId,
      toWalletId: null,
      date: v.date,
      note: (v.note ?? '').trim(),
      person,
      dueOn: v.dueOn ?? null,
      backCents: 0,
      backState: 'pending',
    })
    .run()
  return id
}

/** 改一笔借出 / 借入：金额不能比已经回来的少；后面有收回 / 还钱时不能换人 */
export function updateLoan(db: DB, id: string, v: LoanInput) {
  const cur = db.select().from(t).where(and(eq(t.id, id), inArray(t.type, ['lend', 'borrow']))).get()
  if (!cur || cur.deletedAt) throw new DomainError('这笔已经不存在了')
  const person = check(db, cur.ledgerId, v)
  if (v.amountCents < cur.backCents) throw new DomainError(`已经${cur.type === 'lend' ? '收回' : '还了'} ¥${cur.backCents / 100}，金额不能比它少`)
  if (cur.backCents > 0 && person !== cur.person) throw new DomainError(`后面已经有${cur.type === 'lend' ? '收回' : '还钱'}的记录，不能换人`)
  const state: BackState | null =
    cur.backState === 'lost' || cur.backState === 'forgiven' ? (cur.backState as BackState) : v.amountCents === cur.backCents ? 'done' : 'pending'
  db.update(t)
    .set({ amountCents: v.amountCents, walletId: v.walletId, date: v.date, dueOn: v.dueOn ?? null, note: (v.note ?? '').trim(), person, backState: state, ...touched() })
    .where(eq(t.id, id))
    .run()
}

/** 这个人还没了结的借出 / 借入，借的日子早的在前 */
function openLoans(db: DB, ledgerId: string, kind: LoanKind, person: string) {
  return db
    .select()
    .from(t)
    .where(and(inLedger(t, ledgerId), eq(t.type, kind), eq(t.person, person), eq(t.backState, 'pending')))
    .orderBy(asc(t.date), asc(t.createdAt))
    .all()
}

/** 这个人还欠多少（借出：待收）/ 我还欠这个人多少（借入：待还） */
export function outstanding(db: DB, ledgerId: string, kind: LoanKind, person: string) {
  return openLoans(db, ledgerId, kind, person.trim()).reduce((a, r) => a + r.amountCents - r.backCents, 0)
}

/**
 * 收回（对借出）/ 还钱（对借入）：按日期从早到晚分到这个人没了结的那几笔上，分完的那笔算了结。
 * 比欠的多：多出来的另记一笔“利息”（收回多了是收入，还多了是支出），同一个钱袋、同一天。
 * 返回这笔收回 / 还钱的 id 和多出来的钱
 */
export function settleLoan(db: DB, ledgerId: string, kind: LoanKind, v: LoanInput, createdBy: string | null = null) {
  const person = check(db, ledgerId, v)
  const open = openLoans(db, ledgerId, kind, person)
  const owed = open.reduce((a, r) => a + r.amountCents - r.backCents, 0)
  if (owed <= 0) throw new DomainError(kind === 'lend' ? `${person}没有要还你的钱` : `你没有要还${person}的钱`)
  return db.transaction((tx) => {
    let left = Math.min(v.amountCents, owed)
    const links: Link[] = []
    for (const r of open) {
      if (left <= 0) break
      const cents = Math.min(left, r.amountCents - r.backCents)
      left -= cents
      links.push({ id: r.id, cents })
      const back = r.backCents + cents
      tx.update(t)
        .set({ backCents: back, backState: back >= r.amountCents ? 'done' : 'pending', backOn: back >= r.amountCents ? v.date : null, ...touched() })
        .where(eq(t.id, r.id))
        .run()
    }
    const paid = Math.min(v.amountCents, owed)
    const id = newId()
    const base = { ledgerId, ...touched(), createdAt: now(), createdBy, walletId: v.walletId, toWalletId: null, date: v.date, person }
    tx.insert(t)
      .values({ ...base, id, type: SETTLE[kind], amountCents: paid, categoryId: null, note: (v.note ?? '').trim(), links: JSON.stringify(links) })
      .run()
    const extraCents = v.amountCents - paid
    let extraId: string | null = null
    if (extraCents > 0) {
      extraId = newId()
      const income = kind === 'lend'
      tx.insert(t)
        .values({
          ...base,
          id: extraId,
          type: income ? 'income' : 'expense',
          amountCents: extraCents,
          categoryId: ensureInterestCategory(tx, ledgerId, income ? 'income' : 'expense'),
          note: income ? `${person}多还的` : `多还给${person}的`,
        })
        .run()
    }
    return { id, extraCents, extraId }
  })
}

/** 删一笔收回 / 还钱：分出去的钱退回到那几笔借出 / 借入上（它们回到没了结） */
export function undoSettle(db: DB, id: string) {
  const cur = db.select().from(t).where(and(eq(t.id, id), inArray(t.type, ['collect', 'repay']))).get()
  if (!cur || cur.deletedAt) return
  db.transaction((tx) => {
    for (const l of parseLinks(cur.links)) {
      const r = tx.select().from(t).where(eq(t.id, l.id)).get()
      if (!r) continue
      const back = Math.max(0, r.backCents - l.cents)
      const keep = r.backState === 'lost' || r.backState === 'forgiven'
      tx.update(t)
        .set({ backCents: back, backState: keep ? r.backState : back >= r.amountCents ? 'done' : 'pending', backOn: keep ? r.backOn : null, ...touched() })
        .where(eq(t.id, r.id))
        .run()
    }
    tx.update(t).set(removed()).where(eq(t.id, id)).run()
  })
}

/** 借出 / 借入不能删的原因：后面已经有收回 / 还钱；能删返回 null */
export function loanDeleteBlocker(db: DB, id: string): string | null {
  const r = db.select().from(t).where(eq(t.id, id)).get()
  if (!r || (r.type !== 'lend' && r.type !== 'borrow') || r.backCents <= 0) return null
  return r.type === 'lend' ? '这笔后面已经有收回的钱，先删掉那几笔收回' : '这笔后面已经有还钱的记录，先删掉那几笔还钱'
}

/** 收不回来了：这个人没了结的借出都记成烂账（只改状态，钱照样算支出） */
export function writeOff(db: DB, ledgerId: string, person: string, date: string) {
  for (const r of openLoans(db, ledgerId, 'lend', person)) {
    db.update(t).set({ backState: 'lost', backOn: date, ...touched() }).where(eq(t.id, r.id)).run()
  }
}

/** 不用还了：我借这个人的、没还完的，都改成不用还了；剩下的钱那天算收入 */
export function forgive(db: DB, ledgerId: string, person: string, date: string) {
  for (const r of openLoans(db, ledgerId, 'borrow', person)) {
    db.update(t).set({ backState: 'forgiven', backOn: date, ...touched() }).where(eq(t.id, r.id)).run()
  }
}

/** 撤销“收不回来了”“不用还了”：回到没了结 */
export function reopenLoan(db: DB, id: string) {
  const r = db.select().from(t).where(eq(t.id, id)).get()
  if (!r || (r.backState !== 'lost' && r.backState !== 'forgiven')) return
  db.update(t).set({ backState: r.backCents >= r.amountCents ? 'done' : 'pending', backOn: null, ...touched() }).where(eq(t.id, id)).run()
}

export interface PersonLoans {
  person: string
  /** 待收：借给他、还没收回的 */
  receivableCents: number
  /** 待还：他借给我、我还没还的 */
  payableCents: number
  /** 收不回来的（烂账） */
  lostCents: number
  /** 没了结的里面最早约定的日子 */
  nextDue: string | null
  /** 最近一笔往来的日子 */
  lastDate: string
  /** 都了结了（没有待收、待还） */
  settled: boolean
}

/** 借还页：按人列出往来，没了结的在前（约定日子近的在前），了结的按最近往来 */
export function listPeople(db: DB, ledgerId: string): PersonLoans[] {
  const rows = db
    .select()
    .from(t)
    .where(and(inLedger(t, ledgerId), inArray(t.type, ['lend', 'borrow', 'collect', 'repay']), isNotNull(t.person)))
    .all()
  const by = new Map<string, PersonLoans>()
  for (const r of rows) {
    const p = r.person!
    const x = by.get(p) ?? { person: p, receivableCents: 0, payableCents: 0, lostCents: 0, nextDue: null, lastDate: r.date, settled: true }
    if (r.date > x.lastDate) x.lastDate = r.date
    const left = r.amountCents - r.backCents
    if (r.backState === 'pending' && left > 0) {
      if (r.type === 'lend') x.receivableCents += left
      if (r.type === 'borrow') x.payableCents += left
      if (r.dueOn && (!x.nextDue || r.dueOn < x.nextDue)) x.nextDue = r.dueOn
    }
    if (r.type === 'lend' && r.backState === 'lost') x.lostCents += left
    by.set(p, x)
  }
  const list = [...by.values()].map((x) => ({ ...x, settled: x.receivableCents === 0 && x.payableCents === 0 }))
  return list.sort((a, b) => {
    if (a.settled !== b.settled) return a.settled ? 1 : -1
    if (!a.settled) return (a.nextDue ?? '9999') < (b.nextDue ?? '9999') ? -1 : (a.nextDue ?? '9999') > (b.nextDue ?? '9999') ? 1 : b.lastDate.localeCompare(a.lastDate)
    return b.lastDate.localeCompare(a.lastDate)
  })
}

/** 待收、待还合计（首页“要还”、钱袋页用） */
export function loanTotals(db: DB, ledgerId: string) {
  let receivableCents = 0
  let payableCents = 0
  for (const p of listPeople(db, ledgerId)) {
    receivableCents += p.receivableCents
    payableCents += p.payableCents
  }
  return { receivableCents, payableCents }
}

/** [from, to] 这几天约定要还的（没了结的借出、借入），同一天同一个人同一方向合在一起：约定那天早上提醒 */
export function dueLoans(db: DB, ledgerId: string, from: string, to: string) {
  const out = new Map<string, { kind: LoanKind; person: string; dueOn: string; cents: number }>()
  for (const r of db
    .select()
    .from(t)
    .where(and(inLedger(t, ledgerId), inArray(t.type, ['lend', 'borrow']), eq(t.backState, 'pending'), isNotNull(t.dueOn)))
    .all()) {
    if (!r.dueOn || r.dueOn < from || r.dueOn > to || !r.person) continue
    const key = `${r.type}|${r.person}|${r.dueOn}`
    const x = out.get(key) ?? { kind: r.type as LoanKind, person: r.person, dueOn: r.dueOn, cents: 0 }
    x.cents += r.amountCents - r.backCents
    out.set(key, x)
  }
  return [...out.values()].filter((x) => x.cents > 0).sort((a, b) => a.dueOn.localeCompare(b.dueOn))
}

/** 记过的人，最近用过的在前（记借还时直接选） */
export function knownPeople(db: DB, ledgerId: string): string[] {
  return listPeople(db, ledgerId)
    .sort((a, b) => b.lastDate.localeCompare(a.lastDate))
    .map((p) => p.person)
}
