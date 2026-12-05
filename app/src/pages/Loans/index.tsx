import { View } from 'react-native'
import { Button } from '../../components/Button'
import { FeatureIcon } from '../../components/Icon'
import { ListRow } from '../../components/ListRow'
import { EmptyState } from '../../components/Misc'
import { Screen } from '../../components/Screen'
import { Section } from '../../components/Section'
import { Txt } from '../../components/Txt'
import { useLoanTotals, usePeople } from '../../hooks/data'
import { colors, expenseColor, radius, space } from '../../theme'
import type { StackProps } from '../../types/navigation'
import { today } from '../../utils/dates'
import { dueText } from '../../utils/loan'
import { formatYuan } from '../../utils/money'

/** 顶上一栏：小色块 + 名字 + 金额（待收海棠红、待还靛青，docs/需求.md §2.1） */
function Total({ label, cents, tone }: { label: string; cents: number; tone: 'back' | 'owe' }) {
  return (
    <View style={{ flex: 1, gap: space.xxs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
        <View style={{ width: space.sm, height: space.sm, borderRadius: radius.xs, backgroundColor: tone === 'back' ? colors.back : colors.owe }} />
        <Txt v="small" muted>
          {label}
        </Txt>
      </View>
      <Txt v="title" serif color={tone === 'owe' && cents > 0 ? expenseColor : colors.ink}>
        {formatYuan(cents)}
      </Txt>
    </View>
  )
}

/**
 * 借还（掌柜 → 借还；钱袋页也能点进来）：待收、待还合计，按人列出。
 * 没了结的在前（约定日子近的在前），了结的收在“已结清”里
 */
export default function LoansPage({ navigation }: StackProps<'Loans'>) {
  const people = usePeople()
  const totals = useLoanTotals()
  const open = people.filter((p) => !p.settled)
  const settled = people.filter((p) => p.settled)
  const now = today()
  const row = (p: (typeof people)[number]) => {
    const parts = [
      p.receivableCents > 0 ? `欠你 ${formatYuan(p.receivableCents)}` : null,
      p.payableCents > 0 ? `你欠他 ${formatYuan(p.payableCents)}` : null,
      p.nextDue ? dueText(p.nextDue, now) : null,
      p.settled && p.lostCents > 0 ? `收不回 ${formatYuan(p.lostCents)}` : null,
    ]
    return (
      <ListRow
        key={p.person}
        leading={<FeatureIcon name="iou" color={p.receivableCents > 0 ? colors.back : p.payableCents > 0 ? colors.owe : colors.ink2} />}
        title={p.person}
        subtitle={parts.filter(Boolean).join(' · ') || '都结清了'}
        onPress={() => navigation.navigate('LoanPerson', { person: p.person })}
      />
    )
  }
  return (
    <Screen footer={<Button title="记一笔借还" variant="primary" onPress={() => navigation.navigate('EntryEdit', { loan: { act: 'lend' } })} />}>
      <Section>
        <View style={{ flexDirection: 'row', gap: space.lg }}>
          <Total label="待收" cents={totals.receivableCents} tone="back" />
          <Total label="待还" cents={totals.payableCents} tone="owe" />
        </View>
        <Txt v="caption" muted>
          借出去的钱先算你的支出，收回来再减掉；借来的钱不算收入，要还。
        </Txt>
      </Section>
      {people.length === 0 ? (
        <EmptyState glyph="iou" text="还没有借还的账" />
      ) : (
        <>
          {open.length ? <Section list>{open.map(row)}</Section> : null}
          {settled.length ? (
            <Section list title="已结清">
              {settled.map(row)}
            </Section>
          ) : null}
        </>
      )}
    </Screen>
  )
}
