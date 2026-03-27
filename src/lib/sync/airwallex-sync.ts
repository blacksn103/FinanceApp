import { db } from '@/db';
import { transactions, syncConnections } from '@/db/schema';
import { eq, and, like } from 'drizzle-orm';
import { AirwallexClient, extractPayeeName } from './airwallex-client';
import { buildPayeeCategoryMap, lookupCategory } from '@/lib/auto-categorize';
import { findMirrorLink, createMirrorTransaction } from '@/lib/mirror-transactions';

export interface SyncResult {
  created: number;
  skipped: number;
  errors: number;
  processed: number;
}

export async function syncAirwallex(
  connectionId: string,
  accountId: string,
  budgetId: string,
  airwallexCurrency: string,
  syncStartDate: string,
  currency: string,
  userId: string,
): Promise<SyncResult> {
  const apiKey = process.env.AIRWALLEX_API_KEY;
  const clientId = process.env.AIRWALLEX_CLIENT_ID;
  if (!apiKey || !clientId) {
    throw new Error('AIRWALLEX_API_KEY and AIRWALLEX_CLIENT_ID not configured in .env');
  }
  const accountIdEnv = process.env.AIRWALLEX_ACCOUNT_ID;

  const client = new AirwallexClient(apiKey, clientId, accountIdEnv);

  // 1. Fetch transactions from Airwallex
  const fromDate = `${syncStartDate}T00:00:00Z`;
  const awxTxns = await client.getFinancialTransactions(airwallexCurrency, fromDate);

  if (awxTxns.length === 0) {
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
        like(transactions.externalId, 'AWX:%'),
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
  for (const tx of awxTxns) {
    try {
      // Skip non-settled transactions
      if (tx.status !== 'SETTLED') {
        skipped++;
        continue;
      }

      const externalId = `AWX:${tx.id.replace(/[^a-zA-Z0-9_-]/g, '').substring(0, 80)}`;

      // Dedup check
      if (existingIds.has(externalId)) {
        skipped++;
        continue;
      }

      // Amount: Airwallex uses whole units (e.g. 10000.00), we use cents
      // Use net amount (after fees)
      const amountCents = Math.round(tx.net * 100);
      if (amountCents === 0) {
        skipped++;
        continue;
      }

      // Date: prefer settled_at, fallback to created_at
      const dateStr = (tx.settled_at || tx.created_at).split('T')[0];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        skipped++;
        continue;
      }

      // Payee extraction
      const payee = extractPayeeName(tx.description, tx.transaction_type)?.substring(0, 200) || null;

      // Memo
      const memo = (tx.description || `Airwallex ${tx.transaction_type}`)?.substring(0, 500);

      // Auto-categorize based on payee history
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
      console.error('Error processing Airwallex transaction:', error);
      errors++;
    }
  }

  const result: SyncResult = {
    created,
    skipped,
    errors,
    processed: awxTxns.length,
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
