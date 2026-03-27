import 'dotenv/config';
import { db } from '../src/db';
import { transactions, accountMirrorLinks, financialAccounts } from '../src/db/schema';
import { eq, and, or, isNull } from 'drizzle-orm';

/**
 * Backfill mirror transactions for all active mirror links.
 *
 * For each active link (Account A ↔ Account B):
 * 1. Find all non-deleted transactions in Account A without a mirrorTransactionId
 * 2. Create mirrors in Account B with opposite amount
 * 3. Same in reverse: Account B → Account A
 *
 * Skips: deleted transactions, split children, transactions that already have mirrors.
 */
async function main() {
  // 1. Get all active mirror links
  const links = await db
    .select()
    .from(accountMirrorLinks)
    .where(eq(accountMirrorLinks.isActive, true));

  if (links.length === 0) {
    console.log('No active mirror links found.');
    process.exit(0);
  }

  console.log(`Found ${links.length} active mirror link(s).\n`);

  let totalCreated = 0;
  let totalSkipped = 0;

  for (const link of links) {
    console.log(`Processing link: ${link.accountAId} ↔ ${link.accountBId}`);

    // Process both directions
    const createdAtoB = await backfillDirection(link.accountAId, link.budgetAId, link.accountBId, link.budgetBId);
    const createdBtoA = await backfillDirection(link.accountBId, link.budgetBId, link.accountAId, link.budgetAId);

    console.log(`  A→B: ${createdAtoB.created} created, ${createdAtoB.skipped} skipped`);
    console.log(`  B→A: ${createdBtoA.created} created, ${createdBtoA.skipped} skipped\n`);

    totalCreated += createdAtoB.created + createdBtoA.created;
    totalSkipped += createdAtoB.skipped + createdBtoA.skipped;
  }

  console.log(`Done! Created ${totalCreated} mirror transactions, skipped ${totalSkipped}.`);
  process.exit(0);
}

async function backfillDirection(
  sourceAccountId: string,
  sourceBudgetId: string,
  targetAccountId: string,
  targetBudgetId: string,
): Promise<{ created: number; skipped: number }> {
  // Get target account currency
  const [targetAcc] = await db
    .select({ currency: financialAccounts.currency })
    .from(financialAccounts)
    .where(eq(financialAccounts.id, targetAccountId))
    .limit(1);
  const targetCurrency = targetAcc?.currency || 'USD';

  // Get all non-deleted, non-mirrored transactions in source account
  // Skip split children (they mirror via parent)
  // Skip Starting Balance (budget-specific, should not mirror)
  const sourceTxns = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, sourceAccountId),
        eq(transactions.isDeleted, false),
        isNull(transactions.mirrorTransactionId),
        isNull(transactions.splitParentId),
      ),
    );

  let created = 0;
  let skipped = 0;

  for (const txn of sourceTxns) {
    // Skip Starting Balance transactions
    if (txn.payee === 'Starting Balance') {
      skipped++;
      continue;
    }

    // Double-check: does a mirror already exist in the target account for this txn?
    // (shouldn't happen if mirrorTransactionId is null, but be safe)
    const [existing] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(
        and(
          eq(transactions.mirrorTransactionId, txn.id),
          eq(transactions.isDeleted, false),
        ),
      )
      .limit(1);

    if (existing) {
      // Mirror exists but link wasn't set on original — fix it
      await db
        .update(transactions)
        .set({ mirrorTransactionId: existing.id })
        .where(eq(transactions.id, txn.id));
      skipped++;
      continue;
    }

    // Create mirror with opposite amount
    const [mirrorTxn] = await db
      .insert(transactions)
      .values({
        budgetId: targetBudgetId,
        accountId: targetAccountId,
        date: txn.date,
        payee: txn.payee,
        memo: txn.memo,
        amount: -txn.amount,
        currency: targetCurrency,
        status: txn.status,
        project: txn.project,
        client: txn.client,
        mirrorTransactionId: txn.id,
        createdBy: txn.createdBy,
      })
      .returning();

    // Set bidirectional link on original
    await db
      .update(transactions)
      .set({ mirrorTransactionId: mirrorTxn.id })
      .where(eq(transactions.id, txn.id));

    created++;
  }

  return { created, skipped };
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
