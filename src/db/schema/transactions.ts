import { pgTable, text, timestamp, integer, boolean, date, pgEnum, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { financialAccounts } from './accounts';
import { categories } from './categories';
import { budgets } from './budgets';

export const txStatusEnum = pgEnum('tx_status', ['pending', 'cleared', 'reconciled']);
export const txOriginEnum = pgEnum('tx_origin', ['synced', 'transfer', 'mirror', 'manual']);

export const transactions = pgTable('transactions', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  budgetId: text('budget_id').notNull().references(() => budgets.id),
  accountId: text('account_id').notNull().references(() => financialAccounts.id),

  date: date('date').notNull(),
  payee: text('payee'),
  memo: text('memo'),

  // Amount in cents. Positive = inflow, negative = outflow
  amount: integer('amount').notNull(),
  currency: text('currency').notNull(),

  // Converted to budget default currency (null if same currency)
  amountInBudgetCurrency: integer('amount_in_budget_currency'),
  exchangeRateUsed: text('exchange_rate_used'),

  categoryId: text('category_id').references(() => categories.id),
  status: txStatusEnum('status').notNull().default('pending'),

  // Split transactions
  isSplitParent: boolean('is_split_parent').notNull().default(false),
  splitParentId: text('split_parent_id'),

  // Transfer linking
  transferGroupId: text('transfer_group_id'),

  // Import deduplication (e.g. "GP:md5hash" for Gnosis Pay)
  externalId: text('external_id'),

  // Optional tags
  project: text('project'),
  client: text('client'),

  // Merge: points to the transaction this was merged into (secondary → primary)
  mergedIntoId: text('merged_into_id'),

  // Cross-budget mirroring: points to the mirrored transaction in the other budget
  mirrorTransactionId: text('mirror_transaction_id'),

  // Scheduled transaction that generated this transaction (null for ad-hoc manual transactions)
  scheduledTransactionId: text('scheduled_transaction_id'),

  // Origin: how this transaction was created
  // synced = from bank sync, transfer = secondary leg of transfer, mirror = mirrored from other budget, manual = manually created
  origin: txOriginEnum('origin'),

  // Soft delete
  isDeleted: boolean('is_deleted').notNull().default(false),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),

  // Audit
  createdBy: text('created_by'),
  updatedBy: text('updated_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  accountIdx: index('idx_txn_account').on(table.accountId),
  budgetIdx: index('idx_txn_budget').on(table.budgetId),
  dateIdx: index('idx_txn_date').on(table.date),
  categoryIdx: index('idx_txn_category').on(table.categoryId),
  transferGroupIdx: index('idx_txn_transfer_group').on(table.transferGroupId),
  splitParentIdx: index('idx_txn_split_parent').on(table.splitParentId),
  payeeIdx: index('idx_txn_payee').on(table.payee),
  externalIdIdx: uniqueIndex('idx_txn_external_id').on(table.accountId, table.externalId),
  mergedIntoIdx: index('idx_txn_merged_into').on(table.mergedIntoId),
  mirrorTxnIdx: index('idx_txn_mirror').on(table.mirrorTransactionId),
}));
