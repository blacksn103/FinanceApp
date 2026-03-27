import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { syncConnections, financialAccounts } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';
import { syncMercury } from '@/lib/sync/mercury-sync';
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

  if (connection.provider !== 'mercury') {
    return NextResponse.json({ error: 'Not a Mercury connection' }, { status: 400 });
  }

  const config = connection.config as {
    mercuryAccountId?: string;
    mercuryEntity?: 'primary' | 'secondary';
    syncStartDate?: string;
    currency?: string;
  };

  const apiKey = config.mercuryEntity === 'secondary'
    ? process.env.MERCURY_API_KEY_2
    : process.env.MERCURY_API_KEY_1;

  if (!apiKey) {
    const envVar = config.mercuryEntity === 'secondary' ? 'MERCURY_API_KEY_2' : 'MERCURY_API_KEY_1';
    return NextResponse.json({ error: `${envVar} not set` }, { status: 500 });
  }

  if (!config.mercuryAccountId) {
    return NextResponse.json({ error: 'mercuryAccountId not configured' }, { status: 400 });
  }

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
    const result = await syncMercury(
      connection.id,
      connection.accountId,
      connection.budgetId,
      config.mercuryAccountId,
      getEffectiveStartDate(connection.lastSyncAt, config.syncStartDate, fullSync === true, 3),
      currency,
      session.user.id,
      apiKey,
    );

    return NextResponse.json(result);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    console.error('Mercury sync error:', msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
