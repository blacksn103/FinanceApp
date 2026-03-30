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
 * Uses optimistic locking: advances nextDate FIRST, then creates the transaction.
 * This prevents duplicates from concurrent calls (race condition).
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
    // Optimistic lock: atomically advance nextDate (or deactivate) only if it still matches.
    // If another request already advanced it, this UPDATE affects 0 rows and we skip.
    let claimed: { id: string }[];

    if (template.frequency === 'monthly') {
      const nextDateStr = addOneMonth(template.nextDate);
      claimed = await db
        .update(scheduledTransactions)
        .set({ nextDate: nextDateStr, updatedAt: new Date() })
        .where(
          and(
            eq(scheduledTransactions.id, template.id),
            eq(scheduledTransactions.nextDate, template.nextDate),
            eq(scheduledTransactions.isActive, true),
          ),
        )
        .returning({ id: scheduledTransactions.id });
    } else {
      claimed = await db
        .update(scheduledTransactions)
        .set({ isActive: false, updatedAt: new Date() })
        .where(
          and(
            eq(scheduledTransactions.id, template.id),
            eq(scheduledTransactions.nextDate, template.nextDate),
            eq(scheduledTransactions.isActive, true),
          ),
        )
        .returning({ id: scheduledTransactions.id });
    }

    // If no rows were updated, another request already materialized this one — skip
    if (claimed.length === 0) continue;

    // Now safe to create the transaction — we own this materialization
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
  }

  return created;
}
