import { useState, type ReactNode } from 'react'
import { DatePickerSheet } from './DatePicker'
import { ListRow } from './ListRow'
import { TimePickerSheet } from './TimePickerSheet'

type Mode = 'date' | 'time'

interface Props {
  label: string
  mode?: Mode
  /** date 模式为 'YYYY-MM-DD'，time 模式为 'HH:MM' */
  value: string
  onChange: (v: string) => void
  display?: (v: string) => string
  /** 自定义触发控件（如记账键盘上的日期键）；默认是一行 ListRow */
  trigger?: (open: () => void) => ReactNode
  /** 不能选未来的日期 */
  noFuture?: boolean
  /** 日历上面的内容（见 DatePickerSheet）；传函数时拿到面板里还没确定的那天 */
  header?: ReactNode | ((draft: string) => ReactNode)
}

/**
 * 日期 / 时间选择，都用自己的面板（不用系统组件，用户要求）：
 * 日期是自绘的月历（可点标题快速跳年、跳月）；时间是 TimePickerSheet（一排几点、一排几分、常用的几个点）。
 */
export function DateField({ label, mode = 'date', value, onChange, display, trigger, noFuture, header }: Props) {
  const [open, setOpen] = useState(false)
  const show = () => setOpen(true)
  return (
    <>
      {trigger ? trigger(show) : <ListRow title={label} value={display ? display(value) : value} onPress={show} />}
      {mode === 'date' ? (
        <DatePickerSheet visible={open} onClose={() => setOpen(false)} kind="day" value={value} onChange={onChange} noFuture={noFuture} header={header} />
      ) : (
        <TimePickerSheet visible={open} title={label} value={value} onClose={() => setOpen(false)} onChange={onChange} />
      )}
    </>
  )
}
