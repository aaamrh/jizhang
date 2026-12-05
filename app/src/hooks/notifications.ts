import * as Notifications from 'expo-notifications'
import { useEffect, useState } from 'react'
import { AppState, Linking, Platform } from 'react-native'
import { db, subscribeDb } from '../db/client'
import { isDayCounted } from '../db/dayRepo'
import { personalLedger } from '../db/ledgerRepo'
import { reviewCandidates } from '../db/txnRepo'
import { dueLoans } from '../db/loanRepo'
import { dueReminderText } from '../utils/loan'
import { formatYuan } from '../utils/money'
import { useSettings } from '../store/settingsStore'
import { nightlyKind } from '../utils/reminders'
import { addDays, fromDateStr, monthOf, today } from '../utils/dates'

const CHANNEL = 'reminder'
// 记账提醒按“具体日期”排未来 30 天：今天已经记过账就跳过今天。
// shortcut: 连续 30 天不打开 App 就不再提醒；每次打开、记账都会重新排，iOS 最多 64 条待发通知，30 条够用
const DAYS_AHEAD = 30
export const WEEKLY_SCREEN = 'WeeklyReport' // 只是通知里的记号（周账页已并进盘账），已经排好的通知带的是这个值，别改
export const REVIEW_SCREEN = 'Review'

let lastSig = ''
let queue: Promise<void> = Promise.resolve()

function plan() {
  const s = useSettings.getState()
  const day = today()
  const counted = isDayCounted(db, day)
  // 这个月还有几笔弹性、享受的花销没看（只看我的账本）；桌面图标的红点也显示这个数
  const mine = personalLedger(db)
  const pending = mine ? reviewCandidates(db, mine.id, monthOf(day)).length : 0
  // 借还约定还款的日子（未来 30 天）：那天早上 9 点提醒一次，不管三种晚上的提醒开没开（用户自己约的日子）
  const dues = mine ? dueLoans(db, mine.id, day, addDays(day, DAYS_AHEAD)) : []
  return { s, day, counted, pending, dues, sig: [day, counted, pending, s.reminderEnabled, s.reminderTime, s.weeklyEnabled, s.reviewEnabled, JSON.stringify(dues)].join('|') }
}

async function apply({ s, day, counted, pending, dues }: ReturnType<typeof plan>) {
  await Notifications.cancelAllScheduledNotificationsAsync()
  await Notifications.setBadgeCountAsync(s.reviewEnabled ? pending : 0).catch(() => false)
  if (!s.reminderEnabled && !s.weeklyEnabled && !s.reviewEnabled && !dues.length) return
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, { name: '记账提醒', importance: Notifications.AndroidImportance.DEFAULT })
  }
  for (const d of dues) {
    const at = fromDateStr(d.dueOn)
    at.setHours(9, 0, 0, 0)
    if (at.getTime() <= Date.now()) continue
    await Notifications.scheduleNotificationAsync({
      content: { title: '账房 · 借还', body: dueReminderText(d.kind, d.person, formatYuan(d.cents)), data: { screen: 'Loans' } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: CHANNEL },
    })
  }
  if (!s.reminderEnabled && !s.weeklyEnabled && !s.reviewEnabled) return
  // 三种提醒共用一个时间，一晚最多一条（utils/reminders）。按具体日期排未来 30 天，每次打开、记账都会重排
  const [h, m] = s.reminderTime.split(':').map(Number)
  const BODY = {
    record: { body: '今天的账记了吗？花一分钟记下来吧。' },
    weekly: { body: '这周的钱花在了哪里，来看一眼。', data: { screen: WEEKLY_SCREEN } },
    review: { body: `这个月还有 ${pending} 笔花销，细算一下值不值。`, badge: pending, data: { screen: REVIEW_SCREEN } },
  }
  let reviewPlanned = false
  for (let i = 0; i < DAYS_AHEAD; i++) {
    const at = fromDateStr(addDays(day, i))
    const sunday = at.getDay() === 0
    at.setHours(h ?? 21, m ?? 0, 0, 0)
    if (at.getTime() <= Date.now()) continue
    const kind = nightlyKind({ i, sunday, counted, record: s.reminderEnabled, weekly: s.weeklyEnabled, review: s.reviewEnabled, pending, reviewPlanned })
    if (!kind) continue
    if (kind === 'review') reviewPlanned = true
    await Notifications.scheduleNotificationAsync({
      content: { title: '账房', ...BODY[kind] },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: CHANNEL },
    })
  }
}

/** 按当前设置和“今天记没记”重排通知；状态没变就什么都不做 */
export function syncNotifications() {
  const p = plan()
  if (p.sig === lastSig) return queue
  lastSig = p.sig
  queue = queue
    .then(() => apply(p))
    .catch(() => {
      lastSig = '' // 下次再试
    })
  return queue
}

/** 通知权限从无到有时（用户去系统设置里打开了）：排期内容没变也要重新排一次，之前排不上 */
function resync() {
  lastSig = ''
  void syncNotifications()
}

/**
 * 首页“通知没开”那行：开了记账提醒、但系统通知是关着的（拒绝过权限，或后来在系统设置里关了），到点就提醒不了。
 * 点 × 后 30 天内不再提。每次回到前台重新查一次权限
 */
export function useNotifyOff() {
  const wanted = useSettings((s) => s.reminderEnabled)
  const quiet = useSettings((s) => s.notifyNudgeAt)
  const [granted, setGranted] = useState<boolean | null>(null)
  useEffect(() => {
    const check = () =>
      void Notifications.getPermissionsAsync().then((p) =>
        setGranted((was) => {
          if (was === false && p.granted) resync()
          return p.granted
        }),
      )
    check()
    const sub = AppState.addEventListener('change', (st) => st === 'active' && check())
    return () => sub.remove()
  }, [])
  return wanted && granted === false && (!quiet || Date.now() - quiet > 30 * 86_400_000)
}

/** “去开启”：还能弹系统权限框就弹；被彻底拒绝过（系统不再弹）就打开本 App 的系统设置页 */
export async function turnOnNotifications() {
  const p = await Notifications.getPermissionsAsync()
  if (p.canAskAgain && (await Notifications.requestPermissionsAsync()).granted) return resync()
  await Linking.openSettings()
}

/** App 启动后调用一次：数据库变化（防抖）、回到前台、设置变化时自动重排 */
export function startNotificationSync() {
  let timer: ReturnType<typeof setTimeout> | null = null
  const later = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void syncNotifications(), 500)
  }
  const offDb = subscribeDb(later)
  const offApp = AppState.addEventListener('change', (st) => st === 'active' && later())
  const offSettings = useSettings.subscribe(later)
  void syncNotifications()
  return () => {
    offDb()
    offApp.remove()
    offSettings()
    if (timer) clearTimeout(timer)
  }
}
