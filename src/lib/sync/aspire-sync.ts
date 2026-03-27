import { db } from '@/db';
import { transactions, syncConnections } from '@/db/schema';
import { eq, and, like } from 'drizzle-orm';
import { getAspireTransactions, cleanCounterpartyName } from './aspire-client';
import { buildPayeeCategoryMap, lookupCategory } from '@/lib/auto-categorize';
import { findMirrorLink, createMirrorTransaction } from '@/lib/mirror-transactions';

export interface SyncResult {
  created: number;
  skipped: number;
  errors: number;
  processed: number;
}

export async function syncAspire(
  connectionId: string,
  accountId: string,
  budgetId: string,
  aspireAccountId: string,
  syncStartDate: string,
  currency: string,
  userId: string,
): Promise<SyncResult> {
  const clientId = process.env.ASPIRE_CLIENT_ID;
  const clientSecret = process.env.ASPIRE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('ASPIRE_CLIENT_ID and ASPIRE_CLIENT_SECRET not configured');
  }

  // 1. Fetch transactions from Aspire
  const aspTxns = await getAspireTransactions(clientId, clientSecret, aspireAccountId, syncStartDate);

  if (aspTxns.length === 0) {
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
        like(transactions.externalId, 'ASP:%'),
      ),
    );
  const existingIds = new Set(existing.map((r) => r.externalId).filter(Boolean));

  // Build payee → category map for auto-categorization
  const categoryMap = await buildPayeeCategoryMap(budgetId);
  const mirrorLink = await findMirrorLink(accountId);

  let created = 0;
  let skipped = 0;
  let errors = 0;

  // 3. Process each transaction
  // Log unique statuses for debugging
  const statuses = new Set(aspTxns.map((t) => t.status));
  console.log('[AspireSync] Transaction statuses found:', [...statuses]);

  for (const tx of aspTxns) {
    try {
      // Skip non-settled transactions
      if (tx.status !== 'settled' && tx.status !== 'completed') {
        skipped++;
        continue;
      }

      const externalId = `ASP:${tx.id.substring(0, 80)}`;

      // Dedup check
      if (existingIds.has(externalId)) {
        skipped++;
        continue;
      }

      // Amount: Aspire uses cents, same as our DB
      const amountCents = tx.amount;
      if (amountCents === 0) {
        skipped++;
        continue;
      }

      // Date
      const dateStr = tx.datetime.split('T')[0];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        skipped++;
        continue;
      }

      // Payee
      const payee = cleanCounterpartyName(tx.counterparty_name)?.substring(0, 200) || null;

      // Memo
      const memo = tx.reference?.substring(0, 500) || null;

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
        currency: tx.currency_code || currency,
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
      console.error('[AspireSync] Error processing transaction:', error);
      errors++;
    }
  }

  const result: SyncResult = { created, skipped, errors, processed: aspTxns.length };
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
