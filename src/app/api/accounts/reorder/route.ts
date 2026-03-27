import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { financialAccounts, accountGroups } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { type, order } = await request.json();

  if (!type || !Array.isArray(order)) {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }

  if (type === 'groups') {
    for (const item of order) {
      await db.update(accountGroups)
        .set({ sortOrder: item.sortOrder })
        .where(eq(accountGroups.id, item.id));
    }
  } else if (type === 'accounts') {
    for (const item of order) {
      await db.update(financialAccounts)
        .set({ sortOrder: item.sortOrder })
        .where(eq(financialAccounts.id, item.id));
    }
  } else {
    return NextResponse.json({ error: 'Invalid type' }, { status: 400 });
  }

  return NextResponse.json({ success: true });
}
