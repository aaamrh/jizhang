import { useEffect, useState, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { Easing, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming, type SharedValue } from 'react-native-reanimated'
import { Button } from '../../components/Button'
import { CategoryIcon } from '../../components/CategoryIcon'
import { Segmented } from '../../components/Chip'
import { attempt } from '../../components/dialogs'
import { EmptyState, Stat } from '../../components/Misc'
import { itemIn, itemLayout, SPRING } from '../../components/motion'
import { Screen } from '../../components/Screen'
import { Section } from '../../components/Section'
import { Txt } from '../../components/Txt'
import { txnActions } from '../../hooks/actions'
import { useReviewed } from '../../hooks/data'
import { colors, necessityColors, radius, shadow, shadowRaised, space } from '../../theme'
import type { Review, TxnView } from '../../types/domain'
import type { StackProps } from '../../types/navigation'
import { dayLabel, monthLabel } from '../../utils/dates'
import { formatYuan } from '../../utils/money'

const VERDICTS: { value: Review; label: string }[] = [
  { value: 'necessary', label: '必要' },
  { value: 'unnecessary', label: '非必要' },
]

// 一句就够：不说教、不用“看情况”这类术语（用户嫌“把钱花在刀刃上。这个月看情况……”不好听）
const INTRO = '一笔笔看看，花得值不值。'
// 已经标过的先列最近这几笔，多了点“全部”展开（每笔弹性、享受都要看，一个月可能上百笔）
const DONE_SHOWN = 5

/** 结束页的话：只鼓励，不评判 */
function closing(need: number, noNeed: number) {
  if (noNeed === 0) return '这个月的钱，都花得值。'
  if (need >= noNeed) return '大部分钱都花得值。'
  return '看清了哪些可以省，下个月的钱会更听你的话。'
}

// 一叠卡片：后面最多露两张，每张往下露一道边、略小、略歪，像一叠账条
const PEEK = space.sm
const BEHIND = 2
const TILT = 1.4

/**
 * 叠里的一张：p 是第几层（0 最上面）。换层时弹簧挪过去；后面的只是空白的纸，最上面那张才写内容。
 * 最上面那张能左右滑：往右是必要、往左是非必要（和按钮一样），滑的时候角上浮出“必要 / 非必要”的字样，
 * 滑够远（或甩得快）就标上；不够就弹回去。拖动的位移每张卡自己存，飞走时接着这个位置走，不跳
 */
function DeckCard({ p, tilt, children, onSwipe }: { p: number; tilt: number; children: ReactNode; onSwipe?: (r: Review) => void }) {
  const reduce = useReducedMotion()
  const pos = useSharedValue(p)
  const drag = useSharedValue(0)
  useEffect(() => {
    pos.value = reduce ? p : withSpring(p, SPRING)
  }, [p, reduce, pos])
  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: drag.value },
      { translateY: pos.value * PEEK },
      { scale: 1 - pos.value * 0.05 },
      { rotate: `${pos.value * tilt + drag.value / 24}deg` },
    ],
  }))
  const yes = useAnimatedStyle(() => ({ opacity: Math.min(1, Math.max(0, drag.value / SWIPE_MARK)) }))
  const no = useAnimatedStyle(() => ({ opacity: Math.min(1, Math.max(0, -drag.value / SWIPE_MARK)) }))
  const pan = Gesture.Pan()
    .enabled(!!onSwipe)
    .activeOffsetX([-12, 12])
    .failOffsetY([-10, 10])
    .onUpdate((e) => {
      drag.value = e.translationX
    })
    .onEnd((e) => {
      const far = Math.abs(e.translationX) > SWIPE_MARK || Math.abs(e.velocityX) > 800
      if (far && onSwipe) runOnJS(onSwipe)(e.translationX > 0 ? 'necessary' : 'unnecessary')
      else drag.value = withSpring(0, SPRING)
    })
  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[
          { flex: p > 0 ? 1 : undefined, backgroundColor: colors.surface, borderRadius: radius.md, padding: space.md, gap: space.sm, transformOrigin: 'bottom' },
          p > 0 ? shadow : shadowRaised,
          style,
        ]}
      >
        {p === 0 ? <Animated.View entering={itemIn} style={{ gap: space.sm }}>{children}</Animated.View> : null}
        {p === 0 ? (
          <>
            <Animated.View pointerEvents="none" style={[st.mark, { left: space.md, borderColor: necessityColors.necessary, transform: [{ rotate: '-10deg' }] }, yes]}>
              <Txt v="h2" serif color={necessityColors.necessary}>
                必要
              </Txt>
            </Animated.View>
            <Animated.View pointerEvents="none" style={[st.mark, { right: space.md, borderColor: necessityColors.unnecessary, transform: [{ rotate: '10deg' }] }, no]}>
              <Txt v="h2" serif color={necessityColors.unnecessary}>
                非必要
              </Txt>
            </Animated.View>
          </>
        ) : null}
      </Animated.View>
    </GestureDetector>
  )
}

/** 往左右滑多远算标上 */
const SWIPE_MARK = 96
const st = StyleSheet.create({
  mark: { position: 'absolute', top: space.md, borderWidth: 2, borderRadius: radius.sm, paddingHorizontal: space.sm, paddingVertical: space.xxs, backgroundColor: colors.surface },
})

/** 最上面那张标完飞走：必要往右、非必要往左，边飞边转、变淡 */
function flyOut(dir: SharedValue<number>) {
  return (values: { windowWidth: number }) => {
    'worklet'
    const d = dir.value
    const t = { duration: 260, easing: Easing.in(Easing.quad) }
    return {
      initialValues: { transform: [{ translateX: 0 }, { rotate: '0deg' }], opacity: 1 },
      animations: { transform: [{ translateX: withTiming(d * values.windowWidth, t) }, { rotate: withTiming(`${d * 12}deg`, t) }], opacity: withTiming(0, t) },
    }
  }
}

/** 已复盘的一笔：可以直接改标记 */
function ReviewedRow({ t }: { t: TxnView }) {
  return (
    <Animated.View entering={itemIn} layout={itemLayout} style={{ gap: space.xs, paddingVertical: space.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        {t.categoryIcon ? <CategoryIcon icon={t.categoryIcon} color={t.categoryColor} /> : null}
        <View style={{ flex: 1 }}>
          <Txt numberOfLines={1}>{t.note || t.categoryName}</Txt>
          <Txt v="caption" muted>
            {dayLabel(t.date)}
          </Txt>
        </View>
        <Txt serif>{formatYuan(t.amountCents)}</Txt>
      </View>
      <Segmented options={VERDICTS} value={t.review as Review} onChange={(v) => attempt(() => txnActions.review(t.id, v))} />
    </Animated.View>
  )
}

function ReviewedSection({ done }: { done: TxnView[] }) {
  const [all, setAll] = useState(false)
  if (done.length === 0) return null
  const shown = all ? done : done.slice(0, DONE_SHOWN)
  return (
    <Section title={`已细算 ${done.length} 笔`}>
      {shown.map((t) => (
        <ReviewedRow key={t.id} t={t} />
      ))}
      {done.length > shown.length ? <Button title={`全部 ${done.length} 笔`} variant="ghost" onPress={() => setAll(true)} /> : null}
    </Section>
  )
}

export default function ReviewPage({ navigation, route }: StackProps<'Review'>) {
  const { month } = route.params
  // 开始时定下这一轮要看的几笔，标记过程中列表不变
  const [list] = useState(() => txnActions.reviewList(month))
  const [i, setI] = useState(0)
  const done = useReviewed(month)
  const reduce = useReducedMotion()
  const dir = useSharedValue(1) // 最上面那张往哪边飞

  const mark = (r: Review) => {
    if (!attempt(() => txnActions.review(list[i]!.id, r))) return
    dir.value = r === 'necessary' ? 1 : -1
    setI(i + 1)
  }

  if (list.length === 0)
    return (
      <Screen>
        <Txt v="small" muted center>
          {INTRO}
        </Txt>
        <EmptyState glyph="seal" text="这个月的花销都细算过了" />
        <ReviewedSection done={done} />
      </Screen>
    )

  if (i >= list.length) {
    const need = done.filter((t) => t.review === 'necessary').length
    const noNeed = done.length - need
    const pct = (n: number) => (done.length ? Math.round((n / done.length) * 100) : 0)
    return (
      <Screen footer={<Button title="好的" variant="primary" onPress={() => navigation.goBack()} />}>
        <Section title={`${monthLabel(month)}细算`}>
          <View style={{ flexDirection: 'row' }}>
            <Stat value={`${pct(need)}%`} label="必要" v="display" color={necessityColors.necessary} />
            <Stat value={`${pct(noNeed)}%`} label="非必要" v="display" color={necessityColors.unnecessary} />
          </View>
          <Txt center>{closing(need, noNeed)}</Txt>
        </Section>
        <ReviewedSection done={done} />
      </Screen>
    )
  }

  const t = list[i]!
  // 这一张和后面露边的两张；先画最下面的，最上面那张最后画（盖在上面）。原来的“第 1 / 2 笔”改成这叠卡片（用户要的）
  const deck = list.slice(i, i + 1 + BEHIND).map((x, k) => ({ x, p: k, tilt: ((i + k) % 2 ? 1 : -1) * TILT })).reverse()
  const card = (
    <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            {t.categoryIcon ? <CategoryIcon icon={t.categoryIcon} color={t.categoryColor} variant="lg" /> : null}
            <View style={{ flex: 1, gap: space.xxs }}>
              <Txt v="h2">{t.categoryName}</Txt>
              <Txt v="small" muted>
                {dayLabel(t.date)}
                {t.note ? ` · ${t.note}` : ''}
              </Txt>
            </View>
          </View>
          <Txt v="display" center style={{ paddingVertical: space.md }}>
            {formatYuan(t.amountCents)}
          </Txt>
          <Txt muted center>
            回头看，这笔：
          </Txt>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            {/* 必要在右边：点了往右飞，和手往右滑一样 */}
            <Button title="非必要" onPress={() => mark('unnecessary')} style={{ flex: 1 }} />
            <Button title="必要" variant="primary" onPress={() => mark('necessary')} style={{ flex: 1 }} />
          </View>
    </>
  )
  return (
    <Screen>
      <Txt v="small" muted center>
        {INTRO}
      </Txt>
      {/* 叠里最多露三张，剩得多时说一声还有几笔 */}
      {list.length - i > 1 + BEHIND ? (
        <Txt v="caption" muted center>
          还有 {list.length - i} 笔
        </Txt>
      ) : null}
      {/* 外层留出后面几张露边的地方；里层的大小就是最上面那张，后面几张铺满它再往下挪 */}
      <View style={{ paddingBottom: PEEK * Math.min(BEHIND, list.length - i - 1) }}>
        <View>
          {deck.map(({ x, p, tilt }) => (
            <Animated.View key={x.id} exiting={reduce ? undefined : flyOut(dir)} style={p > 0 ? StyleSheet.absoluteFill : null}>
              <DeckCard p={p} tilt={tilt} onSwipe={p === 0 ? mark : undefined}>
                {p === 0 ? card : null}
              </DeckCard>
            </Animated.View>
          ))}
        </View>
      </View>
      {/* 下次再说：直接离开，已标记的保留，没标记的下次还会出现 */}
      <Button title="下次再说" variant="ghost" onPress={() => navigation.goBack()} />
      <ReviewedSection done={done} />
    </Screen>
  )
}
