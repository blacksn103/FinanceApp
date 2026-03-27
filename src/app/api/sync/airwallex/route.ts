import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { syncConnections, financialAccounts } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';
import { syncAirwallex } from '@/lib/sync/airwallex-sync';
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

  if (connection.provider !== 'airwallex') {
    return NextResponse.json({ error: 'Not an Airwallex connection' }, { status: 400 });
  }

  if (!process.env.AIRWALLEX_API_KEY || !process.env.AIRWALLEX_CLIENT_ID) {
    return NextResponse.json({ error: 'AIRWALLEX_API_KEY and AIRWALLEX_CLIENT_ID not set in .env' }, { status: 500 });
  }

  const config = connection.config as {
    airwallexCurrency?: string;
    syncStartDate?: string;
    currency?: string;
  };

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
    const result = await syncAirwallex(
      connection.id,
      connection.accountId,
      connection.budgetId,
      config.airwallexCurrency || currency,
      getEffectiveStartDate(connection.lastSyncAt, config.syncStartDate, fullSync === true, 3),
      currency,
      session.user.id,
    );

    return NextResponse.json(result);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    console.error('Airwallex sync error:', msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
