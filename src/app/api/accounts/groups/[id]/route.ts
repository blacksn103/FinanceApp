import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { accountGroups, financialAccounts, transactions } from '@/db/schema';
import { eq, sql } from 'drizzle-orm';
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
  if (body.type !== undefined) updateData.type = body.type;
  if (body.sortOrder !== undefined) updateData.sortOrder = body.sortOrder;

  const [updated] = await db
    .update(accountGroups)
    .set(updateData)
    .where(eq(accountGroups.id, id))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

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

  // Delete all accounts in this group (and their transactions)
  const accounts = await db
    .select({ id: financialAccounts.id })
    .from(financialAccounts)
    .where(eq(financialAccounts.groupId, id));

  for (const acc of accounts) {
    await db.delete(transactions).where(eq(transactions.accountId, acc.id));
    await db.delete(financialAccounts).where(eq(financialAccounts.id, acc.id));
  }

  await db.delete(accountGroups).where(eq(accountGroups.id, id));
  return NextResponse.json({ success: true });
}
