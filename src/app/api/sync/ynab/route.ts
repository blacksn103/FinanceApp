import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { syncConnections, financialAccounts } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';
import { syncYnab } from '@/lib/sync/ynab-sync';
import { getEffectiveStartDate } from '@/lib/sync/sync-utils';

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { connectionId, fullSync } = await request.json();
  if (!connectionId) {
    return NextResponse.json({ error: 'connectionId required' }, { status: 400 });
  }

  // Look up connection
  const [connection] = await db
    .select()
    .from(syncConnections)
    .where(eq(syncConnections.id, connectionId))
    .limit(1);

  if (!connection) {
    return NextResponse.json({ error: 'Connection not found' }, { status: 404 });
  }

  if (connection.provider !== 'ynab') {
    return NextResponse.json({ error: 'Not a YNAB connection' }, { status: 400 });
  }

  if (!process.env.YNAB_TOKEN) {
    return NextResponse.json({ error: 'YNAB_TOKEN not set in .env' }, { status: 500 });
  }

  const config = connection.config as {
    ynabBudgetId?: string;
    ynabAccountId?: string;
    syncStartDate?: string;
    currency?: string;
  };

  if (!config.ynabBudgetId || !config.ynabAccountId) {
    return NextResponse.json({ error: 'YNAB budget/account ID not configured' }, { status: 400 });
  }

  // Get account currency if not in config
  let currency = config.currency;
  if (!currency) {
    const [acc] = await db
      .select({ currency: financialAccounts.currency })
      .from(financialAccounts)
      .where(eq(financialAccounts.id, connection.accountId))
      .limit(1);
    currency = acc?.currency || 'EUR';
  }

  try {
    const result = await syncYnab(
      connection.id,
      connection.accountId,
      connection.budgetId,
      config.ynabBudgetId,
      config.ynabAccountId,
      getEffectiveStartDate(connection.lastSyncAt, config.syncStartDate, fullSync === true, 30),
      currency,
      session.user.id,
    );

    return NextResponse.json(result);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    console.error('YNAB sync error:', msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
