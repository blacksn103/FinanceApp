import { pgTable, text, timestamp, pgEnum, integer } from 'drizzle-orm/pg-core';

export const transferTypeEnum = pgEnum('transfer_type', [
  'within_budget',
  'cross_budget',
]);

export const transferGroups = pgTable('transfer_groups', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  type: transferTypeEnum('type').notNull(),
  loanLinkId: text('loan_link_id'),
  memo: text('memo'),
  primaryLegId: text('primary_leg_id'),
  feeAmount: integer('fee_amount').default(0), // in cents, positive = expense
  feeCurrency: text('fee_currency'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
