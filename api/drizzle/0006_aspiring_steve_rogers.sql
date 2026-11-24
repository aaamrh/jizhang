ALTER TABLE "products" ADD COLUMN "tier" text DEFAULT 'vip' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "no_ads_until" timestamp with time zone;