import * as SplashScreen from 'expo-splash-screen'
import { useEffect } from 'react'
import { Image, Pressable, StyleSheet, View } from 'react-native'
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { colors, size, space } from '../theme'
import { today } from '../utils/dates'
import { quoteOfDay } from '../utils/quotes'
import { Txt } from './Txt'

// 系统开屏先别收：等这里的印章画出来再收，中间不留空白（App.tsx 一加载就调用）
void SplashScreen.preventAutoHideAsync().catch(() => {})

/**
 * 开屏，按安卓的标准做法接住系统开屏：
 * 1. 点桌面图标，系统把窗口放大成系统开屏：宣纸底 + 正中一方“账”字印 + 下面“账房”二字（app.json 的 expo-splash-screen，
 *    图是 assets/splash-icon.png，由 scripts/icons/make-icons.ps1 生成）。和 1688 一样，第一帧就是自己的开屏，不是一个放大的桌面图标；
 * 2. 这里在**同一位置、同样大小、用同一张图**（imageWidth 288）再画一遍，画出来再收系统开屏，中间看不出换了一层；
 *    （原来这里用 Seal 组件另画了一枚，字体、边框都不一样，所以先后出来两个样子的图标）
 * 3. 印下面淡入一句古话 + 出处 + 白话（字体加载好才出来，不先显示黑体）。淡入做完才调 onShown，App 这时才挂首页：
 *    原来首页在淡入刚开始 30ms 就挂上去，几百个视图和淡入抢界面线程，字是一顿一顿出来的（真机实测）；
 *    首页画好后整个淡出。
 * leaving 变 true 时在界面线程上淡出，淡完调 onGone。以后有开屏广告时，那一次不显示古话（见需求 13.1）
 */
const FADE_MS = 220

export function SplashQuote({ ready, leaving, onSkip, onShown, onGone }: { ready: boolean; leaving: boolean; onSkip?: () => void; onShown: () => void; onGone: () => void }) {
  const q = quoteOfDay(today())
  const opacity = useSharedValue(1)
  useEffect(() => {
    if (leaving) opacity.value = withTiming(0, { duration: FADE_MS }, (done) => done && runOnJS(onGone)())
  }, [leaving, opacity, onGone])
  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }))
  const shown = useSharedValue(0)
  useEffect(() => {
    if (ready) shown.value = withTiming(1, { duration: 240 }, () => runOnJS(onShown)())
  }, [ready, shown, onShown])
  const appear = useAnimatedStyle(() => ({ opacity: shown.value }))
  return (
    <Animated.View pointerEvents={leaving ? 'none' : 'auto'} style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }, fade]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${q.text}。${q.plain}点按进入`} disabled={!onSkip} onPress={onSkip} style={StyleSheet.absoluteFill}>
        <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
          <Image
            source={require('../../assets/splash-icon.png')}
            style={{ width: size.splashImage, height: size.splashImage }}
            fadeDuration={0}
            onLoad={() => SplashScreen.hide()}
            accessibilityIgnoresInvertColors
          />
        </View>
        <Animated.View style={[st.quote, { marginTop: size.splashContentBottom + space.xl }, appear]}>
          {ready ? (
            <>
              <Txt v="title" serif center style={{ letterSpacing: space.xxs }}>
                {q.text}
              </Txt>
              {q.from ? (
                <Txt v="caption" muted center>
                  {q.from}
                </Txt>
              ) : null}
              <View style={{ height: space.xs }} />
              <Txt v="small" muted center>
                {q.plain}
              </Txt>
            </>
          ) : null}
        </Animated.View>
      </Pressable>
    </Animated.View>
  )
}

const st = StyleSheet.create({
  quote: { position: 'absolute', left: space.xl, right: space.xl, top: '50%', alignItems: 'center', gap: space.sm },
})
