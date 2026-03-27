import crypto from 'crypto';
import { db } from '@/db';
import { transactions, syncConnections } from '@/db/schema';
import { eq, and, like } from 'drizzle-orm';
import { TronClient } from './tron-client';
import { buildPayeeCategoryMap, lookupCategory } from '@/lib/auto-categorize';
import { findMirrorLink, createMirrorTransaction } from '@/lib/mirror-transactions';

export interface SyncResult {
  created: number;
  skipped: number;
  errors: number;
  processed: number;
}

// Account currency → which tokens to fetch
const CURRENCY_FETCH: Record<string, 'usdt' | 'trx'> = {
  USD: 'usdt',
  TRX: 'trx',
};

function generateExternalId(walletAddress: string, hash: string): string {
  const fullId = `${walletAddress}:${hash}`;
  const md5 = crypto.createHash('md5').update(fullId).digest('hex');
  return `TRN:${md5.substring(0, 29)}`;
}

export async function syncTron(
  connectionId: string,
  accountId: string,
  budgetId: string,
  walletAddress: string,
  syncStartDate: string,
  accountCurrency: string,
  userId: string,
): Promise<SyncResult> {
  const apiKey = process.env.TRON_API_KEY;
  if (!apiKey) {
    throw new Error('TRON_API_KEY not configured in .env');
  }

  const fetchType = CURRENCY_FETCH[accountCurrency.toUpperCase()];
  if (!fetchType) {
    throw new Error(`Unsupported currency "${accountCurrency}" for Tron sync. Supported: ${Object.keys(CURRENCY_FETCH).join(', ')}`);
  }

  console.log('[TronSync] Starting sync', { connectionId, walletAddress, syncStartDate, accountCurrency, fetchType });

  const client = new TronClient(apiKey);

  // 1. Fetch transactions
  const tronTxs = fetchType === 'usdt'
    ? await client.getUsdtTransactions(walletAddress, syncStartDate)
    : await client.getTrxTransactions(walletAddress, syncStartDate);

  console.log('[TronSync] Fetched', tronTxs.length, 'transactions from API');

  if (tronTxs.length === 0) {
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
        like(transactions.externalId, 'TRN:%'),
      ),
    );
  const existingIds = new Set(existing.map((r) => r.externalId).filter(Boolean));

  // Build payee → category map
  const categoryMap = await buildPayeeCategoryMap(budgetId);
  const mirrorLink = await findMirrorLink(accountId);

  let created = 0;
  let skipped = 0;
  let errors = 0;

  // 3. Process each transaction
  for (const tx of tronTxs) {
    try {
      const externalId = generateExternalId(walletAddress, tx.hash);

      if (existingIds.has(externalId)) {
        skipped++;
        continue;
      }

      const amountFloat = parseFloat(tx.amount);
      if (isNaN(amountFloat) || amountFloat === 0) {
        skipped++;
        continue;
      }

      // Skip dust
      if (amountFloat < 0.01) {
        skipped++;
        continue;
      }

      // Amount in cents
      const amountCents = Math.round(amountFloat * 100);
      const amount = tx.type === 'receive' ? amountCents : -amountCents;

      const date = tx.date;

      // Counterparty
      const counterparty = tx.type === 'receive' ? tx.sender : tx.recipient;
      const counterpartyShort = client.formatAddress(counterparty);
      const walletShort = client.formatAddress(walletAddress);

      // Payee & memo
      const payee = `Crypto ${tx.type} ${counterpartyShort}`.substring(0, 200);
      const memo = `${tx.asset} ${tx.type} on Tron | ${counterpartyShort} | ${walletShort} | ${tx.hash.substring(0, 10)}...`.substring(0, 500);

      const currency = accountCurrency.toUpperCase();

      const categoryId = lookupCategory(payee, categoryMap);

      const [newTxn] = await db.insert(transactions).values({
        budgetId,
        accountId,
        date,
        payee,
        memo,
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

      existingIds.add(externalId);
      created++;
    } catch (error) {
      console.error('Error processing Tron transaction:', error);
      errors++;
    }
  }

  const result: SyncResult = {
    created,
    skipped,
    errors,
    processed: tronTxs.length,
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
