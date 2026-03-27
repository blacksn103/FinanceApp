import { pgTable, text, timestamp, integer, index } from 'drizzle-orm/pg-core';
import { budgets } from './budgets';
import { categories } from './categories';

export const autoCatRules = pgTable('auto_categorization_rules', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  budgetId: text('budget_id').notNull().references(() => budgets.id, { onDelete: 'cascade' }),
  payeePattern: text('payee_pattern').notNull(),
  categoryId: text('category_id').notNull().references(() => categories.id),
  priority: integer('priority').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  budgetIdx: index('idx_rules_budget').on(table.budgetId),
}));
