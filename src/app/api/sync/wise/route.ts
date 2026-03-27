import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { syncConnections, financialAccounts } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';
import { syncWise } from '@/lib/sync/wise-sync';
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

  if (connection.provider !== 'wise') {
    return NextResponse.json({ error: 'Not a Wise connection' }, { status: 400 });
  }

  const config = connection.config as {
    wiseProfileId?: number;
    wiseBalanceId?: number;
    syncStartDate?: string;
  };

  const apiToken = process.env.WISE_API_TOKEN;
  if (!apiToken) {
    return NextResponse.json({ error: 'WISE_API_TOKEN not set' }, { status: 500 });
  }

  if (!config.wiseProfileId || !config.wiseBalanceId) {
    return NextResponse.json({ error: 'Wise profile/balance not configured' }, { status: 400 });
  }

  const [acc] = await db
    .select({ currency: financialAccounts.currency })
    .from(financialAccounts)
    .where(eq(financialAccounts.id, connection.accountId!))
    .limit(1);
  const currency = acc?.currency || 'USD';

  try {
    const result = await syncWise(
      connection.id,
      connection.accountId!,
      connection.budgetId,
      config.wiseProfileId,
      config.wiseBalanceId,
      getEffectiveStartDate(connection.lastSyncAt, config.syncStartDate, fullSync === true, 3),
      currency,
      session.user.id,
      apiToken,
    );

    return NextResponse.json(result);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    console.error('Wise sync error:', msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
