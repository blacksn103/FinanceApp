import { db } from '@/db';
import { transactions, financialAccounts } from '@/db/schema';
import { eq, and, sql, lt } from 'drizzle-orm';
import { getRatesForMonth, convertCurrency } from '@/lib/exchange-rates';

/**
 * Compute the total FX adjustment for a single month transition.
 * Returns the sum of adjustments across all foreign-currency accounts.
 *
 * For each foreign-currency account:
 *   adjustment = convertCurrency(balance, currency, budgetCurrency, currRates)
 *              - convertCurrency(balance, currency, budgetCurrency, prevRates)
 *   where balance = native balance at end of previous month
 */
export async function computeFxAdjustmentForMonth(
  budgetId: string,
  month: string,
  budgetCurrency: string,
): Promise<number> {
  const [cy, cm] = month.split('-').map(Number);
  const prevMonth = cm === 1
    ? `${cy - 1}-12`
    : `${cy}-${String(cm - 1).padStart(2, '0')}`;

  const prevRates = await getRatesForMonth(prevMonth);
  const currRates = await getRatesForMonth(month);

  // Fallback: if one month has no rates, use the other
  const usePrevRates = Object.keys(prevRates).length > 0 ? prevRates : currRates;
  const useCurrRates = Object.keys(currRates).length > 0 ? currRates : prevRates;

  // Get all foreign-currency accounts (including archived — they may still have balances)
  const allAccounts = await db
    .select({
      id: financialAccounts.id,
      currency: financialAccounts.currency,
    })
    .from(financialAccounts)
    .where(eq(financialAccounts.budgetId, budgetId));

  const foreignAccounts = allAccounts.filter((a) => a.currency !== budgetCurrency);

  if (foreignAccounts.length === 0) return 0;

  const accountIds = foreignAccounts.map((a) => a.id);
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

  let total = 0;
  for (const acc of foreignAccounts) {
    const nativeBalance = balanceByAccount.get(acc.id) || 0;
    if (nativeBalance === 0) continue;

    const prevVal = convertCurrency(nativeBalance, acc.currency, budgetCurrency, usePrevRates);
    const currVal = convertCurrency(nativeBalance, acc.currency, budgetCurrency, useCurrRates);
    total += currVal - prevVal;
  }

  return total;
}
