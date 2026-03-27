import { pgTable, text, timestamp, integer, boolean, date, pgEnum } from 'drizzle-orm/pg-core';

export const frequencyEnum = pgEnum('frequency', [
  'once', 'daily', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly',
]);

export const scheduledTransactions = pgTable('scheduled_transactions', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  budgetId: text('budget_id').notNull(),
  accountId: text('account_id').notNull(),
  payee: text('payee'),
  memo: text('memo'),
  amount: integer('amount').notNull(),
  currency: text('currency').notNull(),
  categoryId: text('category_id'),
  project: text('project'),
  client: text('client'),
  frequency: frequencyEnum('frequency').notNull(),
  nextDate: date('next_date').notNull(),
  endDate: date('end_date'),
  isActive: boolean('is_active').notNull().default(true),
  createdBy: text('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
