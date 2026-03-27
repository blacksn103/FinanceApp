import { pgTable, text, timestamp, boolean, pgEnum, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from './users';

export const budgetRoleEnum = pgEnum('budget_role', ['owner', 'editor', 'viewer']);

export const budgets = pgTable('budgets', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text('name').notNull(),
  defaultCurrency: text('default_currency').notNull(),
  description: text('description'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const budgetUsers = pgTable('budget_users', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  budgetId: text('budget_id').notNull().references(() => budgets.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: budgetRoleEnum('role').notNull().default('editor'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  budgetUserUnique: uniqueIndex('idx_budget_users_unique').on(table.budgetId, table.userId),
}));
