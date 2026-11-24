import { useFonts } from 'expo-font'
import { useCallback, useEffect, useState } from 'react'
import * as Notifications from 'expo-notifications'
import { StatusBar } from 'expo-status-bar'
import { StyleSheet, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { KeyboardProvider } from 'react-native-keyboard-controller'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { ActionSheet, DialogHost, LockOverlay, ReminderAsk, StampOverlay, StreakMomentOverlay, Toast, UpdateDialog } from './components/Overlays'
import { VipSheet } from './components/VipSheet'
import { GoalCelebration } from './components/GoalCelebration'
import { ConsentScreen } from './components/ConsentScreen'
import { ErrorBoundary } from './components/ErrorBoundary'
import { SplashQuote } from './components/SplashQuote'
import { Txt } from './components/Txt'
import { useGoals } from './hooks/data'
import { useAppLockWatcher } from './hooks/useAppLock'
import { checkPendingOrder } from './hooks/account'
import { startNotificationSync } from './hooks/notifications'
import { startRecurring } from './hooks/recurring'
import { startSync } from './hooks/sync'
import { installGlobalErrorHandler } from './hooks/errorReport'
import { phoneHome, useBootstrap } from './hooks/useBootstrap'
import { useSettings } from './store/settingsStore'
import { RootNavigator } from './navigation/RootNavigator'
import { useExternalRoutes } from './navigation/useExternalRoutes'
import { colors, SERIF } from './theme'
import { startWidgetSync } from './widgets/sync'

// 闪退前先把出错信息记下来（同意隐私政策后再上报）
installGlobalErrorHandler()

// App 在前台时也显示记账提醒
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
})

export default function App() {
  // 霞鹜文楷 Lite（SIL OFL 1.1，许可证见 assets/fonts/OFL.txt）：只用于标题、月份、金额
  const [fontsLoaded] = useFonts({ [SERIF]: require('../assets/fonts/LXGWWenKaiLite-Regular.ttf') })
  const { ready, error } = useBootstrap()
  const privacyAgreed = useSettings((s) => s.privacyAgreed)
  useAppLockWatcher()
  useExternalRoutes()
  // 开屏：从启动到首页画好只用一个。至少停 1.5 秒：读得完一句，也趁这段时间把首页和另外三个 tab 在底下画好（像鲨鱼记账那样多停一下）。古话淡入做完（quoteShown）才在下面挂首页，
  // 挂首页时开屏上没有动画在跑；等画完（两帧之后）再在界面线程上淡出。动画和挂首页错开，哪一段都不卡
  const [quoteShown, setQuoteShown] = useState(false)
  const loaded = fontsLoaded && ready && quoteShown
  const [minShown, setMinShown] = useState(false)
  const [skipped, setSkipped] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [gone, setGone] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setMinShown(true), SPLASH_MS)
    return () => clearTimeout(t)
  }, [])
  useEffect(() => {
    if (!loaded || (!minShown && !skipped) || leaving) return
    // 等首页画出来（下一帧之后）再淡出
    let id = requestAnimationFrame(() => {
      id = requestAnimationFrame(() => setLeaving(true))
    })
    return () => cancelAnimationFrame(id)
  }, [loaded, minShown, skipped, leaving])
  const onGone = useCallback(() => setGone(true), [])
  const onShown = useCallback(() => setQuoteShown(true), [])
  const splash = gone || error ? null : <SplashQuote ready={fontsLoaded} leaving={leaving} onSkip={loaded ? () => setSkipped(true) : undefined} onShown={onShown} onGone={onGone} />

  // 数据库就绪后：按“今天记没记”重排提醒、刷新桌面小组件、登录后开始同步（回到前台时顺便查待确认的订单）
  useEffect(() => {
    if (!ready || !privacyAgreed) return
    const stopRecurring = startRecurring() // 先补记周期账，提醒再按“今天记没记”重排
    const stopNotifications = startNotificationSync()
    const stopWidgets = startWidgetSync()
    const stopSync = startSync(() => void checkPendingOrder())
    void checkPendingOrder()
    return () => {
      stopRecurring()
      stopNotifications()
      stopWidgets()
      stopSync()
    }
  }, [ready, privacyAgreed])

  if (error) {
    // 升级在一个事务里，出错整体回滚；升级前还备份过一份（db-backups/）
    return (
      <View style={s.center}>
        <Txt center>账本没能打开。你的账都还在，没有被改动。</Txt>
        <Txt v="small" muted center>
          请把账房更新到最新版本再打开；还是不行的话请联系我们，并附上这句：{error.message}
        </Txt>
      </View>
    )
  }
  // 开屏放在最外层同一个位置：数据没好时下面是空的，好了换成首页（或同意页），开屏不跟着重建
  const content = !loaded ? null : !privacyAgreed ? (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <KeyboardProvider>
          <StatusBar style="dark" />
          <ConsentScreen
            onAgree={() => {
              useSettings.getState().agreePrivacy()
              void phoneHome()
            }}
          />
          <DialogHost />
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  ) : (
    <GestureHandlerRootView style={{ flex: 1 }}>
    <SafeAreaProvider>
      <KeyboardProvider>
      <StatusBar style="dark" />
      <ErrorBoundary>
        <RootNavigator />
      </ErrorBoundary>
      <UpdateDialog />
      <ReminderAsk />
      <Toast />
      <StampOverlay />
      <StreakMomentOverlay />
      <VipSheet />
      <CelebrationHost />
      <ActionSheet />
      <DialogHost />
      <LockOverlay />
      </KeyboardProvider>
    </SafeAreaProvider>
    </GestureHandlerRootView>
  )
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {content}
      {splash}
    </View>
  )
}

const SPLASH_MS = 1500

/** 攒钱目标达成时弹出牌匾（数据库就绪后才挂载） */
function CelebrationHost() {
  return <GoalCelebration goals={useGoals()} />
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg, padding: 24 },
})
