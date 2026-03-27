CREATE TABLE IF NOT EXISTS "account_mirror_links" (
	"id" text PRIMARY KEY NOT NULL,
	"budget_a_id" text NOT NULL,
	"account_a_id" text NOT NULL,
	"budget_b_id" text NOT NULL,
	"account_b_id" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "account_mirror_links" ADD CONSTRAINT "account_mirror_links_budget_a_id_budgets_id_fk" FOREIGN KEY ("budget_a_id") REFERENCES "public"."budgets"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "account_mirror_links" ADD CONSTRAINT "account_mirror_links_account_a_id_financial_accounts_id_fk" FOREIGN KEY ("account_a_id") REFERENCES "public"."financial_accounts"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "account_mirror_links" ADD CONSTRAINT "account_mirror_links_budget_b_id_budgets_id_fk" FOREIGN KEY ("budget_b_id") REFERENCES "public"."budgets"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "account_mirror_links" ADD CONSTRAINT "account_mirror_links_account_b_id_financial_accounts_id_fk" FOREIGN KEY ("account_b_id") REFERENCES "public"."financial_accounts"("id") ON DELETE no action ON UPDATE no action;

CREATE INDEX IF NOT EXISTS "idx_mirror_links_account_a" ON "account_mirror_links" USING btree ("account_a_id");
CREATE INDEX IF NOT EXISTS "idx_mirror_links_account_b" ON "account_mirror_links" USING btree ("account_b_id");
CREATE UNIQUE INDEX IF NOT EXISTS "idx_mirror_links_unique" ON "account_mirror_links" USING btree ("account_a_id","account_b_id");

ALTER TABLE "transactions" ADD COLUMN "mirror_transaction_id" text;
CREATE INDEX IF NOT EXISTS "idx_txn_mirror" ON "transactions" USING btree ("mirror_transaction_id");
