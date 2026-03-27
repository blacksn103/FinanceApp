ALTER TYPE "public"."sync_provider" ADD VALUE 'ynab';--> statement-breakpoint
ALTER TYPE "public"."sync_provider" ADD VALUE 'zenmoney';--> statement-breakpoint
ALTER TYPE "public"."sync_provider" ADD VALUE 'airwallex';--> statement-breakpoint
ALTER TYPE "public"."sync_provider" ADD VALUE 'zerion';--> statement-breakpoint
ALTER TYPE "public"."sync_provider" ADD VALUE 'tron';--> statement-breakpoint
ALTER TYPE "public"."sync_provider" ADD VALUE 'aspire';--> statement-breakpoint
CREATE TABLE "account_mirror_links" (
	"id" text PRIMARY KEY NOT NULL,
	"budget_a_id" text NOT NULL,
	"account_a_id" text NOT NULL,
	"budget_b_id" text NOT NULL,
	"account_b_id" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "merged_into_id" text;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "mirror_transaction_id" text;--> statement-breakpoint
ALTER TABLE "transfer_groups" ADD COLUMN "primary_leg_id" text;--> statement-breakpoint
ALTER TABLE "account_mirror_links" ADD CONSTRAINT "account_mirror_links_budget_a_id_budgets_id_fk" FOREIGN KEY ("budget_a_id") REFERENCES "public"."budgets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_mirror_links" ADD CONSTRAINT "account_mirror_links_account_a_id_financial_accounts_id_fk" FOREIGN KEY ("account_a_id") REFERENCES "public"."financial_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_mirror_links" ADD CONSTRAINT "account_mirror_links_budget_b_id_budgets_id_fk" FOREIGN KEY ("budget_b_id") REFERENCES "public"."budgets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_mirror_links" ADD CONSTRAINT "account_mirror_links_account_b_id_financial_accounts_id_fk" FOREIGN KEY ("account_b_id") REFERENCES "public"."financial_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_mirror_links_account_a" ON "account_mirror_links" USING btree ("account_a_id");--> statement-breakpoint
CREATE INDEX "idx_mirror_links_account_b" ON "account_mirror_links" USING btree ("account_b_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_mirror_links_unique" ON "account_mirror_links" USING btree ("account_a_id","account_b_id");--> statement-breakpoint
CREATE INDEX "idx_txn_merged_into" ON "transactions" USING btree ("merged_into_id");--> statement-breakpoint
CREATE INDEX "idx_txn_mirror" ON "transactions" USING btree ("mirror_transaction_id");