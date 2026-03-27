import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { categoryGroups, categories } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession, checkBudgetAccess } from '@/lib/auth-utils';

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const budgetId = request.nextUrl.searchParams.get('budgetId');
  if (!budgetId) {
    return NextResponse.json({ error: 'budgetId required' }, { status: 400 });
  }

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const groups = await db
    .select()
    .from(categoryGroups)
    .where(eq(categoryGroups.budgetId, budgetId))
    .orderBy(categoryGroups.sortOrder);

  const cats = await db
    .select()
    .from(categories)
    .where(eq(categories.budgetId, budgetId))
    .orderBy(categories.sortOrder);

  const result = groups.map((group) => ({
    ...group,
    categories: cats.filter((c) => c.groupId === group.id),
  }));

  return NextResponse.json(result);
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const { budgetId, groupId, name, type } = body;

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const [cat] = await db
    .insert(categories)
    .values({ groupId, budgetId, name, type })
    .returning();

  return NextResponse.json(cat, { status: 201 });
}
