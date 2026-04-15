import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { syncConnections, financialAccounts, users, transactions, transferGroups } from '@/db/schema';
import { eq, and, isNull } from 'drizzle-orm';
import { syncYnab } from '@/lib/sync/ynab-sync';
import { syncGnosisPay } from '@/lib/sync/gnosis-pay-sync';
import { syncZenmoney } from '@/lib/sync/zenmoney-sync';
import { syncAirwallex } from '@/lib/sync/airwallex-sync';
import { syncZerion } from '@/lib/sync/zerion-sync';
import { syncTron } from '@/lib/sync/tron-sync';
import { syncAspire } from '@/lib/sync/aspire-sync';
import { syncMercury } from '@/lib/sync/mercury-sync';
import { syncTbank } from '@/lib/sync/tbank-sync';
import { syncEnableBanking } from '@/lib/sync/enablebanking-sync';
import { syncWise } from '@/lib/sync/wise-sync';
import { sendTelegram } from '@/lib/telegram';
import { buildPayeeTransferMap, lookupTransfer } from '@/lib/auto-categorize';
import { getEffectiveStartDate } from '@/lib/sync/sync-utils';
import { findMirrorLink, createMirrorTransaction } from '@/lib/mirror-transactions';
import { getRatesForMonth, convertCurrency } from '@/lib/exchange-rates';

type SyncConnection = typeof syncConnections.$inferSelect;

/** Auto-link uncategorized transactions as transfers based on payee history. */
async function autoLinkTransfers(budgetId: string) {
  const transferMap = await buildPayeeTransferMap(budgetId);
  if (transferMap.size === 0) return;

  // Find uncategorized, non-transfer transactions
  const uncategorized = await db
    .select({
      id: transactions.id,
      payee: transactions.payee,
      accountId: transactions.accountId,
      amount: transactions.amount,
      currency: transactions.currency,
      date: transactions.date,
      memo: transactions.memo,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.budgetId, budgetId),
        eq(transactions.isDeleted, false),
        isNull(transactions.categoryId),
        isNull(transactions.transferGroupId),
        isNull(transactions.splitParentId),
        isNull(transactions.mergedIntoId),
        isNull(transactions.mirrorTransactionId), // skip mirror reflections — they get linked by merge
      ),
    );

  // Look up account names and currencies for payee labels and currency matching
  const accountRows = await db
    .select({ id: financialAccounts.id, name: financialAccounts.name, currency: financialAccounts.currency })
    .from(financialAccounts)
    .where(eq(financialAccounts.budgetId, budgetId));
  const accountNames = new Map(accountRows.map(a => [a.id, a.name]));
  const accountCurrencies = new Map(accountRows.map(a => [a.id, a.currency]));

  let linked = 0;
  for (const txn of uncategorized) {
    const target = lookupTransfer(txn.payee, txn.accountId, transferMap);
    if (!target) continue;

    const srcName = accountNames.get(txn.accountId) || 'Account';
    const dstName = target.accountName;

    // Create transfer group
    const [tg] = await db.insert(transferGroups).values({
      type: 'within_budget',
    }).returning();

    // Link existing transaction to transfer group
    await db.update(transactions)
      .set({
        transferGroupId: tg.id,
        status: 'cleared',
        updatedAt: new Date(),
      })
      .where(eq(transactions.id, txn.id));

    // Create counterpart transaction (use destination account's currency)
    const destCurrency = accountCurrencies.get(target.accountId) || txn.currency;

    // Convert amount to destination currency when currencies differ
    let counterpartAmount = -txn.amount;
    if (destCurrency !== txn.currency) {
      const month = String(txn.date).slice(0, 7);
      const rates = await getRatesForMonth(month);
      counterpartAmount = convertCurrency(-txn.amount, txn.currency, destCurrency, rates);
    }

    const [counterpart] = await db.insert(transactions).values({
      budgetId,
      accountId: target.accountId,
      date: txn.date,
      payee: txn.payee || `Transfer: ${srcName}`,
      memo: txn.memo,
      amount: counterpartAmount,
      currency: destCurrency,
      transferGroupId: tg.id,
      status: 'cleared',
      origin: 'transfer',
    }).returning();

    // Set primaryLegId = synced source leg (the real bank transaction)
    await db.update(transferGroups)
      .set({ primaryLegId: txn.id })
      .where(eq(transferGroups.id, tg.id));

    // If counterpart account has a mirror link, create mirror in the other budget
    const mirrorLink = await findMirrorLink(counterpart.accountId);
    if (mirrorLink) {
      await createMirrorTransaction({
        id: counterpart.id,
        accountId: counterpart.accountId,
        budgetId: counterpart.budgetId,
        date: counterpart.date,
        payee: counterpart.payee,
        memo: counterpart.memo,
        amount: counterpart.amount,
        currency: counterpart.currency,
        status: counterpart.status as 'pending' | 'cleared' | 'reconciled',
        project: counterpart.project,
        client: counterpart.client,
        mirrorTransactionId: counterpart.mirrorTransactionId,
        createdBy: counterpart.createdBy,
      }, mirrorLink);
    }

    linked++;
  }

  if (linked > 0) {
    console.log(`[sync-all] Auto-linked ${linked} transfers in budget ${budgetId}`);
  }
}

const SYNC_TIMEOUT_MS = 120_000; // 120 seconds per connection

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out after ${ms / 1000}s`)), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** Run all syncs sequentially in the background. */
async function runSyncAll(connections: SyncConnection[], userId: string) {
  const providers = [...new Set(connections.map(c => c.provider))].join(', ');
  await sendTelegram(`Sync started\n${connections.length} connections: ${providers}`, 'Sync');

  const startTime = Date.now();
  const results: Array<{ connectionId: string; provider: string; accountId: string; status: string; error?: string }> = [];

  for (const conn of connections) {
    // Skip connections without an account (e.g. pending Enable Banking setup)
    if (!conn.accountId) {
      results.push({ connectionId: conn.id, provider: conn.provider, accountId: null, status: 'skipped', error: 'No account assigned' });
      continue;
    }
    try {
      const [acc] = await db
        .select({ currency: financialAccounts.currency })
        .from(financialAccounts)
        .where(eq(financialAccounts.id, conn.accountId))
        .limit(1);
      const currency = acc?.currency || 'USD';
      const config = conn.config as Record<string, string>;
      const startDate = getEffectiveStartDate(conn.lastSyncAt, config.syncStartDate, false);
      const label = `${conn.provider} (${conn.accountId})`;

      const syncTask = (async () => {
        switch (conn.provider) {
          case 'ynab': {
            if (!config.ynabBudgetId || !config.ynabAccountId) throw new Error('Missing YNAB config');
            await syncYnab(conn.id, conn.accountId, conn.budgetId, config.ynabBudgetId, config.ynabAccountId, startDate, currency, userId);
            break;
          }
          case 'gnosis_pay': {
            await syncGnosisPay(conn.id, conn.accountId, conn.budgetId, startDate, userId);
            break;
          }
          case 'zenmoney': {
            if (!config.zenmoneyAccountId) throw new Error('Missing Zenmoney config');
            await syncZenmoney(conn.id, conn.accountId, conn.budgetId, config.zenmoneyAccountId, startDate, currency, userId);
            break;
          }
          case 'airwallex': {
            const airwallexCurrency = config.airwallexCurrency || currency;
            await syncAirwallex(conn.id, conn.accountId, conn.budgetId, airwallexCurrency, startDate, currency, userId);
            break;
          }
          case 'zerion': {
            if (!config.walletAddress) throw new Error('Missing wallet address');
            await syncZerion(conn.id, conn.accountId, conn.budgetId, config.walletAddress, startDate, currency, userId);
            break;
          }
          case 'tron': {
            if (!config.walletAddress) throw new Error('Missing wallet address');
            await syncTron(conn.id, conn.accountId, conn.budgetId, config.walletAddress, startDate, currency, userId);
            break;
          }
          case 'aspire': {
            if (!config.aspireAccountId) throw new Error('Missing Aspire account ID');
            await syncAspire(conn.id, conn.accountId, conn.budgetId, config.aspireAccountId, startDate, currency, userId);
            break;
          }
          case 'mercury': {
            if (!config.mercuryAccountId) throw new Error('Missing Mercury account ID');
            const mercuryApiKey = config.mercuryEntity === 'secondary'
              ? process.env.MERCURY_API_KEY_2
              : process.env.MERCURY_API_KEY_1;
            if (!mercuryApiKey) throw new Error(`Mercury API key not configured for entity: ${config.mercuryEntity || 'primary'}`);
            const mercuryStartDate = getEffectiveStartDate(conn.lastSyncAt, config.syncStartDate, false, 3);
            await syncMercury(conn.id, conn.accountId, conn.budgetId, config.mercuryAccountId, mercuryStartDate, currency, userId, mercuryApiKey);
            break;
          }
          case 'tbank': {
            if (!config.tbankAccountNumber) throw new Error('Missing T-Bank account number');
            const tbankToken = process.env.TBANK_TOKEN;
            if (!tbankToken) throw new Error('TBANK_TOKEN not configured');
            const tbankStartDate = getEffectiveStartDate(conn.lastSyncAt, config.syncStartDate, false, 3);
            await syncTbank(conn.id, conn.accountId, conn.budgetId, config.tbankAccountNumber, tbankStartDate, currency, userId, tbankToken);
            break;
          }
          case 'enablebanking': {
            if (!config.ebAccountUid) throw new Error('Enable Banking account not connected');
            const ebStartDate = getEffectiveStartDate(conn.lastSyncAt, config.syncStartDate, false, 3);
            await syncEnableBanking(conn.id, conn.accountId, conn.budgetId, config.ebAccountUid, ebStartDate, currency, userId);
            break;
          }
          case 'wise': {
            if (!config.wiseProfileId || !config.wiseBalanceId) throw new Error('Wise profile/balance not configured');
            const wiseToken = process.env.WISE_API_TOKEN;
            if (!wiseToken) throw new Error('WISE_API_TOKEN not configured');
            const wiseStartDate = getEffectiveStartDate(conn.lastSyncAt, config.syncStartDate, false, 3);
            await syncWise(conn.id, conn.accountId, conn.budgetId, Number(config.wiseProfileId), Number(config.wiseBalanceId), wiseStartDate, currency, userId, wiseToken);
            break;
          }
          default:
            throw new Error(`Unknown provider: ${conn.provider}`);
        }
      })();

      await withTimeout(syncTask, SYNC_TIMEOUT_MS, label);

      results.push({ connectionId: conn.id, provider: conn.provider, accountId: conn.accountId, status: 'ok' });

      // Rate-limited APIs need cooldown between connections
      if (['zerion', 'tron'].includes(conn.provider)) {
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    } catch (err: any) {
      console.error(`[sync-all] ${conn.provider} (${conn.accountId}) failed:`, err.message);
      results.push({ connectionId: conn.id, provider: conn.provider, accountId: conn.accountId, status: 'error', error: err.message });
    }
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  const ok = results.filter(r => r.status === 'ok').length;
  const errCount = results.filter(r => r.status === 'error').length;
  console.log(`[sync-all] Completed: ${ok} ok, ${errCount} errors out of ${connections.length} connections in ${elapsed}s`);

  let msg = `Sync finished in ${elapsed}s\n${ok} ok, ${errCount} errors (${connections.length} total)`;
  if (errCount > 0) {
    const errDetails = results
      .filter(r => r.status === 'error')
      .map(r => `- ${r.provider}: ${r.error}`)
      .join('\n');
    msg += `\n\n<b>Errors:</b>\n<pre>${errDetails}</pre>`;
  }
  await sendTelegram(msg, 'Sync');

  // Auto-create transfers for uncategorized txns whose payee was previously a transfer
  try {
    const budgetIds = [...new Set(connections.map(c => c.budgetId))];
    for (const bid of budgetIds) {
      await autoLinkTransfers(bid);
    }
  } catch (err: any) {
    console.error('[sync-all] auto-transfer error:', err.message);
  }

  // Trigger categorization bot to check for uncategorized transactions
  try {
    await fetch('http://127.0.0.1:3200/check-uncategorized', { method: 'POST' });
  } catch {
    // Bot might not be running — that's ok
  }
}

/**
 * POST /api/cron/sync-all
 *
 * Syncs all active sync connections across all budgets.
 * Returns 202 immediately and runs syncs in the background.
 * Auth: Bearer {CRON_SECRET} or authenticated admin session.
 */
export async function POST(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  const cronSecret = process.env.CRON_SECRET;

  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    const { getSession } = await import('@/lib/auth-utils');
    const session = await getSession();
    if (!session || session.user.role !== 'admin') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  const [adminUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, 'admin'))
    .limit(1);

  if (!adminUser) {
    return NextResponse.json({ error: 'No admin user found' }, { status: 500 });
  }

  const connections = await db.select().from(syncConnections);

  // Fire and forget — syncs run in background after response is sent
  runSyncAll(connections, adminUser.id).catch(err => {
    console.error('[sync-all] Unexpected background error:', err);
  });

  return NextResponse.json({
    accepted: true,
    message: `Syncing ${connections.length} connections in background`,
  }, { status: 202 });
}
