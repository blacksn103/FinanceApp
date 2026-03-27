import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { categories, transactions } from '@/db/schema';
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
  if (body.sortOrder !== undefined) updateData.sortOrder = body.sortOrder;

  const [updated] = await db
    .update(categories)
    .set(updateData)
    .where(eq(categories.id, id))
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

  // Don't allow deleting system categories
  const [cat] = await db.select().from(categories).where(eq(categories.id, id)).limit(1);
  if (cat?.isSystem) {
    return NextResponse.json({ error: 'Cannot delete system category' }, { status: 400 });
  }

  // Nullify categoryId on transactions that reference this category
  await db.update(transactions).set({ categoryId: null }).where(eq(transactions.categoryId, id));
  await db.delete(categories).where(eq(categories.id, id));

  return NextResponse.json({ success: true });
}
