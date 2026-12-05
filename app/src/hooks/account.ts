// 登录、账号、会员：调接口 + 处理本机数据
import { Platform } from 'react-native'
import { confirm, showAlert } from '../components/dialogs'
import * as accountApi from '../api/accountApi'
import { ApiError } from '../api/client'
import * as ledgerApi from '../api/ledgerApi'
import { appleAvailable, appleCredential, onekeyAvailable, wechatAuthCode, wechatAvailable } from '../api/nativeLogin'
import { db } from '../db/client'
import { personalLedger } from '../db/ledgerRepo'
import { getSetting, setSetting } from '../db/settingsRepo'
import { bindPersonalLedger, dropStash, mergeStash, personalOwner, resetForLogout, setPersonalOwner, stashPersonal, unstashPersonal } from '../db/sync'
import { useAuth } from '../store/authStore'
import { useSettings } from '../store/settingsStore'
import type { Credential, Product, Provider, Session } from '../types/api'
import { fixCurrentLedger, syncNow } from './sync'
import { useUi } from '../store/uiStore'

const MOCK_PAY = process.env.EXPO_PUBLIC_MOCK_PAY === 'true'

/** 登录页显示哪些方式 */
export { appleAvailable, onekeyAvailable, wechatAvailable }

/** 把可能抛出接口错误的操作包起来：失败弹出服务器给的中文提示，成功返回结果 */
export async function attemptApi<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn()
  } catch (e) {
    showAlert('提示', e instanceof ApiError ? e.message : '稍等一下再试试')
    if (!(e instanceof ApiError)) console.error(e)
    return undefined
  }
}

const ask = (title: string, message: string, buttons: { text: string; value: string; style?: 'cancel' | 'destructive' }[]) =>
  new Promise<string>((resolve) =>
    showAlert(title, message, buttons.map((b) => ({ text: b.text, style: b.style, onPress: () => resolve(b.value) }))),
  )

/** 开启同步前单独征得同意（账目属于敏感个人信息） */
export async function askSyncConsent() {
  const v = await ask(
    '开启云同步？',
    '开启后，你的账目（每笔账和上面的照片、标签，钱袋、分类、家底、预算、常记、定时记账、心愿）会加密传输并保存在账房国内的服务器上，用于换手机恢复和家庭账本共享。后台看不到账目内容，注销账号就删除。\n不开启也能正常记账，账目只留在这台手机上，以后可以在「掌柜 → 账号与同步」里打开。',
    [
      { text: '暂不开启', value: 'no', style: 'cancel' },
      { text: '同意并开启', value: 'yes' },
    ],
  )
  useAuth.getState().setSyncConsent(v === 'yes')
  if (v !== 'yes') useSettings.getState().snoozeSyncNudge() // 刚说了不开，首页那句提醒 30 天内别再提
  return v === 'yes'
}

const choosePut = (n: number) =>
  ask(
    n ? `这台手机上有 ${n} 笔账` : '这台手机上记过账',
    '这是登录前在这台手机上记的。放进这个账号，换手机也能看到；不放就先收起来，留在这台手机上，以后可以在「掌柜 → 账号与同步」里再放进来或删掉。',
    [
      { text: '不放，先收起来', value: 'keep', style: 'cancel' },
      { text: '放进这个账号', value: 'merge' },
    ],
  ) as Promise<'merge' | 'keep'>

/** 本机个人账本和账号对上，然后同步。需要已登录且同意同步 */
export async function enableSync() {
  const local = personalLedger(db)
  if (!local) return
  const wasCurrent = useSettings.getState().currentLedgerId === local.id
  const id = await bindPersonalLedger(db, local.id, {
    listRemote: ledgerApi.listLedgers,
    createRemote: ledgerApi.createLedger,
    choose: choosePut,
    isIdTaken: (e) => e instanceof ApiError && e.code === 'conflict',
  })
  if (wasCurrent) useSettings.getState().setLedger(id)
  const me = useAuth.getState().user?.id
  if (me) setPersonalOwner(db, me) // 本机的“我的账本”从此是这个账号的：换别的账号登录时不会混进去
  fixCurrentLedger()
  await syncNow()
}

/**
 * 登录成功后：保存登录状态 → 问是否同步 → 对上个人账本。
 * 本机的“我的账本”是另一个账号的（这台手机以前登过别人）：不合并。那份收起来留在本机（那个人再登录时放回来），
 * 换成这个账号自己的（以前在这台手机上收起来过就放回来，否则一个空账本，云端的账随同步下来）；
 * 同步的同意是那个账号给的，这个账号重新问。以前会直接把上一个人的账传进新账号
 */
async function afterLogin(s: Session) {
  const owner = personalOwner(db)
  if (owner && owner !== s.user.id) {
    stashPersonal(db, owner)
    unstashPersonal(db, s.user.id)
    const p = personalLedger(db)
    if (p) useSettings.getState().setLedger(p.id)
    useSettings.getState().setFamilyView('')
    useAuth.getState().setSyncConsent(null)
  }
  await useAuth.getState().setSession(s.token, s.user)
  const consent = useAuth.getState().syncConsent ?? (await askSyncConsent())
  if (consent) await enableSync()
}

/** 各种方式登录；成功返回 true */
export async function loginWith(kind: 'wechat' | 'apple' | 'sms', sms?: { phone: string; code: string }) {
  const r = await attemptApi(async () => {
    const cred: Credential =
      kind === 'wechat'
        ? { provider: 'wechat', code: await wechatAuthCode() }
        : kind === 'apple'
          ? { provider: 'apple', ...(await appleCredential()) }
          : { provider: 'sms', ...sms! }
    await afterLogin(await accountApi.login(cred))
    return true
  })
  return !!r
}

/** 发验证码。测试环境服务器回传验证码：提示出来，并返回给表单自动填上 */
export const sendSms = (phone: string) =>
  attemptApi(async () => {
    const r = await accountApi.sendSmsCode(phone)
    if (r?.devCode) useUi.getState().showToast(`测试环境验证码：${r.devCode}`)
    return { devCode: r?.devCode }
  })

export async function refreshMe() {
  const u = await accountApi.getMe()
  useAuth.getState().setUser(u)
  return u
}

export const accountActions = {
  rename: (nickname: string) => attemptApi(async () => useAuth.getState().setUser(await accountApi.rename(nickname))),
  /** 绑定：微信、Apple 走原生授权；手机号用短信验证码 */
  bind: (provider: Provider, sms?: { phone: string; code: string }) =>
    attemptApi(async () => {
      const cred: Credential =
        provider === 'wechat'
          ? { provider: 'wechat', code: await wechatAuthCode() }
          : provider === 'apple'
            ? { provider: 'apple', ...(await appleCredential()) }
            : { provider: 'sms', ...sms! }
      useAuth.getState().setUser(await accountApi.bind(provider, cred))
    }),
  unbind: (provider: Provider) => attemptApi(async () => useAuth.getState().setUser(await accountApi.unbind(provider))),

  /** 退出登录：先尽量把没传的改动传上去；家庭账本从本机删除，个人账本保留 */
  logout: async () => {
    await syncNow().catch(() => {})
    resetForLogout(db)
    await useAuth.getState().clear()
    fixCurrentLedger()
  },

  /** 注销账号：服务器上的数据全部删除；本机个人账本保留 */
  deleteAccount: () =>
    attemptApi(async () => {
      await accountApi.deleteAccount()
      resetForLogout(db)
      await useAuth.getState().clear()
      fixCurrentLedger()
      return true
    }),

  /** 登录时收起来的、登录前记的账：放进这个账号（随同步传上去） */
  putStash: async () => {
    const p = personalLedger(db)
    if (!p) return
    mergeStash(db, 'anon', p.id)
    useUi.getState().showToast('放进来了')
    await syncNow()
  },
  /** 删掉收起来的、登录前记的账（先确认） */
  dropStash: async (n: number) => {
    if (!(await confirm('删掉这些账？', `登录前在这台手机上记的 ${n} 笔账会删掉，删了找不回来。`, '删掉', true))) return
    dropStash(db, 'anon')
  },

  /** 开启云同步：先弹同样的说明征得同意（asked：按钮本身就写着“同意云同步”，不再弹） */
  turnOnSync: async (asked = false) => {
    if (asked) useAuth.getState().setSyncConsent(true)
    else if (!(await askSyncConsent())) return
    await attemptApi(enableSync)
  },
}

// ── 会员 ──

/** 付费方案：价格已按当前活动和新人价算好（登录后才有新人价） */
export const loadProducts = () => accountApi.products(Platform.OS === 'ios' ? 'ios' : 'android')

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * 购买：测试环境走模拟支付；真实渠道没接入时显示服务器的提示（支付暂未开通）。
 * 带上页面上的价格，服务器算出来不一样（活动、新人价刚好过期）就提示重新确认，不按别的价格扣钱。
 * 付完查订单：几秒内没到账就告诉用户“确认中、不用再付”，回到前台再查（同一张单服务器会接着用，不会付两次）。
 * 返回 'paid' | 'pending' | undefined（没下成单，已经弹过提示）
 */
export const buyVip = (p: Product) =>
  attemptApi(async () => {
    const channel = MOCK_PAY ? 'mock' : Platform.OS === 'ios' ? 'apple' : 'wechat'
    const o = await accountApi.createOrder(p.id, channel, p.priceCents)
    setSetting(db, 'pendingOrder', o.orderId)
    // shortcut: 真实渠道接入后，在这里拉起微信支付 / 支付宝 / 苹果内购，结果以服务器订单状态为准
    if (channel === 'mock') await accountApi.mockPay(o.orderId)
    for (let i = 0; i < 5; i++) {
      const st = await checkPendingOrder()
      if (st !== 'pending') return st === 'paid' ? ('paid' as const) : undefined
      await sleep(1500)
    }
    showAlert('支付结果确认中', '到账后会自动开通，不用再付一次。可以先去记账，回来再看。')
    return 'pending' as const
  })

/**
 * 有待确认的订单就查一次（回到前台、付完钱时调用），到账了刷新会员状态。
 * 返回订单状态；没有待确认的单、订单已经不存在（404）返回 undefined；没网返回 'pending'（下次再查）
 */
export async function checkPendingOrder(): Promise<'paid' | 'pending' | 'closed' | 'refunded' | undefined> {
  const id = getSetting(db, 'pendingOrder')
  if (!id || !useAuth.getState().token) return undefined
  try {
    const o = await accountApi.getOrder(id)
    if (o.status === 'pending') return 'pending'
    setSetting(db, 'pendingOrder', '')
    if (o.status === 'paid') await refreshMe()
    return o.status
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      setSetting(db, 'pendingOrder', '') // 订单不在了（换了账号、被清理），不再一直查
      return undefined
    }
    return 'pending' // 没网：下次再查
  }
}
