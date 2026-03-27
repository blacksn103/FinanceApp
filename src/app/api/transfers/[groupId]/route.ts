import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { transactions, financialAccounts, transferGroups } from '@/db/schema';
import { eq, and, inArray } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';
import { updateMirrorTransaction, deleteMirrorTransaction, relocateMirrorTransaction } from '@/lib/mirror-transactions';

/**
 * Classify transfer legs using primaryLegId (not amount sign).
 * - primary: the leg matching primaryLegId (the "real" / synced transaction)
 * - secondary: the other leg (the transfer counterpart)
 * Fee is stored on transfer_groups, not as a transaction.
 */
function classifyLegs<T extends { id: string }>(
  txns: T[],
  primaryLegId: string | null,
) {
  const primary = txns.find((t) => t.id === primaryLegId) || txns[0] || null;
  const secondary = txns.find((t) => t.id !== primary?.id) || null;
  return { primary, secondary };
}

/**
 * GET /api/transfers/[groupId]
 * Returns all transactions in a transfer group with account info
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { groupId: string } },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { groupId } = params;

  const txns = await db
    .select({
      id: transactions.id,
      accountId: transactions.accountId,
      date: transactions.date,
      payee: transactions.payee,
      memo: transactions.memo,
      amount: transactions.amount,
      currency: transactions.currency,
      status: transactions.status,
      transferGroupId: transactions.transferGroupId,
      categoryId: transactions.categoryId,
      budgetId: transactions.budgetId,
      externalId: transactions.externalId,
    })
    .from(transactions)
    .where(and(
      eq(transactions.transferGroupId, groupId),
      eq(transactions.isDeleted, false),
    ));

  // Enrich with account names and currencies
  const enriched = await Promise.all(
    txns.map(async (txn) => {
      const [acc] = await db
        .select({ name: financialAccounts.name, currency: financialAccounts.currency })
        .from(financialAccounts)
        .where(eq(financialAccounts.id, txn.accountId))
        .limit(1);
      return { ...txn, accountName: acc?.name || '', accountCurrency: acc?.currency || txn.currency };
    }),
  );

  // Fetch transfer group info
  const [tg] = await db
    .select({
      primaryLegId: transferGroups.primaryLegId,
      feeAmount: transferGroups.feeAmount,
      feeCurrency: transferGroups.feeCurrency,
    })
    .from(transferGroups)
    .where(eq(transferGroups.id, groupId))
    .limit(1);

  const { primary, secondary } = classifyLegs(enriched, tg?.primaryLegId || null);

  // Check if any leg has merged children
  const legIds = enriched.map((t) => t.id);
  let hasMergedLegs = false;
  if (legIds.length > 0) {
    const mergedChildren = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(and(
        inArray(transactions.mergedIntoId, legIds),
        eq(transactions.isDeleted, true),
      ))
      .limit(1);
    hasMergedLegs = mergedChildren.length > 0;
  }

  return NextResponse.json({
    groupId,
    primaryLegId: tg?.primaryLegId || null,
    transactions: enriched,
    primary,
    secondary,
    fee: {
      amount: tg?.feeAmount || 0,
      currency: tg?.feeCurrency || primary?.currency || 'USD',
    },
    hasMergedLegs,
  });
}

/**
 * PATCH /api/transfers/[groupId]
 * Update all legs of a transfer.
 * Body: { date?, memo?, payee?, secondaryAmount?, secondaryAccountId?, fee? }
 * Primary leg amount & account are immutable (synced data).
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: { groupId: string } },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { groupId } = params;
  const body = await request.json();
  const { date, memo, payee, secondaryAmount, secondaryAccountId, primaryAmount, fee: feeAmount } = body;

  // Unconvert: remove one leg from transfer, delete the other leg(s)
  if (body.unconvert) {
    const keepId = body.unconvert as string;
    const categoryId = body.categoryId as string | null;
    const now = new Date();

    // Check for merged legs — cannot unconvert if locked
    const allLegs = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(and(
        eq(transactions.transferGroupId, groupId),
        eq(transactions.isDeleted, false),
      ));

    const legIds = allLegs.map((t) => t.id);
    if (legIds.length > 0) {
      const mergedChildren = await db
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(
          inArray(transactions.mergedIntoId, legIds),
          eq(transactions.isDeleted, true),
        ))
        .limit(1);
      if (mergedChildren.length > 0) {
        return NextResponse.json({ error: 'Cannot unconvert: transfer has merged legs' }, { status: 400 });
      }
    }

    // Remove kept transaction from transfer group, set category
    await db.update(transactions).set({
      transferGroupId: null,
      categoryId: categoryId || null,
      updatedAt: now,
      updatedBy: session.user.id,
    }).where(eq(transactions.id, keepId));

    // Soft-delete the other legs and their mirrors
    for (const leg of allLegs) {
      if (leg.id === keepId) continue;
      await db.update(transactions).set({
        isDeleted: true,
        deletedAt: now,
        updatedAt: now,
        updatedBy: session.user.id,
      }).where(eq(transactions.id, leg.id));
      await deleteMirrorTransaction(leg.id, session.user.id);
    }

    return NextResponse.json({ success: true });
  }

  // Get all transactions in this group
  const txns = await db
    .select()
    .from(transactions)
    .where(and(
      eq(transactions.transferGroupId, groupId),
      eq(transactions.isDeleted, false),
    ));

  if (txns.length === 0) {
    return NextResponse.json({ error: 'Transfer group not found' }, { status: 404 });
  }

  // Fetch primaryLegId
  const [tg] = await db
    .select({ primaryLegId: transferGroups.primaryLegId })
    .from(transferGroups)
    .where(eq(transferGroups.id, groupId))
    .limit(1);

  const { primary, secondary } = classifyLegs(txns, tg?.primaryLegId || null);
  const now = new Date();

  // Detect account change on secondary leg
  const needsSecondaryMove = secondaryAccountId && secondary && secondary.accountId !== secondaryAccountId;

  // Look up account names if secondary account changed (for payee labels)
  let primaryName = '';
  let secondaryName = '';
  if (needsSecondaryMove) {
    if (primary) {
      const [acc] = await db.select({ name: financialAccounts.name })
        .from(financialAccounts).where(eq(financialAccounts.id, primary.accountId)).limit(1);
      primaryName = acc?.name || 'Account';
    }
    const [acc] = await db.select({ name: financialAccounts.name })
      .from(financialAccounts).where(eq(financialAccounts.id, secondaryAccountId)).limit(1);
    secondaryName = acc?.name || 'Account';
  }

  // Update primary leg (date, memo, payee; amount only if NOT synced)
  if (primary) {
    const updates: Record<string, unknown> = { updatedAt: now, updatedBy: session.user.id };
    if (date) updates.date = date;
    if (memo !== undefined) updates.memo = memo;
    if (payee !== undefined) updates.payee = payee;
    else if (needsSecondaryMove) updates.payee = `Transfer: ${secondaryName}`;
    if (primaryAmount !== undefined && primary.origin !== 'synced') {
      const sign = primary.amount >= 0 ? 1 : -1;
      updates.amount = sign * Math.abs(primaryAmount);
    }
    await db.update(transactions).set(updates).where(eq(transactions.id, primary.id));
    await updateMirrorTransaction(primary.id, updates);
  }

  // Update secondary leg (amount & account can change)
  if (secondary) {
    const updates: Record<string, unknown> = { updatedAt: now, updatedBy: session.user.id };
    if (date) updates.date = date;
    if (memo !== undefined) updates.memo = memo;
    if (payee !== undefined) updates.payee = payee;
    else if (needsSecondaryMove) updates.payee = `Transfer: ${primaryName}`;
    if (secondaryAmount !== undefined) {
      // Preserve the original sign of the secondary leg
      const sign = secondary.amount >= 0 ? 1 : -1;
      updates.amount = sign * Math.abs(secondaryAmount);
    }
    if (needsSecondaryMove) updates.accountId = secondaryAccountId;
    await db.update(transactions).set(updates).where(eq(transactions.id, secondary.id));
    if (needsSecondaryMove) {
      await relocateMirrorTransaction(secondary.id, secondaryAccountId, session.user.id);
    } else {
      await updateMirrorTransaction(secondary.id, updates);
    }
  }

  // Update fee on transfer group (display-only, positive = expense)
  if (feeAmount !== undefined) {
    await db.update(transferGroups).set({
      feeAmount: Math.abs(feeAmount),
      feeCurrency: primary?.currency || secondary?.currency || 'USD',
    }).where(eq(transferGroups.id, groupId));
  }

  return NextResponse.json({ success: true });
}

/**
 * DELETE /api/transfers/[groupId]
 * Soft-delete all transactions in a transfer group
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: { groupId: string } },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { groupId } = params;
  const now = new Date();

  const txns = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(
      eq(transactions.transferGroupId, groupId),
      eq(transactions.isDeleted, false),
    ));

  if (txns.length === 0) {
    return NextResponse.json({ error: 'Transfer group not found' }, { status: 404 });
  }

  for (const txn of txns) {
    await db.update(transactions).set({
      isDeleted: true,
      deletedAt: now,
      updatedAt: now,
      updatedBy: session.user.id,
    }).where(eq(transactions.id, txn.id));
    await deleteMirrorTransaction(txn.id, session.user.id);
  }

  return NextResponse.json({ success: true });
}
