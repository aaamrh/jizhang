import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { space } from '../theme'
import { Button } from './Button'
import { Chip } from './Chip'
import { Strip } from './RepeatPicker'
import { Sheet } from './Sheet'
import { Txt } from './Txt'

const HOURS = Array.from({ length: 24 }, (_, i) => i)
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5)
const pad = (n: number) => String(n).padStart(2, '0')
// 常用的几个点（执行意图：说好“几点记”更容易坚持）
const QUICK: [string, string][] = [
  ['12:30', '午饭后'],
  ['18:00', '下班路上'],
  ['20:30', '晚饭后'],
  ['22:00', '睡前'],
]

/**
 * 选时间（'HH:MM'）：自己的面板，不用系统的时间组件（用户要求）。
 * 上面大字是选中的时间，下面一排几点、一排几分（5 分一档），和日子选择一样选中的是朱文框；常用的几个点一下就选上；按“确定”才定
 */
export function TimePickerSheet({ visible, title, value, onClose, onChange }: { visible: boolean; title: string; value: string; onClose: () => void; onChange: (v: string) => void }) {
  const [h0, m0] = value.split(':').map(Number)
  const [h, setH] = useState(h0 ?? 21)
  const [m, setM] = useState(Math.round((m0 ?? 0) / 5) * 5 % 60)
  useEffect(() => {
    if (!visible) return
    const [a, b] = value.split(':').map(Number)
    setH(a ?? 21)
    setM((Math.round((b ?? 0) / 5) * 5) % 60)
  }, [visible, value])
  const time = `${pad(h)}:${pad(m)}`
  return (
    <Sheet visible={visible} onClose={onClose} title={title} scroll={false}>
      <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
        <Txt v="display" serif center accessibilityLiveRegion="polite">
          {time}
        </Txt>
        <View style={{ gap: space.xs }}>
          <Txt v="caption" muted>
            几点
          </Txt>
          <Strip key={`h${visible}`} items={HOURS} value={h} onPick={setH} label={String} a11y={(v) => `${v} 点`} />
        </View>
        <View style={{ gap: space.xs }}>
          <Txt v="caption" muted>
            几分
          </Txt>
          <Strip key={`m${visible}`} items={MINUTES} value={m} onPick={setM} label={pad} a11y={(v) => `${v} 分`} />
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
          {QUICK.map(([t, label]) => (
            <Chip
              key={t}
              label={`${label} ${t}`}
              selected={t === time}
              onPress={() => {
                const [a, b] = t.split(':').map(Number)
                setH(a!)
                setM(b!)
              }}
            />
          ))}
        </View>
        <Button
          title="确定"
          variant="ink"
          onPress={() => {
            onChange(time)
            onClose()
          }}
        />
      </View>
    </Sheet>
  )
}
