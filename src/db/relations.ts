import { relations } from 'drizzle-orm';
import { users } from './schema/users';
import { budgets, budgetUsers } from './schema/budgets';
import { accountGroups, financialAccounts } from './schema/accounts';
import { categoryGroups, categories } from './schema/categories';
import { transactions } from './schema/transactions';

export const usersRelations = relations(users, ({ many }) => ({
  budgetUsers: many(budgetUsers),
}));

export const budgetsRelations = relations(budgets, ({ many }) => ({
  budgetUsers: many(budgetUsers),
  accountGroups: many(accountGroups),
  accounts: many(financialAccounts),
  categoryGroups: many(categoryGroups),
  categories: many(categories),
  transactions: many(transactions),
}));

export const budgetUsersRelations = relations(budgetUsers, ({ one }) => ({
  budget: one(budgets, { fields: [budgetUsers.budgetId], references: [budgets.id] }),
  user: one(users, { fields: [budgetUsers.userId], references: [users.id] }),
}));

export const accountGroupsRelations = relations(accountGroups, ({ one, many }) => ({
  budget: one(budgets, { fields: [accountGroups.budgetId], references: [budgets.id] }),
  accounts: many(financialAccounts),
}));

export const financialAccountsRelations = relations(financialAccounts, ({ one, many }) => ({
  budget: one(budgets, { fields: [financialAccounts.budgetId], references: [budgets.id] }),
  group: one(accountGroups, { fields: [financialAccounts.groupId], references: [accountGroups.id] }),
  transactions: many(transactions),
}));

export const categoryGroupsRelations = relations(categoryGroups, ({ one, many }) => ({
  budget: one(budgets, { fields: [categoryGroups.budgetId], references: [budgets.id] }),
  categories: many(categories),
}));

export const categoriesRelations = relations(categories, ({ one }) => ({
  group: one(categoryGroups, { fields: [categories.groupId], references: [categoryGroups.id] }),
  budget: one(budgets, { fields: [categories.budgetId], references: [budgets.id] }),
}));

export const transactionsRelations = relations(transactions, ({ one, many }) => ({
  budget: one(budgets, { fields: [transactions.budgetId], references: [budgets.id] }),
  account: one(financialAccounts, { fields: [transactions.accountId], references: [financialAccounts.id] }),
  category: one(categories, { fields: [transactions.categoryId], references: [categories.id] }),
  splitChildren: many(transactions),
}));
