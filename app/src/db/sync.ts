// 同步：本地优先。规则见 docs/需求.md §14、docs/api.md「同步」
import { and, count, eq, getTableColumns, inArray, isNotNull, isNull, ne, or, type SQL } from 'drizzle-orm'
import { memberRowOf } from '../mapper/member'
import { fromSyncRecord, toSyncRecord } from '../mapper/sync'
import { ENTITIES, type Entity, type RemoteLedger, type SyncRecord, type SyncRequest, type SyncResponse } from '../types/api'
import { exportLedger, importLedger } from './backup'
import { newId, now, setClockOffset, type DB } from './core'
import { getSetting, setSetting } from './settingsRepo'
import { createLedger, getLedger, listLedgers, personalLedger } from './ledgerRepo'
import { budgets, categories, dayMarks, ledgers, members, SYNC_TABLES, wallets } from './schema'

export const MAX_PUSH = 500 // 服务器每次最多收 500 条
const MAX_ROUNDS = 50

type Sent = { entity: Entity; id: string; updatedAt: number }
const table = (e: Entity) => SYNC_TABLES[e] as (typeof SYNC_TABLES)['wallets'] // 公共列一致，按同一形状操作
const COLUMNS = Object.fromEntries(ENTITIES.map((e) => [e, Object.keys(getTableColumns(SYNC_TABLES[e]))])) as Record<Entity, string[]>

const remoteIds = (db: DB) =>
  db.select({ id: ledgers.id }).from(ledgers).where(eq(ledgers.remote, true)).all().map((r) => r.id)

/** 有没有待上传的改动（只看服务器上已有的账本） */
export function hasDirty(db: DB) {
  const ids = remoteIds(db)
  if (!ids.length) return false
  return ENTITIES.some(
    (e) => (db.select({ n: count() }).from(table(e)).where(and(eq(table(e).dirty, true), inArray(table(e).ledgerId, ids))).get()?.n ?? 0) > 0,
  )
}

/** 服务器没收下的记录（数据太大、和别的账本的记录同 id）：{ "实体:id": 当时的 updatedAt }。用户再改一次（updatedAt 变了）就重新传 */
export function readFailed(db: DB): Record<string, number> {
  try {
    return JSON.parse(getSetting(db, 'syncFailed') || '{}') as Record<string, number>
  } catch {
    return {}
  }
}
/** 有几笔没能传到云端（账号页显示） */
export const syncFailedCount = (db: DB) => Object.keys(readFailed(db)).length

/** 取出待上传的行，最多 limit 条（服务器没收下、之后也没改过的跳过，不反复传） */
export function collectDirty(db: DB, limit = MAX_PUSH): { changes: SyncRequest['changes']; sent: Sent[] } {
  const ids = remoteIds(db)
  const changes: SyncRequest['changes'] = {}
  const sent: Sent[] = []
  if (!ids.length) return { changes, sent }
  const failed = readFailed(db)
  for (const e of ENTITIES) {
    const left = limit - sent.length
    if (left <= 0) break
    const rows = db
      .select()
      .from(table(e))
      .where(and(eq(table(e).dirty, true), inArray(table(e).ledgerId, ids)))
      .all()
      .filter((r) => failed[`${e}:${r.id}`] !== r.updatedAt)
      .slice(0, left)
    if (!rows.length) continue
    changes[e] = rows.map((r) => toSyncRecord(r as never))
    rows.forEach((r) => sent.push({ entity: e, id: r.id, updatedAt: r.updatedAt }))
  }
  return { changes, sent }
}

export function cursorsOf(db: DB): Record<string, number> {
  return Object.fromEntries(
    db.select({ id: ledgers.id, cursor: ledgers.cursor }).from(ledgers).where(eq(ledgers.remote, true)).all().map((r) => [r.id, r.cursor]),
  )
}

/** 删掉本机上一个账本的全部数据（被移出、解散、退出登录时的家庭账本） */
export function purgeLedger(db: DB, ledgerId: string) {
  db.transaction((tx) => {
    for (const e of ENTITIES) tx.delete(table(e)).where(eq(table(e).ledgerId, ledgerId)).run()
    tx.delete(members).where(eq(members.ledgerId, ledgerId)).run()
    tx.delete(ledgers).where(eq(ledgers.id, ledgerId)).run()
  })
}

/** 服务器的账本信息写到本地（不补默认数据，数据随同步下来）；内容没变就不写，避免无谓的界面刷新 */
export function upsertRemoteLedger(db: DB, l: RemoteLedger) {
  const cur = db.select().from(ledgers).where(eq(ledgers.id, l.id)).get()
  if (!cur) {
    const createdAt = Date.parse(l.createdAt) || now()
    db.insert(ledgers).values({ id: l.id, name: l.name, type: l.type, createdAt, updatedAt: now(), remote: true, myRole: l.myRole, cover: l.cover ?? null }).run()
  } else if (cur.name !== l.name || !cur.remote || cur.myRole !== l.myRole || (cur.cover ?? null) !== (l.cover ?? null)) {
    db.update(ledgers).set({ name: l.name, remote: true, myRole: l.myRole, cover: l.cover ?? null, updatedAt: now() }).where(eq(ledgers.id, l.id)).run()
  }
  const rows = l.members.map((m) => memberRowOf(l.id, m))
  const old = db.select().from(members).where(eq(members.ledgerId, l.id)).all()
  const key = (rs: typeof rows) => JSON.stringify([...rs].sort((a, b) => a.id.localeCompare(b.id)))
  if (key(old) !== key(rows)) {
    db.delete(members).where(eq(members.ledgerId, l.id)).run()
    if (rows.length) db.insert(members).values(rows).run()
  }
}

/**
 * 应用一次同步的结果（一个事务）：
 * 1. 账本列表：更新账本和成员；服务器上已不在的家庭账本从本机删除；
 * 2. 记录：服务器版本覆盖本地，除非本地改过还没传（dirty）且更新；
 * 3. 游标前移；
 * 4. 本次上传的行，上传后没再改过的清掉 dirty（被拒绝为 forbidden 的保留，以后再试）。
 * 返回：我是否在某个账本里刚被开启长辈模式、哪些账本被删除。
 */
export function applyResponse(db: DB, res: SyncResponse, sent: Sent[]) {
  let elderOn = false
  const removed: string[] = []
  db.transaction((tx) => {
    const wasElder = new Map(
      tx.select({ ledgerId: members.ledgerId, elder: members.elderMode }).from(members).where(eq(members.isMe, true)).all().map((r) => [r.ledgerId, r.elder]),
    )
    for (const l of res.ledgers) {
      upsertRemoteLedger(tx, l)
      if (l.members.some((m) => m.isMe && m.elderMode) && !wasElder.get(l.id)) elderOn = true
    }
    const listed = new Set(res.ledgers.map((l) => l.id))
    for (const l of listLedgers(tx).filter((l) => l.remote && !listed.has(l.id))) {
      if (l.type !== 'personal') {
        // 家庭账本被移出或解散、多账本在别的手机上删了：本机也删
        purgeLedger(tx, l.id)
        removed.push(l.id)
      } else {
        // 主账本不删数据，只是不再同步
        tx.update(ledgers).set({ remote: false, cursor: 0, myRole: null }).where(eq(ledgers.id, l.id)).run()
      }
    }

    for (const e of ENTITIES) {
      const t = table(e)
      for (const rec of res.changes[e] ?? []) {
        if (!listed.has(rec.ledgerId)) continue
        const local = tx.select({ dirty: t.dirty, updatedAt: t.updatedAt }).from(t).where(eq(t.id, rec.id)).get()
        if (local?.dirty && local.updatedAt > rec.updatedAt) continue
        const row = fromSyncRecord(rec, COLUMNS[e]) as typeof t.$inferInsert
        try {
          tx.insert(t).values(row).onConflictDoUpdate({ target: t.id, set: row }).run()
        } catch (err) {
          console.warn(`[sync] 跳过无法写入的 ${e}/${rec.id}`, err) // 缺字段的脏数据，不影响其他记录
        }
      }
    }

    for (const [id, cursor] of Object.entries(res.cursors)) {
      tx.update(ledgers).set({ cursor }).where(and(eq(ledgers.id, id), ne(ledgers.cursor, cursor))).run()
    }

    // 被拒的不清 dirty：forbidden（暂时没权限）以后再试；conflict / invalid 记成“没传上去”，账号页告诉用户，改过之后再传。
    // 以前这两种也当成传完了，界面显示“已同步”，换手机才发现账没了
    const rejected = new Map(res.rejected.map((r) => [`${r.entity}:${r.id}`, r.reason]))
    const failed = readFailed(tx)
    for (const s of sent) {
      const key = `${s.entity}:${s.id}`
      const reason = rejected.get(key)
      if (reason === 'forbidden') continue
      if (reason) {
        failed[key] = s.updatedAt
        continue
      }
      delete failed[key]
      const t = table(s.entity)
      tx.update(t).set({ dirty: false }).where(and(eq(t.id, s.id), eq(t.updatedAt, s.updatedAt), eq(t.dirty, true))).run()
    }
    setSetting(tx, 'syncFailed', JSON.stringify(failed))
  })
  return { elderOn, removed }
}

/** 一次完整同步：推送 → 拉取，直到没有待推送的改动、服务器也没有更多数据 */
export async function runSync(db: DB, send: (req: SyncRequest) => Promise<SyncResponse>) {
  let elderOn = false
  const removed: string[] = []
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const { changes, sent } = collectDirty(db)
    const t0 = Date.now()
    const res = await send({ cursors: cursorsOf(db), changes })
    if (typeof res.serverTime === 'number') {
      // 按服务器时间校准手机的钟：请求来回的中点对应服务器给的时间
      const offset = Math.round(res.serverTime - (t0 + Date.now()) / 2)
      setClockOffset(offset)
      setSetting(db, 'clockOffset', String(offset))
    }
    const r = applyResponse(db, res, sent)
    elderOn ||= r.elderOn
    removed.push(...r.removed)
    if (!res.hasMore && sent.length < MAX_PUSH) break
  }
  return { elderOn, removed }
}

// ───────── 登录、退出时的本地处理 ─────────

/** 本机这个账本里有没有用户自己记的东西（只有默认数据的新装 App 返回 false） */
export function hasUserData(db: DB, ledgerId: string) {
  const n = (e: Entity, extra?: SQL) =>
    db
      .select({ n: count() })
      .from(table(e))
      .where(and(eq(table(e).ledgerId, ledgerId), isNull(table(e).deletedAt), extra))
      .get()?.n ?? 0
  const { wallets: W, categories: C } = SYNC_TABLES
  return (
    n('transactions') +
      n('assets') +
      n('budgets') +
      n('dayMarks') +
      n('templates') +
      n('goals') +
      n('recurrings') +
      n('wallets', or(isNull(W.key), ne(W.initialCents, 0))) + // 自建的钱袋，或填过余额
      n('categories', isNull(C.key)) > // 自建的分类
    0
  )
}

/** 把本账本的全部记录标记为待上传（第一次绑定到账号时） */
export function markAllDirty(db: DB, ledgerId: string) {
  for (const e of ENTITIES) db.update(table(e)).set({ dirty: true }).where(eq(table(e).ledgerId, ledgerId)).run()
}

export function setRemote(db: DB, ledgerId: string, remote: boolean) {
  db.update(ledgers).set({ remote, ...(remote ? {} : { cursor: 0, myRole: null }) }).where(eq(ledgers.id, ledgerId)).run()
}

/**
 * 合并：把本机账本 fromId 的记录搬到 toId（云端已有的个人账本）。
 * 复用导入逻辑：默认分类、钱袋、预算、“今天没花钱”按新账本 id 重算，其余记录换新 id，引用一并替换；全部标记待上传。
 */
export function rehomeLedger(db: DB, fromId: string, toId: string) {
  const from = getLedger(db, fromId)
  if (!from) return
  db.insert(ledgers)
    .values({ id: toId, name: from.name, type: from.type, createdAt: now(), updatedAt: now() })
    .onConflictDoNothing()
    .run()
  importLedger(db, toId, exportLedger(db, fromId, { keepLocalPhotos: true }), { keepLocalPhotos: true })
  purgeLedger(db, fromId)
  // 并进云端已有的账本时，默认的钱袋（没填过余额的）、默认分类、预算、“今天没花钱”让云端的赢：时间放到最早，同步时服务器版本覆盖本机。
  // 以前这些行刚导入、时间是现在，一定赢，新手机上没动过的默认值把云端设好的余额、改过的分类、预算改了回去
  db.update(wallets).set({ updatedAt: 1 }).where(and(eq(wallets.ledgerId, toId), isNotNull(wallets.key), eq(wallets.initialCents, 0))).run()
  db.update(categories).set({ updatedAt: 1 }).where(and(eq(categories.ledgerId, toId), isNotNull(categories.key))).run()
  db.update(budgets).set({ updatedAt: 1 }).where(eq(budgets.ledgerId, toId)).run()
  db.update(dayMarks).set({ updatedAt: 1 }).where(eq(dayMarks.ledgerId, toId)).run()
}

// ───────── 换账号：本机的账不混进别人的账号 ─────────

const readStash = (db: DB): Record<string, string> => {
  try {
    return JSON.parse(getSetting(db, 'stashedLedgers') || '{}') as Record<string, string>
  } catch {
    return {}
  }
}
const writeStash = (db: DB, m: Record<string, string>) => setSetting(db, 'stashedLedgers', JSON.stringify(m))

/** 本机“我的账本”属于哪个账号；没绑定过返回 ''（登录前记的账） */
export const personalOwner = (db: DB) => getSetting(db, 'personalOwner') ?? ''
export const setPersonalOwner = (db: DB, userId: string) => setSetting(db, 'personalOwner', userId)

/**
 * 换账号登录时把本机的“我的账本”收起来：不显示、不同步、不删，记在 owner（账号 id，登录前记的用 'anon'）名下；
 * 那个账号以后在这台手机上再登录时放回来（unstashPersonal）。没记过账的空账本直接删，不收。
 * 之后建一个新的空“我的账本”给新账号用。返回新的个人账本 id
 */
export function stashPersonal(db: DB, owner: string): string {
  const p = personalLedger(db)
  if (p) {
    if (hasUserData(db, p.id)) {
      const m = readStash(db)
      if (m[owner] && m[owner] !== p.id) purgeLedger(db, m[owner]) // 同一个名下只留一份
      db.update(ledgers).set({ type: 'stash', remote: false, cursor: 0, myRole: null }).where(eq(ledgers.id, p.id)).run()
      writeStash(db, { ...m, [owner]: p.id })
    } else {
      purgeLedger(db, p.id)
    }
  }
  setSetting(db, 'personalOwner', '')
  return createLedger(db, { name: '我的账本', type: 'personal' })
}

/**
 * 这个账号以前在这台手机上收起来的账本放回来，当“我的账本”。这时的“我的账本”是刚建的空账本（有账就不动，返回 undefined）。
 * 没有收起来的返回 undefined
 */
export function unstashPersonal(db: DB, owner: string): string | undefined {
  const m = readStash(db)
  const id = m[owner]
  if (!id || !getLedger(db, id)) return undefined
  const cur = personalLedger(db)
  if (cur && cur.id !== id) {
    if (hasUserData(db, cur.id)) return undefined
    purgeLedger(db, cur.id)
  }
  db.update(ledgers).set({ type: 'personal' }).where(eq(ledgers.id, id)).run()
  delete m[owner]
  writeStash(db, m)
  setSetting(db, 'personalOwner', owner === 'anon' ? '' : owner)
  return id
}

/** 收起来的账本里有几笔账（账号页“登录前记的 N 笔”） */
export function stashedCount(db: DB, owner: string) {
  const id = readStash(db)[owner]
  if (!id) return 0
  const t = table('transactions')
  return db.select({ n: count() }).from(t).where(and(eq(t.ledgerId, id), isNull(t.deletedAt))).get()?.n ?? 0
}

/** 收起来的账并进当前“我的账本”（之后随同步传到这个账号） */
export function mergeStash(db: DB, owner: string, intoId: string) {
  const m = readStash(db)
  const id = m[owner]
  if (!id) return
  rehomeLedger(db, id, intoId)
  delete m[owner]
  writeStash(db, m)
}

/** 删掉收起来的账 */
export function dropStash(db: DB, owner: string) {
  const m = readStash(db)
  if (m[owner]) purgeLedger(db, m[owner])
  delete m[owner]
  writeStash(db, m)
}

export interface BindDeps {
  listRemote: () => Promise<RemoteLedger[]>
  createRemote: (v: { id: string; name: string; type: 'personal' }) => Promise<RemoteLedger>
  /** 本机有登录前记的账（n 笔）时问一次：放进这个账号（merge），还是不放、先收起来（keep） */
  choose: (n: number) => Promise<'merge' | 'keep'>
  /** 创建账本时 id 已被别的账号占用（这台手机以前登过别的账号） */
  isIdTaken: (e: unknown) => boolean
}

/**
 * 登录后把本机个人账本和账号的个人账本对上，返回之后的个人账本 id：
 * - 本机有登录前记的账（不是这个账号的账本）：先问放不放进这个账号；不放就收起来（stashPersonal 'anon'），换一个空账本；
 * - 云端没有：用本机账本的 id 在云端创建，全部记录待上传（id 被占用时先换个新 id）；
 * - 云端有、id 相同：直接同步；
 * - 云端有、id 不同：本机有账就并进云端的账本（默认值以云端为准，见 rehomeLedger），没账直接用云端的。
 * 不再有“用云端的覆盖本机”：不放的账收起来，不删。
 * （本机账本是另一个账号的，在这之前已经由登录流程收起来了，见 hooks/account 的 afterLogin）
 */
export async function bindPersonalLedger(db: DB, localId: string, deps: BindDeps): Promise<string> {
  const remote = (await deps.listRemote()).find((l) => l.type === 'personal')
  if (remote?.id !== localId && hasUserData(db, localId)) {
    const t = table('transactions')
    const n = db.select({ n: count() }).from(t).where(and(eq(t.ledgerId, localId), isNull(t.deletedAt))).get()?.n ?? 0
    if ((await deps.choose(n)) === 'keep') localId = stashPersonal(db, 'anon')
  }
  if (!remote) {
    const name = getLedger(db, localId)?.name ?? '我的账本'
    let id = localId
    let created: RemoteLedger
    try {
      created = await deps.createRemote({ id, name, type: 'personal' })
    } catch (e) {
      if (!deps.isIdTaken(e)) throw e
      id = newId()
      rehomeLedger(db, localId, id)
      created = await deps.createRemote({ id, name, type: 'personal' })
    }
    markAllDirty(db, id)
    upsertRemoteLedger(db, created)
    return id
  }
  if (remote.id === localId) {
    upsertRemoteLedger(db, remote)
    return localId
  }
  if (hasUserData(db, localId)) rehomeLedger(db, localId, remote.id) // 放进去：并进云端的账本（rehomeLedger 会删掉本机原账本）
  upsertRemoteLedger(db, remote) // 先建好云端账本（数据随后同步下来），再删本机的空账本
  if (getLedger(db, localId)) purgeLedger(db, localId)
  return remote.id
}

/** 退出登录：删掉本机的家庭账本（和旧版的多账本，数据在服务器上）；我的账本保留，但不再和这个账号同步 */
export function resetForLogout(db: DB) {
  db.transaction((tx) => {
    for (const l of listLedgers(tx)) {
      if (l.type !== 'personal') purgeLedger(tx, l.id)
      else setRemote(tx, l.id, false)
    }
    tx.delete(members).run()
  })
}

export type { SyncRecord }
