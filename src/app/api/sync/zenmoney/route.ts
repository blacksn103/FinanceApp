import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { syncConnections, financialAccounts } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';
import { syncZenmoney } from '@/lib/sync/zenmoney-sync';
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

  const [connection] = await db
    .select()
    .from(syncConnections)
    .where(eq(syncConnections.id, connectionId))
    .limit(1);

  if (!connection) {
    return NextResponse.json({ error: 'Connection not found' }, { status: 404 });
  }

  if (connection.provider !== 'zenmoney') {
    return NextResponse.json({ error: 'Not a Zenmoney connection' }, { status: 400 });
  }

  if (!process.env.ZENMONEY_TOKEN) {
    return NextResponse.json({ error: 'ZENMONEY_TOKEN not set in .env' }, { status: 500 });
  }

  const config = connection.config as {
    zenmoneyAccountId?: string;
    syncStartDate?: string;
  };

  if (!config.zenmoneyAccountId) {
    return NextResponse.json({ error: 'Zenmoney Account ID not configured' }, { status: 400 });
  }

  // Get account currency
  const [acc] = await db
    .select({ currency: financialAccounts.currency })
    .from(financialAccounts)
    .where(eq(financialAccounts.id, connection.accountId))
    .limit(1);
  const currency = acc?.currency || 'RUB';

  try {
    const result = await syncZenmoney(
      connection.id,
      connection.accountId,
      connection.budgetId,
      config.zenmoneyAccountId,
      getEffectiveStartDate(connection.lastSyncAt, config.syncStartDate, fullSync === true, 3),
      currency,
      session.user.id,
    );

    return NextResponse.json(result);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    console.error('Zenmoney sync error:', msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
