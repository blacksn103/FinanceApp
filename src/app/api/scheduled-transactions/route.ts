import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { scheduledTransactions, categories } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import { getSession, checkBudgetAccess } from '@/lib/auth-utils';

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const params = request.nextUrl.searchParams;
  const budgetId = params.get('budgetId');
  const accountId = params.get('accountId');

  if (!budgetId) return NextResponse.json({ error: 'budgetId required' }, { status: 400 });

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const conditions = [
    eq(scheduledTransactions.budgetId, budgetId),
    eq(scheduledTransactions.isActive, true),
  ];
  if (accountId) conditions.push(eq(scheduledTransactions.accountId, accountId));

  const rows = await db
    .select({
      id: scheduledTransactions.id,
      budgetId: scheduledTransactions.budgetId,
      accountId: scheduledTransactions.accountId,
      payee: scheduledTransactions.payee,
      memo: scheduledTransactions.memo,
      amount: scheduledTransactions.amount,
      currency: scheduledTransactions.currency,
      categoryId: scheduledTransactions.categoryId,
      categoryName: categories.name,
      project: scheduledTransactions.project,
      frequency: scheduledTransactions.frequency,
      nextDate: scheduledTransactions.nextDate,
      isActive: scheduledTransactions.isActive,
      createdAt: scheduledTransactions.createdAt,
    })
    .from(scheduledTransactions)
    .leftJoin(categories, eq(scheduledTransactions.categoryId, categories.id))
    .where(and(...conditions))
    .orderBy(scheduledTransactions.nextDate);

  return NextResponse.json(rows);
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json();
  const { budgetId, accountId, payee, memo, amount, currency, categoryId, project, client, frequency, nextDate } = body;

  if (!budgetId || !accountId || amount === undefined || !currency || !frequency || !nextDate) {
    return NextResponse.json({ error: 'budgetId, accountId, amount, currency, frequency, nextDate required' }, { status: 400 });
  }

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const [row] = await db.insert(scheduledTransactions).values({
    budgetId,
    accountId,
    payee,
    memo,
    amount,
    currency,
    categoryId: categoryId || null,
    project: project || null,
    client: client || null,
    frequency,
    nextDate,
    createdBy: session.user.id,
  }).returning();

  return NextResponse.json(row, { status: 201 });
}
