import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { transactions, categories, categoryGroups, financialAccounts, budgets } from '@/db/schema';
import { eq, and, gte, lte, sql } from 'drizzle-orm';
import { getRatesForMonth, convertCurrency } from '@/lib/exchange-rates';

/**
 * GET /api/export/transactions
 *
 * Returns transactions for Google Sheets / external integrations.
 * Auth: Bearer {CRON_SECRET} or authenticated session.
 *
 * Query params:
 *   budgetId  (required) - budget UUID
 *   startDate (optional) - YYYY-MM-DD, default: start of current year
 *   endDate   (optional) - YYYY-MM-DD, default: today
 *   year      (optional) - shortcut: returns full year (overrides startDate/endDate)
 */
export async function GET(request: NextRequest) {
  // Auth: Bearer token or session
  const authHeader = request.headers.get('authorization');
  const cronSecret = process.env.CRON_SECRET;

  if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
    // OK — token auth
  } else {
    const { getSession, checkBudgetAccess } = await import('@/lib/auth-utils');
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    // Check budget access below after parsing budgetId
    const budgetId = request.nextUrl.searchParams.get('budgetId');
    if (budgetId) {
      const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
      if (!hasAccess) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
    }
  }

  const { searchParams } = request.nextUrl;
  const budgetId = searchParams.get('budgetId');

  if (!budgetId) {
    return NextResponse.json({ error: 'budgetId is required' }, { status: 400 });
  }

  // Date range
  let startDate: string;
  let endDate: string;
  const year = searchParams.get('year');

  if (year) {
    startDate = `${year}-01-01`;
    endDate = `${year}-12-31`;
  } else {
    const now = new Date();
    startDate = searchParams.get('startDate') || `${now.getFullYear()}-01-01`;
    endDate = searchParams.get('endDate') || now.toISOString().split('T')[0];
  }

  try {
    // Get budget currency
    const budget = await db.query.budgets.findFirst({
      where: (b, { eq: beq }) => beq(b.id, budgetId),
      columns: { defaultCurrency: true },
    });
    const budgetCurrency = budget?.defaultCurrency || 'USD';

    // Query transactions with category name join
    const rows = await db
      .select({
        date: transactions.date,
        payee: transactions.payee,
        amount: transactions.amount,
        currency: transactions.currency,
        memo: transactions.memo,
        project: transactions.project,
        client: transactions.client,
        categoryName: categories.name,
        categoryGroupName: categoryGroups.name,
        categoryType: categories.type,
        accountName: financialAccounts.name,
        status: transactions.status,
      })
      .from(transactions)
      .leftJoin(categories, eq(transactions.categoryId, categories.id))
      .leftJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
      .leftJoin(financialAccounts, eq(transactions.accountId, financialAccounts.id))
      .where(
        and(
          eq(transactions.budgetId, budgetId),
          gte(transactions.date, startDate),
          lte(transactions.date, endDate),
          eq(transactions.isDeleted, false),
          sql`${transactions.isSplitParent} = false`,
          sql`${transactions.mergedIntoId} IS NULL`,
        ),
      )
      .orderBy(transactions.date);

    // Pre-fetch exchange rates for all months in range
    const monthsNeeded = new Set<string>();
    for (const r of rows) {
      const d = typeof r.date === 'string' ? r.date : String(r.date);
      monthsNeeded.add(d.substring(0, 7));
    }
    const ratesByMonth = new Map<string, Record<string, number>>();
    for (const mo of monthsNeeded) {
      ratesByMonth.set(mo, await getRatesForMonth(mo));
    }

    // Format for Google Sheets consumption
    const data = rows.map((r) => {
      const dateStr = typeof r.date === 'string' ? r.date : String(r.date);
      const month = dateStr.substring(0, 7);
      const rates = ratesByMonth.get(month) || {};
      const amountCents = r.amount;
      const convertedCents = convertCurrency(amountCents, r.currency, budgetCurrency, rates);

      return {
        date: r.date,
        payee: r.payee || '',
        category: r.categoryName || '',
        category_group: r.categoryGroupName || '',
        category_type: r.categoryType || '',
        amount: amountCents / 100, // cents → decimal, native currency
        currency: r.currency,
        amount_in_budget_currency: convertedCents / 100, // cents → decimal, budget currency
        budget_currency: budgetCurrency,
        memo: r.memo || '',
        project: r.project || '',
        client: r.client || '',
        account: r.accountName || '',
        status: r.status,
      };
    });

    return NextResponse.json({
      data: {
        transactions: data,
        count: data.length,
        budget_id: budgetId,
        budget_currency: budgetCurrency,
        start_date: startDate,
        end_date: endDate,
      },
    });
  } catch (error) {
    console.error('[ExportAPI] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
