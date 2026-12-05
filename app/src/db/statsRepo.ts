import { and, count, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm'
import { toCategory } from '../mapper/category'
import { FORGIVEN_ROW, LEND_ROW, type CategoryAmount, type MonthSummary, type PeriodSummary } from '../types/domain'
import { monthRange } from '../utils/dates'
import { legacyReview, NECESSITIES, necessityOf, type Necessity } from '../utils/necessity'
import { inLedger, type DB } from './core'
import { categories, transactions as t } from './schema'

/**
 * 一段日期 [start, end) 的汇总。
 * - 支出 = 支出 − 退款（按分类冲减）+ 借出没收回的（先算支出，收回的从借出那天减掉；docs/需求.md §2.1）
 * - 收入另加：借入对方说不用还了，剩下的那天算收入
 * - excludeAssets：去掉买家当的支出（关联了家当的支出），只看日常消费（盘账固定这样，流水不去掉）。
 *   去掉时结余仍按真花出去的钱算：收入 − 日常支出 − 买家当（手机买了，钱确实不在了）
 * - filter：只算某一种必要性的支出（复盘标记优先，没标记按分类档位推定）；收入不受影响
 */
export function rangeSummary(
  db: DB,
  ledgerId: string,
  start: string,
  end: string,
  excludeAssets = false,
  filter: Necessity | 'all' = 'all',
): PeriodSummary {
  const inRange = and(inLedger(t, ledgerId), gte(t.date, start), lt(t.date, end))

  const rows = db
    .select({ categoryId: t.categoryId, type: t.type, review: t.review, cents: sql<number>`sum(${t.amountCents})` })
    .from(t)
    .where(and(inRange, excludeAssets ? sql`not (${t.type} = 'expense' and ${t.assetId} is not null)` : undefined))
    .groupBy(t.categoryId, t.type, t.review)
    .all()

  // 已合并或删除的分类也要能显示名字，所以不过滤 deletedAt
  const cats = new Map(
    db.select().from(categories).where(eq(categories.ledgerId, ledgerId)).all().map((r) => [r.id, toCategory(r)]),
  )

  let incomeCents = 0
  const income = new Map<string, number>()
  const net = new Map<string, number>()
  const necessity: Record<Necessity, number> = { necessary: 0, unnecessary: 0, pending: 0 }
  for (const r of rows) {
    const n = Number(r.cents ?? 0)
    if (r.type === 'income') {
      incomeCents += n
      if (r.categoryId) income.set(r.categoryId, (income.get(r.categoryId) ?? 0) + n)
    } else if ((r.type === 'expense' || r.type === 'refund') && r.categoryId) {
      const signed = r.type === 'expense' ? n : -n
      const kind = necessityOf(legacyReview(r.review), cats.get(r.categoryId)?.tier ?? null)
      necessity[kind] += signed
      if (filter !== 'all' && kind !== filter) continue
      net.set(r.categoryId, (net.get(r.categoryId) ?? 0) + signed)
    }
  }
  for (const k of NECESSITIES) necessity[k] = Math.max(0, necessity[k])

  const list: CategoryAmount[] = []
  let expenseCents = 0
  for (const [id, cents] of net) {
    expenseCents += cents
    const c = cats.get(id)
    if (!c || cents <= 0) continue
    list.push({ categoryId: id, name: c.name, icon: c.icon, color: c.color, tier: c.tier, cents })
  }
  list.sort((a, b) => b.cents - a.cents)
  const incomeList: CategoryAmount[] = []
  for (const [id, cents] of income) {
    const c = cats.get(id)
    if (c && cents > 0) incomeList.push({ categoryId: id, name: c.name, icon: c.icon, color: c.color, tier: c.tier, cents })
  }
  incomeList.sort((a, b) => b.cents - a.cents)
  const assetCents = Number(
    db
      .select({ n: sql<number>`coalesce(sum(${t.amountCents}), 0)` })
      .from(t)
      .where(and(inRange, eq(t.type, 'expense'), sql`${t.assetId} is not null`))
      .get()?.n ?? 0,
  )

  const txnCount = db.select({ n: count() }).from(t).where(inRange).get()?.n ?? 0

  const reviewed =
    db
      .select({ n: count() })
      .from(t)
      .innerJoin(categories, eq(categories.id, t.categoryId))
      .where(and(inRange, eq(t.type, 'expense'), inArray(categories.tier, ['flex', 'want']), inArray(t.review, ['necessary', 'unnecessary'])))
      .get()?.n ?? 0

  // 借出：先算支出（记在借出那天），收回的从原来那天减掉（backCents），收不回来的照样算。不进细算、必要性
  const lend = { lentCents: 0, backCents: 0, pendingCents: 0, lostCents: 0 }
  for (const r of db
    .select({ amountCents: t.amountCents, backCents: t.backCents, backState: t.backState })
    .from(t)
    .where(and(inRange, eq(t.type, 'lend')))
    .all()) {
    const left = r.amountCents - r.backCents
    lend.lentCents += r.amountCents
    lend.backCents += r.backCents
    if (r.backState === 'lost') lend.lostCents += left
    else lend.pendingCents += left
  }
  const lendNet = lend.lentCents - lend.backCents
  if (filter === 'all' && lendNet > 0) {
    expenseCents += lendNet
    list.push({ categoryId: LEND_ROW, name: '借出', icon: { kind: 'retro', name: 'brocade-pouch' }, color: 'zhuhong', tier: null, cents: lendNet })
    list.sort((a, b) => b.cents - a.cents)
  }
  // 借入对方说不用还了：剩下的钱在“不用还了”那天算收入
  const forgivenCents = Number(
    db
      .select({ n: sql<number>`coalesce(sum(${t.amountCents} - ${t.backCents}), 0)` })
      .from(t)
      .where(and(inLedger(t, ledgerId), eq(t.type, 'borrow'), eq(t.backState, 'forgiven'), gte(t.backOn, start), lt(t.backOn, end)))
      .get()?.n ?? 0,
  )
  if (forgivenCents > 0) {
    incomeCents += forgivenCents
    incomeList.push({ categoryId: FORGIVEN_ROW, name: '不用还的借款', icon: { kind: 'retro', name: 'iou' }, color: 'songlv', tier: null, cents: forgivenCents })
    incomeList.sort((a, b) => b.cents - a.cents)
  }

  const balanceCents = incomeCents - expenseCents - (excludeAssets ? assetCents : 0)
  return {
    incomeCents,
    expenseCents,
    balanceCents,
    txnCount,
    necessity,
    categories: list,
    incomeCategories: incomeList,
    assetCents,
    reviewed,
    mayReturnCents: filter === 'all' ? lend.pendingCents : 0,
    lend,
  }
}

/**
 * 一段日期 [start, end) 里每天的净支出（支出 − 退款），盘账的柱状图和“比上期同期”用。
 * 口径和 rangeSummary 一样：只算有分类的账，excludeAssets 去掉买家当，filter 只算某一种必要性
 */
export function dailySpend(
  db: DB,
  ledgerId: string,
  start: string,
  end: string,
  excludeAssets = false,
  filter: Necessity | 'all' = 'all',
): { date: string; cents: number }[] {
  const rows = db
    .select({ date: t.date, categoryId: t.categoryId, type: t.type, review: t.review, cents: sql<number>`sum(${t.amountCents})` })
    .from(t)
    .where(
      and(
        inLedger(t, ledgerId),
        gte(t.date, start),
        lt(t.date, end),
        inArray(t.type, ['expense', 'refund']),
        excludeAssets ? sql`not (${t.type} = 'expense' and ${t.assetId} is not null)` : undefined,
      ),
    )
    .groupBy(t.date, t.categoryId, t.type, t.review)
    .all()
  const tiers =
    filter === 'all' ? null : new Map(db.select({ id: categories.id, tier: categories.tier }).from(categories).where(eq(categories.ledgerId, ledgerId)).all().map((r) => [r.id, r.tier]))
  const byDay = new Map<string, number>()
  for (const r of rows) {
    if (!r.categoryId) continue
    if (tiers && necessityOf(legacyReview(r.review), (tiers.get(r.categoryId) ?? null) as Parameters<typeof necessityOf>[1]) !== filter) continue
    const signed = (r.type === 'expense' ? 1 : -1) * Number(r.cents ?? 0)
    byDay.set(r.date, (byDay.get(r.date) ?? 0) + signed)
  }
  if (filter === 'all') {
    // 借出算进借出那天（减掉已收回的），和 rangeSummary 一样
    for (const r of db
      .select({ date: t.date, cents: sql<number>`sum(${t.amountCents} - ${t.backCents})` })
      .from(t)
      .where(and(inLedger(t, ledgerId), gte(t.date, start), lt(t.date, end), eq(t.type, 'lend')))
      .groupBy(t.date)
      .all()) {
      byDay.set(r.date, (byDay.get(r.date) ?? 0) + Number(r.cents ?? 0))
    }
  }
  return [...byDay.entries()].map(([date, cents]) => ({ date, cents }))
}

export function monthSummary(db: DB, ledgerId: string, month: string, excludeAssets = false, filter: Necessity | 'all' = 'all'): MonthSummary {
  const { start, end } = monthRange(month)
  return { month, ...rangeSummary(db, ledgerId, start, end, excludeAssets, filter) }
}

/** 一段日期内金额最大的一笔支出的 id（含买家底的，和盘账的口径一样） */
export function largestExpenseId(db: DB, ledgerId: string, start: string, end: string): string | undefined {
  return db
    .select({ id: t.id })
    .from(t)
    .where(and(inLedger(t, ledgerId), eq(t.type, 'expense'), gte(t.date, start), lt(t.date, end)))
    .orderBy(desc(t.amountCents), desc(t.createdAt))
    .get()?.id
}
