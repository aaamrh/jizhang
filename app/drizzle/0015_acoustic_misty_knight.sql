ALTER TABLE `transactions` ADD `person` text;--> statement-breakpoint
ALTER TABLE `transactions` ADD `due_on` text;--> statement-breakpoint
ALTER TABLE `transactions` ADD `back_cents` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `transactions` ADD `back_state` text;--> statement-breakpoint
ALTER TABLE `transactions` ADD `back_on` text;--> statement-breakpoint
ALTER TABLE `transactions` ADD `links` text;