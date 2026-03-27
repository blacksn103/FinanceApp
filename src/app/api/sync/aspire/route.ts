import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { syncConnections, financialAccounts } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';
import { syncAspire } from '@/lib/sync/aspire-sync';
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

  if (connection.provider !== 'aspire') {
    return NextResponse.json({ error: 'Not an Aspire connection' }, { status: 400 });
  }

  if (!process.env.ASPIRE_CLIENT_ID || !process.env.ASPIRE_CLIENT_SECRET) {
    return NextResponse.json({ error: 'ASPIRE_CLIENT_ID and ASPIRE_CLIENT_SECRET not set' }, { status: 500 });
  }

  const config = connection.config as {
    aspireAccountId?: string;
    syncStartDate?: string;
    currency?: string;
  };

  if (!config.aspireAccountId) {
    return NextResponse.json({ error: 'aspireAccountId not configured' }, { status: 400 });
  }

  // Get account currency if not in config
  let currency = config.currency;
  if (!currency) {
    const [acc] = await db
      .select({ currency: financialAccounts.currency })
      .from(financialAccounts)
      .where(eq(financialAccounts.id, connection.accountId))
      .limit(1);
    currency = acc?.currency || 'USD';
  }

  try {
    const result = await syncAspire(
      connection.id,
      connection.accountId,
      connection.budgetId,
      config.aspireAccountId,
      getEffectiveStartDate(connection.lastSyncAt, config.syncStartDate, fullSync === true, 3),
      currency,
      session.user.id,
    );

    return NextResponse.json(result);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    console.error('Aspire sync error:', msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
