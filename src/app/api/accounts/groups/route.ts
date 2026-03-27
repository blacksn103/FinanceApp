import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { accountGroups } from '@/db/schema';
import { getSession, checkBudgetAccess } from '@/lib/auth-utils';

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const { budgetId, name, type } = body;

  if (!budgetId || !name || !type) {
    return NextResponse.json({ error: 'budgetId, name, and type are required' }, { status: 400 });
  }

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const [group] = await db
    .insert(accountGroups)
    .values({ budgetId, name, type })
    .returning();

  return NextResponse.json(group, { status: 201 });
}
