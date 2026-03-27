import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { financialAccounts, transactions, categories } from '@/db/schema';
import { eq, and, sql } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';
import { getOrCreateSystemCategory } from '@/lib/system-categories';

/**
 * POST /api/accounts/backfill-starting-balance
 * Adds a "Starting Balance" transaction (amount=0) to every account
 * that doesn't already have one. Run once to backfill existing accounts.
 */
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Get all non-archived accounts
  const accounts = await db
    .select({ id: financialAccounts.id, budgetId: financialAccounts.budgetId, currency: financialAccounts.currency })
    .from(financialAccounts)
    .where(eq(financialAccounts.isArchived, false));

  // Find accounts that already have a Starting Balance transaction
  const existingStartingBalances = await db
    .select({ accountId: transactions.accountId })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(
      eq(categories.name, 'Starting Balance'),
      eq(categories.isSystem, true),
      eq(transactions.isDeleted, false),
    ));

  const hasStartingBalance = new Set(existingStartingBalances.map((r) => r.accountId));

  let created = 0;
  // Group accounts by budgetId to reuse category lookup
  const byBudget = new Map<string, typeof accounts>();
  for (const acc of accounts) {
    if (hasStartingBalance.has(acc.id)) continue;
    const list = byBudget.get(acc.budgetId) || [];
    list.push(acc);
    byBudget.set(acc.budgetId, list);
  }

  for (const [budgetId, accs] of Array.from(byBudget.entries())) {
    const sbCategoryId = await getOrCreateSystemCategory(budgetId, 'Starting Balance', 'income');
    for (const acc of accs) {
      await db.insert(transactions).values({
        budgetId,
        accountId: acc.id,
        date: new Date().toISOString().split('T')[0],
        payee: 'Starting Balance',
        amount: 0,
        currency: acc.currency,
        categoryId: sbCategoryId,
        status: 'cleared',
        origin: 'manual',
        createdBy: session.user.id,
      });
      created++;
    }
  }

  return NextResponse.json({ success: true, created });
}
