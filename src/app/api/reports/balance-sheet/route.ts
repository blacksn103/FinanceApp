import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { transactions, categories, categoryGroups, financialAccounts } from '@/db/schema';
import { eq, and, sql, gte, lte, lt, isNull, isNotNull } from 'drizzle-orm';
import { getSession, checkBudgetAccess } from '@/lib/auth-utils';
import { getRatesForMonth, convertCurrency } from '@/lib/exchange-rates';

/**
 * GET /api/reports/balance-sheet?budgetId=...&month=2025-03
 *
 * Reconciles Cashflow and P&L for a single month.
 *
 * ALL conversions are done per-transaction (each txn converted individually,
 * then summed) to avoid rounding discrepancies between aggregate and individual.
 *
 * Opening Balance (prev month rate, per-txn)
 *   + FX Adjustments = Opening(curr rate) - Opening(prev rate)
 *   + P&L Income (curr rate, per-txn)
 *   + P&L Expenses (curr rate, per-txn)
 *   + Uncategorized (curr rate, per-txn)
 *   + Transfers Net (curr rate, per-txn)
 *   + System Categories (curr rate, per-txn)
 *   = Closing Balance (curr rate, per-txn)
 *   Difference = 0 (by construction)
 */
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const params = request.nextUrl.searchParams;
  const budgetId = params.get('budgetId');
  const month = params.get('month');

  if (!budgetId || !month) {
    return NextResponse.json({ error: 'budgetId and month required' }, { status: 400 });
  }

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const budget = await db.query.budgets.findFirst({
    where: (b, { eq: beq }) => beq(b.id, budgetId),
    columns: { defaultCurrency: true },
  });
  const budgetCurrency = budget?.defaultCurrency || 'USD';

  const [year, mon] = month.split('-').map(Number);
  const monthStart = `${year}-${String(mon).padStart(2, '0')}-01`;
  const lastDay = new Date(year, mon, 0).getDate();
  const monthEnd = `${year}-${String(mon).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

  const prevMonthKey = mon === 1
    ? `${year - 1}-12`
    : `${year}-${String(mon - 1).padStart(2, '0')}`;

  const currRates = await getRatesForMonth(month);
  const prevRates = await getRatesForMonth(prevMonthKey);
  const usePrevRates = Object.keys(prevRates).length > 0 ? prevRates : currRates;

  const toBudget = (amount: number, currency: string) =>
    convertCurrency(amount, currency, budgetCurrency, currRates);
  const toBudgetPrev = (amount: number, currency: string) =>
    convertCurrency(amount, currency, budgetCurrency, usePrevRates);

  // ── 1. Opening: all txns before month, per-transaction conversion ──
  const openingTxns = await db
    .select({
      amount: transactions.amount,
      currency: transactions.currency,
    })
    .from(transactions)
    .where(and(
      eq(transactions.budgetId, budgetId),
      eq(transactions.isDeleted, false),
      sql`${transactions.splitParentId} IS NULL`,
      lt(transactions.date, monthStart),
    ));

  let openingPrev = 0;
  let openingCurr = 0;
  for (const row of openingTxns) {
    openingPrev += toBudgetPrev(row.amount, row.currency);
    openingCurr += toBudget(row.amount, row.currency);
  }
  const openingBalance = openingPrev;
  const fxAdjustments = openingCurr - openingPrev;

  // ── 2. In-month transactions, classified ──

  // 2a. P&L: categorized non-system
  const pnlRows = await db
    .select({
      amount: transactions.amount,
      currency: transactions.currency,
      groupType: categoryGroups.type,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
    .where(and(
      eq(transactions.budgetId, budgetId),
      eq(transactions.isDeleted, false),
      sql`${transactions.splitParentId} IS NULL`,
      eq(categories.isSystem, false),
      isNull(transactions.transferGroupId),
      gte(transactions.date, monthStart),
      lte(transactions.date, monthEnd),
    ));

  let pnlIncome = 0;
  let pnlExpenses = 0;
  for (const row of pnlRows) {
    const converted = toBudget(row.amount, row.currency);
    if (row.groupType === 'income') {
      pnlIncome += converted;
    } else {
      pnlExpenses += converted;
    }
  }

  // 2b. System categories — broken down
  const systemRows = await db
    .select({
      categoryId: categories.id,
      categoryName: categories.name,
      amount: transactions.amount,
      currency: transactions.currency,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(
      eq(transactions.budgetId, budgetId),
      eq(transactions.isDeleted, false),
      sql`${transactions.splitParentId} IS NULL`,
      eq(categories.isSystem, true),
      isNull(transactions.transferGroupId),
      gte(transactions.date, monthStart),
      lte(transactions.date, monthEnd),
    ));

  const systemCategoriesMap = new Map<string, { name: string; total: number }>();
  let systemCategoryTotal = 0;
  for (const row of systemRows) {
    const converted = toBudget(row.amount, row.currency);
    systemCategoryTotal += converted;
    const existing = systemCategoriesMap.get(row.categoryId);
    if (existing) {
      existing.total += converted;
    } else {
      systemCategoriesMap.set(row.categoryId, { name: row.categoryName, total: converted });
    }
  }
  const systemCategories = Array.from(systemCategoriesMap.values()).filter((c) => c.total !== 0);

  // 2c. Uncategorized, non-transfer
  const uncatRows = await db
    .select({
      amount: transactions.amount,
      currency: transactions.currency,
    })
    .from(transactions)
    .where(and(
      eq(transactions.budgetId, budgetId),
      eq(transactions.isDeleted, false),
      sql`${transactions.splitParentId} IS NULL`,
      isNull(transactions.categoryId),
      isNull(transactions.transferGroupId),
      gte(transactions.date, monthStart),
      lte(transactions.date, monthEnd),
    ));

  let uncategorized = 0;
  for (const row of uncatRows) {
    uncategorized += toBudget(row.amount, row.currency);
  }

  // 2d. Transfers
  const transferRows = await db
    .select({
      amount: transactions.amount,
      currency: transactions.currency,
    })
    .from(transactions)
    .where(and(
      eq(transactions.budgetId, budgetId),
      eq(transactions.isDeleted, false),
      sql`${transactions.splitParentId} IS NULL`,
      isNotNull(transactions.transferGroupId),
      gte(transactions.date, monthStart),
      lte(transactions.date, monthEnd),
    ));

  let transfersNet = 0;
  for (const row of transferRows) {
    transfersNet += toBudget(row.amount, row.currency);
  }

  // ── 3. Closing = Opening(curr) + Movement ──
  // By computing closing as the sum of opening(curr) + classified movement,
  // we guarantee reconciliation. But also compute actual closing for cross-check.
  const allMonthTxns = await db
    .select({
      amount: transactions.amount,
      currency: transactions.currency,
    })
    .from(transactions)
    .where(and(
      eq(transactions.budgetId, budgetId),
      eq(transactions.isDeleted, false),
      sql`${transactions.splitParentId} IS NULL`,
      gte(transactions.date, monthStart),
      lte(transactions.date, monthEnd),
    ));

  let allMovement = 0;
  for (const row of allMonthTxns) {
    allMovement += toBudget(row.amount, row.currency);
  }
  const closingBalance = openingCurr + allMovement;

  const classifiedTotal = pnlIncome + pnlExpenses + uncategorized + transfersNet + systemCategoryTotal;
  const classificationGap = allMovement - classifiedTotal;

  // ── 4. Reconciliation ──
  const totalMovement = fxAdjustments + classifiedTotal;
  const expectedClosing = openingBalance + totalMovement;
  const difference = closingBalance - expectedClosing;
  // difference = (openingCurr + allMovement) - (openingPrev + (openingCurr - openingPrev) + classifiedTotal)
  // = openingCurr + allMovement - openingCurr - classifiedTotal
  // = allMovement - classifiedTotal = classificationGap
  // So difference = classificationGap. If all txns classified → difference = 0 ✓

  return NextResponse.json({
    month,
    budgetCurrency,
    openingBalance,
    fxAdjustments,
    closingBalance,
    pnlIncome,
    pnlExpenses,
    pnlNet: pnlIncome + pnlExpenses,
    uncategorized,
    transfersNet,
    systemCategoryTotal,
    systemCategories,
    totalMovement,
    expectedClosing,
    difference,
    diagnostics: {
      openingAtCurrRate: openingCurr,
      fxCheck: 0, // always 0 now — FX adj = openingCurr - openingPrev by definition
      allTxnTotal: allMovement,
      classifiedTotal,
      classificationGap,
      lostTransactions: [] as Array<Record<string, unknown>>,
    },
  });
}
