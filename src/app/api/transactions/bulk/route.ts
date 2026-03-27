import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { transactions, transferGroups } from '@/db/schema';
import { inArray, eq, and } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';
import { deleteMirrorTransaction, propagateMergeToMirror } from '@/lib/mirror-transactions';

/**
 * Origin priority (higher = more "real").
 * 3 = synced/manual (colorless/amber) — highest
 * 2 = transfer (blue)
 * 1 = mirror (purple) — lowest
 */
function originPriority(origin: string | null): number {
  if (origin === 'synced' || origin === 'manual') return 3;
  if (origin === 'transfer') return 2;
  if (origin === 'mirror') return 1;
  return 3; // default
}

// POST /api/transactions/bulk — bulk update transactions
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const { action, ids } = body as { action: string; ids: string[] };

  if (!action || !ids?.length) {
    return NextResponse.json({ error: 'action and ids required' }, { status: 400 });
  }

  if (action === 'approve') {
    await db
      .update(transactions)
      .set({ status: 'cleared', updatedAt: new Date(), updatedBy: session.user.id })
      .where(inArray(transactions.id, ids));
    return NextResponse.json({ success: true, count: ids.length });
  }

  if (action === 'delete') {
    await db
      .update(transactions)
      .set({ isDeleted: true, deletedAt: new Date(), updatedBy: session.user.id })
      .where(inArray(transactions.id, ids));

    // Propagate deletion to mirror transactions
    for (const id of ids) {
      await deleteMirrorTransaction(id, session.user.id);
    }

    return NextResponse.json({ success: true, count: ids.length });
  }

  if (action === 'restore') {
    const now = new Date();
    await db
      .update(transactions)
      .set({ isDeleted: false, deletedAt: null, updatedAt: now, updatedBy: session.user.id })
      .where(inArray(transactions.id, ids));

    // Also restore mirror transactions
    const restored = await db
      .select({ id: transactions.id, mirrorTransactionId: transactions.mirrorTransactionId })
      .from(transactions)
      .where(inArray(transactions.id, ids));

    for (const txn of restored) {
      if (txn.mirrorTransactionId) {
        await db
          .update(transactions)
          .set({ isDeleted: false, deletedAt: null, updatedAt: now, updatedBy: session.user.id })
          .where(eq(transactions.id, txn.mirrorTransactionId));
      }
    }

    return NextResponse.json({ success: true, count: ids.length });
  }

  if (action === 'assignCategory') {
    const { categoryId } = body as { categoryId?: string };
    if (!categoryId) {
      return NextResponse.json({ error: 'categoryId required' }, { status: 400 });
    }
    await db
      .update(transactions)
      .set({ categoryId, status: 'cleared', updatedAt: new Date(), updatedBy: session.user.id })
      .where(inArray(transactions.id, ids));
    return NextResponse.json({ success: true, count: ids.length });
  }

  if (action === 'assignProject') {
    const { project } = body as { project?: string | null };
    await db
      .update(transactions)
      .set({ project: project || null, updatedAt: new Date(), updatedBy: session.user.id })
      .where(inArray(transactions.id, ids));
    return NextResponse.json({ success: true, count: ids.length });
  }

  if (action === 'merge') {
    if (ids.length !== 2) {
      return NextResponse.json({ error: 'Merge requires exactly 2 transaction IDs' }, { status: 400 });
    }

    const [tx1, tx2] = await Promise.all(
      ids.map((id) =>
        db.select().from(transactions).where(eq(transactions.id, id)).then((r) => r[0])
      )
    );

    if (!tx1 || !tx2) {
      return NextResponse.json({ error: 'One or both transactions not found' }, { status: 404 });
    }

    if (tx1.budgetId !== tx2.budgetId) {
      return NextResponse.json({ error: 'Transactions must belong to the same budget' }, { status: 400 });
    }

    // Amounts must match exactly
    if (tx1.amount !== tx2.amount) {
      return NextResponse.json({
        error: `Amounts don't match: ${tx1.amount} vs ${tx2.amount}`,
        field: 'amount',
      }, { status: 400 });
    }

    // Account must match
    if (tx1.accountId !== tx2.accountId) {
      return NextResponse.json({
        error: 'Transactions are on different accounts',
        field: 'account',
      }, { status: 400 });
    }

    // Category must match (both null or same)
    if (tx1.categoryId !== tx2.categoryId) {
      return NextResponse.json({
        error: 'Transactions have different categories',
        field: 'category',
      }, { status: 400 });
    }

    // If both are transfers, validate sibling legs and fees match
    if (tx1.transferGroupId && tx2.transferGroupId) {
      const [group1Legs, group2Legs] = await Promise.all([
        db.select().from(transactions).where(and(
          eq(transactions.transferGroupId, tx1.transferGroupId),
          eq(transactions.isDeleted, false),
        )),
        db.select().from(transactions).where(and(
          eq(transactions.transferGroupId, tx2.transferGroupId),
          eq(transactions.isDeleted, false),
        )),
      ]);

      const sibling1 = group1Legs.find((l) => l.id !== tx1.id);
      const sibling2 = group2Legs.find((l) => l.id !== tx2.id);

      if (sibling1 && sibling2) {
        if (sibling1.amount !== sibling2.amount) {
          return NextResponse.json({
            error: `Other leg amounts don't match: ${sibling1.amount} vs ${sibling2.amount}`,
            field: 'secondaryAmount',
          }, { status: 400 });
        }
        if (sibling1.accountId !== sibling2.accountId) {
          return NextResponse.json({
            error: 'Transfers go to different accounts',
            field: 'secondaryAccount',
          }, { status: 400 });
        }
      }

      // Check fees match
      const [tg1] = await db.select({ feeAmount: transferGroups.feeAmount })
        .from(transferGroups).where(eq(transferGroups.id, tx1.transferGroupId)).limit(1);
      const [tg2] = await db.select({ feeAmount: transferGroups.feeAmount })
        .from(transferGroups).where(eq(transferGroups.id, tx2.transferGroupId)).limit(1);
      if ((tg1?.feeAmount || 0) !== (tg2?.feeAmount || 0)) {
        return NextResponse.json({
          error: `Transfer fees don't match: ${tg1?.feeAmount || 0} vs ${tg2?.feeAmount || 0}`,
          field: 'fee',
        }, { status: 400 });
      }
    } else if (tx1.transferGroupId !== tx2.transferGroupId) {
      // One is a transfer, the other is not
      return NextResponse.json({
        error: 'Cannot merge a transfer with a non-transfer transaction',
        field: 'transferGroup',
      }, { status: 400 });
    }

    // Determine primary: higher origin priority wins
    // Priority: synced/manual (3) > transfer (2) > mirror (1)
    const p1 = originPriority(tx1.origin);
    const p2 = originPriority(tx2.origin);
    let primary = tx1;
    let secondary = tx2;
    if (p2 > p1) {
      primary = tx2;
      secondary = tx1;
    } else if (p1 === p2) {
      // Same priority — prefer the one with externalId (synced)
      if (tx2.externalId && !tx1.externalId) {
        primary = tx2;
        secondary = tx1;
      }
    }

    try {
      // Copy externalId from secondary → primary (if primary doesn't have one)
      // Must clear secondary's externalId first to avoid unique index violation
      if (secondary.externalId && !primary.externalId) {
        await db
          .update(transactions)
          .set({ externalId: null, updatedAt: new Date(), updatedBy: session.user.id })
          .where(eq(transactions.id, secondary.id));
        await db
          .update(transactions)
          .set({ externalId: secondary.externalId, updatedAt: new Date(), updatedBy: session.user.id })
          .where(eq(transactions.id, primary.id));
      }

      // Soft-delete secondary with mergedIntoId
      await db
        .update(transactions)
        .set({
          isDeleted: true,
          deletedAt: new Date(),
          mergedIntoId: primary.id,
          updatedAt: new Date(),
          updatedBy: session.user.id,
        })
        .where(eq(transactions.id, secondary.id));

      // Propagate merge to mirror transactions in the other budget
      await propagateMergeToMirror(primary.id, secondary.id, session.user.id);

      // If primary is part of a transfer, update primaryLegId to point to it
      // (it now has the synced externalId after merge)
      if (primary.transferGroupId) {
        await db.update(transferGroups)
          .set({ primaryLegId: primary.id })
          .where(eq(transferGroups.id, primary.transferGroupId));
      }

      // Merge sibling legs if both transactions belong to different transfer groups
      // When merging source legs from two transfers, also merge dest legs and fee legs
      if (primary.transferGroupId && secondary.transferGroupId &&
          primary.transferGroupId !== secondary.transferGroupId) {
        const [primaryGroupLegs, secondaryGroupLegs] = await Promise.all([
          db.select().from(transactions).where(and(
            eq(transactions.transferGroupId, primary.transferGroupId),
            eq(transactions.isDeleted, false),
          )),
          db.select().from(transactions).where(and(
            eq(transactions.transferGroupId, secondary.transferGroupId),
            eq(transactions.isDeleted, false),
          )),
        ]);

        // Match sibling legs by role: fee (has categoryId), or non-fee legs excluding the ones we just merged
        const primaryNonFee = primaryGroupLegs.filter((l) => !l.categoryId && l.id !== primary.id);
        const secondaryNonFee = secondaryGroupLegs.filter((l) => !l.categoryId && l.id !== secondary.id);
        const primaryFees = primaryGroupLegs.filter((l) => l.categoryId);
        const secondaryFees = secondaryGroupLegs.filter((l) => l.categoryId);

        // Merge non-fee sibling legs (dest with dest)
        for (let i = 0; i < Math.min(primaryNonFee.length, secondaryNonFee.length); i++) {
          const keepLeg = primaryNonFee[i];
          const deleteLeg = secondaryNonFee[i];
          // Copy externalId if needed
          if (deleteLeg.externalId && !keepLeg.externalId) {
            await db.update(transactions).set({ externalId: null }).where(eq(transactions.id, deleteLeg.id));
            await db.update(transactions).set({ externalId: deleteLeg.externalId }).where(eq(transactions.id, keepLeg.id));
          }
          await db.update(transactions).set({
            isDeleted: true,
            deletedAt: new Date(),
            mergedIntoId: keepLeg.id,
            updatedAt: new Date(),
            updatedBy: session.user.id,
          }).where(eq(transactions.id, deleteLeg.id));

          // Propagate sibling merge to mirrors in other budget
          await propagateMergeToMirror(keepLeg.id, deleteLeg.id, session.user.id);
        }

        // Merge fee legs
        if (primaryFees.length > 0 && secondaryFees.length > 0) {
          await db.update(transactions).set({
            isDeleted: true,
            deletedAt: new Date(),
            mergedIntoId: primaryFees[0].id,
            updatedAt: new Date(),
            updatedBy: session.user.id,
          }).where(eq(transactions.id, secondaryFees[0].id));

          // Propagate fee leg merge to mirrors
          await propagateMergeToMirror(primaryFees[0].id, secondaryFees[0].id, session.user.id);
        }
      }

      // Sync all transfer legs to primary's date (synced date wins)
      // and note the secondary's original date in memo if different
      if (primary.transferGroupId && primary.date !== secondary.date) {
        const fmt = (d: string) => {
          const dt = new Date(d + 'T12:00:00');
          return dt.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
        };
        const annotation = `Transferred: ${fmt(secondary.date)}`;

        // Update all surviving legs: set date + append memo
        const survivingLegs = await db.select({
          id: transactions.id, memo: transactions.memo,
        }).from(transactions).where(and(
          eq(transactions.transferGroupId, primary.transferGroupId),
          eq(transactions.isDeleted, false),
        ));

        for (const leg of survivingLegs) {
          const cleanMemo = leg.memo
            ? leg.memo.replace(/\s*\|\s*Transferred:.*$/i, '').trim()
            : '';
          await db.update(transactions).set({
            date: primary.date,
            memo: cleanMemo ? `${cleanMemo} | ${annotation}` : annotation,
            updatedAt: new Date(),
          }).where(eq(transactions.id, leg.id));
        }
      }

      return NextResponse.json({ success: true, primaryId: primary.id, secondaryId: secondary.id });
    } catch (error) {
      return NextResponse.json({ error: `Merge failed: ${error}` }, { status: 500 });
    }
  }

  if (action === 'unmerge') {
    if (ids.length !== 1) {
      return NextResponse.json({ error: 'Unmerge requires exactly 1 primary transaction ID' }, { status: 400 });
    }

    const primaryId = ids[0];

    try {
      // Find merged secondaries
      const merged = await db
        .select()
        .from(transactions)
        .where(and(eq(transactions.mergedIntoId, primaryId), eq(transactions.isDeleted, true)));

      if (merged.length === 0) {
        return NextResponse.json({ error: 'No merged transactions found' }, { status: 404 });
      }

      const primary = await db.select().from(transactions).where(eq(transactions.id, primaryId)).then((r) => r[0]);

      // Move externalId back: primary → secondary (reverse of merge)
      // During merge, secondary's externalId was cleared and copied to primary.
      // During unmerge, move it back from primary to secondary.
      if (primary?.externalId) {
        const secondaryWithoutExtId = merged.find((m) => !m.externalId);
        if (secondaryWithoutExtId) {
          // Clear from primary first (unique index)
          const extId = primary.externalId;
          await db
            .update(transactions)
            .set({ externalId: null, updatedAt: new Date(), updatedBy: session.user.id })
            .where(eq(transactions.id, primaryId));
          // Set on secondary
          await db
            .update(transactions)
            .set({ externalId: extId, updatedAt: new Date() })
            .where(eq(transactions.id, secondaryWithoutExtId.id));
        }
      }

      // Collect all restored transaction IDs for mirror re-pairing later
      const allRestoredIds: string[] = merged.map((m) => m.id);

      // Restore secondaries
      await db
        .update(transactions)
        .set({
          isDeleted: false,
          deletedAt: null,
          mergedIntoId: null,
          updatedAt: new Date(),
          updatedBy: session.user.id,
        })
        .where(eq(transactions.mergedIntoId, primaryId));

      // Cascade unmerge to all sibling legs in the transfer group (dest legs + fee legs)
      if (primary?.transferGroupId) {
        const allGroupLegs = await db.select().from(transactions).where(and(
          eq(transactions.transferGroupId, primary.transferGroupId),
          eq(transactions.isDeleted, false),
        ));

        for (const leg of allGroupLegs) {
          if (leg.id === primaryId) continue; // already handled above
          const mergedSiblings = await db.select().from(transactions).where(and(
            eq(transactions.mergedIntoId, leg.id),
            eq(transactions.isDeleted, true),
          ));
          for (const ms of mergedSiblings) {
            allRestoredIds.push(ms.id);
            // Move externalId back if needed
            if (leg.externalId && !ms.externalId) {
              const extId = leg.externalId;
              await db.update(transactions).set({ externalId: null }).where(eq(transactions.id, leg.id));
              await db.update(transactions).set({ externalId: extId }).where(eq(transactions.id, ms.id));
            }
          }
          if (mergedSiblings.length > 0) {
            await db.update(transactions).set({
              isDeleted: false,
              deletedAt: null,
              mergedIntoId: null,
              updatedAt: new Date(),
              updatedBy: session.user.id,
            }).where(eq(transactions.mergedIntoId, leg.id));
          }
        }
      }

      // Propagate unmerge to mirrors in other budgets.
      // During merge, propagateMergeToMirror merged mirrors in the other budget.
      // Now we need to reverse that: find mirrors that were merged and restore them.
      for (const restoredId of allRestoredIds) {
        const [restored] = await db.select().from(transactions).where(eq(transactions.id, restoredId));
        if (!restored || !restored.mirrorTransactionId) continue;

        // Check if the mirror's partner has a merged transaction pointing to it
        const mirrorPartner = restored.mirrorTransactionId;
        const mergedMirrors = await db.select().from(transactions).where(and(
          eq(transactions.mergedIntoId, mirrorPartner),
          eq(transactions.isDeleted, true),
        ));

        for (const mm of mergedMirrors) {
          allRestoredIds.push(mm.id);
          // Move externalId back if needed
          const [partner] = await db.select().from(transactions).where(eq(transactions.id, mirrorPartner));
          if (partner?.externalId && !mm.externalId) {
            const extId = partner.externalId;
            await db.update(transactions).set({ externalId: null }).where(eq(transactions.id, mirrorPartner));
            await db.update(transactions).set({ externalId: extId }).where(eq(transactions.id, mm.id));
          }
          // Restore the merged mirror
          await db.update(transactions).set({
            isDeleted: false,
            deletedAt: null,
            mergedIntoId: null,
            updatedAt: new Date(),
            updatedBy: session.user.id,
          }).where(eq(transactions.id, mm.id));
        }
      }

      // Re-establish bidirectional mirror links for all restored transactions.
      // During merge, deletedMirror kept its mirrorTransactionId (original partner)
      // but the partner was repointed to the keepMirror. Now reverse: each restored
      // txn's mirrorTransactionId tells us its original partner — update partner to point back.
      for (const restoredId of allRestoredIds) {
        const [restored] = await db.select().from(transactions).where(eq(transactions.id, restoredId));
        if (!restored || !restored.mirrorTransactionId) continue;

        // Update the partner to point back to this restored transaction
        await db.update(transactions)
          .set({ mirrorTransactionId: restored.id, updatedAt: new Date() })
          .where(eq(transactions.id, restored.mirrorTransactionId));
      }
      const affectedGroupIds = new Set<string>();
      if (primary?.transferGroupId) affectedGroupIds.add(primary.transferGroupId);
      for (const m of merged) {
        if (m.transferGroupId) affectedGroupIds.add(m.transferGroupId);
      }
      for (const groupId of Array.from(affectedGroupIds)) {
        const legs = await db.select().from(transactions).where(and(
          eq(transactions.transferGroupId, groupId),
          eq(transactions.isDeleted, false),
        )).then((rows) => rows.filter((r) => !r.categoryId));

        if (legs.length > 0) {
          // Pick leg with highest origin priority as primary
          let bestLeg = legs[0];
          for (const leg of legs) {
            if (originPriority(leg.origin) > originPriority(bestLeg.origin)) {
              bestLeg = leg;
            } else if (originPriority(leg.origin) === originPriority(bestLeg.origin) && leg.externalId && !bestLeg.externalId) {
              bestLeg = leg;
            }
          }
          await db.update(transferGroups).set({ primaryLegId: bestLeg.id })
            .where(eq(transferGroups.id, groupId));
        }
      }

      return NextResponse.json({ success: true, restoredCount: merged.length });
    } catch (error) {
      return NextResponse.json({ error: `Unmerge failed: ${error}` }, { status: 500 });
    }
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
