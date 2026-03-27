import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { syncConnections, financialAccounts } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';
import { syncTbank } from '@/lib/sync/tbank-sync';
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

  if (connection.provider !== 'tbank') {
    return NextResponse.json({ error: 'Not a TBank connection' }, { status: 400 });
  }

  const config = connection.config as {
    tbankAccountNumber?: string;
    syncStartDate?: string;
    currency?: string;
  };

  const apiToken = process.env.TBANK_TOKEN;
  if (!apiToken) {
    return NextResponse.json({ error: 'TBANK_TOKEN not set in environment' }, { status: 500 });
  }

  if (!config.tbankAccountNumber) {
    return NextResponse.json({ error: 'tbankAccountNumber not configured' }, { status: 400 });
  }

  let currency = config.currency;
  if (!currency) {
    const [acc] = await db
      .select({ currency: financialAccounts.currency })
      .from(financialAccounts)
      .where(eq(financialAccounts.id, connection.accountId))
      .limit(1);
    currency = acc?.currency || 'RUB';
  }

  try {
    const result = await syncTbank(
      connection.id,
      connection.accountId,
      connection.budgetId,
      config.tbankAccountNumber,
      getEffectiveStartDate(connection.lastSyncAt, config.syncStartDate, fullSync === true, 3),
      currency,
      session.user.id,
      apiToken,
    );

    return NextResponse.json(result);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    console.error('TBank sync error:', msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
