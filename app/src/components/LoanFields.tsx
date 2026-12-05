import { Pressable, View } from 'react-native'
import { usePeople } from '../hooks/data'
import { colors, space } from '../theme'
import { dayLabel } from '../utils/dates'
import { formatYuan } from '../utils/money'
import { Chip, Segmented } from './Chip'
import { DateField } from './DateField'
import { Icon } from './Icon'
import { X } from './icons/ui'
import { ListRow } from './ListRow'
import { Section } from './Section'
import { TextField } from './TextField'
import { Txt } from './Txt'

export type LoanAct = 'lend' | 'borrow' | 'collect' | 'repay'

const ACTS: { value: LoanAct; label: string }[] = [
  { value: 'lend', label: '借出' },
  { value: 'borrow', label: '借入' },
  { value: 'collect', label: '收回' },
  { value: 'repay', label: '还钱' },
]

/** 每种动作下面一句话：这笔钱怎么算（docs/需求.md §2.1） */
const HINT: Record<LoanAct, string> = {
  lend: '借出去的钱先算你的支出，收回来会从借出那天减掉；收不回来也不用再记。',
  borrow: '借来的钱不算收入，到时候要还。拿它买东西照常记支出，还钱时不再算一次。',
  collect: '收回来的钱回到钱袋，从当初借出那天的支出里减掉，不算收入。比借出的多，多出来的算利息。',
  repay: '还钱只是把钱还回去，不算支出。还的比借的多，多出来的算利息。',
}

/**
 * 记一笔里的「借还」：借出 · 借入 · 收回 · 还钱，对方是谁，借出、借入可以约定哪天还。
 * 收回、还钱只列有账没了结的人，并写着还差多少
 */
export function LoanFields({
  act,
  onAct,
  person,
  onPerson,
  dueOn,
  onDue,
  date,
  locked,
}: {
  act: LoanAct
  onAct: (a: LoanAct) => void
  person: string
  onPerson: (p: string) => void
  dueOn: string | null
  onDue: (d: string | null) => void
  date: string
  /** 改一笔已经记下的：不能换动作 */
  locked?: boolean
}) {
  const people = usePeople()
  const settling = act === 'collect' || act === 'repay'
  const owed = (p: (typeof people)[number]) => (act === 'collect' ? p.receivableCents : act === 'repay' ? p.payableCents : 0)
  const picks = settling ? people.filter((p) => owed(p) > 0) : people.slice(0, 8)
  const cur = people.find((p) => p.person === person.trim())
  const left = cur ? owed(cur) : 0
  return (
    <View style={{ gap: space.md }}>
      {locked ? null : <Segmented options={ACTS} value={act} onChange={onAct} />}
      <Txt v="small" muted>
        {HINT[act]}
      </Txt>
      <TextField label="是谁" value={person} onChangeText={onPerson} placeholder={settling ? '选下面的人，或写名字' : '写名字，比如 张三'} maxLength={20} />
      {picks.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
          {picks.map((p) => (
            <Chip
              key={p.person}
              label={settling ? `${p.person} ${formatYuan(owed(p))}` : p.person}
              selected={p.person === person.trim()}
              onPress={() => onPerson(p.person)}
            />
          ))}
        </View>
      ) : settling ? (
        <Txt v="small" muted>
          {act === 'collect' ? '现在没有人欠你钱。' : '现在你不欠谁钱。'}
        </Txt>
      ) : null}
      {settling && cur && left > 0 ? (
        <Txt v="small">
          {act === 'collect' ? `${cur.person}还欠你 ${formatYuan(left)}` : `你还欠${cur.person} ${formatYuan(left)}`}
        </Txt>
      ) : null}
      {settling ? null : (
        <Section list>
          <DateField
            label="约定哪天还"
            value={dueOn ?? date}
            onChange={onDue}
            trigger={(open) => (
              <ListRow
                title="约定哪天还"
                subtitle="到那天早上提醒你"
                value={
                  dueOn ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                      <Txt>{dayLabel(dueOn)}</Txt>
                      <Pressable accessibilityRole="button" accessibilityLabel="不约定" hitSlop={space.sm} onPress={() => onDue(null)}>
                        <Icon as={X} size="inline" color={colors.ink3} />
                      </Pressable>
                    </View>
                  ) : (
                    '不约定'
                  )
                }
                onPress={open}
              />
            )}
          />
        </Section>
      )}
    </View>
  )
}
