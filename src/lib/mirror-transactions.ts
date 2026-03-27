import { db } from '@/db';
import { transactions, accountMirrorLinks, financialAccounts } from '@/db/schema';
import { eq, or, and } from 'drizzle-orm';

interface MirrorLink {
  id: string;
  budgetAId: string;
  accountAId: string;
  budgetBId: string;
  accountBId: string;
}

/**
 * Find an active mirror link for a given account.
 * Returns the link if found, null otherwise.
 */
export async function findMirrorLink(accountId: string): Promise<MirrorLink | null> {
  const [link] = await db
    .select()
    .from(accountMirrorLinks)
    .where(
      and(
        eq(accountMirrorLinks.isActive, true),
        or(
          eq(accountMirrorLinks.accountAId, accountId),
          eq(accountMirrorLinks.accountBId, accountId),
        ),
      ),
    )
    .limit(1);

  return link || null;
}

/**
 * Create a mirror transaction in the linked account with opposite sign.
 * Returns the mirror transaction id, or null if skipped.
 *
 * Guard: skips if the original already has a mirrorTransactionId (prevents recursion).
 */
export async function createMirrorTransaction(
  originalTxn: {
    id: string;
    accountId: string;
    budgetId: string;
    date: string;
    payee: string | null;
    memo: string | null;
    amount: number;
    currency: string;
    status: 'pending' | 'cleared' | 'reconciled';
    project: string | null;
    client: string | null;
    mirrorTransactionId: string | null;
    createdBy: string | null;
  },
  mirrorLink: MirrorLink,
): Promise<string | null> {
  // Guard: if this transaction already has a mirror, skip
  if (originalTxn.mirrorTransactionId) return null;

  // Determine the other side
  const isAccountA = originalTxn.accountId === mirrorLink.accountAId;
  const mirrorAccountId = isAccountA ? mirrorLink.accountBId : mirrorLink.accountAId;
  const mirrorBudgetId = isAccountA ? mirrorLink.budgetBId : mirrorLink.budgetAId;

  // Get mirror account currency (may differ from original)
  const [mirrorAccount] = await db
    .select({ currency: financialAccounts.currency })
    .from(financialAccounts)
    .where(eq(financialAccounts.id, mirrorAccountId))
    .limit(1);

  // Create the mirror transaction with opposite amount
  const [mirrorTxn] = await db
    .insert(transactions)
    .values({
      budgetId: mirrorBudgetId,
      accountId: mirrorAccountId,
      date: originalTxn.date,
      payee: originalTxn.payee,
      memo: originalTxn.memo,
      amount: -originalTxn.amount,
      currency: mirrorAccount?.currency || originalTxn.currency,
      status: originalTxn.status,
      project: originalTxn.project,
      client: originalTxn.client,
      mirrorTransactionId: originalTxn.id,
      origin: 'mirror',
      createdBy: originalTxn.createdBy,
    })
    .returning();

  // Update the original to point to the mirror (bidirectional link)
  await db
    .update(transactions)
    .set({ mirrorTransactionId: mirrorTxn.id })
    .where(eq(transactions.id, originalTxn.id));

  return mirrorTxn.id;
}

/**
 * Propagate updates from a transaction to its mirror.
 * Flips amount sign. Does NOT propagate categoryId or transferGroupId.
 */
export async function updateMirrorTransaction(
  originalTxnId: string,
  updates: Record<string, unknown>,
): Promise<void> {
  const [original] = await db
    .select()
    .from(transactions)
    .where(eq(transactions.id, originalTxnId));

  if (!original || !original.mirrorTransactionId) return;

  // Build mirror-side updates
  const mirrorUpdates: Record<string, unknown> = {};

  if (updates.date !== undefined) mirrorUpdates.date = updates.date;
  if (updates.payee !== undefined) mirrorUpdates.payee = updates.payee;
  if (updates.memo !== undefined) mirrorUpdates.memo = updates.memo;
  if (updates.status !== undefined) mirrorUpdates.status = updates.status;
  if (updates.project !== undefined) mirrorUpdates.project = updates.project;
  if (updates.client !== undefined) mirrorUpdates.client = updates.client;
  if (updates.amount !== undefined) mirrorUpdates.amount = -(updates.amount as number);

  mirrorUpdates.updatedAt = new Date();

  if (Object.keys(mirrorUpdates).length > 1) {
    await db
      .update(transactions)
      .set(mirrorUpdates)
      .where(eq(transactions.id, original.mirrorTransactionId));
  }
}

/**
 * Soft-delete the mirror of a deleted transaction.
 */
export async function deleteMirrorTransaction(
  originalTxnId: string,
  userId: string,
): Promise<void> {
  const [original] = await db
    .select()
    .from(transactions)
    .where(eq(transactions.id, originalTxnId));

  if (!original || !original.mirrorTransactionId) return;

  await db
    .update(transactions)
    .set({
      isDeleted: true,
      deletedAt: new Date(),
      updatedBy: userId,
    })
    .where(eq(transactions.id, original.mirrorTransactionId));
}

/**
 * When a transaction's accountId changes, the mirror may need to move
 * to a different account/budget. Delete old mirror, create new one if applicable.
 */
export async function relocateMirrorTransaction(
  txnId: string,
  newAccountId: string,
  userId: string,
): Promise<void> {
  const [txn] = await db.select().from(transactions).where(eq(transactions.id, txnId));
  if (!txn) return;

  // Delete old mirror if it exists
  if (txn.mirrorTransactionId) {
    await db.update(transactions).set({
      isDeleted: true,
      deletedAt: new Date(),
      updatedBy: userId,
    }).where(eq(transactions.id, txn.mirrorTransactionId));

    // Clear old mirror link on original
    await db.update(transactions).set({
      mirrorTransactionId: null,
      updatedAt: new Date(),
    }).where(eq(transactions.id, txnId));
  }

  // Find mirror link for the NEW account
  const newLink = await findMirrorLink(newAccountId);
  if (!newLink) return; // No mirror link for new account — done

  // Re-read the transaction (accountId may already be updated by caller)
  const [updated] = await db.select().from(transactions).where(eq(transactions.id, txnId));
  if (!updated || updated.mirrorTransactionId) return;

  // Create new mirror
  await createMirrorTransaction(
    {
      id: updated.id,
      accountId: updated.accountId,
      budgetId: updated.budgetId,
      date: updated.date,
      payee: updated.payee,
      memo: updated.memo,
      amount: updated.amount,
      currency: updated.currency,
      status: updated.status as 'pending' | 'cleared' | 'reconciled',
      project: updated.project,
      client: updated.client,
      mirrorTransactionId: null,
      createdBy: userId,
    },
    newLink,
  );
}

/**
 * Propagate a merge from one budget to the other.
 *
 * Scenario: Budget B merges TX2 (primary) + TX1_mirror (secondary).
 * TX1_mirror.mirrorTransactionId → TX1 in Budget A (the original of secondary)
 * TX2.mirrorTransactionId → TX2_mirror in Budget A (the mirror of primary)
 *
 * We need to: soft-delete TX2_mirror in Budget A (merged into TX1),
 * then update links so TX1 ↔ TX2 point to each other.
 */
export async function propagateMergeToMirror(
  primaryId: string,
  secondaryId: string,
  userId: string,
): Promise<void> {
  const [primary] = await db.select().from(transactions).where(eq(transactions.id, primaryId));
  const [secondary] = await db.select().from(transactions).where(eq(transactions.id, secondaryId));

  if (!primary || !secondary) return;

  const primaryMirrorId = primary.mirrorTransactionId;
  const secondaryMirrorId = secondary.mirrorTransactionId;

  // If neither has mirrors, nothing to propagate
  if (!primaryMirrorId && !secondaryMirrorId) return;

  // If only one has a mirror, just update the link
  if (secondaryMirrorId && !primaryMirrorId) {
    // The secondary's mirror in the other budget now should point to primary
    await db
      .update(transactions)
      .set({ mirrorTransactionId: primaryId, updatedAt: new Date() })
      .where(eq(transactions.id, secondaryMirrorId));

    // Primary now has a mirror
    await db
      .update(transactions)
      .set({ mirrorTransactionId: secondaryMirrorId, updatedAt: new Date() })
      .where(eq(transactions.id, primaryId));

    return;
  }

  if (primaryMirrorId && !secondaryMirrorId) {
    // Primary already has a mirror, nothing to change on the other side
    return;
  }

  // Both have mirrors — need to merge in the other budget too
  // Pick the "better" mirror (more filled fields) and merge missing data from the other
  if (primaryMirrorId && secondaryMirrorId) {
    const [primaryMirror] = await db.select().from(transactions).where(eq(transactions.id, primaryMirrorId));
    const [secondaryMirror] = await db.select().from(transactions).where(eq(transactions.id, secondaryMirrorId));

    if (!primaryMirror || !secondaryMirror) return;

    // Score mirrors by field completeness + origin priority
    const fieldScore = (tx: typeof primaryMirror) => {
      let score = 0;
      if (tx.categoryId) score++;
      if (tx.project) score++;
      if (tx.client) score++;
      if (tx.externalId) score += 2;
      if (tx.transferGroupId) score += 3; // transfer legs must survive over plain mirrors
      if (tx.origin === 'synced' || tx.origin === 'manual') score += 2;
      return score;
    };

    let keepMirror = secondaryMirror;
    let deleteMirror = primaryMirror;
    if (fieldScore(primaryMirror) > fieldScore(secondaryMirror)) {
      keepMirror = primaryMirror;
      deleteMirror = secondaryMirror;
    }

    // Merge non-null fields from deleted → kept
    const mergedFields: Record<string, unknown> = {};
    if (!keepMirror.categoryId && deleteMirror.categoryId) mergedFields.categoryId = deleteMirror.categoryId;
    if (!keepMirror.project && deleteMirror.project) mergedFields.project = deleteMirror.project;
    if (!keepMirror.client && deleteMirror.client) mergedFields.client = deleteMirror.client;

    // Handle externalId transfer (unique constraint)
    if (!keepMirror.externalId && deleteMirror.externalId) {
      await db.update(transactions)
        .set({ externalId: null, updatedAt: new Date() })
        .where(eq(transactions.id, deleteMirror.id));
      mergedFields.externalId = deleteMirror.externalId;
    }

    // Update kept mirror: merge fields + link to primary
    await db.update(transactions)
      .set({
        ...mergedFields,
        mirrorTransactionId: primaryId,
        updatedAt: new Date(),
      })
      .where(eq(transactions.id, keepMirror.id));

    // Soft-delete the other mirror (keep mirrorTransactionId for unmerge recovery)
    await db.update(transactions)
      .set({
        isDeleted: true,
        deletedAt: new Date(),
        mergedIntoId: keepMirror.id,
        updatedBy: userId,
        updatedAt: new Date(),
      })
      .where(eq(transactions.id, deleteMirror.id));

    // Update primary to point to kept mirror
    await db.update(transactions)
      .set({
        mirrorTransactionId: keepMirror.id,
        updatedAt: new Date(),
      })
      .where(eq(transactions.id, primaryId));
  }
}
