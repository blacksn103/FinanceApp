import { pgTable, text, timestamp, boolean, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { financialAccounts } from './accounts';
import { budgets } from './budgets';

export const accountMirrorLinks = pgTable('account_mirror_links', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  budgetAId: text('budget_a_id').notNull().references(() => budgets.id),
  accountAId: text('account_a_id').notNull().references(() => financialAccounts.id),
  budgetBId: text('budget_b_id').notNull().references(() => budgets.id),
  accountBId: text('account_b_id').notNull().references(() => financialAccounts.id),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  accountAIdx: index('idx_mirror_links_account_a').on(table.accountAId),
  accountBIdx: index('idx_mirror_links_account_b').on(table.accountBId),
  uniqueLink: uniqueIndex('idx_mirror_links_unique').on(table.accountAId, table.accountBId),
}));
