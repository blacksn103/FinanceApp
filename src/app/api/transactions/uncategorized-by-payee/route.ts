import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { transactions } from '@/db/schema';
import { eq, and, sql, isNull } from 'drizzle-orm';
import { getSession, checkBudgetAccess } from '@/lib/auth-utils';

// GET /api/transactions/uncategorized-by-payee?budgetId=X&payee=Y&excludeId=Z
// Returns count + ids of uncategorized, non-transfer, non-deleted transactions with the given payee
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const params = request.nextUrl.searchParams;
  const budgetId = params.get('budgetId');
  const payee = params.get('payee');
  const excludeId = params.get('excludeId');

  if (!budgetId || !payee) {
    return NextResponse.json({ error: 'budgetId and payee required' }, { status: 400 });
  }

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const conditions = [
    eq(transactions.budgetId, budgetId),
    eq(transactions.isDeleted, false),
    eq(transactions.payee, payee),
    isNull(transactions.categoryId),
    isNull(transactions.transferGroupId),
  ];

  if (excludeId) {
    conditions.push(sql`${transactions.id} != ${excludeId}`);
  }

  const results = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(...conditions));

  return NextResponse.json({
    count: results.length,
    ids: results.map((r) => r.id),
  });
}
