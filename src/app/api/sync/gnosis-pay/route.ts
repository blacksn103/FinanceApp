import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { syncConnections } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';
import { syncGnosisPay } from '@/lib/sync/gnosis-pay-sync';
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

  if (connection.provider !== 'gnosis_pay') {
    return NextResponse.json({ error: 'Unsupported provider' }, { status: 400 });
  }

  if (!process.env.GNOSISPAY_PRIVATE_KEY) {
    return NextResponse.json({ error: 'GNOSISPAY_PRIVATE_KEY not set in .env' }, { status: 500 });
  }

  const config = connection.config as { syncStartDate?: string };

  try {
    const result = await syncGnosisPay(
      connection.id,
      connection.accountId,
      connection.budgetId,
      getEffectiveStartDate(connection.lastSyncAt, config.syncStartDate, fullSync === true, 3),
      session.user.id,
    );

    return NextResponse.json(result);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    console.error('Gnosis Pay sync error:', msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
