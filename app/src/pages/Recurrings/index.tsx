import { Button } from '../../components/Button'
import { CategoryIcon } from '../../components/CategoryIcon'
import { Plus } from '../../components/icons/ui'
import { ListRow } from '../../components/ListRow'
import { EmptyState } from '../../components/Misc'
import { Screen } from '../../components/Screen'
import { Section } from '../../components/Section'
import { Txt } from '../../components/Txt'
import { useRecurrings } from '../../hooks/data'
import { expenseColor, incomeColor } from '../../theme'
import type { StackProps } from '../../types/navigation'
import { addDays, dayLabel, monthRange, today } from '../../utils/dates'
import { formatPlain, formatYuan } from '../../utils/money'
import { freqLabel, occurrences, type Freq } from '../../utils/recurring'

/** 周期记账：房租、工资、会员续费这类固定的账，到日子自动记上 */
/** 这个月（1 号到月底）定时记账一共会记多少：支出、收入分开；暂停的不算 */
function monthTitle(list: { type: 'expense' | 'income'; amountCents: number; paused: boolean; freq: Freq; startDate: string; endDate: string | null; day: number | null; month: number | null }[]) {
  const { start, end } = monthRange(today().slice(0, 7))
  let out = 0
  let inc = 0
  for (const r of list) {
    if (r.paused) continue
    const n = occurrences(r, start, addDays(end, -1)).length * r.amountCents
    if (r.type === 'income') inc += n
    else out += n
  }
  return ['这个月', out ? `支出 ${formatYuan(out)}` : '', inc ? `收入 ${formatYuan(inc)}` : ''].filter(Boolean).join(' · ')
}

export default function RecurringsPage({ navigation }: StackProps<'Recurrings'>) {
  const list = useRecurrings()
  return (
    <Screen footer={<Button title="添加定时记账" icon={Plus} variant="primary" onPress={() => navigation.navigate('RecurringForm', {})} />}>
      <Txt v="small" muted>
        比如每月 5 号的房租、每月 10 号的工资、每年续一次的会员。到了日子，打开账房就自动记上一笔，不用再手动记。
      </Txt>
      {list.length === 0 ? (
        <EmptyState glyph="cycle" text="还没有定时记账" />
      ) : (
        <Section list title={monthTitle(list)}>
          {list.map((r) => (
            <ListRow
              key={r.id}
              leading={r.categoryIcon ? <CategoryIcon icon={r.categoryIcon} color={r.categoryColor} /> : undefined}
              title={r.note || r.categoryName || '定时记账'}
              subtitle={`${freqLabel(r)} · ${r.paused ? '已暂停' : r.next ? `下次 ${dayLabel(r.next)}` : '已结束'}${r.walletName ? ` · ${r.walletName}` : ''}`}
              value={
                <Txt serif color={r.type === 'income' ? incomeColor : expenseColor}>
                  {r.type === 'income' ? '+' : '-'}
                  {formatPlain(r.amountCents)}
                </Txt>
              }
              onPress={() => navigation.navigate('RecurringForm', { id: r.id })}
            />
          ))}
        </Section>
      )}
    </Screen>
  )
}
