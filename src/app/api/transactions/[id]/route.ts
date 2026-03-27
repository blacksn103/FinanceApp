import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { transactions } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';
import { updateMirrorTransaction, deleteMirrorTransaction } from '@/lib/mirror-transactions';

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const body = await request.json();

  const updateData: Record<string, unknown> = {};
  if (body.date !== undefined) updateData.date = body.date;
  if (body.payee !== undefined) updateData.payee = body.payee;
  if (body.memo !== undefined) updateData.memo = body.memo;
  if (body.amount !== undefined) updateData.amount = body.amount;
  if (body.currency !== undefined) updateData.currency = body.currency;
  if (body.categoryId !== undefined) updateData.categoryId = body.categoryId;
  if (body.status !== undefined) updateData.status = body.status;
  if (body.project !== undefined) updateData.project = body.project;
  if (body.client !== undefined) updateData.client = body.client;
  updateData.updatedBy = session.user.id;

  // Auto-approve: when a category is set on a pending transaction, mark as cleared
  if (body.categoryId && body.status === undefined) {
    const [existing] = await db
      .select({ status: transactions.status })
      .from(transactions)
      .where(eq(transactions.id, id))
      .limit(1);
    if (existing?.status === 'pending') {
      updateData.status = 'cleared';
    }
  }

  const [updated] = await db
    .update(transactions)
    .set(updateData)
    .where(eq(transactions.id, id))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Propagate to mirror transaction
  await updateMirrorTransaction(id, updateData);

  return NextResponse.json(updated);
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;

  // Soft delete
  const [deleted] = await db
    .update(transactions)
    .set({
      isDeleted: true,
      deletedAt: new Date(),
      updatedBy: session.user.id,
    })
    .where(eq(transactions.id, id))
    .returning();

  if (!deleted) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Propagate deletion to mirror transaction
  await deleteMirrorTransaction(id, session.user.id);

  return NextResponse.json({ success: true });
}
