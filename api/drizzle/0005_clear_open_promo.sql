-- 早期默认方案带着没有结束时间的活动价（年卡 ¥38“限时”、3 年卡 ¥99），等于一直打折、原价是虚构的。
-- 去掉没有结束时间的活动价；以后活动价在后台设，必须带结束时间（vip.biz adminUpdateProduct 校验）
UPDATE "products" SET "promo_price_cents" = NULL, "promo_start" = NULL, "badge" = NULL WHERE "promo_price_cents" IS NOT NULL AND "promo_end" IS NULL;
