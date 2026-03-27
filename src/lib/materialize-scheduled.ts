import { db } from '@/db';
import { scheduledTransactions, transactions } from '@/db/schema';
import { eq, and, lte } from 'drizzle-orm';

/** Advance a date by 1 month, clamping to last day of target month.
 *  e.g. Jan 31 → Feb 28, Mar 31 → Apr 30 */
export function addOneMonth(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  let newYear = y;
  let newMonth = m + 1;
  if (newMonth > 12) { newMonth = 1; newYear++; }
  // Last day of target month (day 0 of next month = last day of target month)
  const lastDay = new Date(newYear, newMonth, 0).getDate();
  const clampedDay = Math.min(d, lastDay);
  return `${newYear}-${String(newMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

/**
 * Materialize any scheduled transactions that are due (nextDate <= today).
 * Creates a pending transaction for each due scheduled entry, then advances or deactivates the template.
 * Returns the number of transactions created.
 */
export async function materializeScheduled(
  accountId: string,
  budgetId: string,
  userId: string,
): Promise<number> {
  const today = new Date().toISOString().split('T')[0];

  const due = await db
    .select()
    .from(scheduledTransactions)
    .where(
      and(
        eq(scheduledTransactions.accountId, accountId),
        eq(scheduledTransactions.budgetId, budgetId),
        eq(scheduledTransactions.isActive, true),
        lte(scheduledTransactions.nextDate, today),
      ),
    );

  if (due.length === 0) return 0;

  let created = 0;

  for (const template of due) {
    // Create the real transaction as pending (needs user approval)
    await db.insert(transactions).values({
      budgetId: template.budgetId,
      accountId: template.accountId,
      date: template.nextDate,
      payee: template.payee,
      memo: template.memo,
      amount: template.amount,
      currency: template.currency,
      categoryId: template.categoryId,
      project: template.project,
      client: template.client,
      status: 'pending',
      origin: 'manual',
      scheduledTransactionId: template.id,
      createdBy: userId,
    });
    created++;

    if (template.frequency === 'monthly') {
      // Advance nextDate by 1 month (clamped to last day of target month)
      const nextDateStr = addOneMonth(template.nextDate);
      await db
        .update(scheduledTransactions)
        .set({ nextDate: nextDateStr, updatedAt: new Date() })
        .where(eq(scheduledTransactions.id, template.id));
    } else {
      // One-time scheduled transaction — deactivate after materializing
      await db
        .update(scheduledTransactions)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(scheduledTransactions.id, template.id));
    }
  }

  return created;
}
