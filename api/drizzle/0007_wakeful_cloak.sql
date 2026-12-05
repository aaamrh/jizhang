ALTER TABLE "products" ADD COLUMN "auto_renew" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- 已有的连续包年：标成自动续费，排到普通方案后面（默认不选它，见 app 的 PlanCards.defaultPlan）
UPDATE "products" SET "auto_renew" = true, "sort" = 4 WHERE "id" = 'year_auto';
