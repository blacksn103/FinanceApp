import { db } from '@/db';
import {
  budgetUsers,
  budgets,
  financialAccounts,
  accountGroups,
  categories,
  categoryGroups,
  transactions,
  transferGroups,
} from '@/db/schema';
import {
  eq,
  and,
  or,
  gte,
  lte,
  inArray,
  isNull,
  isNotNull,
  ilike,
  desc,
  sql,
} from 'drizzle-orm';
import type { ApiUser } from '@/lib/api-keys';
import {
  assertBudgetAccess,
  assertAccountAccess,
  assertTransactionAccess,
  McpError,
} from './scope';
import { updateMirrorTransaction, deleteMirrorTransaction } from '@/lib/mirror-transactions';
import { buildPayeeCategoryMap } from '@/lib/auto-categorize';

type AnyArgs = Record<string, unknown>;

function str(args: AnyArgs, key: string): string {
  const v = args[key];
  if (typeof v !== 'string' || !v) throw new McpError(`Missing required string field: ${key}`);
  return v;
}
function optStr(args: AnyArgs, key: string): string | undefined {
  const v = args[key];
  return typeof v === 'string' ? v : undefined;
}
function optNum(args: AnyArgs, key: string): number | undefined {
  const v = args[key];
  return typeof v === 'number' ? v : undefined;
}
function num(args: AnyArgs, key: string): number {
  const v = args[key];
  if (typeof v !== 'number') throw new McpError(`Missing required numeric field: ${key}`);
  return v;
}
function optBool(args: AnyArgs, key: string): boolean | undefined {
  const v = args[key];
  return typeof v === 'boolean' ? v : undefined;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function assertDate(d: string, field = 'date') {
  if (!DATE_RE.test(d)) throw new McpError(`Invalid ${field}: expected YYYY-MM-DD`);
}

export async function handleTool(
  apiUser: ApiUser,
  name: string,
  args: AnyArgs,
): Promise<unknown> {
  switch (name) {
    // ============ READ: catalogs ============
    case 'list_budgets': {
      const rows = await db
        .select({
          id: budgets.id,
          name: budgets.name,
          default_currency: budgets.defaultCurrency,
          description: budgets.description,
          role: budgetUsers.role,
        })
        .from(budgetUsers)
        .innerJoin(budgets, eq(budgetUsers.budgetId, budgets.id))
        .where(and(eq(budgetUsers.userId, apiUser.id), eq(budgets.isActive, true)));
      return { budgets: rows };
    }

    case 'list_accounts': {
      const budgetId = str(args, 'budget_id');
      await assertBudgetAccess(apiUser, budgetId);
      const includeArchived = optBool(args, 'include_archived') ?? false;
      const conds = [eq(financialAccounts.budgetId, budgetId)];
      if (!includeArchived) conds.push(eq(financialAccounts.isArchived, false));
      const rows = await db
        .select({
          id: financialAccounts.id,
          name: financialAccounts.name,
          currency: financialAccounts.currency,
          group_id: financialAccounts.groupId,
          group_name: accountGroups.name,
          group_type: accountGroups.type,
          is_archived: financialAccounts.isArchived,
          note: financialAccounts.note,
        })
        .from(financialAccounts)
        .leftJoin(accountGroups, eq(financialAccounts.groupId, accountGroups.id))
        .where(and(...conds))
        .orderBy(financialAccounts.sortOrder, financialAccounts.name);
      return { accounts: rows };
    }

    case 'list_categories': {
      const budgetId = str(args, 'budget_id');
      await assertBudgetAccess(apiUser, budgetId);
      const rows = await db
        .select({
          id: categories.id,
          name: categories.name,
          type: categories.type,
          group_id: categories.groupId,
          group_name: categoryGroups.name,
          is_system: categories.isSystem,
        })
        .from(categories)
        .leftJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
        .where(eq(categories.budgetId, budgetId))
        .orderBy(categoryGroups.sortOrder, categories.sortOrder, categories.name);
      return { categories: rows };
    }

    case 'search_payees': {
      const budgetId = str(args, 'budget_id');
      const query = str(args, 'query');
      await assertBudgetAccess(apiUser, budgetId);
      const rows = await db
        .select({
          payee: transactions.payee,
          count: sql<number>`count(*)::int`,
        })
        .from(transactions)
        .where(and(
          eq(transactions.budgetId, budgetId),
          eq(transactions.isDeleted, false),
          isNotNull(transactions.payee),
          ilike(transactions.payee, `%${query}%`),
        ))
        .groupBy(transactions.payee)
        .orderBy(desc(sql`count(*)`))
        .limit(20);
      return { payees: rows };
    }

    case 'suggest_category': {
      const budgetId = str(args, 'budget_id');
      const payee = str(args, 'payee');
      await assertBudgetAccess(apiUser, budgetId);
      const map = await buildPayeeCategoryMap(budgetId);
      const direct = map.get(payee.toLowerCase());
      const rows = await db
        .select({
          category_id: transactions.categoryId,
          category_name: categories.name,
          count: sql<number>`count(*)::int`,
        })
        .from(transactions)
        .leftJoin(categories, eq(transactions.categoryId, categories.id))
        .where(and(
          eq(transactions.budgetId, budgetId),
          eq(transactions.isDeleted, false),
          isNotNull(transactions.categoryId),
          ilike(transactions.payee, payee),
        ))
        .groupBy(transactions.categoryId, categories.name)
        .orderBy(desc(sql`count(*)`))
        .limit(5);
      return { best_match: direct || null, history: rows };
    }

    // ============ READ: transactions ============
    case 'list_transactions': {
      const budgetId = str(args, 'budget_id');
      await assertBudgetAccess(apiUser, budgetId);
      const limit = Math.min(optNum(args, 'limit') ?? 50, 500);
      const offset = optNum(args, 'offset') ?? 0;
      const conds = [
        eq(transactions.budgetId, budgetId),
        eq(transactions.isDeleted, false),
        isNull(transactions.splitParentId),
      ];
      const accountId = optStr(args, 'account_id');
      if (accountId) conds.push(eq(transactions.accountId, accountId));
      const from = optStr(args, 'from');
      if (from) { assertDate(from, 'from'); conds.push(gte(transactions.date, from)); }
      const to = optStr(args, 'to');
      if (to) { assertDate(to, 'to'); conds.push(lte(transactions.date, to)); }
      const status = optStr(args, 'status');
      if (status) conds.push(eq(transactions.status, status as 'pending' | 'cleared' | 'reconciled'));
      const categoryId = optStr(args, 'category_id');
      if (categoryId) conds.push(eq(transactions.categoryId, categoryId));
      if (optBool(args, 'uncategorized')) {
        conds.push(isNull(transactions.categoryId));
        conds.push(isNull(transactions.transferGroupId));
      }
      const search = optStr(args, 'search');
      if (search) {
        const p = `%${search}%`;
        conds.push(or(
          ilike(transactions.payee, p),
          ilike(transactions.memo, p),
          ilike(transactions.project, p),
          ilike(categories.name, p),
        )!);
      }
      const rows = await db
        .select({
          id: transactions.id,
          budget_id: transactions.budgetId,
          account_id: transactions.accountId,
          account_name: financialAccounts.name,
          date: transactions.date,
          payee: transactions.payee,
          memo: transactions.memo,
          amount: transactions.amount,
          currency: transactions.currency,
          category_id: transactions.categoryId,
          category_name: categories.name,
          status: transactions.status,
          transfer_group_id: transactions.transferGroupId,
          external_id: transactions.externalId,
          origin: transactions.origin,
          project: transactions.project,
          client: transactions.client,
        })
        .from(transactions)
        .leftJoin(categories, eq(transactions.categoryId, categories.id))
        .leftJoin(financialAccounts, eq(transactions.accountId, financialAccounts.id))
        .where(and(...conds))
        .orderBy(desc(transactions.date), desc(transactions.createdAt))
        .limit(limit)
        .offset(offset);
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(transactions)
        .leftJoin(categories, eq(transactions.categoryId, categories.id))
        .where(and(...conds));
      return { transactions: rows, total: Number(count), limit, offset };
    }

    case 'get_transaction': {
      const id = str(args, 'transaction_id');
      const txn = await assertTransactionAccess(apiUser, id);
      return { transaction: txn };
    }

    case 'get_uncategorized': {
      const budgetId = str(args, 'budget_id');
      await assertBudgetAccess(apiUser, budgetId);
      const limit = Math.min(optNum(args, 'limit') ?? 50, 500);
      const rows = await db
        .select({
          id: transactions.id,
          account_id: transactions.accountId,
          account_name: financialAccounts.name,
          date: transactions.date,
          payee: transactions.payee,
          memo: transactions.memo,
          amount: transactions.amount,
          currency: transactions.currency,
          status: transactions.status,
          origin: transactions.origin,
        })
        .from(transactions)
        .leftJoin(financialAccounts, eq(transactions.accountId, financialAccounts.id))
        .where(and(
          eq(transactions.budgetId, budgetId),
          eq(transactions.isDeleted, false),
          isNull(transactions.categoryId),
          isNull(transactions.transferGroupId),
          isNull(transactions.splitParentId),
        ))
        .orderBy(desc(transactions.date))
        .limit(limit);
      return { transactions: rows };
    }

    case 'get_account_balance': {
      const accountId = str(args, 'account_id');
      const acc = await assertAccountAccess(apiUser, accountId);
      const asOf = optStr(args, 'as_of');
      if (asOf) assertDate(asOf, 'as_of');
      const conds = [eq(transactions.accountId, accountId), eq(transactions.isDeleted, false)];
      if (asOf) conds.push(lte(transactions.date, asOf));
      const [row] = await db
        .select({ balance: sql<number>`COALESCE(SUM(${transactions.amount}), 0)::int` })
        .from(transactions)
        .where(and(...conds));
      return {
        account_id: accountId,
        account_name: acc.name,
        currency: acc.currency,
        balance_cents: Number(row?.balance ?? 0),
        as_of: asOf || new Date().toISOString().split('T')[0],
      };
    }

    // ============ WRITE: single ============
    case 'create_transaction': {
      const budgetId = str(args, 'budget_id');
      await assertBudgetAccess(apiUser, budgetId, 'write');
      const accountId = str(args, 'account_id');
      const acc = await assertAccountAccess(apiUser, accountId, 'write');
      if (acc.budgetId !== budgetId) {
        throw new McpError('account_id does not belong to budget_id');
      }
      const date = str(args, 'date'); assertDate(date);
      const amount = num(args, 'amount');
      const currency = str(args, 'currency');
      const status = (optStr(args, 'status') as 'pending' | 'cleared') || 'pending';
      const [created] = await db
        .insert(transactions)
        .values({
          budgetId,
          accountId,
          date,
          payee: optStr(args, 'payee'),
          memo: optStr(args, 'memo'),
          amount,
          currency,
          categoryId: optStr(args, 'category_id') || null,
          status,
          project: optStr(args, 'project') || null,
          client: optStr(args, 'client') || null,
          origin: 'manual',
          createdBy: apiUser.id,
        })
        .returning();
      return { transaction: created };
    }

    case 'update_transaction': {
      const id = str(args, 'transaction_id');
      const existing = await assertTransactionAccess(apiUser, id, 'write');
      const updates: Record<string, unknown> = { updatedBy: apiUser.id };
      if (args.date !== undefined) { assertDate(args.date as string); updates.date = args.date; }
      if (args.payee !== undefined) updates.payee = args.payee;
      if (args.memo !== undefined) updates.memo = args.memo;
      if (args.amount !== undefined) updates.amount = args.amount;
      if (args.currency !== undefined) updates.currency = args.currency;
      if (args.category_id !== undefined) updates.categoryId = args.category_id;
      if (args.status !== undefined) updates.status = args.status;
      if (args.project !== undefined) updates.project = args.project;
      if (args.client !== undefined) updates.client = args.client;
      // Auto-approve: setting category on a pending txn → cleared (mirrors UI behavior)
      if (args.category_id && args.status === undefined && existing.status === 'pending') {
        updates.status = 'cleared';
      }
      const [updated] = await db
        .update(transactions)
        .set(updates)
        .where(eq(transactions.id, id))
        .returning();
      await updateMirrorTransaction(id, updates);
      return { transaction: updated };
    }

    case 'delete_transaction': {
      const id = str(args, 'transaction_id');
      await assertTransactionAccess(apiUser, id, 'write');
      const [deleted] = await db
        .update(transactions)
        .set({ isDeleted: true, deletedAt: new Date(), updatedBy: apiUser.id })
        .where(eq(transactions.id, id))
        .returning();
      await deleteMirrorTransaction(id, apiUser.id);
      return { ok: true, transaction: deleted };
    }

    case 'link_transfer': {
      const fromId = str(args, 'from_transaction_id');
      const toId = str(args, 'to_transaction_id');
      const from = await assertTransactionAccess(apiUser, fromId, 'write');
      const to = await assertTransactionAccess(apiUser, toId, 'write');
      if (from.budgetId !== to.budgetId) throw new McpError('Transactions are in different budgets');
      if (from.accountId === to.accountId) throw new McpError('Both transactions are on the same account');
      if (from.transferGroupId || to.transferGroupId) {
        throw new McpError('One or both transactions already belong to a transfer group');
      }
      if (Math.sign(from.amount) === Math.sign(to.amount)) {
        throw new McpError('Transfer legs must have opposite-sign amounts');
      }
      const [tg] = await db
        .insert(transferGroups)
        .values({ type: 'within_budget', primaryLegId: fromId })
        .returning();
      await db
        .update(transactions)
        .set({ transferGroupId: tg.id, status: 'cleared', updatedBy: apiUser.id })
        .where(inArray(transactions.id, [fromId, toId]));
      return { ok: true, transfer_group_id: tg.id };
    }

    // ============ WRITE: bulk ============
    case 'bulk_create_transactions': {
      const budgetId = str(args, 'budget_id');
      await assertBudgetAccess(apiUser, budgetId, 'write');
      const items = args.items;
      if (!Array.isArray(items) || items.length === 0) throw new McpError('items must be a non-empty array');
      if (items.length > 200) throw new McpError('Max 200 items per bulk_create call');
      const created: unknown[] = [];
      const errors: { index: number; error: string }[] = [];
      // Pre-resolve accounts for budget-membership check
      const accIds = Array.from(new Set(items.map((i) => (i as AnyArgs).account_id).filter(Boolean) as string[]));
      const accs = accIds.length
        ? await db.select({ id: financialAccounts.id, budgetId: financialAccounts.budgetId })
            .from(financialAccounts).where(inArray(financialAccounts.id, accIds))
        : [];
      const accBudget = new Map(accs.map((a) => [a.id, a.budgetId]));
      for (let i = 0; i < items.length; i++) {
        const item = items[i] as AnyArgs;
        try {
          const accountId = str(item, 'account_id');
          if (accBudget.get(accountId) !== budgetId) {
            throw new McpError(`account_id ${accountId} does not belong to budget`);
          }
          const date = str(item, 'date'); assertDate(date);
          const amount = num(item, 'amount');
          const currency = str(item, 'currency');
          const status = (optStr(item, 'status') as 'pending' | 'cleared') || 'pending';
          const [row] = await db.insert(transactions).values({
            budgetId,
            accountId,
            date,
            payee: optStr(item, 'payee'),
            memo: optStr(item, 'memo'),
            amount,
            currency,
            categoryId: optStr(item, 'category_id') || null,
            status,
            project: optStr(item, 'project') || null,
            client: optStr(item, 'client') || null,
            origin: 'manual',
            createdBy: apiUser.id,
          }).returning();
          created.push(row);
        } catch (e) {
          errors.push({ index: i, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return { created_count: created.length, transactions: created, errors };
    }

    case 'bulk_update_transactions': {
      const updatesArg = args.updates;
      if (!Array.isArray(updatesArg) || updatesArg.length === 0) throw new McpError('updates must be a non-empty array');
      if (updatesArg.length > 200) throw new McpError('Max 200 updates per bulk_update call');
      // Pre-fetch all txns in one query for budget-access check
      const ids = updatesArg.map((u) => (u as AnyArgs).transaction_id).filter((x): x is string => typeof x === 'string');
      const existing = await db.select().from(transactions).where(inArray(transactions.id, ids));
      const byId = new Map(existing.map((t) => [t.id, t]));
      const allowedBudgets = new Set(
        (await db.select({ id: budgetUsers.budgetId, role: budgetUsers.role })
          .from(budgetUsers).where(eq(budgetUsers.userId, apiUser.id)))
          .filter((r) => r.role !== 'viewer').map((r) => r.id),
      );
      const updated: unknown[] = [];
      const errors: { index: number; error: string }[] = [];
      for (let i = 0; i < updatesArg.length; i++) {
        const u = updatesArg[i] as AnyArgs;
        try {
          const id = str(u, 'transaction_id');
          const txn = byId.get(id);
          if (!txn) throw new McpError(`Transaction ${id} not found`);
          if (!allowedBudgets.has(txn.budgetId)) throw new McpError('No write access to this transaction');
          const fields: Record<string, unknown> = { updatedBy: apiUser.id };
          if (u.date !== undefined) { assertDate(u.date as string); fields.date = u.date; }
          if (u.payee !== undefined) fields.payee = u.payee;
          if (u.memo !== undefined) fields.memo = u.memo;
          if (u.amount !== undefined) fields.amount = u.amount;
          if (u.currency !== undefined) fields.currency = u.currency;
          if (u.category_id !== undefined) fields.categoryId = u.category_id;
          if (u.status !== undefined) fields.status = u.status;
          if (u.project !== undefined) fields.project = u.project;
          if (u.client !== undefined) fields.client = u.client;
          if (u.category_id && u.status === undefined && txn.status === 'pending') {
            fields.status = 'cleared';
          }
          const [row] = await db.update(transactions).set(fields).where(eq(transactions.id, id)).returning();
          await updateMirrorTransaction(id, fields);
          updated.push(row);
        } catch (e) {
          errors.push({ index: i, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return { updated_count: updated.length, transactions: updated, errors };
    }

    case 'bulk_delete_transactions': {
      const ids = args.transaction_ids;
      if (!Array.isArray(ids) || ids.length === 0) throw new McpError('transaction_ids must be a non-empty array');
      if (ids.length > 500) throw new McpError('Max 500 IDs per bulk_delete call');
      const existing = await db.select({ id: transactions.id, budgetId: transactions.budgetId })
        .from(transactions).where(inArray(transactions.id, ids as string[]));
      const allowedBudgets = new Set(
        (await db.select({ id: budgetUsers.budgetId, role: budgetUsers.role })
          .from(budgetUsers).where(eq(budgetUsers.userId, apiUser.id)))
          .filter((r) => r.role !== 'viewer').map((r) => r.id),
      );
      const deletable = existing.filter((t) => allowedBudgets.has(t.budgetId)).map((t) => t.id);
      if (deletable.length === 0) return { deleted_count: 0 };
      await db.update(transactions)
        .set({ isDeleted: true, deletedAt: new Date(), updatedBy: apiUser.id })
        .where(inArray(transactions.id, deletable));
      for (const id of deletable) {
        await deleteMirrorTransaction(id, apiUser.id);
      }
      return {
        deleted_count: deletable.length,
        skipped: (ids as string[]).filter((id) => !deletable.includes(id)),
      };
    }

    default:
      throw new McpError(`Unknown tool: ${name}`, 404);
  }
}
