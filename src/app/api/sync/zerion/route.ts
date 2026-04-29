import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { syncConnections, financialAccounts } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';
import { syncZerion } from '@/lib/sync/zerion-sync';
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

  if (connection.provider !== 'zerion') {
    return NextResponse.json({ error: 'Unsupported provider' }, { status: 400 });
  }

  if (!process.env.ZERION_API_KEY) {
    return NextResponse.json({ error: 'ZERION_API_KEY not set in .env' }, { status: 500 });
  }

  const config = connection.config as { walletAddress?: string; syncStartDate?: string };

  if (!config.walletAddress) {
    return NextResponse.json({ error: 'Wallet address not configured' }, { status: 400 });
  }

  // Get account currency
  const [account] = await db
    .select({ currency: financialAccounts.currency })
    .from(financialAccounts)
    .where(eq(financialAccounts.id, connection.accountId))
    .limit(1);

  if (!account) {
    return NextResponse.json({ error: 'Account not found' }, { status: 404 });
  }

  try {
    const result = await syncZerion(
      connection.id,
      connection.accountId,
      connection.budgetId,
      config.walletAddress,
      getEffectiveStartDate(connection.lastSyncAt, config.syncStartDate, fullSync === true, 3),
      account.currency,
      session.user.id,
      fullSync === true,
    );

    return NextResponse.json(result);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    console.error('Zerion sync error:', msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
