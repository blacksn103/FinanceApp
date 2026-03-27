import { db } from '@/db';
import { transactions, syncConnections } from '@/db/schema';
import { eq, and, like } from 'drizzle-orm';
import { MercuryClient } from './mercury-client';
import { buildPayeeCategoryMap, lookupCategory } from '@/lib/auto-categorize';
import { findMirrorLink, createMirrorTransaction } from '@/lib/mirror-transactions';

export interface SyncResult {
  created: number;
  skipped: number;
  errors: number;
  processed: number;
}

export async function syncMercury(
  connectionId: string,
  accountId: string,
  budgetId: string,
  mercuryAccountId: string,
  syncStartDate: string,
  currency: string,
  userId: string,
  apiKey: string,
): Promise<SyncResult> {
  const client = new MercuryClient(apiKey);

  // 1. Fetch transactions from Mercury
  const mcrTxns = await client.getTransactions(mercuryAccountId, syncStartDate);

  if (mcrTxns.length === 0) {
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
        like(transactions.externalId, 'MCR:%'),
      ),
    );
  const existingIds = new Set(existing.map((r) => r.externalId).filter(Boolean));

  // Build payee → category map for auto-categorization
  const categoryMap = await buildPayeeCategoryMap(budgetId);
  const mirrorLink = await findMirrorLink(accountId);

  let created = 0;
  let skipped = 0;
  let errors = 0;

  // Log unique statuses for debugging
  const statuses = new Set(mcrTxns.map((t) => t.status));
  console.log('[MercurySync] Transaction statuses found:', [...statuses]);

  // 3. Process each transaction
  for (const tx of mcrTxns) {
    try {
      // Only sync completed transactions (status = 'sent')
      if (tx.status !== 'sent') {
        skipped++;
        continue;
      }

      const externalId = `MCR:${tx.id.substring(0, 80)}`;

      // Dedup check
      if (existingIds.has(externalId)) {
        skipped++;
        continue;
      }

      // Amount: Mercury uses dollars (float), we use cents (integer)
      const amountCents = Math.round(tx.amount * 100);
      if (amountCents === 0) {
        skipped++;
        continue;
      }

      // Date: prefer postedAt, fallback to createdAt
      const dateStr = (tx.postedAt || tx.createdAt).split('T')[0];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        skipped++;
        continue;
      }

      // Payee
      const payee = tx.counterpartyName?.substring(0, 200) || null;

      // Memo: prefer note, fallback to externalMemo, then bankDescription
      const memo = (tx.note || tx.externalMemo || tx.bankDescription)?.substring(0, 500) || null;

      // Auto-categorize
      const categoryId = lookupCategory(payee, categoryMap);

      // Insert transaction
      const [newTxn] = await db.insert(transactions).values({
        budgetId,
        accountId,
        date: dateStr,
        payee,
        memo,
        amount: amountCents,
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
      console.error('[MercurySync] Error processing transaction:', error);
      errors++;
    }
  }

  const result: SyncResult = { created, skipped, errors, processed: mcrTxns.length };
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
