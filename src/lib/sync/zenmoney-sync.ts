import { db } from '@/db';
import { transactions, syncConnections } from '@/db/schema';
import { eq, and, like } from 'drizzle-orm';
import { ZenmoneyClient } from './zenmoney-client';
import { SyncResult } from './ynab-sync';
import { buildPayeeCategoryMap, lookupCategory } from '@/lib/auto-categorize';
import { findMirrorLink, createMirrorTransaction } from '@/lib/mirror-transactions';

export async function syncZenmoney(
  connectionId: string,
  accountId: string,
  budgetId: string,
  zenmoneyAccountId: string,
  syncStartDate: string,
  currency: string,
  userId: string,
): Promise<SyncResult> {
  const token = process.env.ZENMONEY_TOKEN;
  if (!token) {
    throw new Error('ZENMONEY_TOKEN not configured in .env');
  }
  const client = new ZenmoneyClient(token);

  // 1a. Find all Zenmoney account IDs that map to the same FinanceApp account
  // (e.g. two TBank sub-accounts both mapped to one "Alex TBank RUB" account)
  const siblingConns = await db
    .select({ config: syncConnections.config })
    .from(syncConnections)
    .where(
      and(
        eq(syncConnections.accountId, accountId),
        eq(syncConnections.provider, 'zenmoney'),
      ),
    );
  const sameAccountZenIds = new Set(
    siblingConns
      .map((c) => (c.config as { zenmoneyAccountId?: string })?.zenmoneyAccountId)
      .filter(Boolean) as string[],
  );

  // 1b. Fetch transactions from Zenmoney
  const zenTxns = await client.getTransactionsSince(zenmoneyAccountId, syncStartDate);

  if (zenTxns.length === 0) {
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
        like(transactions.externalId, 'ZM:%'),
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
  for (const tx of zenTxns) {
    try {
      const externalId = `ZM:${tx.id}`;

      // Dedup check
      if (existingIds.has(externalId)) {
        skipped++;
        continue;
      }

      // Determine direction and amount
      const isIncome = tx.incomeAccount === zenmoneyAccountId;
      const isOutcome = tx.outcomeAccount === zenmoneyAccountId;

      let amountDecimal: number;
      let isExpense: boolean;

      if (isIncome && isOutcome) {
        // Same Zenmoney account on both sides — regular expense/income (not a transfer)
        // But if the two Zenmoney account IDs are DIFFERENT and both map to the same
        // FinanceApp account, it's an internal transfer (net zero) — skip it
        if (tx.incomeAccount !== tx.outcomeAccount
          && sameAccountZenIds.has(tx.incomeAccount)
          && sameAccountZenIds.has(tx.outcomeAccount)) {
          skipped++;
          continue;
        }
        amountDecimal = tx.outcome > 0 ? tx.outcome : tx.income;
        isExpense = tx.outcome > 0;
      } else if (tx.incomeAccount !== tx.outcomeAccount
        && sameAccountZenIds.has(tx.incomeAccount)
        && sameAccountZenIds.has(tx.outcomeAccount)) {
        // Transfer between two different Zenmoney accounts that map to same FinanceApp account — skip
        skipped++;
        continue;
      } else if (isOutcome) {
        amountDecimal = tx.outcome;
        isExpense = true;
      } else if (isIncome) {
        amountDecimal = tx.income;
        isExpense = false;
      } else {
        skipped++;
        continue;
      }

      // Skip zero amounts
      if (amountDecimal === 0) {
        skipped++;
        continue;
      }

      // Convert to cents (integer): 19584.19 → 1958419
      const amountCents = Math.round(amountDecimal * 100);
      const signedAmount = isExpense ? -amountCents : amountCents;

      // Date validation
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tx.date)) {
        skipped++;
        continue;
      }

      // Payee: prefer payee, then originalPayee, then empty
      const payee = (tx.payee || tx.originalPayee || '').substring(0, 200) || null;

      // Memo: use comment
      const memo = tx.comment ? tx.comment.substring(0, 500) : null;

      // Auto-categorize based on payee history
      const categoryId = lookupCategory(payee, categoryMap);

      // Insert transaction
      const [newTxn] = await db.insert(transactions).values({
        budgetId,
        accountId,
        date: tx.date,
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
      console.error('Error processing Zenmoney transaction:', error);
      errors++;
    }
  }

  const result: SyncResult = {
    created,
    skipped,
    errors,
    processed: zenTxns.length,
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
