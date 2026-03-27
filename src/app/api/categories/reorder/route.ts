import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { categories } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const { order } = body as { order: Array<{ id: string; sortOrder: number; groupId?: string }> };

  for (const item of order) {
    const updateData: Record<string, unknown> = { sortOrder: item.sortOrder };
    if (item.groupId) updateData.groupId = item.groupId;
    await db.update(categories).set(updateData).where(eq(categories.id, item.id));
  }

  return NextResponse.json({ success: true });
}
