import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { transactions, financialAccounts, accountGroups } from '@/db/schema';
import { eq, and, sql, lt, lte, gte } from 'drizzle-orm';
import { getSession, checkBudgetAccess } from '@/lib/auth-utils';
import { getRatesForMonth, convertCurrency } from '@/lib/exchange-rates';

/**
 * GET /api/reports/cashflow?budgetId=...&month=2025-12
 *
 * Returns per-account cashflow data for the given month:
 *   - openingBalance: sum of all txns before the month
 *   - inflow: sum of positive amounts in the month
 *   - outflow: sum of negative amounts in the month
 *   - net: inflow + outflow
 *   - closingBalance: openingBalance + net
 *
 * All values in native currency cents. If `convertToBudget=true`,
 * also returns values converted to budget currency.
 */
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const params = request.nextUrl.searchParams;
  const budgetId = params.get('budgetId');
  const month = params.get('month'); // e.g. "2025-12"

  if (!budgetId || !month) {
    return NextResponse.json({ error: 'budgetId and month required' }, { status: 400 });
  }

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Parse month boundaries
  const [year, mon] = month.split('-').map(Number);
  const monthStart = `${year}-${String(mon).padStart(2, '0')}-01`;
  // Last day of month
  const lastDay = new Date(year, mon, 0).getDate();
  const monthEnd = `${year}-${String(mon).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

  // Get all active accounts for this budget (with group info)
  const accounts = await db
    .select({
      id: financialAccounts.id,
      name: financialAccounts.name,
      currency: financialAccounts.currency,
      groupId: financialAccounts.groupId,
      groupName: accountGroups.name,
      isArchived: financialAccounts.isArchived,
    })
    .from(financialAccounts)
    .innerJoin(accountGroups, eq(financialAccounts.groupId, accountGroups.id))
    .where(eq(financialAccounts.budgetId, budgetId));

  const accountIds = accounts.map((a) => a.id);
  if (accountIds.length === 0) {
    return NextResponse.json({ accounts: [], month, budgetCurrency: 'USD' });
  }

  // 1. Opening balances: sum of all non-deleted txns before monthStart
  const openingRows = await db
    .select({
      accountId: transactions.accountId,
      total: sql<number>`COALESCE(SUM(${transactions.amount}), 0)`,
    })
    .from(transactions)
    .where(and(
      eq(transactions.budgetId, budgetId),
      eq(transactions.isDeleted, false),
      sql`${transactions.splitParentId} IS NULL`,
      lt(transactions.date, monthStart),
    ))
    .groupBy(transactions.accountId);

  const openingMap = new Map(openingRows.map((r) => [r.accountId, Number(r.total)]));

  // 2. Inflow/outflow during the month
  const flowRows = await db
    .select({
      accountId: transactions.accountId,
      inflow: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.amount} > 0 THEN ${transactions.amount} ELSE 0 END), 0)`,
      outflow: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.amount} < 0 THEN ${transactions.amount} ELSE 0 END), 0)`,
    })
    .from(transactions)
    .where(and(
      eq(transactions.budgetId, budgetId),
      eq(transactions.isDeleted, false),
      sql`${transactions.splitParentId} IS NULL`,
      gte(transactions.date, monthStart),
      lte(transactions.date, monthEnd),
    ))
    .groupBy(transactions.accountId);

  const flowMap = new Map(flowRows.map((r) => [r.accountId, {
    inflow: Number(r.inflow),
    outflow: Number(r.outflow),
  }]));

  // Get budget currency
  const budget = await db.query.budgets.findFirst({
    where: (b, { eq: beq }) => beq(b.id, budgetId),
    columns: { defaultCurrency: true },
  });
  const budgetCurrency = budget?.defaultCurrency || 'USD';

  // Get exchange rates for this month
  const rates = await getRatesForMonth(month);

  // Build result
  const result = accounts.map((acc) => {
    const opening = openingMap.get(acc.id) || 0;
    const flow = flowMap.get(acc.id) || { inflow: 0, outflow: 0 };
    const net = flow.inflow + flow.outflow;
    const closing = opening + net;

    // Convert to budget currency
    const openingBudget = convertCurrency(opening, acc.currency, budgetCurrency, rates);
    const inflowBudget = convertCurrency(flow.inflow, acc.currency, budgetCurrency, rates);
    const outflowBudget = convertCurrency(flow.outflow, acc.currency, budgetCurrency, rates);
    const netBudget = inflowBudget + outflowBudget;
    const closingBudget = openingBudget + netBudget;

    return {
      accountId: acc.id,
      accountName: acc.name,
      currency: acc.currency,
      groupId: acc.groupId,
      groupName: acc.groupName,
      isArchived: acc.isArchived,
      opening,
      inflow: flow.inflow,
      outflow: flow.outflow,
      net,
      closing,
      // Budget currency equivalents
      openingBudget,
      inflowBudget,
      outflowBudget,
      netBudget,
      closingBudget,
    };
  });

  return NextResponse.json({
    accounts: result,
    month,
    budgetCurrency,
  });
}
