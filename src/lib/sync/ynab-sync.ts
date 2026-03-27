import { db } from '@/db';
import { transactions, syncConnections } from '@/db/schema';
import { eq, and, like } from 'drizzle-orm';
import { YnabClient, YnabTransaction } from './ynab-client';
import { buildPayeeCategoryMap, lookupCategory } from '@/lib/auto-categorize';
import { findMirrorLink, createMirrorTransaction } from '@/lib/mirror-transactions';

export interface SyncResult {
  created: number;
  skipped: number;
  errors: number;
  processed: number;
}

export async function syncYnab(
  connectionId: string,
  accountId: string,
  budgetId: string,
  ynabBudgetId: string,
  ynabAccountId: string,
  syncStartDate: string,
  currency: string,
  userId: string,
): Promise<SyncResult> {
  const token = process.env.YNAB_TOKEN;
  if (!token) {
    throw new Error('YNAB_TOKEN not configured in .env');
  }
  const client = new YnabClient(token);

  // 1. Fetch transactions from YNAB
  const ynabTxns = await client.getAccountTransactions(ynabBudgetId, ynabAccountId, syncStartDate);

  if (ynabTxns.length === 0) {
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
        like(transactions.externalId, 'YNAB:%'),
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
  for (const tx of ynabTxns) {
    try {
      // Skip deleted transactions
      if (tx.deleted) {
        skipped++;
        continue;
      }

      // Skip transfers (internal YNAB transfers)
      if (tx.transfer_account_id) {
        skipped++;
        continue;
      }

      const externalId = `YNAB:${tx.id}`;

      // Dedup check
      if (existingIds.has(externalId)) {
        skipped++;
        continue;
      }

      // Amount: YNAB uses milliunits (1000 = 1 unit), we use cents (100 = 1 unit)
      // So divide by 10 to convert
      const amountCents = Math.round(tx.amount / 10);
      if (amountCents === 0) {
        skipped++;
        continue;
      }

      // Date validation
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tx.date)) {
        skipped++;
        continue;
      }

      // Payee
      const payee = (tx.payee_name || '').substring(0, 200) || null;

      // Memo
      const memo = tx.memo ? tx.memo.substring(0, 500) : null;

      // Auto-categorize based on payee history
      const categoryId = lookupCategory(payee, categoryMap);

      // Insert transaction
      const [newTxn] = await db.insert(transactions).values({
        budgetId,
        accountId,
        date: tx.date,
        payee,
        memo,
        amount: amountCents,
        currency,
        categoryId,
        status: 'pending', // All imported = pending (needs manual approval)
        externalId,
        origin: 'synced',
        createdBy: userId,
      }).returning();

      if (mirrorLink) {
        await createMirrorTransaction(newTxn, mirrorLink);
      }

      existingIds.add(externalId); // prevent dups within same batch
      created++;
    } catch (error) {
      console.error('Error processing YNAB transaction:', error);
      errors++;
    }
  }

  const result: SyncResult = {
    created,
    skipped,
    errors,
    processed: ynabTxns.length,
  };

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
