import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { transactions, transferGroups, loanAccountLinks, financialAccounts } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import { getSession, checkBudgetAccess } from '@/lib/auth-utils';
import { findMirrorLink, createMirrorTransaction } from '@/lib/mirror-transactions';

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const {
    type, // 'within_budget' | 'cross_budget'
    sourceBudgetId,
    sourceAccountId,
    destAccountId,
    amount, // positive number in cents
    currency,
    date,
    memo,
    payee, // optional: original payee to preserve on both legs
    fee, // optional fee in cents
    // For cross-budget:
    destBudgetId,
    destAmount, // amount in destination currency
    destCurrency,
    destFee, // optional fee on destination side
  } = body;

  const hasAccess = await checkBudgetAccess(session.user.id, sourceBudgetId, session.user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  if (type === 'within_budget') {
    // Look up account names for payee labels
    const [srcAcc] = await db.select().from(financialAccounts).where(eq(financialAccounts.id, sourceAccountId)).limit(1);
    const [dstAcc] = await db.select().from(financialAccounts).where(eq(financialAccounts.id, destAccountId)).limit(1);
    const srcName = srcAcc?.name || 'Account';
    const dstName = dstAcc?.name || 'Account';

    // Create transfer group (primaryLegId set after creating legs)
    const [tg] = await db.insert(transferGroups).values({
      type: 'within_budget',
      memo,
    }).returning();

    // If converting an existing transaction, reuse it as the primary leg
    // instead of creating a new one (avoids cascade-deleting its mirror)
    const primaryTransactionId = body.primaryTransactionId as string | undefined;
    let srcTxn;

    if (primaryTransactionId) {
      // Reuse existing transaction: just attach it to the transfer group
      // Keep original origin as-is (synced, manual, mirror all preserved)
      [srcTxn] = await db.update(transactions)
        .set({
          transferGroupId: tg.id,
          categoryId: null,
          updatedAt: new Date(),
          updatedBy: session.user.id,
        })
        .where(eq(transactions.id, primaryTransactionId))
        .returning();
    } else {
      // Create new outgoing transaction
      [srcTxn] = await db.insert(transactions).values({
        budgetId: sourceBudgetId,
        accountId: sourceAccountId,
        date,
        payee: payee || `Transfer: ${dstName}`,
        memo,
        amount: -Math.abs(amount),
        currency,
        transferGroupId: tg.id,
        status: 'cleared',
        origin: 'transfer',
        createdBy: session.user.id,
      }).returning();

      // Mirror outgoing leg only for NEW transactions (existing ones already have mirrors)
      const srcMirrorLink = await findMirrorLink(sourceAccountId);
      if (srcMirrorLink) {
        await createMirrorTransaction(srcTxn, srcMirrorLink);
      }
    }

    // Incoming transaction — secondary leg of the transfer
    // Use destination account's currency if destCurrency not explicitly provided
    const incomingAmount = destAmount || amount;
    const incomingCurrency = destCurrency || dstAcc?.currency || currency;
    const secondaryTransactionId = body.secondaryTransactionId as string | undefined;
    let dstTxn;

    if (secondaryTransactionId) {
      // Reuse existing transaction as secondary leg
      // Keep original origin as-is (synced, manual, mirror all preserved)
      [dstTxn] = await db.update(transactions)
        .set({
          transferGroupId: tg.id,
          categoryId: null,
          updatedAt: new Date(),
          updatedBy: session.user.id,
        })
        .where(eq(transactions.id, secondaryTransactionId))
        .returning();
    } else {
      [dstTxn] = await db.insert(transactions).values({
        budgetId: sourceBudgetId,
        accountId: destAccountId,
        date,
        payee: payee || `Transfer: ${srcName}`,
        memo,
        amount: Math.abs(incomingAmount),
        currency: incomingCurrency,
        transferGroupId: tg.id,
        status: 'cleared',
        origin: 'transfer',
        createdBy: session.user.id,
      }).returning();

      // Mirror incoming leg only for NEW transactions
      const dstMirrorLink = await findMirrorLink(destAccountId);
      if (dstMirrorLink) {
        await createMirrorTransaction(dstTxn, dstMirrorLink);
      }
    }

    // Set primaryLegId: prefer synced leg, then source leg
    const primaryLegId = srcTxn.origin === 'synced' ? srcTxn.id
      : dstTxn.origin === 'synced' ? dstTxn.id
      : srcTxn.id;
    await db.update(transferGroups).set({
      primaryLegId,
      feeAmount: fee ? Math.abs(fee) : 0,
      feeCurrency: currency,
    }).where(eq(transferGroups.id, tg.id));

    return NextResponse.json({ transferGroupId: tg.id, primaryLegId }, { status: 201 });
  }

  if (type === 'cross_budget') {
    if (!destBudgetId || !destAmount || !destCurrency) {
      return NextResponse.json({ error: 'Missing cross-budget fields' }, { status: 400 });
    }

    // Find loan link
    const loanLinks = await db.select().from(loanAccountLinks).where(
      eq(loanAccountLinks.isActive, true),
    );

    // Find the matching loan accounts
    const sourceAccount = await db.select().from(financialAccounts)
      .where(eq(financialAccounts.id, sourceAccountId)).limit(1);
    const destAccount = await db.select().from(financialAccounts)
      .where(eq(financialAccounts.id, destAccountId)).limit(1);

    if (!sourceAccount[0] || !destAccount[0]) {
      return NextResponse.json({ error: 'Account not found' }, { status: 404 });
    }

    // Find loan accounts for this budget pair
    const loanLink = loanLinks.find(
      (l) =>
        (l.budgetAId === sourceBudgetId && l.budgetBId === destBudgetId) ||
        (l.budgetBId === sourceBudgetId && l.budgetAId === destBudgetId),
    );

    if (!loanLink) {
      return NextResponse.json({ error: 'No loan link found between these budgets' }, { status: 400 });
    }

    const sourceLoanAccountId = loanLink.budgetAId === sourceBudgetId
      ? loanLink.accountAId
      : loanLink.accountBId;
    const destLoanAccountId = loanLink.budgetAId === destBudgetId
      ? loanLink.accountAId
      : loanLink.accountBId;

    // Create transfer group
    const [tg] = await db.insert(transferGroups).values({
      type: 'cross_budget',
      loanLinkId: loanLink.id,
      memo,
    }).returning();

    // Txn 1: Source budget - debit from real account (primary leg)
    const [srcTxnCross] = await db.insert(transactions).values({
      budgetId: sourceBudgetId,
      accountId: sourceAccountId,
      date,
      payee: `Transfer to ${destAccount[0].name}`,
      memo,
      amount: -Math.abs(amount),
      currency,
      transferGroupId: tg.id,
      status: 'cleared',
      origin: 'manual',
      createdBy: session.user.id,
    }).returning();

    // Set primaryLegId to source real account leg
    await db.update(transferGroups).set({ primaryLegId: srcTxnCross.id }).where(eq(transferGroups.id, tg.id));

    // Txn 2: Source budget - credit to loan account (secondary)
    await db.insert(transactions).values({
      budgetId: sourceBudgetId,
      accountId: sourceLoanAccountId,
      date,
      payee: `Transfer to ${destAccount[0].name}`,
      memo,
      amount: Math.abs(amount),
      currency,
      transferGroupId: tg.id,
      status: 'cleared',
      origin: 'transfer',
      createdBy: session.user.id,
    });

    // Txn 3: Dest budget - debit from loan account (secondary)
    await db.insert(transactions).values({
      budgetId: destBudgetId,
      accountId: destLoanAccountId,
      date,
      payee: `Transfer from ${sourceAccount[0].name}`,
      memo,
      amount: -Math.abs(destAmount),
      currency: destCurrency,
      transferGroupId: tg.id,
      status: 'cleared',
      origin: 'transfer',
      createdBy: session.user.id,
    });

    // Txn 4: Dest budget - credit to real account (secondary)
    await db.insert(transactions).values({
      budgetId: destBudgetId,
      accountId: destAccountId,
      date,
      payee: `Transfer from ${sourceAccount[0].name}`,
      memo,
      amount: Math.abs(destAmount),
      currency: destCurrency,
      transferGroupId: tg.id,
      status: 'cleared',
      origin: 'transfer',
      createdBy: session.user.id,
    });

    // Store fee on transfer group (display-only, no separate transaction)
    const totalFee = (fee ? Math.abs(fee) : 0) + (destFee ? Math.abs(destFee) : 0);
    if (totalFee > 0) {
      await db.update(transferGroups).set({
        feeAmount: totalFee,
        feeCurrency: currency,
      }).where(eq(transferGroups.id, tg.id));
    }

    return NextResponse.json({ transferGroupId: tg.id }, { status: 201 });
  }

  return NextResponse.json({ error: 'Invalid transfer type' }, { status: 400 });
}
