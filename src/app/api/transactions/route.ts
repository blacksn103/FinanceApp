import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { transactions, categories, financialAccounts, scheduledTransactions } from '@/db/schema';
import { eq, and, sql, desc, gte, lte, inArray } from 'drizzle-orm';
import { getSession, checkBudgetAccess } from '@/lib/auth-utils';
import { findMirrorLink, createMirrorTransaction } from '@/lib/mirror-transactions';
import { materializeScheduled, addOneMonth } from '@/lib/materialize-scheduled';

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const params = request.nextUrl.searchParams;
  const budgetId = params.get('budgetId');
  const accountId = params.get('accountId');
  const accountIds = params.get('accountIds'); // comma-separated for multi-account filter
  const from = params.get('from');
  const to = params.get('to');
  const page = parseInt(params.get('page') || '1');
  const limit = parseInt(params.get('limit') || '50');
  const search = params.get('search');
  const searchField = params.get('searchField'); // 'payee' | 'category' | 'memo' | 'project' | null (all)
  const uncategorized = params.get('uncategorized'); // '1' = only uncategorized non-transfer txns

  if (!budgetId) {
    return NextResponse.json({ error: 'budgetId required' }, { status: 400 });
  }

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Materialize any due scheduled transactions for this account on-demand
  if (accountId && page === 1) {
    try {
      await materializeScheduled(accountId, budgetId, session.user.id);
    } catch (err) {
      console.error('[transactions GET] materialize error:', err);
    }
  }

  const conditions = [
    eq(transactions.budgetId, budgetId),
    eq(transactions.isDeleted, false),
    sql`${transactions.splitParentId} IS NULL`,
  ];

  if (accountId) {
    conditions.push(eq(transactions.accountId, accountId));
  } else if (accountIds) {
    const ids = accountIds.split(',').filter(Boolean);
    if (ids.length > 0) conditions.push(inArray(transactions.accountId, ids));
  }
  if (from) conditions.push(gte(transactions.date, from));
  if (to) conditions.push(lte(transactions.date, to));
  if (search) {
    const pattern = `%${search}%`;
    if (searchField === 'payee') {
      conditions.push(sql`COALESCE(${transactions.payee}, '') ILIKE ${pattern}`);
    } else if (searchField === 'category') {
      conditions.push(sql`COALESCE(${categories.name}, '') ILIKE ${pattern}`);
    } else if (searchField === 'memo') {
      conditions.push(sql`COALESCE(${transactions.memo}, '') ILIKE ${pattern}`);
    } else if (searchField === 'project') {
      conditions.push(sql`COALESCE(${transactions.project}, '') ILIKE ${pattern}`);
    } else {
      conditions.push(
        sql`(COALESCE(${transactions.payee}, '') ILIKE ${pattern} OR COALESCE(${transactions.memo}, '') ILIKE ${pattern} OR COALESCE(${categories.name}, '') ILIKE ${pattern} OR COALESCE(${transactions.project}, '') ILIKE ${pattern})`
      );
    }
  }
  if (uncategorized === '1') {
    conditions.push(sql`${transactions.categoryId} IS NULL`);
    conditions.push(sql`${transactions.transferGroupId} IS NULL`);
  }
  const needsAttention = params.get('needsAttention'); // '1' = pending OR uncategorized non-transfer
  if (needsAttention === '1') {
    conditions.push(sql`(${transactions.status} = 'pending' OR (${transactions.categoryId} IS NULL AND ${transactions.transferGroupId} IS NULL))`);
  }

  const offset = (page - 1) * limit;

  const result = await db
    .select({
      id: transactions.id,
      budgetId: transactions.budgetId,
      accountId: transactions.accountId,
      accountName: financialAccounts.name,
      date: transactions.date,
      payee: transactions.payee,
      memo: transactions.memo,
      amount: transactions.amount,
      currency: transactions.currency,
      amountInBudgetCurrency: transactions.amountInBudgetCurrency,
      categoryId: transactions.categoryId,
      categoryName: categories.name,
      status: transactions.status,
      isSplitParent: transactions.isSplitParent,
      transferGroupId: transactions.transferGroupId,
      externalId: transactions.externalId,
      mirrorTransactionId: transactions.mirrorTransactionId,
      origin: transactions.origin,
      project: transactions.project,
      client: transactions.client,
      createdAt: transactions.createdAt,
    })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(financialAccounts, eq(transactions.accountId, financialAccounts.id))
    .where(and(...conditions))
    .orderBy(desc(transactions.date), desc(transactions.amount), desc(transactions.createdAt))
    .limit(limit)
    .offset(offset);

  // Count total (always join categories since search conditions may reference it)
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)` })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(...conditions));

  // Resolve transfer destination account names
  const transferGroupIds = result
    .filter((r) => r.transferGroupId)
    .map((r) => r.transferGroupId as string);

  // Map: txnId → sibling account name (for transfer display)
  let transferAccountByTxnId = new Map<string, string>();
  if (transferGroupIds.length > 0) {
    // Find all legs in these transfer groups
    const allLegs = await db
      .select({
        id: transactions.id,
        transferGroupId: transactions.transferGroupId,
        accountId: transactions.accountId,
        accountName: financialAccounts.name,
      })
      .from(transactions)
      .innerJoin(financialAccounts, eq(transactions.accountId, financialAccounts.id))
      .where(and(
        inArray(transactions.transferGroupId, transferGroupIds),
        eq(transactions.isDeleted, false),
      ));

    // For each result transaction, find its sibling (other leg in same group)
    const resultIdSet = new Set(result.map((r) => r.id));
    for (const r of result) {
      if (!r.transferGroupId) continue;
      const sibling = allLegs.find(
        (l) => l.transferGroupId === r.transferGroupId && l.accountId !== r.accountId && !resultIdSet.has(l.id),
      ) || allLegs.find(
        (l) => l.transferGroupId === r.transferGroupId && l.id !== r.id,
      );
      if (sibling) {
        transferAccountByTxnId.set(r.id, sibling.accountName);
      }
    }
  }

  // Check which transactions have merged children
  const resultIds = result.map((r) => r.id);
  let mergedIntoSet = new Set<string>();
  if (resultIds.length > 0) {
    const mergedChildren = await db
      .select({ mergedIntoId: transactions.mergedIntoId })
      .from(transactions)
      .where(and(
        inArray(transactions.mergedIntoId, resultIds),
        eq(transactions.isDeleted, true),
      ));
    for (const m of mergedChildren) {
      if (m.mergedIntoId) mergedIntoSet.add(m.mergedIntoId);
    }
  }

  const data = result.map((r) => ({
    ...r,
    transferAccountName: r.transferGroupId
      ? transferAccountByTxnId.get(r.id) || null
      : null,
    hasMerged: mergedIntoSet.has(r.id),
    origin: r.origin || 'manual',
  }));

  return NextResponse.json({
    data,
    total: Number(count),
    page,
    limit,
    totalPages: Math.ceil(Number(count) / limit),
  });
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const {
    budgetId, accountId, date, payee, memo,
    amount, currency, categoryId, status,
    project, client, amountInBudgetCurrency, exchangeRateUsed,
    repeatInterval, // 'monthly' | null — if set, creates a scheduled template
  } = body;

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const today = new Date().toISOString().split('T')[0];
  const isFuture = date > today;

  // If future-dated: always create a scheduled_transaction template (no real transaction yet)
  if (isFuture) {
    const frequency = repeatInterval || 'once';
    const [scheduled] = await db.insert(scheduledTransactions).values({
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
      nextDate: date,
      createdBy: session.user.id,
    }).returning();
    return NextResponse.json({ transaction: null, scheduledTransaction: scheduled }, { status: 201 });
  }

  // Past/today with repeatInterval: create real transaction + scheduled template for next recurrence
  let scheduledTransaction = null;
  if (repeatInterval === 'monthly') {
    const nextDateStr = addOneMonth(date);
    if (nextDateStr <= today) {
      return NextResponse.json(
        { error: 'Cannot create monthly repeat: next occurrence would be in the past' },
        { status: 400 },
      );
    }
    const [scheduled] = await db.insert(scheduledTransactions).values({
      budgetId,
      accountId,
      payee,
      memo,
      amount,
      currency,
      categoryId: categoryId || null,
      project: project || null,
      client: client || null,
      frequency: 'monthly',
      nextDate: nextDateStr,
      createdBy: session.user.id,
    }).returning();
    scheduledTransaction = scheduled;
  }

  const [txn] = await db
    .insert(transactions)
    .values({
      budgetId,
      accountId,
      date,
      payee,
      memo,
      amount,
      currency,
      categoryId,
      status: status || 'pending',
      project,
      client,
      amountInBudgetCurrency,
      exchangeRateUsed,
      origin: 'manual',
      scheduledTransactionId: scheduledTransaction?.id || null,
      createdBy: session.user.id,
    })
    .returning();

  // Mirror to linked account if applicable
  const mirrorLink = await findMirrorLink(txn.accountId);
  if (mirrorLink) {
    await createMirrorTransaction(txn, mirrorLink);
  }

  if (scheduledTransaction) {
    return NextResponse.json({ transaction: txn, scheduledTransaction }, { status: 201 });
  }
  return NextResponse.json(txn, { status: 201 });
}
