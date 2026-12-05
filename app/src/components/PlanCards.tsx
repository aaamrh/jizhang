import { Pressable, View } from 'react-native'
import { colors, hairline, qinghua, radius, space, tint, vip } from '../theme'
import type { Product } from '../types/api'
import { formatYuan } from '../utils/money'
import { Txt } from './Txt'

/** 一个月合多少：按 30.4 天一个月，四舍五入到角 */
export const perMonthCents = (p: Pick<Product, 'priceCents' | 'days'>) => Math.round(p.priceCents / Math.max(1, Math.round(p.days / 30.4)) / 10) * 10

/** 默认选哪个：普通年卡（最常买），没有就第一个；自动续费的不默认选（得用户自己选） */
export const defaultPlan = (ps: Product[]) => {
  const once = ps.filter((p) => !p.autoRenew)
  return (once.find((p) => p.days >= 365 && p.days < 730) ?? once[0] ?? ps[0])?.id ?? null
}

/**
 * 选中自动续费的方案时，开通按钮上面这一行：续费多少钱、多久一次、怎么取消（国内自动续费要显著提示，苹果审核也要求）。
 * 续费按原价；首期有新人价、活动价时分开写
 */
export function AutoRenewNote({ p }: { p: Product }) {
  const every = p.days >= 365 ? '每年' : `每 ${p.days} 天`
  const first = p.priceCents < p.originalPriceCents ? `首期 ${formatYuan(p.priceCents)}，之后` : ''
  return (
    <Txt v="caption" muted center>
      {`${p.name}：${first}${every}自动续费 ${formatYuan(p.originalPriceCents)}，到期前 24 小时扣费。可以随时在 iPhone「设置 → Apple 账户 → 订阅」里取消。`}
    </Txt>
  )
}

/**
 * 套餐卡横排（会员页、开通提醒抽屉共用）：名字、价格、下面一行小字。
 * 只有后台真的设了活动价才划掉原价、显示角标（新人价也有角标）；平时写“约 ¥x/月”，月卡写天数。
 * 选中框：大掌柜鎏金，免广告钴蓝
 */
export function PlanCards({ products, pick, onPick, tier = 'vip' }: { products: Product[]; pick: string | null; onPick: (id: string) => void; tier?: 'vip' | 'noads' }) {
  const accent = tier === 'noads' ? qinghua.blue : vip.gold
  const priceOn = tier === 'noads' ? qinghua.blueDeep : vip.purple
  return (
    <View style={{ flexDirection: 'row', gap: space.xs }}>
      {products.map((p) => {
        const on = p.id === pick
        const promo = p.originalPriceCents > p.priceCents
        return (
          <Pressable
            key={p.id}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${p.name} ${formatYuan(p.priceCents)}`}
            onPress={() => onPick(p.id)}
            style={{
              flex: 1,
              alignItems: 'center',
              gap: space.xxs,
              paddingTop: space.md,
              paddingBottom: space.sm,
              borderRadius: radius.md,
              borderWidth: on ? hairline * 4 : hairline * 2,
              borderColor: on ? accent : colors.hair,
              backgroundColor: on ? tint(accent, 0.08) : colors.surface,
            }}
          >
            {p.badge ? (
              <View style={{ position: 'absolute', top: -space.sm, left: -hairline * 2, paddingHorizontal: space.xs, paddingVertical: hairline * 2, borderRadius: radius.sm, backgroundColor: priceOn }}>
                <Txt v="caption" color={colors.white}>
                  {p.badge}
                </Txt>
              </View>
            ) : null}
            <Txt v="small" color={on ? priceOn : colors.ink}>
              {p.name}
            </Txt>
            <Txt v="title" serif color={on ? priceOn : colors.ink}>
              {formatYuan(p.priceCents)}
            </Txt>
            <Txt v="caption" faint style={promo ? { textDecorationLine: 'line-through' } : undefined}>
              {promo ? formatYuan(p.originalPriceCents) : p.autoRenew ? '自动续费' : p.days >= 365 ? `约 ${formatYuan(perMonthCents(p))}/月` : `${p.days} 天`}
            </Txt>
          </Pressable>
        )
      })}
    </View>
  )
}
