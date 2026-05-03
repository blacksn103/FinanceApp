import { db } from '@/db';
import {
  budgetUsers,
  financialAccounts,
  transactions,
} from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import type { ApiUser } from '@/lib/api-keys';

export class McpError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export async function assertBudgetAccess(
  apiUser: ApiUser,
  budgetId: string,
  required: 'read' | 'write' = 'read',
): Promise<{ role: 'owner' | 'editor' | 'viewer' }> {
  const [row] = await db
    .select({ role: budgetUsers.role })
    .from(budgetUsers)
    .where(and(eq(budgetUsers.userId, apiUser.id), eq(budgetUsers.budgetId, budgetId)))
    .limit(1);
  if (!row) throw new McpError('No access to this budget', 403);
  if (required === 'write' && row.role === 'viewer') {
    throw new McpError('Read-only access; write not permitted', 403);
  }
  return { role: row.role as 'owner' | 'editor' | 'viewer' };
}

export async function assertAccountAccess(
  apiUser: ApiUser,
  accountId: string,
  required: 'read' | 'write' = 'read',
): Promise<{ budgetId: string; currency: string; name: string }> {
  const [acc] = await db
    .select({
      budgetId: financialAccounts.budgetId,
      currency: financialAccounts.currency,
      name: financialAccounts.name,
    })
    .from(financialAccounts)
    .where(eq(financialAccounts.id, accountId))
    .limit(1);
  if (!acc) throw new McpError('Account not found', 404);
  await assertBudgetAccess(apiUser, acc.budgetId, required);
  return acc;
}

export async function assertTransactionAccess(
  apiUser: ApiUser,
  transactionId: string,
  required: 'read' | 'write' = 'read',
) {
  const [txn] = await db
    .select()
    .from(transactions)
    .where(eq(transactions.id, transactionId))
    .limit(1);
  if (!txn) throw new McpError('Transaction not found', 404);
  await assertBudgetAccess(apiUser, txn.budgetId, required);
  return txn;
}
