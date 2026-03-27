import { db } from '@/db';
import { transactions, syncConnections } from '@/db/schema';
import { eq, and, like } from 'drizzle-orm';
import { WiseClient, WiseTransaction } from './wise-client';
import { buildPayeeCategoryMap, lookupCategory } from '@/lib/auto-categorize';
import { findMirrorLink, createMirrorTransaction } from '@/lib/mirror-transactions';

export interface SyncResult {
  created: number;
  skipped: number;
  errors: number;
  processed: number;
}

function getPayee(tx: WiseTransaction): string | null {
  const details = tx.details;

  // Transfer: use recipient or sender name
  if (details.recipient?.name) return details.recipient.name;
  if (details.senderName) return details.senderName;

  // Conversion: use description (e.g. "Converted 2,304.26 USD to 2,000.00 EUR")
  // Other types: use description as payee
  if (details.description) {
    // Try to extract a name from "Sent money to NAME" or "Received money from NAME"
    const sent = details.description.match(/Sent money to (.+)/);
    if (sent) return sent[1];
    const received = details.description.match(/Received money from (.+?)(?:\s+with reference.*)?$/);
    if (received) return received[1];

    return details.description.substring(0, 200);
  }

  return null;
}

function getMemo(tx: WiseTransaction): string | null {
  const parts: string[] = [];
  if (tx.details.paymentReference) {
    parts.push(tx.details.paymentReference);
  }
  if (tx.totalFees?.value > 0) {
    parts.push(`Fee: ${tx.totalFees.value} ${tx.totalFees.currency}`);
  }
  return parts.length > 0 ? parts.join(' — ').substring(0, 500) : null;
}

export async function syncWise(
  connectionId: string,
  accountId: string,
  budgetId: string,
  wiseProfileId: number,
  wiseBalanceId: number,
  syncStartDate: string,
  currency: string,
  userId: string,
  apiToken: string,
): Promise<SyncResult> {
  const client = new WiseClient(apiToken);

  const wiseTxns = await client.getTransactions(wiseProfileId, wiseBalanceId, currency, syncStartDate);

  if (wiseTxns.length === 0) {
    const result: SyncResult = { created: 0, skipped: 0, errors: 0, processed: 0 };
    await updateConnectionResult(connectionId, result);
    return result;
  }

  // Dedup
  const existing = await db
    .select({ externalId: transactions.externalId })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        eq(transactions.isDeleted, false),
        like(transactions.externalId, 'WISE:%'),
      ),
    );
  const existingIds = new Set(existing.map((r) => r.externalId).filter(Boolean));

  const categoryMap = await buildPayeeCategoryMap(budgetId);
  const mirrorLink = await findMirrorLink(accountId);

  let created = 0;
  let skipped = 0;
  let errors = 0;

  for (const tx of wiseTxns) {
    try {
      const externalId = `WISE:${tx.referenceNumber.substring(0, 80)}`;

      if (existingIds.has(externalId)) {
        skipped++;
        continue;
      }

      // Amount in cents
      const amountCents = Math.round(tx.amount.value * 100);
      if (amountCents === 0) {
        skipped++;
        continue;
      }

      const dateStr = tx.date.split('T')[0];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        skipped++;
        continue;
      }

      const payee = getPayee(tx)?.substring(0, 200) || null;
      const memo = getMemo(tx);
      const categoryId = lookupCategory(payee, categoryMap);

      const [newTxn] = await db.insert(transactions).values({
        budgetId,
        accountId,
        date: dateStr,
        payee,
        memo,
        amount: amountCents, // already signed (negative for DEBIT, positive for CREDIT)
        currency,
        categoryId,
        status: 'pending',
        externalId,
        origin: 'synced',
        createdBy: userId,
      }).returning();

      if (mirrorLink) {
        await createMirrorTransaction(newTxn, mirrorLink);
      }

      existingIds.add(externalId);
      created++;
    } catch (error) {
      console.error('[WiseSync] Error processing transaction:', error);
      errors++;
    }
  }

  const result: SyncResult = { created, skipped, errors, processed: wiseTxns.length };
  await updateConnectionResult(connectionId, result);
  return result;
}

async function updateConnectionResult(connectionId: string, result: SyncResult) {
  await db
    .update(syncConnections)
    .set({
      lastSyncAt: new Date(),
      lastSyncResult: result,
    })
    .where(eq(syncConnections.id, connectionId));
}
