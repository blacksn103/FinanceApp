import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { transferGroups, transactions, financialAccounts } from '@/db/schema';
import { eq, and, gt, gte, lte, desc } from 'drizzle-orm';
import { getSession, checkBudgetAccess } from '@/lib/auth-utils';

/**
 * GET /api/reports/fees?budgetId=...&from=...&to=...
 * Returns all transfer groups with fees > 0 for a given budget.
 */
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const params = request.nextUrl.searchParams;
  const budgetId = params.get('budgetId');
  const from = params.get('from');
  const to = params.get('to');

  if (!budgetId) {
    return NextResponse.json({ error: 'budgetId required' }, { status: 400 });
  }

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Find transfer groups with fees that have legs in this budget
  // Join through transactions to find groups relevant to this budget
  const conditions = [
    eq(transactions.budgetId, budgetId),
    eq(transactions.isDeleted, false),
  ];
  if (from) conditions.push(gte(transactions.date, from));
  if (to) conditions.push(lte(transactions.date, to));

  const rows = await db
    .select({
      groupId: transferGroups.id,
      feeAmount: transferGroups.feeAmount,
      feeCurrency: transferGroups.feeCurrency,
      groupCreatedAt: transferGroups.createdAt,
      txDate: transactions.date,
      txPayee: transactions.payee,
      txAccountId: transactions.accountId,
      txAmount: transactions.amount,
      accountName: financialAccounts.name,
    })
    .from(transferGroups)
    .innerJoin(transactions, and(
      eq(transactions.transferGroupId, transferGroups.id),
      ...conditions,
    ))
    .innerJoin(financialAccounts, eq(financialAccounts.id, transactions.accountId))
    .where(gt(transferGroups.feeAmount, 0))
    .orderBy(desc(transactions.date));

  // Group by transfer group and collect leg info
  const grouped = new Map<string, {
    groupId: string;
    date: string;
    feeAmount: number;
    feeCurrency: string;
    legs: Array<{ accountName: string; amount: number }>;
  }>();

  for (const row of rows) {
    if (!grouped.has(row.groupId)) {
      grouped.set(row.groupId, {
        groupId: row.groupId,
        date: row.txDate,
        feeAmount: row.feeAmount || 0,
        feeCurrency: row.feeCurrency || 'USD',
        legs: [],
      });
    }
    const g = grouped.get(row.groupId)!;
    // Avoid duplicate legs
    if (!g.legs.find((l) => l.accountName === row.accountName && l.amount === row.txAmount)) {
      g.legs.push({ accountName: row.accountName, amount: row.txAmount });
    }
  }

  const result = Array.from(grouped.values());
  const totalFees = result.reduce((sum, r) => sum + r.feeAmount, 0);

  return NextResponse.json({
    fees: result,
    totalFees,
    count: result.length,
  });
}
