import { useCallback, useEffect, useRef, useState } from 'react'
import { Modal, Pressable, useWindowDimensions, View } from 'react-native'
import { Button } from '../../components/Button'
import { showAlert } from '../../components/dialogs'
import { FeatureIcon } from '../../components/Icon'
import { AutoRenewNote, defaultPlan, PlanCards } from '../../components/PlanCards'
import { Screen } from '../../components/Screen'
import { Txt } from '../../components/Txt'
import { NoAdsCard, VipCard, VipUnlock } from '../../components/Vip'
import { buyVip, loadProducts } from '../../hooks/account'
import { useAuth } from '../../store/authStore'
import { useUi } from '../../store/uiStore'
import { colors, GUTTER, qinghua, radius, space, vip } from '../../theme'
import type { Product, Tier, User } from '../../types/api'
import type { StackProps } from '../../types/navigation'
import { dayLabel } from '../../utils/dates'
import { formatYuan } from '../../utils/money'
import { VIP_NAME } from '../../utils/copy'
import { VIP_PERKS } from '../../utils/vipPerks'

const TIER_NAME: Record<Tier, string> = { vip: VIP_NAME, noads: '免广告' }
const NOADS_PERK = { title: '免广告', line: '打开账房时不放开屏广告' }

const untilOf = (u: User | null, t: Tier) => (t === 'vip' ? (u?.vipUntil ?? null) : (u?.noAdsUntil ?? null))
const activeOf = (u: User | null, t: Tier) => {
  const until = untilOf(u, t)
  return !!until && Date.parse(until) > Date.now()
}

/** 卡片下面一行：到期了说清楚到期后怎样；有效就不重复（卡上写了到期日） */
function statusText(u: User | null, t: Tier) {
  if (!u) return '登录后开通'
  const until = untilOf(u, t)
  if (!until || activeOf(u, t)) return ''
  const day = dayLabel(until.slice(0, 10))
  return t === 'vip'
    ? `${VIP_NAME}已于 ${day} 到期：家人新记的账暂停汇进家庭账本，续费后恢复，这段时间的账也会补上`
    : `免广告已于 ${day} 到期`
}

/**
 * 会员页（照鲨鱼记账的结构，2026-11-24 用户定）：卡头两个标签切换「大掌柜 / 免广告」，各自的卡面、权益、套餐；
 * 套餐三张横排，默认年卡，选好按底部按钮开通。不学它的“40w+ 人已开通”、用户评价、常驻“限时 5.5 折”、体验版会员。
 * 后台没有上架免广告套餐时只显示大掌柜，不出标签
 */
export default function VipPage({ navigation, route }: StackProps<'Vip'>) {
  const user = useAuth((s) => s.user)
  const [products, setProducts] = useState<Product[] | null>(null)
  const [error, setError] = useState('')
  const [tier, setTier] = useState<Tier>(route.params?.tier ?? 'vip')
  const [pick, setPick] = useState<Record<Tier, string | null>>({ vip: null, noads: null })
  const [busy, setBusy] = useState(false)
  const [unlock, setUnlock] = useState(false)
  const { width } = useWindowDimensions()
  const cardW = width - GUTTER * 2
  // 从“不是”变成“是”的那一刻，放一次腰牌落下的动画
  const wasVip = useRef(!!user?.isVip)
  useEffect(() => {
    if (user?.isVip && !wasVip.current) setUnlock(true)
    wasVip.current = !!user?.isVip
  }, [user?.isVip])

  const reload = useCallback(() => {
    loadProducts()
      .then((ps) => {
        setProducts(ps)
        const of = (t: Tier) => ps.filter((p) => (p.tier ?? 'vip') === t)
        setPick((cur) => {
          const keep = (t: Tier) => (cur[t] && of(t).some((p) => p.id === cur[t]) ? cur[t] : defaultPlan(of(t)))
          return { vip: keep('vip'), noads: keep('noads') }
        })
      })
      .catch((e) => setError(e?.message ?? '暂时取不到价格，稍后再试'))
  }, [])
  useEffect(reload, [reload, user?.id]) // 登录后重新取：新用户有新人价

  // 标题跟着标签走：大掌柜 / 免广告
  useEffect(() => navigation.setOptions({ title: TIER_NAME[tier] }), [navigation, tier])

  const plans = (products ?? []).filter((p) => (p.tier ?? 'vip') === tier)
  const hasNoAds = !!products?.some((p) => p.tier === 'noads')
  const chosen = plans.find((p) => p.id === pick[tier])
  const active = activeOf(user, tier)
  const coveredByVip = tier === 'noads' && !!user?.isVip // 大掌柜本身就不放广告

  const buy = async () => {
    if (!user) return navigation.navigate('Login')
    if (!chosen || busy) return
    setBusy(true)
    const st = await buyVip(chosen)
    setBusy(false)
    if (!st) reload() // 没下成单（比如价格刚变了）：取一次最新价格
    if (st === 'paid' && tier === 'noads' && useAuth.getState().user?.adFree) useUi.getState().showToast('已开通免广告')
  }

  const card = (t: Tier, style: object) =>
    t === 'vip' ? (
      <VipCard width={cardW} until={untilOf(user, 'vip')} active={activeOf(user, 'vip')} style={style} />
    ) : (
      <NoAdsCard width={cardW} until={untilOf(user, 'noads')} active={activeOf(user, 'noads')} style={style} />
    )
  const status = statusText(user, tier)

  const footer =
    coveredByVip || !plans.length ? null : (
      <View style={{ gap: space.xs }}>
        {chosen?.autoRenew ? <AutoRenewNote p={chosen} /> : null}
        <Button
          title={!user ? `登录后开通${TIER_NAME[tier]}` : `${active ? '续费' : '开通'}${TIER_NAME[tier]}${chosen ? ` ${formatYuan(chosen.priceCents)}` : ''}`}
          variant="primary"
          disabled={busy || (!!user && !chosen)}
          onPress={buy}
        />
        <Txt v="caption" faint center onPress={() => navigation.navigate('Legal', { kind: 'terms' })}>
          开通即表示同意《用户协议》中的会员条款 · 续费在原到期日上累加
        </Txt>
      </View>
    )

  return (
    <Screen footer={footer}>
      {/* 卡头两个标签 + 卡面：选中的标签和卡连成一片 */}
      <View>
        {hasNoAds ? (
          <View style={{ flexDirection: 'row' }}>
            {(['vip', 'noads'] as const).map((t, i) => {
              const on = t === tier
              const bg = t === 'vip' ? vip.purple : qinghua.porcelain
              return (
                <Pressable
                  key={t}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  onPress={() => setTier(t)}
                  style={{
                    flex: 1,
                    alignItems: 'center',
                    paddingVertical: space.sm,
                    borderTopLeftRadius: radius.md * 1.5,
                    borderTopRightRadius: radius.md * 1.5,
                    backgroundColor: on ? bg : colors.fill,
                    opacity: on && !activeOf(user, t) ? (t === 'vip' ? 0.72 : 0.85) : 1, // 和卡面一样，没开通时淡一点
                    marginLeft: i ? space.xxs : 0,
                  }}
                >
                  <Txt v="h2" serif color={on ? (t === 'vip' ? vip.goldLight : qinghua.blueDeep) : colors.ink3}>
                    {TIER_NAME[t]}
                  </Txt>
                </Pressable>
              )
            })}
          </View>
        ) : null}
        {card(tier, hasNoAds ? (tier === 'vip' ? { borderTopLeftRadius: 0 } : { borderTopRightRadius: 0 }) : {})}
      </View>
      {status ? (
        <Txt v="small" muted center>
          {status}
        </Txt>
      ) : null}
      {route.params?.reason ? (
        <Txt v="small" color={colors.seal} center>
          {route.params.reason}
        </Txt>
      ) : null}

      {/* 权益：大掌柜一排图标（点了看一句说明）；免广告就一条 */}
      {tier === 'vip' ? (
        <View style={{ gap: space.md }}>
          <Txt v="h2">{VIP_NAME}的权益</Txt>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            {[...VIP_PERKS.map((p) => ({ title: p.title, line: p.line, glyph: p.glyph })), { ...NOADS_PERK, glyph: 'paper-umbrella' }].map((p) => (
              <Pressable key={p.title} accessibilityRole="button" onPress={() => showAlert(p.title, p.line)} style={{ alignItems: 'center', gap: space.xs, flex: 1 }}>
                <FeatureIcon name={p.glyph} color={vip.gold} />
                <Txt v="caption" center>
                  {p.title}
                </Txt>
              </Pressable>
            ))}
          </View>
          <Txt v="caption" faint>
            以后新增的权益，已开通的{VIP_NAME}自动享有。记账、预算、细算、家底永远免费。
          </Txt>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: space.md, padding: space.lg, borderRadius: radius.md, backgroundColor: colors.surface }}>
          <FeatureIcon name="paper-umbrella" color={qinghua.blue} />
          <View style={{ flex: 1, gap: space.xxs }}>
            <Txt v="title">{NOADS_PERK.title}</Txt>
            <Txt v="small" muted>
              {coveredByVip
                ? `你是${VIP_NAME}，本来就不放广告，不用另外开通。`
                : `${NOADS_PERK.line}。只免广告，不含${VIP_NAME}的家庭账本、记账日历这些功能；${VIP_NAME}本身也不放广告。`}
            </Txt>
          </View>
        </View>
      )}

      {/* 套餐 */}
      {error ? <Txt v="small" muted center>{error}</Txt> : null}
      {!coveredByVip && plans.length ? (
        <PlanCards products={plans} pick={pick[tier]} onPick={(id) => setPick((cur) => ({ ...cur, [tier]: id }))} tier={tier} />
      ) : null}
      <Txt v="caption" faint center>
        会员跟账号走，换手机、换系统都能用。
      </Txt>

      <Modal transparent visible={unlock} animationType="fade" statusBarTranslucent onRequestClose={() => setUnlock(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(20,10,20,0.72)', alignItems: 'center', justifyContent: 'center', padding: GUTTER }}>
          {unlock ? <VipUnlock width={cardW} onDone={() => setUnlock(false)} /> : null}
        </View>
      </Modal>
    </Screen>
  )
}
