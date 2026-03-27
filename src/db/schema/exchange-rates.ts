import { pgTable, text, timestamp, real, index } from 'drizzle-orm/pg-core';

export const exchangeRates = pgTable('exchange_rates', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  month: text('month').notNull(),
  baseCurrency: text('base_currency').notNull().default('USD'),
  targetCurrency: text('target_currency').notNull(),
  rate: real('rate').notNull(),
  source: text('source').notNull().default('api'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  monthCurrencyIdx: index('idx_rates_month_currency').on(table.month, table.targetCurrency),
}));
