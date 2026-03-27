import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { accountMirrorLinks, financialAccounts, budgets } from '@/db/schema';
import { eq, or, and, inArray } from 'drizzle-orm';
import { getSession, getUserBudgets } from '@/lib/auth-utils';
import { alias } from 'drizzle-orm/pg-core';

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function GET(_request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const userBudgets = await getUserBudgets(session.user.id, session.user.role);
  const budgetIds = userBudgets.map((b) => b.id);

  if (budgetIds.length === 0) {
    return NextResponse.json([]);
  }

  const accountA = alias(financialAccounts, 'account_a');
  const accountB = alias(financialAccounts, 'account_b');
  const budgetA = alias(budgets, 'budget_a');
  const budgetB = alias(budgets, 'budget_b');

  const links = await db
    .select({
      id: accountMirrorLinks.id,
      budgetAId: accountMirrorLinks.budgetAId,
      accountAId: accountMirrorLinks.accountAId,
      budgetBId: accountMirrorLinks.budgetBId,
      accountBId: accountMirrorLinks.accountBId,
      isActive: accountMirrorLinks.isActive,
      createdAt: accountMirrorLinks.createdAt,
      accountAName: accountA.name,
      accountACurrency: accountA.currency,
      accountBName: accountB.name,
      accountBCurrency: accountB.currency,
      budgetAName: budgetA.name,
      budgetBName: budgetB.name,
    })
    .from(accountMirrorLinks)
    .leftJoin(accountA, eq(accountMirrorLinks.accountAId, accountA.id))
    .leftJoin(accountB, eq(accountMirrorLinks.accountBId, accountB.id))
    .leftJoin(budgetA, eq(accountMirrorLinks.budgetAId, budgetA.id))
    .leftJoin(budgetB, eq(accountMirrorLinks.budgetBId, budgetB.id))
    .where(
      and(
        eq(accountMirrorLinks.isActive, true),
        or(
          inArray(accountMirrorLinks.budgetAId, budgetIds),
          inArray(accountMirrorLinks.budgetBId, budgetIds),
        ),
      ),
    );

  return NextResponse.json(links);
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const { budgetAId, accountAId, budgetBId, accountBId } = body;

  if (!budgetAId || !accountAId || !budgetBId || !accountBId) {
    return NextResponse.json(
      { error: 'budgetAId, accountAId, budgetBId, accountBId required' },
      { status: 400 },
    );
  }

  if (budgetAId === budgetBId) {
    return NextResponse.json(
      { error: 'Mirror links must be between different budgets' },
      { status: 400 },
    );
  }

  // Validate same currency
  const [accA] = await db
    .select()
    .from(financialAccounts)
    .where(eq(financialAccounts.id, accountAId))
    .limit(1);
  const [accB] = await db
    .select()
    .from(financialAccounts)
    .where(eq(financialAccounts.id, accountBId))
    .limit(1);

  if (!accA || !accB) {
    return NextResponse.json({ error: 'Account not found' }, { status: 404 });
  }

  if (accA.currency !== accB.currency) {
    return NextResponse.json(
      { error: `Accounts must have the same currency (${accA.currency} ≠ ${accB.currency})` },
      { status: 400 },
    );
  }

  // Check neither account is already in an active mirror link
  const existing = await db
    .select()
    .from(accountMirrorLinks)
    .where(
      and(
        eq(accountMirrorLinks.isActive, true),
        or(
          eq(accountMirrorLinks.accountAId, accountAId),
          eq(accountMirrorLinks.accountBId, accountAId),
          eq(accountMirrorLinks.accountAId, accountBId),
          eq(accountMirrorLinks.accountBId, accountBId),
        ),
      ),
    )
    .limit(1);

  if (existing.length > 0) {
    return NextResponse.json(
      { error: 'One of these accounts is already in a mirror link' },
      { status: 400 },
    );
  }

  const [link] = await db
    .insert(accountMirrorLinks)
    .values({ budgetAId, accountAId, budgetBId, accountBId })
    .returning();

  return NextResponse.json(link, { status: 201 });
}

export async function DELETE(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const id = request.nextUrl.searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'id required' }, { status: 400 });
  }

  await db
    .update(accountMirrorLinks)
    .set({ isActive: false, updatedAt: new Date() })
    .where(eq(accountMirrorLinks.id, id));

  return NextResponse.json({ success: true });
}
