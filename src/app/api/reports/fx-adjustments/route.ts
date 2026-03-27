import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { transactions, financialAccounts, accountGroups } from '@/db/schema';
import { eq, and, sql, lt } from 'drizzle-orm';
import { getSession, checkBudgetAccess } from '@/lib/auth-utils';
import { getRatesForMonth, convertCurrency } from '@/lib/exchange-rates';

/**
 * GET /api/reports/fx-adjustments?budgetId=...&month=2025-03
 *
 * For each foreign-currency account, computes the FX adjustment
 * at the transition into the selected month:
 *   - Native balance at end of prev month
 *   - Prev month rate & current month rate (account currency vs budget currency)
 *   - Balance in budget currency at prev rate (= end of prev month)
 *   - Balance in budget currency at current rate (= start of current month)
 *   - FX adjustment = difference
 */
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const params = request.nextUrl.searchParams;
  const budgetId = params.get('budgetId');
  const month = params.get('month'); // e.g. "2025-03"

  if (!budgetId || !month) {
    return NextResponse.json({ error: 'budgetId and month required' }, { status: 400 });
  }

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Budget currency
  const budget = await db.query.budgets.findFirst({
    where: (b, { eq: beq }) => beq(b.id, budgetId),
    columns: { defaultCurrency: true },
  });
  const budgetCurrency = budget?.defaultCurrency || 'USD';

  // Compute previous month
  const [cy, cm] = month.split('-').map(Number);
  const prevMonth = cm === 1
    ? `${cy - 1}-12`
    : `${cy}-${String(cm - 1).padStart(2, '0')}`;

  // Get rates for both months
  const prevRates = await getRatesForMonth(prevMonth);
  const currRates = await getRatesForMonth(month);

  // Fallback: if one month has no rates, use the other
  const usePrevRates = Object.keys(prevRates).length > 0 ? prevRates : currRates;
  const useCurrRates = Object.keys(currRates).length > 0 ? currRates : prevRates;

  // Get all foreign-currency accounts
  const allAccounts = await db
    .select({
      id: financialAccounts.id,
      name: financialAccounts.name,
      currency: financialAccounts.currency,
      groupName: accountGroups.name,
    })
    .from(financialAccounts)
    .innerJoin(accountGroups, eq(financialAccounts.groupId, accountGroups.id))
    .where(and(
      eq(financialAccounts.budgetId, budgetId),
      eq(financialAccounts.isArchived, false),
    ));

  const foreignAccounts = allAccounts.filter((a) => a.currency !== budgetCurrency);

  if (foreignAccounts.length === 0) {
    return NextResponse.json({ accounts: [], month, prevMonth, budgetCurrency });
  }

  const accountIds = foreignAccounts.map((a) => a.id);

  // Get native balance at end of prev month (= sum of txns with date < first day of current month)
  const boundary = `${month}-01`;

  const rows = await db
    .select({
      accountId: transactions.accountId,
      total: sql<number>`COALESCE(SUM(${transactions.amount}), 0)`,
    })
    .from(transactions)
    .where(and(
      eq(transactions.budgetId, budgetId),
      eq(transactions.isDeleted, false),
      sql`${transactions.splitParentId} IS NULL`,
      sql`${transactions.accountId} IN (${sql.raw(accountIds.map((id) => `'${id}'`).join(','))})`,
      lt(transactions.date, boundary),
    ))
    .groupBy(transactions.accountId);

  const balanceByAccount = new Map<string, number>();
  for (const row of rows) {
    balanceByAccount.set(row.accountId, Number(row.total));
  }

  // Build result
  const result = foreignAccounts.map((acc) => {
    const nativeBalance = balanceByAccount.get(acc.id) || 0;

    // Get the specific rate for this account's currency
    // Rates are EUR-based: { USD: 1.08, GBP: 0.86 } = 1 EUR = 1.08 USD
    const prevRate = usePrevRates[acc.currency] || null;
    const currRate = useCurrRates[acc.currency] || null;

    const prevBudgetValue = convertCurrency(nativeBalance, acc.currency, budgetCurrency, usePrevRates);
    const currBudgetValue = convertCurrency(nativeBalance, acc.currency, budgetCurrency, useCurrRates);
    const adjustment = currBudgetValue - prevBudgetValue;

    return {
      accountId: acc.id,
      accountName: acc.name,
      currency: acc.currency,
      groupName: acc.groupName,
      nativeBalance,
      prevRate,
      currRate,
      prevBudgetValue,
      currBudgetValue,
      adjustment,
    };
  });

  // Filter out accounts with zero balance AND zero adjustment
  const nonZero = result.filter((r) => r.nativeBalance !== 0 || r.adjustment !== 0);

  return NextResponse.json({
    accounts: nonZero,
    month,
    prevMonth,
    budgetCurrency,
  });
}
