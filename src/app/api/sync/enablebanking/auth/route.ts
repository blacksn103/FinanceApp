import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { syncConnections } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';
import { createEnableBankingClient } from '@/lib/sync/enablebanking-client';

/**
 * POST /api/sync/enablebanking/auth
 * Start bank authorization flow.
 * Body: { connectionId, bankName, bankCountry, psuType? }
 * Returns: { url } — redirect user to this URL
 */
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { connectionId, bankName, bankCountry, psuType } = await request.json();
  if (!connectionId || !bankName || !bankCountry) {
    return NextResponse.json(
      { error: 'connectionId, bankName, bankCountry required' },
      { status: 400 },
    );
  }

  const [connection] = await db
    .select()
    .from(syncConnections)
    .where(eq(syncConnections.id, connectionId))
    .limit(1);

  if (!connection) {
    return NextResponse.json({ error: 'Connection not found' }, { status: 404 });
  }

  try {
    const client = createEnableBankingClient();

    // State encodes connectionId so callback knows which connection to update
    const state = connectionId;

    const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000';
    const redirectUrl = `${baseUrl}/api/sync/enablebanking/callback`;

    const result = await client.startAuth(
      bankName,
      bankCountry,
      redirectUrl,
      state,
      90, // consent valid for 90 days
      psuType || 'personal',
    );

    // Save authorization_id and bank info in connection config
    const config = (connection.config as Record<string, unknown>) || {};
    config.ebAuthorizationId = result.authorization_id;
    config.ebBankName = bankName;
    config.ebBankCountry = bankCountry;

    await db
      .update(syncConnections)
      .set({ config })
      .where(eq(syncConnections.id, connectionId));

    return NextResponse.json({ url: result.url });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    console.error('[EnableBanking] auth error:', msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
