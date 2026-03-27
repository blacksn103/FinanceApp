import { pgTable, text, timestamp, jsonb, pgEnum } from 'drizzle-orm/pg-core';
import { budgets } from './budgets';
import { financialAccounts } from './accounts';

export const syncProviderEnum = pgEnum('sync_provider', ['gnosis_pay', 'ynab', 'zenmoney', 'airwallex', 'zerion', 'tron', 'aspire', 'mercury', 'tbank', 'enablebanking', 'wise']);

export const syncConnections = pgTable('sync_connections', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  budgetId: text('budget_id').notNull().references(() => budgets.id),
  accountId: text('account_id').references(() => financialAccounts.id),
  provider: syncProviderEnum('provider').notNull(),

  // Provider-specific config (private key, start date, etc.)
  config: jsonb('config').notNull().default({}),

  lastSyncAt: timestamp('last_sync_at', { withTimezone: true }),
  lastSyncResult: jsonb('last_sync_result'),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
