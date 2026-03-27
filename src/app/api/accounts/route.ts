import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { financialAccounts, accountGroups, transactions, budgets, syncConnections } from '@/db/schema';
import { eq, and, sql } from 'drizzle-orm';
import { getSession, checkBudgetAccess } from '@/lib/auth-utils';
import { getRatesForMonth, convertCurrency } from '@/lib/exchange-rates';
import { getOrCreateSystemCategory } from '@/lib/system-categories';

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

  // Get account groups with accounts
  const groups = await db
    .select()
    .from(accountGroups)
    .where(eq(accountGroups.budgetId, budgetId))
    .orderBy(accountGroups.sortOrder, accountGroups.createdAt);

  const accounts = await db
    .select()
    .from(financialAccounts)
    .where(and(
      eq(financialAccounts.budgetId, budgetId),
      eq(financialAccounts.isArchived, false),
    ))
    .orderBy(financialAccounts.sortOrder, financialAccounts.createdAt);

  // Get balances per account per currency
  const balances = await db
    .select({
      accountId: transactions.accountId,
      currency: transactions.currency,
      balance: sql<number>`sum(${transactions.amount})`.as('balance'),
    })
    .from(transactions)
    .where(and(
      eq(transactions.budgetId, budgetId),
      eq(transactions.isDeleted, false),
      sql`${transactions.splitParentId} IS NULL`,
    ))
    .groupBy(transactions.accountId, transactions.currency);

  // Get budget default currency
  const [budget] = await db
    .select({ defaultCurrency: budgets.defaultCurrency })
    .from(budgets)
    .where(eq(budgets.id, budgetId))
    .limit(1);

  const budgetCurrency = budget?.defaultCurrency || 'EUR';

  // Get exchange rates for current month
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const rates = await getRatesForMonth(currentMonth);

  // Count transactions needing attention per account:
  // pending status OR no category (excluding transfers)
  const attentionCounts = await db
    .select({
      accountId: transactions.accountId,
      count: sql<number>`count(*)`.as('count'),
    })
    .from(transactions)
    .where(and(
      eq(transactions.budgetId, budgetId),
      eq(transactions.isDeleted, false),
      sql`${transactions.splitParentId} IS NULL`,
      sql`${transactions.transferGroupId} IS NULL`,
      sql`(${transactions.status} = 'pending' OR ${transactions.categoryId} IS NULL)`,
    ))
    .groupBy(transactions.accountId);

  const attentionMap = new Map<string, number>();
  for (const a of attentionCounts) {
    attentionMap.set(a.accountId, Number(a.count));
  }

  // Check which accounts have sync connections
  const syncs = await db
    .select({
      accountId: syncConnections.accountId,
      provider: syncConnections.provider,
      connectionId: syncConnections.id,
      lastSyncAt: syncConnections.lastSyncAt,
    })
    .from(syncConnections)
    .where(eq(syncConnections.budgetId, budgetId));
  const syncMap = new Map<string, { provider: string; connectionId: string; lastSyncAt: Date | null }>();
  for (const s of syncs) {
    syncMap.set(s.accountId, { provider: s.provider, connectionId: s.connectionId, lastSyncAt: s.lastSyncAt });
  }

  // Build response
  const balanceMap = new Map<string, Array<{ currency: string; balance: number }>>();
  for (const b of balances) {
    const arr = balanceMap.get(b.accountId) || [];
    arr.push({ currency: b.currency, balance: Number(b.balance) });
    balanceMap.set(b.accountId, arr);
  }

  const result = groups.map((group) => ({
    ...group,
    accounts: accounts
      .filter((a) => a.groupId === group.id)
      .map((account) => {
        const accBalances = balanceMap.get(account.id) || [];
        // Sum native currency balance (should be just one currency per account)
        const nativeBalance = accBalances.reduce((s, b) => s + b.balance, 0);
        const nativeCurrency = account.currency;
        // Convert to budget currency
        const budgetBalance = convertCurrency(nativeBalance, nativeCurrency, budgetCurrency, rates);
        return {
          ...account,
          balances: accBalances,
          nativeBalance,
          nativeCurrency,
          budgetBalance,
          budgetCurrency,
          attentionCount: attentionMap.get(account.id) || 0,
          syncProvider: syncMap.get(account.id)?.provider || null,
          syncConnectionId: syncMap.get(account.id)?.connectionId || null,
          lastSyncAt: syncMap.get(account.id)?.lastSyncAt?.toISOString() || null,
        };
      }),
  }));

  return NextResponse.json(result);
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const { budgetId, groupId, name, isLoanAccount, note, startingBalance, currency } = body;

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const [account] = await db
    .insert(financialAccounts)
    .values({
      budgetId,
      groupId,
      name,
      currency: currency || 'USD',
      isLoanAccount: isLoanAccount || false,
      note,
    })
    .returning();

  // Always create a Starting Balance transaction (defaults to 0)
  const acctCurrency = currency || 'USD';
  const sbCategoryId = await getOrCreateSystemCategory(budgetId, 'Starting Balance', 'income');
  await db.insert(transactions).values({
    budgetId,
    accountId: account.id,
    date: new Date().toISOString().split('T')[0],
    payee: 'Starting Balance',
    amount: startingBalance || 0,
    currency: acctCurrency,
    categoryId: sbCategoryId,
    status: 'cleared',
    origin: 'manual',
    createdBy: session.user.id,
  });

  return NextResponse.json(account, { status: 201 });
}
