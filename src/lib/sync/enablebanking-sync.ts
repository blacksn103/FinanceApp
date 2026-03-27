import { db } from '@/db';
import { transactions, syncConnections } from '@/db/schema';
import { eq, and, like } from 'drizzle-orm';
import { createEnableBankingClient, EnableBankingTransaction } from './enablebanking-client';
import { buildPayeeCategoryMap, lookupCategory } from '@/lib/auto-categorize';
import { findMirrorLink, createMirrorTransaction } from '@/lib/mirror-transactions';

export interface SyncResult {
  created: number;
  skipped: number;
  errors: number;
  processed: number;
}

function getPayee(tx: EnableBankingTransaction): string | null {
  // For debit (outgoing): use creditor name
  // For credit (incoming): use debtor name
  let name: string | null = null;
  if (tx.credit_debit_indicator === 'DBIT') {
    name = tx.creditor?.name || null;
  } else if (tx.credit_debit_indicator === 'CRDT') {
    name = tx.debtor?.name || null;
  }
  if (!name) {
    name = tx.creditor?.name || tx.debtor?.name || null;
  }

  // Fallback: some banks (e.g. Caixa) don't populate creditor/debtor —
  // use remittance_information as payee instead
  if (!name && tx.remittance_information?.length) {
    name = tx.remittance_information.join(' | ');
  }

  return name || null;
}

function getMemo(tx: EnableBankingTransaction): string | null {
  const parts: string[] = [];
  // Only put remittance_information in memo if it wasn't already used as payee
  const hasCreditorDebtor = !!(tx.creditor?.name || tx.debtor?.name);
  if (hasCreditorDebtor && tx.remittance_information?.length) {
    parts.push(tx.remittance_information.join(' | '));
  }
  if (tx.bank_transaction_code?.description) {
    parts.push(tx.bank_transaction_code.description);
  }
  if (tx.note) {
    parts.push(tx.note);
  }
  return parts.length > 0 ? parts.join(' — ').substring(0, 500) : null;
}

function getExternalId(tx: EnableBankingTransaction): string {
  // Prefer entry_reference, fall back to transaction_id, then hash key fields
  const ref = tx.entry_reference || tx.transaction_id || tx.reference_number;
  if (ref) {
    return `EB:${ref.substring(0, 80)}`;
  }
  // Fallback: hash of date+amount+creditor/debtor
  const key = [
    tx.booking_date || tx.value_date || tx.transaction_date,
    tx.transaction_amount?.amount,
    tx.credit_debit_indicator,
    tx.creditor?.name,
    tx.debtor?.name,
  ].join('|');
  const crypto = require('crypto');
  const hash = crypto.createHash('md5').update(key).digest('hex');
  return `EB:${hash.substring(0, 29)}`;
}

export async function syncEnableBanking(
  connectionId: string,
  accountId: string,
  budgetId: string,
  ebAccountUid: string,
  syncStartDate: string,
  currency: string,
  userId: string,
): Promise<SyncResult> {
  const client = createEnableBankingClient();

  // Fetch transactions
  const ebTxns = await client.getTransactions(ebAccountUid, syncStartDate);

  if (ebTxns.length === 0) {
    const result: SyncResult = { created: 0, skipped: 0, errors: 0, processed: 0 };
    await updateConnectionResult(connectionId, result);
    return result;
  }

  // Get existing external IDs for dedup
  const existing = await db
    .select({ externalId: transactions.externalId })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        eq(transactions.isDeleted, false),
        like(transactions.externalId, 'EB:%'),
      ),
    );
  const existingIds = new Set(existing.map((r) => r.externalId).filter(Boolean));

  const categoryMap = await buildPayeeCategoryMap(budgetId);
  const mirrorLink = await findMirrorLink(accountId);

  let created = 0;
  let skipped = 0;
  let errors = 0;

  for (const tx of ebTxns) {
    try {
      const externalId = getExternalId(tx);

      if (existingIds.has(externalId)) {
        skipped++;
        continue;
      }

      // Parse amount
      const rawAmount = parseFloat(tx.transaction_amount?.amount || '0');
      if (isNaN(rawAmount) || rawAmount === 0) {
        skipped++;
        continue;
      }

      // Amount in cents: positive for CRDT, negative for DBIT
      const amountCents = Math.round(rawAmount * 100);
      const amount = tx.credit_debit_indicator === 'DBIT' ? -Math.abs(amountCents) : Math.abs(amountCents);

      // Date: prefer booking_date > value_date > transaction_date
      const date = tx.booking_date || tx.value_date || tx.transaction_date;
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        skipped++;
        continue;
      }

      // Use transaction's native currency, fallback to account currency
      const txCurrency = tx.transaction_amount?.currency || currency;

      const payee = getPayee(tx)?.substring(0, 200) || null;
      const memo = getMemo(tx);
      const categoryId = lookupCategory(payee, categoryMap);

      const [newTxn] = await db.insert(transactions).values({
        budgetId,
        accountId,
        date,
        payee,
        memo,
        amount,
        currency: txCurrency,
        categoryId,
        status: tx.status === 'PDNG' ? 'pending' : 'pending', // all imported start as pending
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
      console.error('[EnableBanking] Error processing transaction:', error);
      errors++;
    }
  }

  const result: SyncResult = { created, skipped, errors, processed: ebTxns.length };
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
