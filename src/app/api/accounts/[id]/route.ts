import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { financialAccounts } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';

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
  if (body.name !== undefined) updateData.name = body.name;
  if (body.groupId !== undefined) updateData.groupId = body.groupId;
  if (body.isLoanAccount !== undefined) updateData.isLoanAccount = body.isLoanAccount;
  if (body.note !== undefined) updateData.note = body.note;
  if (body.isArchived !== undefined) updateData.isArchived = body.isArchived;
  if (body.sortOrder !== undefined) updateData.sortOrder = body.sortOrder;
  updateData.updatedAt = new Date();

  const [updated] = await db
    .update(financialAccounts)
    .set(updateData)
    .where(eq(financialAccounts.id, id))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  return NextResponse.json(updated);
}

// DELETE always soft-deletes (archives). No permanent delete.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;

  const [archived] = await db
    .update(financialAccounts)
    .set({ isArchived: true, updatedAt: new Date() })
    .where(eq(financialAccounts.id, id))
    .returning();

  if (!archived) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  return NextResponse.json({ success: true });
}
