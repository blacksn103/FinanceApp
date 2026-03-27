import crypto from 'crypto';
import { db } from '@/db';
import { transactions, syncConnections } from '@/db/schema';
import { eq, and, like } from 'drizzle-orm';
import { ZerionClient } from './zerion-client';
import { buildPayeeCategoryMap, lookupCategory } from '@/lib/auto-categorize';
import { findMirrorLink, createMirrorTransaction } from '@/lib/mirror-transactions';

export interface SyncResult {
  created: number;
  skipped: number;
  errors: number;
  processed: number;
}

// Map account currency to allowed Zerion token symbols
const CURRENCY_ASSETS: Record<string, string[]> = {
  USD: ['USDC', 'USDT', 'USDT0'],
  ETH: ['ETH'],
};

function generateExternalId(walletAddress: string, hash: string): string {
  const normalized = walletAddress.startsWith('0x')
    ? walletAddress.toLowerCase()
    : walletAddress;
  const fullId = `${normalized}:${hash}`;
  const md5 = crypto.createHash('md5').update(fullId).digest('hex');
  return `ZRN:${md5.substring(0, 29)}`;
}

export async function syncZerion(
  connectionId: string,
  accountId: string,
  budgetId: string,
  walletAddress: string,
  syncStartDate: string,
  accountCurrency: string,
  userId: string,
): Promise<SyncResult> {
  const apiKey = process.env.ZERION_API_KEY;
  if (!apiKey) {
    throw new Error('ZERION_API_KEY not configured in .env');
  }

  const legitimateAssets = CURRENCY_ASSETS[accountCurrency.toUpperCase()];
  if (!legitimateAssets) {
    throw new Error(`Unsupported currency "${accountCurrency}" for Zerion sync. Supported: ${Object.keys(CURRENCY_ASSETS).join(', ')}`);
  }

  const client = new ZerionClient(apiKey);

  // 1. Fetch transactions from Zerion
  const zerionTxs = await client.getWalletTransactions(
    walletAddress,
    legitimateAssets,
    syncStartDate,
  );

  if (zerionTxs.length === 0) {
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
        like(transactions.externalId, 'ZRN:%'),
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
  for (const tx of zerionTxs) {
    try {
      const externalId = generateExternalId(walletAddress, tx.hash);

      // Dedup check
      if (existingIds.has(externalId)) {
        skipped++;
        continue;
      }

      // Parse amount
      const amountFloat = parseFloat(tx.amount);
      if (isNaN(amountFloat) || amountFloat === 0) {
        skipped++;
        continue;
      }

      // Skip dust (< 0.01)
      if (amountFloat < 0.01) {
        skipped++;
        continue;
      }

      // Amount in cents: positive for receive, negative for send
      const amountCents = Math.round(amountFloat * 100);
      const amount = tx.type === 'receive' ? amountCents : -amountCents;

      // Date
      const date = tx.date;

      // Counterparty address (short)
      const counterparty = tx.type === 'receive'
        ? tx.sender
        : tx.recipient;
      const counterpartyShort = counterparty
        ? counterparty.substring(0, 10) + '...'
        : 'unknown';

      // Wallet address short
      const walletShort = walletAddress.substring(0, 6) + '...' + walletAddress.substring(walletAddress.length - 4);

      // Payee
      const payee = `Crypto ${tx.type} ${counterpartyShort}`.substring(0, 200);

      // Memo
      const memo = `${tx.asset} ${tx.type} via ${tx.chain} | ${counterpartyShort} | ${walletShort} | ${tx.hash.substring(0, 10)}...`.substring(0, 500);

      // Currency
      const currency = accountCurrency.toUpperCase();

      // Auto-categorize based on payee history
      const categoryId = lookupCategory(payee, categoryMap);

      // Insert transaction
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
      console.error('Error processing Zerion transaction:', error);
      errors++;
    }
  }

  const result: SyncResult = {
    created,
    skipped,
    errors,
    processed: zerionTxs.length,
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
