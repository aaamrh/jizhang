import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { RemoteLedger, SyncRequest, SyncResponse } from '../types/api'
import { setClockOffset, touched, type DB } from './core'
import { createLedger, getLedger, listLedgers, listMembers } from './ledgerRepo'
import { transactions, wallets } from './schema'
import { defaultId } from './seed'
import {
  applyResponse,
  bindPersonalLedger,
  collectDirty,
  hasDirty,
  mergeStash,
  personalOwner,
  resetForLogout,
  runSync,
  setPersonalOwner,
  setRemote,
  stashedCount,
  stashPersonal,
  syncFailedCount,
  unstashPersonal,
} from './sync'
import { makeTestDb } from './testDb'
import { createTxn } from './txnRepo'

let db: DB
let L: string

beforeEach(async () => {
  ;({ db, ledgerId: L } = await makeTestDb())
})

const remote = (id: string, type: 'personal' | 'family' = 'personal', more: Partial<RemoteLedger> = {}): RemoteLedger => ({
  id,
  name: type === 'family' ? '王家' : '我的账本',
  type,
  myRole: 'admin',
  members: [{ id: `${id.slice(0, 8)}-0000-4000-8000-000000000001`, userId: 'u1', nickname: '我', role: 'admin', elderMode: false, isMe: true, joinedAt: '2026-11-01T00:00:00Z' }],
  createdAt: '2026-11-01T00:00:00Z',
  ...more,
})
const empty = { wallets: [], categories: [], transactions: [], assets: [], budgets: [], dayMarks: [], templates: [], goals: [], recurrings: [] }
const response = (ledgers: RemoteLedger[], more: Partial<SyncResponse> = {}): SyncResponse => ({
  ledgers,
  changes: { ...empty },
  cursors: Object.fromEntries(ledgers.map((l) => [l.id, 0])),
  hasMore: false,
  rejected: [],
  ...more,
})
const spend = (ledgerId: string, note = '', walletKey = 'wallet.bank') =>
  createTxn(
    db,
    ledgerId,
    {
      type: 'expense',
      amountCents: 1250,
      categoryId: defaultId(ledgerId, 'expense.dining'),
      walletId: defaultId(ledgerId, walletKey),
      toWalletId: null,
      date: '2026-11-17',
      note,
      asset: null,
    },
    'u1',
  )
const txnRow = (id: string) => db.select().from(transactions).where(eq(transactions.id, id)).get()!

describe('推送', () => {
  it('只推服务器上已有的账本；成功后清掉 dirty、游标前移', async () => {
    const id = spend(L, '火锅')
    expect(collectDirty(db).sent).toEqual([]) // 还没绑定到账号
    setRemote(db, L, true)
    const reqs: SyncRequest[] = []
    await runSync(db, async (req) => {
      reqs.push(req)
      return response([remote(L)], { cursors: { [L]: 42 } })
    })
    expect(reqs[0]!.changes.transactions!.map((r) => r.id)).toEqual([id])
    expect(reqs[0]!.changes.transactions![0]!.data).toMatchObject({ note: '火锅', amountCents: 1250, createdBy: 'u1' })
    expect(reqs[0]!.changes.transactions![0]!.data).not.toHaveProperty('dirty')
    expect(txnRow(id).dirty).toBe(false)
    expect(hasDirty(db)).toBe(false)
    expect(getLedger(db, L)?.remote).toBe(true)
    let cursors: Record<string, number> = {}
    await runSync(db, async (req) => {
      cursors = req.cursors
      return response([remote(L)])
    })
    expect(cursors).toEqual({ [L]: 42 })
  })

  it('上传途中又改了：保持 dirty，下次再传', async () => {
    setRemote(db, L, true)
    const id = spend(L)
    await runSync(db, async () => {
      db.update(transactions).set({ note: '改过', ...touched(), updatedAt: Date.now() + 1000 }).where(eq(transactions.id, id)).run()
      return response([remote(L)])
    })
    expect(txnRow(id).dirty).toBe(true)
  })

  it('被拒绝的不当成传完了：forbidden 下次再试；conflict 记成没传上去、不反复传，改过之后再传', async () => {
    setRemote(db, L, true)
    const a = spend(L)
    const b = spend(L)
    await runSync(db, async () =>
      response([remote(L)], {
        rejected: [
          { entity: 'transactions', id: a, reason: 'forbidden' },
          { entity: 'transactions', id: b, reason: 'conflict' },
        ],
      }),
    )
    expect(txnRow(a).dirty).toBe(true)
    expect(txnRow(b).dirty).toBe(true) // 以前清掉 dirty，界面显示“已同步”，换手机才发现少了
    expect(syncFailedCount(db)).toBe(1)
    // 没改过：下次不再传 b
    expect(collectDirty(db).sent.map((x) => x.id)).not.toContain(b)
    // 改过之后再传；这次收下了，就不算没传上去
    db.update(transactions).set({ note: '改短了', ...touched() }).where(eq(transactions.id, b)).run()
    expect(collectDirty(db).sent.map((x) => x.id)).toContain(b)
    await runSync(db, async () => response([remote(L)]))
    expect(txnRow(b).dirty).toBe(false)
    expect(syncFailedCount(db)).toBe(0)
  })

  it('按服务器时间校准手机的钟：之后的改动时间按服务器的钟记', async () => {
    setRemote(db, L, true)
    const serverAhead = 10 * 60_000 // 服务器比手机快 10 分钟（手机时间慢了）
    await runSync(db, async () => response([remote(L)], { serverTime: Date.now() + serverAhead }))
    const before = Date.now()
    expect(touched().updatedAt - before).toBeGreaterThan(serverAhead - 5_000)
    setClockOffset(0)
  })

  it('hasMore 时继续拉，直到没有更多', async () => {
    setRemote(db, L, true)
    let calls = 0
    await runSync(db, async () => response([remote(L)], { hasMore: ++calls < 3 }))
    expect(calls).toBe(3)
  })
})

describe('应用服务器数据', () => {
  it('服务器更新的覆盖本地；本地改过且更新的保留', () => {
    setRemote(db, L, true)
    const id = spend(L, '本地')
    const local = txnRow(id)
    const server = (updatedAt: number, note: string) => ({
      id,
      ledgerId: L,
      updatedAt,
      deletedAt: null,
      data: { ...local, note, id: undefined, ledgerId: undefined, updatedAt: undefined, deletedAt: undefined, dirty: undefined },
    })
    applyResponse(db, response([remote(L)], { changes: { ...empty, transactions: [server(local.updatedAt - 1, '旧的')] } }), [])
    expect(txnRow(id)).toMatchObject({ note: '本地', dirty: true })
    applyResponse(db, response([remote(L)], { changes: { ...empty, transactions: [server(local.updatedAt + 1, '新的')] } }), [])
    expect(txnRow(id)).toMatchObject({ note: '新的', dirty: false })
  })

  it('新账本、新成员随同步下来；缺字段的脏数据跳过', () => {
    const F = '7a1c2d3e-4a5b-4c6d-8e7f-901a2b3c4d5e'
    const bad = { id: '8a1c2d3e-4a5b-4c6d-8e7f-901a2b3c4d5e', ledgerId: F, updatedAt: 1, deletedAt: null, data: { name: '缺 kind' } }
    applyResponse(db, response([remote(L), remote(F, 'family')], { changes: { ...empty, wallets: [bad] } }), [])
    expect(listLedgers(db).map((l) => [l.type, l.remote])).toEqual([
      ['personal', true],
      ['family', true],
    ])
    expect(listMembers(db, F)).toHaveLength(1)
    expect(db.select().from(wallets).where(eq(wallets.ledgerId, F)).all()).toEqual([])
  })

  it('不在列表里的家庭账本从本机删除；个人账本只停止同步', () => {
    const F = '7a1c2d3e-4a5b-4c6d-8e7f-901a2b3c4d5e'
    createLedger(db, { id: F, name: '王家', type: 'family', remote: true })
    spend(F, '', 'wallet.family')
    const r = applyResponse(db, response([]), [])
    expect(r.removed).toEqual([F])
    expect(getLedger(db, F)).toBeUndefined()
    expect(db.select().from(transactions).where(eq(transactions.ledgerId, F)).all()).toEqual([])
    expect(getLedger(db, L)).toMatchObject({ remote: false })
  })

  it('管理员远程开启长辈模式：只在变成开启时通知一次', () => {
    const on = remote(L, 'personal', { members: [{ ...remote(L).members[0]!, elderMode: true }] })
    expect(applyResponse(db, response([on]), []).elderOn).toBe(true)
    expect(applyResponse(db, response([on]), []).elderOn).toBe(false)
  })
})

describe('登录时对上个人账本', () => {
  const S = '9b1c2d3e-4a5b-4c6d-8e7f-901a2b3c4d5e'
  const deps = (list: RemoteLedger[], over: Partial<Parameters<typeof bindPersonalLedger>[2]> = {}) => ({
    listRemote: async () => list,
    createRemote: async (v: { id: string; name: string }) => remote(v.id, 'personal', { name: v.name }),
    choose: async () => 'merge' as const,
    isIdTaken: () => false,
    ...over,
  })

  it('云端没有：用本机 id 创建，全部待上传', async () => {
    db.update(transactions).set({ dirty: false }).run()
    spend(L)
    db.update(wallets).set({ dirty: false }).run()
    expect(await bindPersonalLedger(db, L, deps([]))).toBe(L)
    expect(getLedger(db, L)?.remote).toBe(true)
    expect(collectDirty(db).sent.length).toBeGreaterThan(30) // 默认分类、钱袋、账目
  })

  it('id 被别的账号占用：换新 id 再建', async () => {
    let first = true
    const id = await bindPersonalLedger(
      db,
      L,
      deps([], {
        createRemote: async (v) => {
          if (first) {
            first = false
            throw new Error('taken')
          }
          return remote(v.id)
        },
        isIdTaken: () => true,
      }),
    )
    expect(id).not.toBe(L)
    expect(getLedger(db, L)).toBeUndefined()
    expect(getLedger(db, id)?.remote).toBe(true)
  })

  it('云端已有、本机没记过：直接用云端的，不问', async () => {
    let asked = false
    const id = await bindPersonalLedger(db, L, deps([remote(S)], { choose: async () => ((asked = true), 'merge') }))
    expect(id).toBe(S)
    expect(asked).toBe(false)
    expect(getLedger(db, L)).toBeUndefined()
  })

  it('合并：本机记录搬到云端账本，默认分类、钱袋按新账本重算 id', async () => {
    const t = spend(L, '本机的账')
    const id = await bindPersonalLedger(db, L, deps([remote(S)]))
    expect(id).toBe(S)
    expect(getLedger(db, L)).toBeUndefined()
    const moved = db.select().from(transactions).where(eq(transactions.ledgerId, S)).all()
    expect(moved).toHaveLength(1)
    expect(moved[0]).toMatchObject({
      note: '本机的账',
      categoryId: defaultId(S, 'expense.dining'),
      walletId: defaultId(S, 'wallet.bank'),
      dirty: true,
    })
    expect(moved[0]!.id).not.toBe(t)
  })

  it('合并时默认钱袋、默认分类、预算让云端的赢（时间放到最早），自己记的账照常上传', async () => {
    spend(L, '本机的账')
    await bindPersonalLedger(db, L, deps([remote(S)]))
    const w = db.select().from(wallets).where(eq(wallets.id, defaultId(S, 'wallet.bank'))).get()!
    expect(w.updatedAt).toBe(1)
    const moved = db.select().from(transactions).where(eq(transactions.ledgerId, S)).get()!
    expect(moved.updatedAt).toBeGreaterThan(1)
  })

  it('不放：登录前的账收起来（不显示、不同步、不删），换一个空账本对上云端的', async () => {
    spend(L, '登录前的账')
    let asked = 0
    const id = await bindPersonalLedger(db, L, deps([remote(S)], { choose: async (n) => ((asked = n), 'keep') }))
    expect(asked).toBe(1)
    expect(id).toBe(S)
    expect(listLedgers(db).map((l) => l.id)).toEqual([S])
    expect(stashedCount(db, 'anon')).toBe(1)
    expect(collectDirty(db).sent.map((x) => x.entity)).not.toContain('transactions') // 收起来的不上传
    // 以后可以再放进来
    mergeStash(db, 'anon', S)
    expect(stashedCount(db, 'anon')).toBe(0)
    expect(db.select().from(transactions).where(eq(transactions.ledgerId, S)).get()?.note).toBe('登录前的账')
  })

  it('换账号：A 的账收起来，B 用自己的空账本；A 再登录时放回来，原样不变', () => {
    spend(L, 'A 的账')
    setPersonalOwner(db, 'user-a')
    // B 登录
    const fresh = stashPersonal(db, 'user-a')
    expect(unstashPersonal(db, 'user-b')).toBeUndefined() // B 在这台手机上没收起来过
    expect(listLedgers(db).map((l) => l.id)).toEqual([fresh])
    expect(db.select().from(transactions).where(eq(transactions.ledgerId, fresh)).all()).toEqual([])
    expect(personalOwner(db)).toBe('')
    // A 再登录：B 的空账本没记过账，直接换回 A 的
    stashPersonal(db, 'user-b')
    expect(unstashPersonal(db, 'user-a')).toBe(L)
    expect(listLedgers(db).map((l) => l.id)).toEqual([L])
    expect(db.select().from(transactions).where(eq(transactions.ledgerId, L)).get()?.note).toBe('A 的账')
    expect(personalOwner(db)).toBe('user-a')
  })

  it('退出登录：家庭账本、多账本删除，主账本保留但不再同步', () => {
    setRemote(db, L, true)
    createLedger(db, { id: S, name: '王家', type: 'family', remote: true })
    createLedger(db, { id: '0d3c2b1a-4e5f-4a6b-9c7d-8e9f0a1b2c3d', name: '装修', type: 'book', remote: true })
    resetForLogout(db)
    expect(listLedgers(db)).toEqual([{ id: L, name: '我的账本', type: 'personal', remote: false, myRole: null, cover: null }])
  })
})
