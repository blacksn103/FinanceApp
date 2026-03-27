import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { transactions, categories, categoryGroups, transferGroups } from '@/db/schema';
import { eq, and, sql, gte, lte, gt, isNull } from 'drizzle-orm';
import { getSession, checkBudgetAccess } from '@/lib/auth-utils';
import { getRatesForMonth, convertCurrency } from '@/lib/exchange-rates';
import { computeFxAdjustmentForMonth } from '@/lib/fx-adjustments';

/**
 * GET /api/reports/pnl?budgetId=...&fromMonth=2025-01&toMonth=2025-03
 *
 * Returns P&L data per month, grouped by category group → category.
 * Each category has a `byMonth` map: { "2025-01": amount, "2025-02": amount, ... }
 */
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const params = request.nextUrl.searchParams;
  const budgetId = params.get('budgetId');
  const fromMonth = params.get('fromMonth'); // e.g. "2025-01"
  const toMonth = params.get('toMonth');     // e.g. "2025-03"

  if (!budgetId || !fromMonth || !toMonth) {
    return NextResponse.json({ error: 'budgetId, fromMonth, and toMonth required' }, { status: 400 });
  }

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Generate list of months in range
  const months: string[] = [];
  {
    let [y, m] = fromMonth.split('-').map(Number);
    const [ey, em] = toMonth.split('-').map(Number);
    while (y < ey || (y === ey && m <= em)) {
      months.push(`${y}-${String(m).padStart(2, '0')}`);
      m++;
      if (m > 12) { m = 1; y++; }
    }
  }

  if (months.length === 0 || months.length > 24) {
    return NextResponse.json({ error: 'Invalid month range (max 24 months)' }, { status: 400 });
  }

  // Date boundaries for the full range
  const rangeStart = `${months[0]}-01`;
  const lastMonth = months[months.length - 1];
  const [ly, lm] = lastMonth.split('-').map(Number);
  const lastDay = new Date(ly, lm, 0).getDate();
  const rangeEnd = `${lastMonth}-${String(lastDay).padStart(2, '0')}`;

  const budget = await db.query.budgets.findFirst({
    where: (b, { eq: beq }) => beq(b.id, budgetId),
    columns: { defaultCurrency: true },
  });
  const budgetCurrency = budget?.defaultCurrency || 'USD';

  // Fetch exchange rates for all months in range
  const ratesByMonth = new Map<string, Record<string, number>>();
  for (const mo of months) {
    const rates = await getRatesForMonth(mo);
    ratesByMonth.set(mo, rates);
    if (Object.keys(rates).length === 0) {
      console.warn(`[pnl] No exchange rates found for month ${mo}`);
    }
  }

  // Get all categorized transactions in the full range
  const rows = await db
    .select({
      categoryId: transactions.categoryId,
      categoryName: categories.name,
      categoryType: categories.type,
      groupId: categoryGroups.id,
      groupName: categoryGroups.name,
      groupType: categoryGroups.type,
      groupSortOrder: categoryGroups.sortOrder,
      categorySortOrder: categories.sortOrder,
      amount: transactions.amount,
      currency: transactions.currency,
      date: transactions.date,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
    .where(and(
      eq(transactions.budgetId, budgetId),
      eq(transactions.isDeleted, false),
      eq(categories.isSystem, false),
      sql`${transactions.splitParentId} IS NULL`,
      isNull(transactions.transferGroupId),
      gte(transactions.date, rangeStart),
      lte(transactions.date, rangeEnd),
    ));

  // Uncategorized (non-transfer) transactions
  const uncategorizedRows = await db
    .select({
      amount: transactions.amount,
      currency: transactions.currency,
      date: transactions.date,
    })
    .from(transactions)
    .where(and(
      eq(transactions.budgetId, budgetId),
      eq(transactions.isDeleted, false),
      sql`${transactions.splitParentId} IS NULL`,
      isNull(transactions.categoryId),
      isNull(transactions.transferGroupId),
      gte(transactions.date, rangeStart),
      lte(transactions.date, rangeEnd),
    ));

  // Helper: date → month key (handles both string "2025-03-15" and Date objects)
  const dateToMonth = (d: string | Date): string => {
    if (d instanceof Date) {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }
    return String(d).substring(0, 7);
  };

  // Fallback rates: use last month's rates if a specific month has none
  const fallbackRates = ratesByMonth.get(months[months.length - 1]) || {};
  const getRates = (mo: string) => {
    const r = ratesByMonth.get(mo);
    return (r && Object.keys(r).length > 0) ? r : fallbackRates;
  };

  // Aggregate by category + month
  const catMonthTotals = new Map<string, {
    categoryId: string;
    categoryName: string;
    categoryType: string;
    groupId: string;
    groupName: string;
    groupType: string;
    groupSortOrder: number;
    categorySortOrder: number;
    byMonth: Record<string, number>;
  }>();

  for (const row of rows) {
    if (!row.categoryId) continue;
    const mo = dateToMonth(row.date);
    const rates = getRates(mo);
    const converted = convertCurrency(row.amount, row.currency, budgetCurrency, rates);

    const existing = catMonthTotals.get(row.categoryId);
    if (existing) {
      existing.byMonth[mo] = (existing.byMonth[mo] || 0) + converted;
    } else {
      const byMonth: Record<string, number> = {};
      byMonth[mo] = converted;
      catMonthTotals.set(row.categoryId, {
        categoryId: row.categoryId,
        categoryName: row.categoryName,
        categoryType: row.categoryType,
        groupId: row.groupId,
        groupName: row.groupName,
        groupType: row.groupType,
        groupSortOrder: row.groupSortOrder,
        categorySortOrder: row.categorySortOrder,
        byMonth,
      });
    }
  }

  // Build group structure
  const groupMap = new Map<string, {
    groupId: string;
    groupName: string;
    groupType: string;
    sortOrder: number;
    categories: Array<{
      categoryId: string;
      name: string;
      byMonth: Record<string, number>;
      total: number;
    }>;
    byMonth: Record<string, number>;
    total: number;
  }>();

  const catValues = Array.from(catMonthTotals.values());
  for (const cat of catValues) {
    if (!groupMap.has(cat.groupId)) {
      groupMap.set(cat.groupId, {
        groupId: cat.groupId,
        groupName: cat.groupName,
        groupType: cat.groupType,
        sortOrder: cat.groupSortOrder,
        categories: [],
        byMonth: {},
        total: 0,
      });
    }
    const g = groupMap.get(cat.groupId)!;
    const catTotal = Object.values(cat.byMonth).reduce((s, v) => s + v, 0);
    g.categories.push({
      categoryId: cat.categoryId,
      name: cat.categoryName,
      byMonth: cat.byMonth,
      total: catTotal,
    });
    g.total += catTotal;
    for (const mo of months) {
      g.byMonth[mo] = (g.byMonth[mo] || 0) + (cat.byMonth[mo] || 0);
    }
  }

  // Sort categories within groups
  const groupValues = Array.from(groupMap.values());
  for (const g of groupValues) {
    const catOrder = new Map<string, number>();
    for (const c of catValues) {
      if (c.groupId === g.groupId) catOrder.set(c.categoryId, c.categorySortOrder);
    }
    g.categories.sort((a: { categoryId: string }, b: { categoryId: string }) =>
      (catOrder.get(a.categoryId) || 0) - (catOrder.get(b.categoryId) || 0));
  }

  const groups = Array.from(groupMap.values()).sort((a, b) => a.sortOrder - b.sortOrder);
  const incomeGroups = groups.filter((g) => g.groupType === 'income');
  const expenseGroups = groups.filter((g) => g.groupType === 'expense');

  // Uncategorized by month
  const uncategorizedByMonth: Record<string, number> = {};
  for (const r of uncategorizedRows) {
    const mo = dateToMonth(r.date);
    const rates = getRates(mo);
    uncategorizedByMonth[mo] = (uncategorizedByMonth[mo] || 0) + convertCurrency(r.amount, r.currency, budgetCurrency, rates);
  }

  // Compute per-month totals
  const totalIncomeByMonth: Record<string, number> = {};
  const totalExpensesByMonth: Record<string, number> = {};
  for (const mo of months) {
    totalIncomeByMonth[mo] = incomeGroups.reduce((s, g) => s + (g.byMonth[mo] || 0), 0);
    totalExpensesByMonth[mo] = expenseGroups.reduce((s, g) => s + (g.byMonth[mo] || 0), 0);
  }

  const totalIncome = incomeGroups.reduce((s, g) => s + g.total, 0);
  const totalExpenses = expenseGroups.reduce((s, g) => s + g.total, 0);
  const uncategorizedTotal = Object.values(uncategorizedByMonth).reduce((s, v) => s + v, 0);

  // ── System items: Transfer Fees ──
  const transferFeesByMonth: Record<string, number> = {};
  {
    const feeRows = await db
      .select({
        feeAmount: transferGroups.feeAmount,
        feeCurrency: transferGroups.feeCurrency,
        txDate: transactions.date,
        groupId: transferGroups.id,
      })
      .from(transferGroups)
      .innerJoin(transactions, and(
        eq(transactions.transferGroupId, transferGroups.id),
        eq(transactions.budgetId, budgetId),
        eq(transactions.isDeleted, false),
        gte(transactions.date, rangeStart),
        lte(transactions.date, rangeEnd),
      ))
      .where(gt(transferGroups.feeAmount, 0));

    // Deduplicate by groupId+month (a transfer group may have multiple legs in the same budget)
    const seen = new Set<string>();
    for (const row of feeRows) {
      const mo = dateToMonth(row.txDate);
      const key = `${row.groupId}:${mo}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const rates = getRates(mo);
      const converted = convertCurrency(
        -(row.feeAmount || 0), // fees are stored positive, show as negative expense
        row.feeCurrency || budgetCurrency,
        budgetCurrency,
        rates,
      );
      transferFeesByMonth[mo] = (transferFeesByMonth[mo] || 0) + converted;
    }
  }
  const transferFeesTotal = Object.values(transferFeesByMonth).reduce((s, v) => s + v, 0);

  // ── System items: FX Adjustments (uses shared function — same logic as standalone report) ──
  const fxAdjustmentsByMonth: Record<string, number> = {};
  for (const mo of months) {
    fxAdjustmentsByMonth[mo] = await computeFxAdjustmentForMonth(budgetId, mo, budgetCurrency);
  }
  const fxAdjustmentsTotal = Object.values(fxAdjustmentsByMonth).reduce((s, v) => s + v, 0);

  // System totals by month
  const systemByMonth: Record<string, number> = {};
  for (const mo of months) {
    systemByMonth[mo] = (transferFeesByMonth[mo] || 0) + (fxAdjustmentsByMonth[mo] || 0);
  }
  const systemTotal = transferFeesTotal + fxAdjustmentsTotal;

  const netIncome = totalIncome + totalExpenses + uncategorizedTotal + systemTotal;

  return NextResponse.json({
    months,
    incomeGroups,
    expenseGroups,
    totalIncomeByMonth,
    totalExpensesByMonth,
    totalIncome,
    totalExpenses,
    uncategorizedByMonth,
    uncategorizedTotal,
    // System items
    transferFeesByMonth,
    transferFeesTotal,
    fxAdjustmentsByMonth,
    fxAdjustmentsTotal,
    systemByMonth,
    systemTotal,
    netIncome,
    budgetCurrency,
  });
}
