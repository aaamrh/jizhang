/**
 * 每晚的提醒：三种（记账、这周的账、细算）共用一个时间，一晚最多发一条。
 * 先后：今天还没记账 → 提醒记账；周日 → 看这周的账；这个月有待细算的 → 提醒细算
 */
export type Nightly = 'record' | 'weekly' | 'review'

export interface NightlyInput {
  /** 第几天：0 是今天 */
  i: number
  sunday: boolean
  /** 今天记过账了（只对 i = 0 有意义；以后的日子还不知道，先按没记排，记了会重排） */
  counted: boolean
  /** 三个开关 */
  record: boolean
  weekly: boolean
  review: boolean
  /** 这个月待细算的笔数 */
  pending: number
  /** 细算已经排过一条了：好几天不打开 App 只提醒一次，不天天追着问 */
  reviewPlanned: boolean
}

export function nightlyKind(o: NightlyInput): Nightly | null {
  if (o.record && !(o.i === 0 && o.counted)) return 'record'
  if (o.weekly && o.sunday) return 'weekly'
  if (o.review && o.pending > 0 && !o.reviewPlanned) return 'review'
  return null
}
