import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { syncConnections } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import { createEnableBankingClient } from '@/lib/sync/enablebanking-client';

/**
 * GET /api/sync/enablebanking/callback?code=xxx&state=connectionId
 * Called by Enable Banking after user completes bank authorization.
 * Exchanges code for session, saves account UID, redirects to sync page.
 *
 * Handles both initial setup and reconnection (consent renewal).
 * On reconnect, propagates new session to all sibling connections sharing the same bank.
 */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state'); // connectionId
  const error = request.nextUrl.searchParams.get('error');

  const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000';

  if (error) {
    console.error('[EnableBanking] callback error:', error);
    return NextResponse.redirect(`${baseUrl}/sync?eb_error=${encodeURIComponent(error)}`);
  }

  if (!code || !state) {
    return NextResponse.redirect(`${baseUrl}/sync?eb_error=missing_code_or_state`);
  }

  const connectionId = state;

  try {
    const [connection] = await db
      .select()
      .from(syncConnections)
      .where(eq(syncConnections.id, connectionId))
      .limit(1);

    if (!connection) {
      return NextResponse.redirect(`${baseUrl}/sync?eb_error=connection_not_found`);
    }

    const client = createEnableBankingClient();
    const session = await client.createSession(code);

    // Update connection config with session data
    const config = (connection.config as Record<string, unknown>) || {};
    const oldSessionId = config.ebSessionId as string | undefined;
    const isReconnect = !!config.ebAccountUid; // Already has account mapped = reconnect

    config.ebSessionId = session.session_id;
    config.ebConsentValidUntil = session.access.valid_until;
    config.ebBankName = session.aspsp.name;
    config.ebBankCountry = session.aspsp.country;

    // Store all accounts from this session
    if (session.accounts && session.accounts.length > 0) {
      config.ebAccounts = session.accounts.map((a) => ({
        uid: a.uid,
        iban: a.account_id?.iban,
        name: a.name,
        currency: a.currency,
      }));

      // Auto-select if only one account and not yet mapped
      if (session.accounts.length === 1 && !config.ebAccountUid) {
        config.ebAccountUid = session.accounts[0].uid;
      }
    }

    await db
      .update(syncConnections)
      .set({ config })
      .where(eq(syncConnections.id, connectionId));

    // On reconnect, propagate new session to sibling connections (same bank, same budget)
    if (isReconnect && oldSessionId) {
      const siblings = await db
        .select()
        .from(syncConnections)
        .where(
          and(
            eq(syncConnections.provider, 'enablebanking'),
            eq(syncConnections.budgetId, connection.budgetId),
          ),
        );

      for (const sibling of siblings) {
        if (sibling.id === connectionId) continue;
        const sibCfg = (sibling.config as Record<string, unknown>) || {};
        if (sibCfg.ebSessionId === oldSessionId) {
          sibCfg.ebSessionId = session.session_id;
          sibCfg.ebConsentValidUntil = session.access.valid_until;
          sibCfg.ebAccounts = config.ebAccounts;
          await db
            .update(syncConnections)
            .set({ config: sibCfg })
            .where(eq(syncConnections.id, sibling.id));
          console.log(`[EnableBanking] Propagated new session to sibling ${sibling.id}`);
        }
      }
    }

    return NextResponse.redirect(`${baseUrl}/sync?eb_connected=${connectionId}`);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    console.error('[EnableBanking] callback session error:', msg);
    return NextResponse.redirect(`${baseUrl}/sync?eb_error=${encodeURIComponent(msg)}`);
  }
}
