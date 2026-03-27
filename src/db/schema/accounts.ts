import { pgTable, text, timestamp, boolean, integer, pgEnum, index } from 'drizzle-orm/pg-core';
import { budgets } from './budgets';

export const accountGroupTypeEnum = pgEnum('account_group_type', [
  'cash', 'banks', 'crypto', 'loans', 'other',
]);

export const accountGroups = pgTable('account_groups', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  budgetId: text('budget_id').notNull().references(() => budgets.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  type: accountGroupTypeEnum('type').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const financialAccounts = pgTable('financial_accounts', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  budgetId: text('budget_id').notNull().references(() => budgets.id, { onDelete: 'cascade' }),
  groupId: text('group_id').notNull().references(() => accountGroups.id),
  name: text('name').notNull(),
  currency: text('currency').notNull().default('USD'),
  isLoanAccount: boolean('is_loan_account').notNull().default(false),
  note: text('note'),
  isArchived: boolean('is_archived').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  budgetIdx: index('idx_accounts_budget').on(table.budgetId),
  groupIdx: index('idx_accounts_group').on(table.groupId),
}));
