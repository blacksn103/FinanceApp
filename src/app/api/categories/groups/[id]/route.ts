import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { categoryGroups, categories, transactions } from '@/db/schema';
import { eq, inArray } from 'drizzle-orm';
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
  const { name } = body;

  const [updated] = await db
    .update(categoryGroups)
    .set({ name })
    .where(eq(categoryGroups.id, id))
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

  // Nullify categoryId on transactions that reference categories in this group
  const groupCats = await db.select({ id: categories.id }).from(categories).where(eq(categories.groupId, id));
  const catIds = groupCats.map((c) => c.id);
  if (catIds.length > 0) {
    await db.update(transactions).set({ categoryId: null }).where(inArray(transactions.categoryId, catIds));
  }

  // Cascade delete will handle child categories
  await db.delete(categoryGroups).where(eq(categoryGroups.id, id));

  return NextResponse.json({ success: true });
}
