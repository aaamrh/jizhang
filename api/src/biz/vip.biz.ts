import type { Models } from '../models/index.js'
import type { Order, Product, User } from '../models/schema.js'
import type { ProductPatch } from '../models/vip.model.js'
import type { Tier } from '../models/user.model.js'
import { AppError } from '../utils/errors.js'

const NEW_USER_DAYS = 7
/** 多久之内的未付订单可以接着用（再点一次开通不新建订单） */
const REUSE_PENDING_MS = 2 * 3600_000
/** 分 → 元的显示：4500 → '45'，3850 → '38.5' */
const yuan = (cents: number) => String(cents / 100)
export type Channel = 'wechat' | 'alipay' | 'apple' | 'mock'
export type Platform = 'ios' | 'android'

/** 当前价格：活动价在有效期内取活动价；注册 7 天内且没付过费的新用户，有新人价时取更低者 */
export function priceOf(p: Product, user: User | null, hasPaid: boolean, now = new Date()) {
  let priceCents = p.priceCents
  let badge: string | null = null
  const promoOn =
    p.promoPriceCents != null && (!p.promoStart || p.promoStart <= now) && (!p.promoEnd || p.promoEnd > now)
  if (promoOn) {
    priceCents = p.promoPriceCents!
    badge = p.badge
  }
  const isNewUser = !!user && !hasPaid && now.getTime() - user.createdAt.getTime() < NEW_USER_DAYS * 86_400_000
  if (isNewUser && p.newUserPriceCents != null && p.newUserPriceCents < priceCents) {
    priceCents = p.newUserPriceCents
    badge = '新人价'
  }
  return { priceCents, badge }
}

const orderDto = (o: Order) => ({
  id: o.id,
  productId: o.productId,
  channel: o.channel,
  amountCents: o.amountCents,
  status: o.status,
  paidAt: o.paidAt?.toISOString() ?? null,
})

/** 订单买的是哪一档：按方案的 tier；方案找不到时当大掌柜（老订单都是大掌柜） */
async function tierOf(m: Models, productId: string): Promise<Tier> {
  return (await m.vip.findProduct(productId))?.tier === 'noads' ? 'noads' : 'vip'
}

export function createVipBiz(models: Models, opts: { mockPay: boolean }) {
  /** 订单变成已支付并加会员天数，在一个事务里；重复调用只生效一次 */
  async function fulfil(orderId: string, from: string[], extra: { channelTxnId?: string; note?: string } = {}) {
    return models.transaction(async (m) => {
      const o = await m.vip.markPaid(orderId, from, extra)
      if (o?.userId) await m.users.extendVip(o.userId, o.days, await tierOf(m, o.productId))
      return o
    })
  }

  async function ownOrder(userId: string, id: string) {
    const o = await models.vip.findOrder(id)
    if (!o || o.userId !== userId) throw new AppError(404, 'not_found', '订单不存在')
    return o
  }

  return {
    async products(user: User | null, platform: Platform | undefined) {
      const hasPaid = user ? await models.vip.hasPaid(user.id) : false
      return (await models.vip.products())
        .filter((p) => p.active && (p.platform === 'all' || p.platform === platform))
        .map((p) => {
          const { priceCents, badge } = priceOf(p, user, hasPaid)
          return {
            id: p.id,
            tier: p.tier,
            autoRenew: p.autoRenew,
            name: p.name,
            days: p.days,
            priceCents,
            originalPriceCents: p.priceCents,
            badge,
            appleProductId: p.appleProductId,
          }
        })
    },

    /**
     * 下单。expectedPriceCents 是用户在页面上看到的价格：和现在算出来的不一样（活动、新人价刚好过期）就不下单，让用户重新确认。
     * 同一方案、同一渠道 2 小时内还有没付的单、金额也没变，就接着用那张，不再新建：
     * 付完钱网络断了、用户再点一次，不会变成两张单、付两次钱
     */
    async createOrder(user: User, productId: string, channel: Channel, expectedPriceCents?: number) {
      const p = await models.vip.findProduct(productId)
      if (!p || !p.active) throw new AppError(404, 'not_found', '这个方案已下架')
      if (channel !== 'mock' || !opts.mockPay) {
        // shortcut: 真实支付渠道需要商户号和证书，拿到后在这里接入微信支付/支付宝/苹果内购
        throw new AppError(501, 'not_configured', '支付暂未开通')
      }
      const { priceCents } = priceOf(p, user, await models.vip.hasPaid(user.id))
      if (expectedPriceCents != null && expectedPriceCents !== priceCents) {
        throw new AppError(409, 'price_changed', `价格有变化，现在是 ¥${yuan(priceCents)}，请再确认一次`)
      }
      const pending = await models.vip.findPendingOrder(user.id, productId, channel, new Date(Date.now() - REUSE_PENDING_MS))
      if (pending && pending.amountCents === priceCents) {
        return { orderId: pending.id, amountCents: pending.amountCents, status: pending.status, payParams: null }
      }
      if (pending) await models.vip.closeOrder(pending.id)
      const o = await models.vip.insertOrder({ userId: user.id, productId, channel, amountCents: priceCents, days: p.days })
      return { orderId: o.id, amountCents: o.amountCents, status: o.status, payParams: null }
    },

    async getOrder(userId: string, id: string) {
      return orderDto(await ownOrder(userId, id))
    },

    /** 仅测试环境：模拟支付成功 */
    async mockPay(userId: string, id: string) {
      if (!opts.mockPay) throw new AppError(404, 'not_found', '接口不存在')
      await ownOrder(userId, id)
      await fulfil(id, ['pending'])
      return orderDto((await models.vip.findOrder(id))!)
    },

    // ── 后台 ──

    /** 手动补单：回调丢失时客服确认到账后使用 */
    async adminMarkPaid(id: string, note: string) {
      const o = await fulfil(id, ['pending', 'closed'], { note })
      if (!o) throw new AppError(400, 'invalid_input', '只有待支付或已关闭的订单可以补单')
      return orderDto(o)
    },

    /** 退款：订单标记已退款并扣回天数（最多扣到现在） */
    async adminRefund(id: string, note: string) {
      return models.transaction(async (m) => {
        const o = await m.vip.markRefunded(id, note)
        if (!o) throw new AppError(400, 'invalid_input', '只有已支付的订单可以退款')
        if (o.userId) await m.users.shortenVip(o.userId, o.days, await tierOf(m, o.productId))
        return orderDto(o)
      })
    },

    async adminOrders(q: { status?: string; page: number; pageSize: number }) {
      const { items, total } = await models.vip.listOrders({
        status: q.status,
        limit: q.pageSize,
        offset: (q.page - 1) * q.pageSize,
      })
      return {
        total,
        items: items.map((o) => ({ ...orderDto(o), userId: o.userId, note: o.note, createdAt: o.createdAt.toISOString() })),
      }
    },

    adminProducts: () => models.vip.products(),

    async adminUpdateProduct(id: string, patch: ProductPatch) {
      const cur = await models.vip.findProduct(id)
      if (!cur) throw new AppError(404, 'not_found', '方案不存在')
      const next = { ...cur, ...patch }
      // 活动价必须有结束时间，到期自动恢复原价：没有结束时间就等于一直“打折”，划掉的原价成了虚构的
      if (next.promoPriceCents != null) {
        if (!next.promoEnd) throw new AppError(400, 'invalid_input', '活动价要填结束时间，到期自动恢复原价')
        if (next.promoPriceCents >= next.priceCents) throw new AppError(400, 'invalid_input', '活动价要比原价低')
      }
      const p = await models.vip.updateProduct(id, patch)
      if (!p) throw new AppError(404, 'not_found', '方案不存在')
      return p
    },
  }
}
