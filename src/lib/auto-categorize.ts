import { db } from '@/db';
import { transactions, transferGroups } from '@/db/schema';
import { eq, and, isNotNull, isNull, sql } from 'drizzle-orm';

/**
 * Build a payee → categoryId map for a budget based on transaction history.
 * Returns the most frequently used categoryId for each payee (case-insensitive).
 */
export async function buildPayeeCategoryMap(budgetId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({
      payee: transactions.payee,
      categoryId: transactions.categoryId,
      count: sql<number>`count(*)::int`,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.budgetId, budgetId),
        eq(transactions.isDeleted, false),
        isNotNull(transactions.payee),
        isNotNull(transactions.categoryId),
        isNull(transactions.transferGroupId),
      ),
    )
    .groupBy(transactions.payee, transactions.categoryId);

  // Group by payee, find most frequent category
  const payeeMap = new Map<string, { categoryId: string; count: number }>();
  for (const row of rows) {
    if (!row.payee || !row.categoryId) continue;
    const key = row.payee.toLowerCase();
    const existing = payeeMap.get(key);
    if (!existing || row.count > existing.count) {
      payeeMap.set(key, { categoryId: row.categoryId, count: row.count });
    }
  }

  const result = new Map<string, string>();
  payeeMap.forEach((val, payee) => {
    result.set(payee, val.categoryId);
  });
  return result;
}

/**
 * Prefix-based fuzzy lookup: find the longest known key that is a prefix of the input,
 * or vice versa. Minimum 4 chars overlap to avoid false matches.
 */
function prefixMatch<T>(needle: string, map: Map<string, T>): T | null {
  const lower = needle.toLowerCase();
  let bestKey = '';
  let bestVal: T | null = null;

  for (const [key, val] of map) {
    if (lower.startsWith(key) || key.startsWith(lower)) {
      const overlap = Math.min(key.length, lower.length);
      if (overlap >= 4 && overlap > bestKey.length) {
        bestKey = key;
        bestVal = val;
      }
    }
  }
  return bestVal;
}

/**
 * Look up categoryId for a payee from the pre-built map (case-insensitive).
 * Falls back to prefix matching (e.g. "Bolt Food" matches known "Bolt").
 */
export function lookupCategory(payee: string | null, map: Map<string, string>): string | null {
  if (!payee) return null;
  return map.get(payee.toLowerCase()) ?? prefixMatch(payee, map);
}

export interface TransferTarget {
  accountId: string;
  accountName: string;
}

/**
 * Build a payee → transfer target account map for a budget.
 * For each payee that has been part of a within_budget transfer,
 * returns the "other side" account (most frequent).
 * Key: lowercase payee + "|" + accountId (so the same payee on different accounts can map differently).
 */
export async function buildPayeeTransferMap(budgetId: string): Promise<Map<string, TransferTarget>> {
  // Find all transfer legs in this budget, grouped by transfer_group_id
  const rows = await db.execute(sql`
    SELECT t.payee, t.account_id, t.transfer_group_id, fa.name as account_name
    FROM transactions t
    JOIN financial_accounts fa ON t.account_id = fa.id
    JOIN transfer_groups tg ON t.transfer_group_id = tg.id
    WHERE t.budget_id = ${budgetId}
      AND t.is_deleted = false
      AND t.transfer_group_id IS NOT NULL
      AND tg.type = 'within_budget'
    ORDER BY t.transfer_group_id, t.amount
  `);

  // Group by transfer_group_id to find pairs
  const groups = new Map<string, Array<{ payee: string | null; accountId: string; accountName: string }>>();
  for (const row of rows.rows as any[]) {
    const gid = row.transfer_group_id;
    if (!groups.has(gid)) groups.set(gid, []);
    groups.get(gid)!.push({
      payee: row.payee,
      accountId: row.account_id,
      accountName: row.account_name,
    });
  }

  // For each pair, map payee+sourceAccount → destAccount
  const counts = new Map<string, Map<string, { target: TransferTarget; count: number }>>();
  for (const legs of groups.values()) {
    if (legs.length !== 2) continue;
    for (let i = 0; i < 2; i++) {
      const src = legs[i];
      const dst = legs[1 - i];
      if (!src.payee) continue;
      const key = src.payee.toLowerCase() + '|' + src.accountId;
      if (!counts.has(key)) counts.set(key, new Map());
      const byDst = counts.get(key)!;
      const dstKey = dst.accountId;
      const existing = byDst.get(dstKey);
      if (existing) {
        existing.count++;
      } else {
        byDst.set(dstKey, { target: { accountId: dst.accountId, accountName: dst.accountName }, count: 1 });
      }
    }
  }

  // Pick most frequent target for each key
  const result = new Map<string, TransferTarget>();
  for (const [key, byDst] of counts) {
    let best: { target: TransferTarget; count: number } | null = null;
    for (const entry of byDst.values()) {
      if (!best || entry.count > best.count) best = entry;
    }
    if (best) result.set(key, best.target);
  }
  return result;
}

/**
 * Look up transfer target for a payee on a specific account.
 * Falls back to prefix matching on the payee part.
 */
export function lookupTransfer(
  payee: string | null,
  accountId: string,
  map: Map<string, TransferTarget>,
): TransferTarget | null {
  if (!payee) return null;
  const exact = map.get(payee.toLowerCase() + '|' + accountId);
  if (exact) return exact;

  // Prefix match: filter keys to same accountId, then match payee prefix
  const suffix = '|' + accountId;
  const subset = new Map<string, TransferTarget>();
  for (const [key, val] of map) {
    if (key.endsWith(suffix)) {
      subset.set(key.slice(0, -suffix.length), val);
    }
  }
  return prefixMatch(payee, subset);
}
