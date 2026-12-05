import { useEffect, useState } from 'react'
import { useStashedAnonCount } from '../../hooks/data'
import { Button } from '../../components/Button'
import { confirm, confirmHold, showAlert } from '../../components/dialogs'
import { ListRow } from '../../components/ListRow'
import { Screen } from '../../components/Screen'
import { Section } from '../../components/Section'
import { SmsForm } from '../../components/SmsForm'
import { TextField } from '../../components/TextField'
import { Txt } from '../../components/Txt'
import { accountActions, appleAvailable, sendSms, wechatAvailable } from '../../hooks/account'
import { syncNow } from '../../hooks/sync'
import { useAuth } from '../../store/authStore'
import type { Provider } from '../../types/api'
import type { StackProps } from '../../types/navigation'
import { dayLabel } from '../../utils/dates'
import { VIP_NAME } from '../../utils/copy'

const PROVIDER_LABEL: Record<Provider, string> = { wechat: '微信', phone: '手机号', apple: 'Apple' }

const vipDaysLeft = (until: string | null) => (until ? Math.max(0, Math.ceil((Date.parse(until) - Date.now()) / 86_400_000)) : 0)
const timeLabel = (t: number) => new Date(t).toTimeString().slice(0, 5)

export default function AccountPage({ navigation }: StackProps<'Account'>) {
  const { user, syncConsent, syncing, lastSyncAt, syncError, syncFailed } = useAuth()
  const stashed = useStashedAnonCount()
  const [nickname, setNickname] = useState(user?.nickname ?? '')
  const [bindingPhone, setBindingPhone] = useState(false)
  const [apple, setApple] = useState(false)

  useEffect(() => {
    appleAvailable().then(setApple)
  }, [])
  useEffect(() => {
    if (!user) navigation.goBack() // 退出、注销或 token 失效后离开这一页
  }, [user, navigation])
  if (!user) return null

  const bound = (p: Provider) => user.providers.includes(p)
  const providers: Provider[] = ['wechat', 'phone', ...(apple || bound('apple') ? (['apple'] as const) : [])]

  const toggle = async (p: Provider) => {
    if (bound(p)) {
      if (await confirm(`解绑${PROVIDER_LABEL[p]}？`, '解绑后不能再用它登录这个账号。', '解绑', true)) await accountActions.unbind(p)
    } else if (p === 'phone') setBindingPhone(true)
    else if (p === 'wechat' && !wechatAvailable()) showAlert('提示', '这台手机暂时用不了微信登录')
    else await accountActions.bind(p)
  }

  const logout = async () => {
    if (await confirm('退出登录？', '这台手机上不再显示家庭账本（云端还在），我的账本照旧。', '退出')) {
      await accountActions.logout()
    }
  }

  const remove = async () => {
    const days = vipDaysLeft(user.vipUntil)
    // 回不去：按住才生效（代替原来的两次确认）
    const vip = days > 0 ? `\n${VIP_NAME}还剩 ${days} 天，注销后作废，不退款。` : ''
    const msg = `服务器上的账号和同步的账目会全部删除，不能恢复；这台手机上我的账本会保留。${vip}\n你建的家庭账本会转给其他成员，没有其他成员的会被删除。`
    if (!(await confirmHold('注销账号？', msg, '按住注销'))) return
    await accountActions.deleteAccount()
  }

  const syncText = syncing ? '正在同步…' : syncError ? `上次没同步上：${syncError}` : lastSyncAt ? `已同步 · ${timeLabel(lastSyncAt)}` : '已开启'

  return (
    <Screen>
      <TextField
        label="昵称"
        value={nickname}
        onChangeText={setNickname}
        maxLength={20}
        accessibilityLabel="昵称"
        suffix={
          <Button
            title="保存"
            variant="ghost"
            size="sm"
            disabled={!nickname.trim() || nickname === user.nickname}
            onPress={() => accountActions.rename(nickname.trim())}
          />
        }
      />

      <Section list title="登录方式（至少保留一种）">
        {providers.map((p) => (
          <ListRow
            key={p}
            title={PROVIDER_LABEL[p]}
            subtitle={p === 'phone' && user.phone ? user.phone : bound(p) ? '已绑定' : '未绑定'}
            value={bound(p) ? '解绑' : '绑定'}
            onPress={() => toggle(p)}
          />
        ))}
      </Section>
      {bindingPhone && !bound('phone') ? (
        <Section title="绑定手机号" plain>
          <SmsForm
            submitTitle="绑定手机号"
            onSend={sendSms}
            onSubmit={async (phone, code) => {
              if (await accountActions.bind('phone', { phone, code })) setBindingPhone(false)
            }}
          />
        </Section>
      ) : null}

      {syncConsent ? (
        <Section list title="云同步">
          <ListRow title="同步状态" subtitle={syncText} value="立即同步" onPress={() => void syncNow()} />
          {/* 登录时选了“先收起来”的登录前的账：可以再放进来，或删掉 */}
          {stashed > 0 ? (
            <ListRow
              title={`登录前记的 ${stashed} 笔账`}
              subtitle="收在这台手机上，没放进这个账号"
              onPress={() =>
                showAlert(`登录前记的 ${stashed} 笔账`, '放进这个账号，换手机也能看到；不要了可以删掉。', [
                  { text: '删掉', style: 'destructive', onPress: () => void accountActions.dropStash(stashed) },
                  { text: '放进这个账号', onPress: () => void accountActions.putStash() },
                ])
              }
            />
          ) : null}
          {/* 服务器没收下的几笔：不能显示成“已同步”，不然换手机才发现少了账 */}
          {syncFailed > 0 ? (
            <ListRow
              title={`有 ${syncFailed} 笔没存到云端`}
              subtitle="换手机会看不到这几笔，点这里看怎么办"
              onPress={() =>
                showAlert(
                  `有 ${syncFailed} 笔没存到云端`,
                  '这几笔还在这台手机上，没有丢。可能是备注太长，或者和别的账号的账撞了编号。把这几笔改一下（比如改短备注）会自动再传；还不行请联系我们。',
                )
              }
            />
          ) : null}
        </Section>
      ) : (
        <Section title="云同步">
          <Txt>没有开启。账目只在这台手机上，家庭账本也用不了。</Txt>
          <Button title="开启云同步" variant="primary" onPress={() => void accountActions.turnOnSync()} />
        </Section>
      )}

      <Section list>
        <ListRow title="退出登录" onPress={logout} />
        <ListRow title="注销账号" danger chevron={false} onPress={remove} />
      </Section>
      <Txt v="caption" faint center>
        注册于 {dayLabel(user.createdAt.slice(0, 10))}
      </Txt>
    </Screen>
  )
}
