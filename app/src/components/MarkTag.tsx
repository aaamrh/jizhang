import { View } from 'react-native'
import { colors, radius, size, space } from '../theme'
import { Txt } from './Txt'

/**
 * 状态小标（列表行里，不能点）：一笔钱的身份标记（docs/需求.md §2.1）。
 * tone back＝海棠红（能回来的：待收、待报销），owe＝靛青（要还的：待还），null＝墨色淡底（已了结）
 */
export function MarkTag({ label, tone }: { label: string; tone: 'back' | 'owe' | null }) {
  const fg = tone === 'back' ? colors.back : tone === 'owe' ? colors.owe : colors.ink2
  const bg = tone === 'back' ? colors.backBg : tone === 'owe' ? colors.oweBg : colors.fill
  return (
    <View style={{ height: size.chipSm, paddingHorizontal: space.xs, borderRadius: radius.pill, backgroundColor: bg, justifyContent: 'center', flexShrink: 0 }}>
      <Txt v="caption" color={fg}>
        {label}
      </Txt>
    </View>
  )
}
