import crypto from 'crypto';
import { db } from '@/db';
import { transactions, syncConnections } from '@/db/schema';
import { eq, and, like } from 'drizzle-orm';
import { GnosisPayClient, GnosisPayTransaction } from './gnosis-pay-client';
import { buildPayeeCategoryMap, lookupCategory } from '@/lib/auto-categorize';
import { findMirrorLink, createMirrorTransaction } from '@/lib/mirror-transactions';

// ISO 4217 numeric → alpha currency code mapping
const NUMERIC_CURRENCY_MAP: Record<string, string> = {
  '978': 'EUR', '840': 'USD', '826': 'GBP', '756': 'CHF',
  '392': 'JPY', '124': 'CAD', '036': 'AUD', '578': 'NOK',
  '752': 'SEK', '208': 'DKK', '985': 'PLN', '203': 'CZK',
  '946': 'RON', '348': 'HUF', '949': 'TRY', '376': 'ILS',
};

function resolveCurrencyCode(code: string): string {
  return NUMERIC_CURRENCY_MAP[code] || (/^\d+$/.test(code) ? 'EUR' : code);
}

export interface SyncResult {
  created: number;
  skipped: number;
  errors: number;
  processed: number;
}

function generateExternalId(client: GnosisPayClient, tx: GnosisPayTransaction): string {
  const txId = client.generateTransactionId(tx);
  const hash = crypto.createHash('md5').update(txId).digest('hex');
  return `GP:${hash.substring(0, 29)}`;
}

export async function syncGnosisPay(
  connectionId: string,
  accountId: string,
  budgetId: string,
  syncStartDate: string,
  userId: string,
): Promise<SyncResult> {
  const privateKey = process.env.GNOSISPAY_PRIVATE_KEY;
  if (!privateKey) {
    throw new Error('GNOSISPAY_PRIVATE_KEY not configured in .env');
  }
  const client = new GnosisPayClient(privateKey);

  // 1. Fetch transactions from Gnosis Pay
  const gpTransactions = await client.getTransactions(syncStartDate);

  if (gpTransactions.length === 0) {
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
        like(transactions.externalId, 'GP:%'),
      )
    );
  const existingIds = new Set(existing.map((r) => r.externalId).filter(Boolean));

  // Build payee → category map for auto-categorization
  const categoryMap = await buildPayeeCategoryMap(budgetId);
  const mirrorLink = await findMirrorLink(accountId);

  let created = 0;
  let skipped = 0;
  let errors = 0;

  // 3. Process each transaction
  for (const tx of gpTransactions) {
    try {
      const externalId = generateExternalId(client, tx);

      // Dedup check
      if (existingIds.has(externalId)) {
        skipped++;
        continue;
      }

      // Skip reversals and failed/declined transactions
      const SKIP_STATUSES = [
        'Insufficient Funds',
        'Transaction Insufficient Funds',
        'Incorrect Security Code',
      ];
      if (tx.kind === 'Reversal' || SKIP_STATUSES.includes(tx.status)) {
        skipped++;
        continue;
      }

      // Parse amount (cents)
      const amountCents = parseInt(tx.billingAmount, 10);
      if (isNaN(amountCents) || amountCents === 0) {
        skipped++;
        continue;
      }

      // Amount sign: payments are negative (outflow), refunds positive (inflow)
      let amount = amountCents;
      if (tx.kind === 'Payment') {
        amount = -amount;
      }

      // Date
      const date = tx.createdAt.split('T')[0];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        skipped++;
        continue;
      }

      // Currency codes (resolve numeric ISO 4217 → alpha)
      const billingCcy = resolveCurrencyCode(tx.billingCurrency.code);
      const txCcy = resolveCurrencyCode(tx.transactionCurrency.code);

      // Memo
      const currencyInfo = txCcy !== billingCcy
        ? ` (${(parseInt(tx.transactionAmount, 10) / 100).toFixed(2)} ${txCcy})`
        : '';
      const city = tx.merchant.city ? `, ${tx.merchant.city}` : '';
      const country = tx.merchant.country?.alpha2 ? ` ${tx.merchant.country.alpha2}` : '';
      const memo = `${tx.kind}${currencyInfo}${city}${country}`;

      // Payee
      const payee = (tx.merchant.name || 'GnosisPay').substring(0, 200);

      // Currency
      const currency = billingCcy;

      // Auto-categorize based on payee history
      const categoryId = lookupCategory(payee, categoryMap);

      // Insert transaction
      const [newTxn] = await db.insert(transactions).values({
        budgetId,
        accountId,
        date,
        payee,
        memo: memo.substring(0, 500),
        amount,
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

      existingIds.add(externalId); // prevent dups within same batch
      created++;
    } catch (error) {
      console.error('Error processing GP transaction:', error);
      errors++;
    }
  }

  const result: SyncResult = {
    created,
    skipped,
    errors,
    processed: gpTransactions.length,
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
