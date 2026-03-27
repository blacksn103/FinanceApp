import { db } from '@/db';
import { transactions, syncConnections } from '@/db/schema';
import { eq, and, like } from 'drizzle-orm';
import { TbankClient } from './tbank-client';
import { buildPayeeCategoryMap, lookupCategory } from '@/lib/auto-categorize';
import { findMirrorLink, createMirrorTransaction } from '@/lib/mirror-transactions';

export interface SyncResult {
  created: number;
  skipped: number;
  errors: number;
  processed: number;
}

export async function syncTbank(
  connectionId: string,
  accountId: string,
  budgetId: string,
  tbankAccountNumber: string,
  syncStartDate: string,
  currency: string,
  userId: string,
  apiToken: string,
): Promise<SyncResult> {
  const client = new TbankClient(apiToken);

  // 1. Fetch operations from T-Bank
  // Convert YYYY-MM-DD to ISO 8601 for T-Bank API
  const fromDate = `${syncStartDate}T00:00:00Z`;
  const operations = await client.getAllOperations(tbankAccountNumber, fromDate);

  if (operations.length === 0) {
    const result: SyncResult = { created: 0, skipped: 0, errors: 0, processed: 0 };
    await updateConnectionResult(connectionId, result);
    return result;
  }

  // 2. Get existing external IDs for dedup
  const existing = await db
    .select({ externalId: transactions.externalId })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        eq(transactions.isDeleted, false),
        like(transactions.externalId, 'TBANK:%'),
      ),
    );
  const existingIds = new Set(existing.map((r) => r.externalId).filter(Boolean));

  // Build payee → category map for auto-categorization
  const categoryMap = await buildPayeeCategoryMap(budgetId);
  const mirrorLink = await findMirrorLink(accountId);

  let created = 0;
  let skipped = 0;
  let errors = 0;

  // 3. Process each operation
  for (const op of operations) {
    try {
      // Only sync completed transactions
      if (op.operationStatus !== 'Transaction') {
        skipped++;
        continue;
      }

      const externalId = `TBANK:${op.operationId.substring(0, 80)}`;

      // Dedup check
      if (existingIds.has(externalId)) {
        skipped++;
        continue;
      }

      // Amount: T-Bank uses decimal (e.g. 8990.0 = 8990.00 rubles), we use cents
      // Use accountAmount (in account currency)
      const amountCents = Math.round(op.accountAmount * 100);

      // Apply sign: Debit = negative (spending), Credit = positive (receiving)
      const signedAmount = op.typeOfOperation === 'Debit'
        ? -Math.abs(amountCents)
        : Math.abs(amountCents);

      if (signedAmount === 0) {
        skipped++;
        continue;
      }

      // Date
      const dateStr = TbankClient.normalizeDate(op.operationDate);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        skipped++;
        continue;
      }

      // Payee
      const payee = TbankClient.getPayeeName(op)?.substring(0, 200) || null;

      // Memo
      const memo = TbankClient.formatMemo(op) || null;

      // Auto-categorize
      const categoryId = lookupCategory(payee, categoryMap);

      // Insert transaction
      const [newTxn] = await db.insert(transactions).values({
        budgetId,
        accountId,
        date: dateStr,
        payee,
        memo,
        amount: signedAmount,
        currency,
        categoryId,
        status: 'pending',
        externalId,
        origin: 'synced',
        createdBy: userId,
      }).returning();

      if (mirrorLink) {
        await createMirrorTransaction(newTxn, mirrorLink);
      }

      existingIds.add(externalId);
      created++;
    } catch (error) {
      console.error('[TbankSync] Error processing operation:', error);
      errors++;
    }
  }

  const result: SyncResult = { created, skipped, errors, processed: operations.length };
  await updateConnectionResult(connectionId, result);
  return result;
}

async function updateConnectionResult(connectionId: string, result: SyncResult) {
  await db
    .update(syncConnections)
    .set({
      lastSyncAt: new Date(),
      lastSyncResult: result,
    })
    .where(eq(syncConnections.id, connectionId));
}
