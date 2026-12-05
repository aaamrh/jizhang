import { useEffect } from 'react'
import { View } from 'react-native'
import { Button } from '../../components/Button'
import { Section } from '../../components/Section'
import { Screen } from '../../components/Screen'
import { TxnRow } from '../../components/TxnItem'
import { Txt } from '../../components/Txt'
import { loanActions } from '../../hooks/actions'
import { usePeople, usePersonTxns } from '../../hooks/data'
import { colors, expenseColor, space } from '../../theme'
import type { StackProps } from '../../types/navigation'
import { formatYuan } from '../../utils/money'

/**
 * 和一个人的往来：还欠多少、每一笔借还。能收回、还钱、再借；收不回来了（烂账）、不用还了，都能改回去
 */
export default function LoanPersonPage({ navigation, route }: StackProps<'LoanPerson'>) {
  const person = route.params.person
  useEffect(() => navigation.setOptions({ title: person }), [navigation, person])
  const p = usePeople().find((x) => x.person === person)
  const txns = usePersonTxns(person)
  const recv = p?.receivableCents ?? 0
  const pay = p?.payableCents ?? 0
  const lost = p?.lostCents ?? 0
  const go = (act: 'lend' | 'borrow' | 'collect' | 'repay') => navigation.navigate('EntryEdit', { loan: { act, person } })
  const reopenAll = (state: 'lost' | 'forgiven') => {
    for (const t of txns) if (t.backState === state) loanActions.reopen(t.id)
  }
  return (
    <Screen>
      <Section>
        {recv > 0 ? (
          <Txt>
            {person}还欠你 <Txt serif color={colors.back}>{formatYuan(recv)}</Txt>
          </Txt>
        ) : null}
        {pay > 0 ? (
          <Txt>
            你还欠{person} <Txt serif color={expenseColor}>{formatYuan(pay)}</Txt>
          </Txt>
        ) : null}
        {lost > 0 ? (
          <Txt v="small" muted>
            收不回的 {formatYuan(lost)}（已经算在支出里）
          </Txt>
        ) : null}
        {!recv && !pay && !lost ? <Txt muted>都结清了</Txt> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.xs }}>
          {recv > 0 ? <Button size="sm" variant="ink" title="收回" onPress={() => go('collect')} /> : null}
          {pay > 0 ? <Button size="sm" variant="ink" title="还钱" onPress={() => go('repay')} /> : null}
          <Button size="sm" title={`再借给${person}`} onPress={() => go('lend')} />
          <Button size="sm" title={`${person}又借给我`} onPress={() => go('borrow')} />
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
          {recv > 0 ? <Button size="sm" variant="ghost" title="收不回来了" onPress={() => void loanActions.writeOff(person, recv)} /> : null}
          {pay > 0 ? <Button size="sm" variant="ghost" title="不用还了" onPress={() => void loanActions.forgive(person, pay)} /> : null}
          {lost > 0 ? <Button size="sm" variant="ghost" title="收不回的改回待收" onPress={() => reopenAll('lost')} /> : null}
          {txns.some((t) => t.backState === 'forgiven') ? <Button size="sm" variant="ghost" title="不用还的改回待还" onPress={() => reopenAll('forgiven')} /> : null}
        </View>
      </Section>
      <Section list title="往来">
        {txns.map((t) => (
          <TxnRow key={t.id} t={t} navigation={navigation} />
        ))}
      </Section>
    </Screen>
  )
}
