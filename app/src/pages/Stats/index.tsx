import { useEffect, useState } from 'react'
import { FeatureIcon } from '../../components/Icon'
import { FORGIVEN_ROW, LEND_ROW } from '../../types/domain'
import { Pressable, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { runOnJS } from 'react-native-reanimated'
import { CumulativeLine, NecessityBar, RankRow, SpendBars } from '../../components/Bars'
import { Button } from '../../components/Button'
import { CategoryIcon } from '../../components/CategoryIcon'
import { TextTabs } from '../../components/Chip'
import { EntriesSheet, type EntriesTarget } from '../../components/EntriesSheet'
import { LedgerSwitch } from '../../components/LedgerSwitch'
import { ListRow } from '../../components/ListRow'
import { TxnRow } from '../../components/TxnItem'
import { DatePickerSheet } from '../../components/DatePicker'
import { EmptyState, MoneyStat, moneyScale, PeriodBlock } from '../../components/Misc'
import { showAlert } from '../../components/dialogs'
import { Screen } from '../../components/Screen'
import { Section } from '../../components/Section'
import { Txt } from '../../components/Txt'
import { Icon } from '../../components/Icon'
import { ChevronDown, ChevronRight } from '../../components/icons/ui'
import { useBudgetStatus, useDailySpend, useFamilies, useMembers, usePeriodStats, usePeriodTags, useWeekReport } from '../../hooks/data'
import { txnActions } from '../../hooks/actions'
import { useFamilyFeed, useFamilyPeriod } from '../../hooks/familyFeed'
import { useSettings } from '../../store/settingsStore'
import { amountColor, categoryColors, colors, expenseColor, necessityColors, radius, size, space, tierColors } from '../../theme'
import type { TabProps } from '../../types/navigation'
import { monthOf, periodLabel, periodRange, shiftPeriod, today, weekStartOf, type PeriodKind } from '../../utils/dates'
import { VIP_NAME } from '../../utils/copy'
import { formatPlain, formatSigned, formatYuan } from '../../utils/money'
import { averageLabel, compareText, feedDailySpend, prevAverage, samePeriod, spendBuckets, sumSpend } from '../../utils/periodStats'
import { NECESSITIES, NECESSITY_LABEL, type Necessity } from '../../utils/necessity'

const KINDS: { value: PeriodKind; label: string }[] = [
  { value: 'week', label: '周' },
  { value: 'month', label: '月' },
  { value: 'year', label: '年' },
]

/** 头部左右滑多远算翻到上一段 / 下一段 */
const FLIP_X = 48
/** 花在哪儿先列几类，其余点开 */
const CAT_SHOWN = 5

export default function StatsPage({ navigation, route }: TabProps<'Stats'>) {
  // 盘账含家底（2026-12-03 用户：“默认肯定包括家当啊，也可判断这个手机买的值不值”）：买手机也是花钱，算进支出、花在哪儿、累计线和预算比；
  // 顶上单说一句“其中家底 ¥X”，点开是家底。和首页、预算同一口径。（11-24 曾定为不含家底，已改）
  const excludeAssets = false
  const [catAll, setCatAll] = useState(false)
  const [kind, setKind] = useState<PeriodKind>('month')
  const [anchor, setAnchor] = useState(today())
  // 周日提醒点进来：切到那一周（原来的周账页已并进这里）
  const week = route.params?.week
  useEffect(() => {
    if (!week) return
    setKind('week')
    setAnchor(week)
    navigation.setParams({ week: undefined }) // 同一天再点一次提醒也能再切过来
  }, [week, navigation])
  // 必要性筛选：不在顶上单放一排，点下面“钱花得必不必要”的色条来筛，再点一次或点支出旁的小叉回到全部
  const [filter, setFilter] = useState<Necessity | 'all'>('all')
  const [sheet, setSheet] = useState<EntriesTarget | null>(null)
  const s = usePeriodStats(kind, anchor, excludeAssets, filter)
  // 按标签：不受必要性筛选、不含家当影响；一笔两个标签两边都算，所以不显示占比
  const periodTags = usePeriodTags(kind, anchor).filter((g) => g.spendCents > 0)
  const { start, end } = periodRange(kind, anchor)
  const month = monthOf(start)
  // 家庭账本：一家人账的汇总，从服务器取（见 docs/需求.md 第 11 节）；必要性、不含家当、周账年账复盘只针对我的账本
  // 看哪个账本和流水是同一个开关（顶栏的账本名 ▾）
  const { viewed: family } = useFamilies()
  const familyView = !!family
  // 周、月另有：最大的一笔、记了几天（只看我的账本）
  const wk = useWeekReport(kind !== 'year' && !familyView ? start : null, end)
  const members = useMembers(family?.id)
  const fs = useFamilyPeriod(familyView ? family!.id : null, start, end, members)
  const isLatest = end > today()
  const maxCat = s.categories[0]?.cents ?? 0
  const [picking, setPicking] = useState(false)
  const summary = familyView ? fs.summary : s
  const filtered = filter !== 'all' && !familyView
  const filterName = filtered ? NECESSITY_LABEL[filter as Necessity] : ''

  // 和上一段比、日均、柱状图都用“每天花了多少”：我的账本查本机，家庭账本用服务器给的账。
  // 同期：没过完的段拿“到今天”比上一段“同样多天”（半段比整段没有意义）；上一段取整段，柱状图的虚线要它的日均
  const sp = samePeriod(kind, anchor)
  const myRows = useDailySpend(start, end, excludeAssets, filter)
  const myPrevRows = useDailySpend(sp.prevFull.start, sp.prevFull.end, excludeAssets, filter)
  const famPrev = useFamilyFeed(familyView ? family!.id : null, sp.prevFull.start, sp.prevFull.end)
  const rows = familyView ? feedDailySpend(fs.feed?.items ?? []) : myRows
  const prevRows = familyView ? feedDailySpend(famPrev.feed?.items ?? []) : myPrevRows
  const curSame = sumSpend(rows, sp.cur.end)
  // 日均取整到元（¥4,129.94 这种零头没有意义）
  const daily = Math.round(curSame / sp.days / 100) * 100
  const cmp = compareText(kind, curSame, sumSpend(prevRows, sp.prev.end), sp.complete, filterName)
  const buckets = spendBuckets(kind, anchor, rows)
  const avg = prevAverage(kind, sp.prevFull, sumSpend(prevRows))
  // 月的累计线：这个月到今天、上个月一整月，每天累加
  const cumulate = (bs: { cents: number; future: boolean }[]) => {
    let acc = 0
    return bs.filter((b) => !b.future).map((b) => (acc += b.cents))
  }
  const budget = useBudgetStatus(month)
  // 上一段整段（结余比上一段多存还是少存；只在这一段过完了才比，月中拿半个月的收入去比没有意义）
  const prevSum = usePeriodStats(kind, sp.prevFull.start, excludeAssets)

  // 全部支出（不分必要性）：三类加起来，筛选时放在第二栏当参照
  const allSpend = NECESSITIES.reduce((a, k) => a + s.necessity[k], 0)
  // 头部右边的几栏（金额 0 用墨色）：
  // - 筛选时只说这一类：「非必要 ✕」和「全部支出」，不放收入、结余（和筛选无关，放一起容易被拿来加减）
  // - 周：工资多按月发，一周的收入、结余没意义，换成「日均」和「记账天数」
  // - 月、年：支出、收入、结余，和流水一样
  type Col = { label: string; value: string; color?: string; onClear?: () => void; roll?: { cents: number; signed?: boolean } }
  const spendCol: Col = {
    label: filtered ? filterName : '支出', // 含家底，下面另起一行说“其中家底”
    value: formatPlain(summary.expenseCents),
    roll: { cents: summary.expenseCents },
    color: amountColor(-summary.expenseCents),
    onClear: filtered ? () => setFilter('all') : undefined,
  }
  const cols: Col[] = filtered
    ? [spendCol, { label: '全部支出', value: formatPlain(allSpend), color: amountColor(-allSpend) }]
    : kind === 'week'
      ? [spendCol, { label: '日均', value: formatPlain(daily), color: amountColor(-daily) }, ...(wk ? [{ label: '记账天数', value: `${wk.recordDays}/${sp.days}` }] : [])]
      : [
          spendCol,
          { label: '收入', value: formatPlain(summary.incomeCents), roll: { cents: summary.incomeCents }, color: amountColor(summary.incomeCents) },
          { label: '结余', value: formatSigned(summary.balanceCents), roll: { cents: summary.balanceCents, signed: true }, color: amountColor(summary.balanceCents) },
        ]
  const scale = moneyScale(...cols.map((c) => c.value))
  // 头部下面一行，只说值得关注的：比上一段多花少花；过完的月、年再比结余（多存）；年再说存下几成
  const prevName = kind === 'week' ? '上周' : kind === 'month' ? '上月' : '去年'
  const saveDiff = summary.balanceCents - prevSum.balanceCents
  const saved =
    !familyView && !filtered && kind !== 'week' && sp.complete && (summary.incomeCents > 0 || prevSum.incomeCents > 0)
      ? saveDiff >= 0
        ? `比${prevName}多存 ${formatYuan(saveDiff)}`
        : `比${prevName}少存 ${formatYuan(-saveDiff)}`
      : null
  const rate = !familyView && !filtered && kind === 'year' && summary.incomeCents > 0 && summary.balanceCents > 0 ? `存下了收入的 ${Math.round((summary.balanceCents / summary.incomeCents) * 100)}%` : null
  const insight = [cmp, saved, rate].filter(Boolean).join(' · ')

  // 主图（每种视图一张，回答这时候最想知道的事）：周——哪天花得多（7 根柱子）；月——花得快还是慢、会不会超（累计线，带上月和预算）；
  // 年——哪个月花得多（12 根柱子，点哪个月就切到那个月）。家庭账本的账不在本机，点了看不了明细
  const color = filtered ? necessityColors[filter as Necessity] : colors.ink2
  const pickDay = (b: { name: string; start: string; end: string }) =>
    setSheet({ label: b.name, period: periodLabel(kind, anchor), start: b.start, end: b.end, categoryId: null, necessity: filter, excludeAssets })
  const curLine = cumulate(buckets)
  const chart = !buckets.some((b) => b.cents > 0) ? null : kind === 'month' ? (
    <Section title={filtered ? `${filterName}累计` : '累计花了多少'}>
      <CumulativeLine
        cur={curLine}
        prev={cumulate(spendBuckets('month', sp.prevFull.start, prevRows))}
        days={buckets.length}
        color={filtered ? color : colors.ink}
        budgetCents={!familyView && !filtered ? budget.total?.budgetCents : null}
        prevLabel="上个月"
        onPick={familyView ? undefined : (d) => pickDay(buckets[d]!)}
      />
    </Section>
  ) : (
    <Section
      title={filtered ? `${kind === 'year' ? '每月' : '每天'}的${filterName}支出` : kind === 'year' ? '每月花了多少' : '每天花了多少'}
      action={kind === 'year' && !familyView ? { label: '看年账', onPress: () => navigation.navigate('YearReport', { year: Number(start.slice(0, 4)) }) } : undefined}
    >
      <SpendBars
        bars={buckets}
        color={color}
        avgCents={avg}
        avgLabel={`${averageLabel(kind)} ${formatYuan(avg)}`}
        onPick={
          kind === 'year'
            ? (b) => {
                setKind('month')
                setAnchor(b.start)
              }
            : familyView
              ? undefined
              : pickDay
        }
      />
    </Section>
  )
  // 分类排行：前 5 个，其余点开；只有一类时不写 100%
  const catRows = (list: typeof s.categories, total: number, onPick?: (c: (typeof s.categories)[number]) => void) => (
    <View style={{ gap: space.md }}>
      {(catAll ? list : list.slice(0, CAT_SHOWN)).map((c) => (
        <RankRow
          key={c.categoryId}
          label={c.name}
          cents={c.cents}
          max={list[0]!.cents}
          total={list.length > 1 ? total : 0}
          // 借出那一行不是真的分类：海棠红（能回来的钱），点开去借还页
          color={c.categoryId === LEND_ROW ? colors.back : categoryColors[c.color]}
          leading={c.categoryId === LEND_ROW ? <FeatureIcon name="iou" color={colors.back} /> : <CategoryIcon icon={c.icon} color={c.color} />}
          onPress={c.categoryId === LEND_ROW ? () => navigation.navigate('Loans') : onPick ? () => onPick(c) : undefined}
        />
      ))}
      {/* 展开不是主要操作，灰字就好（红色只给“记”、主按钮和花出去的钱） */}
      {!catAll && list.length > CAT_SHOWN ? (
        <Pressable accessibilityRole="button" hitSlop={space.xs} onPress={() => setCatAll(true)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xxs }, pressed && { opacity: 0.6 }]}>
          <Txt v="small" muted>
            另外 {list.length - CAT_SHOWN} 类
          </Txt>
          <Icon as={ChevronDown} size="inline" color={colors.ink2} />
        </Pressable>
      ) : null}
    </View>
  )
  // 周：选周的日历（点哪天都框住整周，返回那周周一）
  const pickKind = kind
  const pickValue = kind === 'week' ? anchor : kind === 'month' ? anchor.slice(0, 7) : anchor.slice(0, 4)

  const shift = (n: 1 | -1) => {
    if (n === 1 && isLatest) return
    setAnchor(shiftPeriod(kind, anchor, n))
  }
  // 头部左右滑：往左是下一段、往右是上一段（代替原来的左右箭头）；先竖着动就交给列表滚动
  const flip = Gesture.Pan()
    .activeOffsetX([-space.lg, space.lg])
    .failOffsetY([-space.sm, space.sm])
    .onEnd((e) => {
      if (e.translationX <= -FLIP_X) runOnJS(shift)(1)
      else if (e.translationX >= FLIP_X) runOnJS(shift)(-1)
    })

  // 头部和流水一个骨架：顶栏居中账本名 ▾（右边是 周 · 月 · 年）；下面左边时间段、右边几栏金额；再下面一行和上一段比
  const header = (
    <>
      <View style={{ height: size.navBar - space.xs, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
        <LedgerSwitch onManage={() => navigation.navigate('Ledgers')} maxWidth="50%" />
        <View style={{ position: 'absolute', right: 0 }}>
          <TextTabs
            options={KINDS}
            value={kind}
            onChange={(k) => {
              setKind(k)
              setAnchor(today())
            }}
          />
        </View>
      </View>
      <GestureDetector gesture={flip}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.md }}>
          <PeriodBlock kind={kind} anchor={anchor} onPick={() => setPicking(true)} onShift={shift} nextDisabled={isLatest} />
          <View style={{ flex: 1, flexDirection: 'row', gap: space.sm, paddingBottom: space.xxs }}>
            {cols.map((c) => (
              <MoneyStat key={c.label} label={c.label} value={c.value} roll={c.roll} color={c.color} scale={scale} onClear={c.onClear} />
            ))}
          </View>
        </View>
      </GestureDetector>
      {insight ? (
        <Txt v="caption" muted>
          {insight}
        </Txt>
      ) : null}
      {/* 支出里能回来的（借出还没收回的）：海棠红小块，点开是借还页（docs/需求.md §2.1） */}
      {!familyView && s.mayReturnCents > 0 ? (
        <Pressable accessibilityRole="button" hitSlop={space.xs} onPress={() => navigation.navigate('Loans')} style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
          <View style={{ width: space.xs, height: space.xs, borderRadius: radius.xs, backgroundColor: colors.back }} />
          <Txt v="caption" muted>
            其中能回来的 <Txt v="caption" color={amountColor(-s.mayReturnCents)}>{formatYuan(s.mayReturnCents)}</Txt>
          </Txt>
          <Icon as={ChevronRight} size="inline" color={colors.ink3} />
        </Pressable>
      ) : null}
      {/* 支出里有多少是买家底的：单说一句，点开是家底 */}
      {!familyView && s.assetCents > 0 ? (
        <Pressable accessibilityRole="button" hitSlop={space.xs} onPress={() => navigation.navigate('Tabs', { screen: 'Assets' })} style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Txt v="caption" muted>
            其中家底 <Txt v="caption" color={amountColor(-s.assetCents)}>{formatYuan(s.assetCents)}</Txt>
          </Txt>
          <Icon as={ChevronRight} size="inline" color={colors.ink3} />
        </Pressable>
      ) : null}
      <DatePickerSheet
        visible={picking}
        onClose={() => setPicking(false)}
        kind={pickKind}
        value={pickValue}
        noFuture
        onChange={(v) => setAnchor(kind === 'week' ? v : kind === 'month' ? `${v}-01` : `${v}-01-01`)}
      />
    </>
  )

  return (
    <Screen edges={['top']} header={header}>
      {familyView ? (
        fs.error === 'inactive' ? (
          <EmptyState glyph="tab-abacus" text={`「${family!.name}」管理员的${VIP_NAME}到期了，暂时看不到家庭账本`} />
        ) : !fs.feed ? (
          fs.error ? <EmptyState glyph="tab-abacus" text="没连上服务器，家庭账本暂时取不到" /> : null
        ) : fs.count === 0 ? (
          <EmptyState glyph="tab-abacus" text="这段时间家里还没有账" />
        ) : (
          <>
            {chart}
            {fs.categories.length > 0 ? (
              <Section title="花在哪儿">{catRows(fs.categories.map((c) => ({ ...c, categoryId: c.name, tier: null })), fs.summary.expenseCents)}</Section>
            ) : null}
            {fs.byMember.length > 0 ? (
              <Section title="谁记了多少">
                <View style={{ gap: space.md }}>
                  {fs.byMember.map((m) => (
                    <RankRow key={m.key} label={m.name} cents={m.cents} max={fs.byMember[0]!.cents} total={fs.summary.expenseCents} color={tierColors.need} />
                  ))}
                </View>
              </Section>
            ) : null}
          </>
        )
      ) : (
        <>
      {s.txnCount === 0 ? (
          <EmptyState glyph="tab-abacus" text="这段时间还没有记账" />
        ) : (
          <>
            {chart}

            {/* 收入：月、年才有（周的收入没意义，工资多按月发）；一般就一两行，放在支出前面（先看进来多少，再看花在哪儿）；点开看每一笔 */}
            {kind !== 'week' && !filtered && s.incomeCategories.length > 0 ? (
              <Section title="收入">
                <View style={{ gap: space.md }}>
                  {s.incomeCategories.map((c) => (
                    <RankRow
                      key={c.categoryId}
                      income
                      label={c.name}
                      cents={c.cents}
                      max={s.incomeCategories[0]!.cents}
                      total={s.incomeCategories.length > 1 ? s.incomeCents : 0}
                      color={categoryColors[c.color]}
                      leading={<CategoryIcon icon={c.icon} color={c.color} />}
                      onPress={() =>
                        c.categoryId === FORGIVEN_ROW
                          ? navigation.navigate('Loans')
                          : setSheet({ label: c.name, period: periodLabel(kind, anchor), start, end, categoryId: c.categoryId, necessity: 'all', income: true })
                      }
                    />
                  ))}
                </View>
              </Section>
            ) : null}

            {s.categories.length > 0 ? (
              <Section title={filtered ? `${filterName}花在哪儿` : '花在哪儿'}>
                {catRows(s.categories, s.expenseCents, (c) =>
                  setSheet({ label: c.name, period: periodLabel(kind, anchor), start, end, categoryId: c.categoryId, necessity: filter, excludeAssets }),
                )}
              </Section>
            ) : null}

            {/* 能回来的钱：这里不看“值不值”，看收没收回、收不回（docs/需求.md §2.1）；报销做好后也放这里 */}
            {!familyView && s.lend.lentCents > 0 ? (
              <Section title="能回来的钱">
                <Pressable accessibilityRole="button" onPress={() => navigation.navigate('Loans')} style={{ gap: space.xs }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
                    <View style={{ width: space.xs, height: space.xs, borderRadius: radius.xs, backgroundColor: colors.back }} />
                    <Txt v="small" style={{ flex: 1 }}>
                      借出 <Txt v="small" color={expenseColor}>{formatPlain(s.lend.lentCents)}</Txt>
                    </Txt>
                    <Icon as={ChevronRight} size="inline" color={colors.ink3} />
                  </View>
                  <Txt v="caption" muted>
                    已收回 {formatPlain(s.lend.backCents)} · 待收 {formatPlain(s.lend.pendingCents)} · 收不回 {formatPlain(s.lend.lostCents)}
                  </Txt>
                </Pressable>
              </Section>
            ) : null}

            {/* 和细算那句“把钱花在刀刃上”呼应；有待细算的就给个“去细算”。说明收在标题后的“?”里，不常驻在卡片里 */}
            <Section
              title="花在刀刃上"
              help={() =>
                showAlert(
                  '怎么算的',
                  `每笔先按分类算：房租、水电这类算必要，娱乐、烟酒这类算非必要；吃饭、购物这类看情况，等你细算。细算过的，以你标的为准。${s.reviewed > 0 ? `\n\n这段时间已经细算了 ${s.reviewed} 笔。` : ''}`,
                )
              }
              action={s.necessity.pending > 0 ? { label: '去细算', onPress: () => navigation.navigate('Review', { month: txnActions.pendingMonth(start, end) ?? month }) } : undefined}
            >
              <NecessityBar parts={s.necessity} selected={filter === 'all' ? null : filter} onPick={(k) => setFilter((f) => (f === k ? 'all' : k))} />
            </Section>

            {wk?.largest && !filtered ? (
              <Section list title="最大的一笔">
                <TxnRow t={wk.largest} navigation={navigation} />
              </Section>
            ) : null}

            {/* 标签：这段时间有带标签的账才出现 */}
            {filter === 'all' && periodTags.length > 0 ? (
              <Section title="标签" action={{ label: '全部标签', onPress: () => navigation.navigate('Tags') }}>
                <View style={{ gap: space.md }}>
                  {periodTags.slice(0, 10).map((g) => (
                    <RankRow
                      key={g.name}
                      label={g.name}
                      cents={g.spendCents}
                      max={periodTags[0]!.spendCents}
                      total={0}
                      color={colors.ink3}
                      onPress={() => navigation.navigate('Tag', { name: g.name })}
                    />
                  ))}
                </View>
              </Section>
            ) : null}
          </>
        )}
        </>
      )}

      <EntriesSheet target={sheet} onClose={() => setSheet(null)} />
    </Screen>
  )
}
