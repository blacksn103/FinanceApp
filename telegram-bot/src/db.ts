import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';

const sql = neon(process.env.DATABASE_URL!);
export const db = drizzle(sql);

// Raw SQL queries — we avoid importing FinanceApp's schema to keep this standalone

export interface UncategorizedTxn {
  id: string;
  payee: string | null;
  amount: number;
  currency: string;
  date: string;
  memo: string | null;
  accountId: string;
  accountName: string;
}

export interface Category {
  id: string;
  name: string;
  groupName: string;
  type: string;
}

export async function getBudgetId(budgetName: string): Promise<string | null> {
  const rows = await sql`
    SELECT id FROM budgets WHERE name = ${budgetName} AND is_active = true LIMIT 1
  `;
  return rows[0]?.id ?? null;
}

export async function getNewUncategorizedTxns(
  budgetId: string,
): Promise<UncategorizedTxn[]> {
  const rows = await sql`
    SELECT
      t.id,
      t.payee,
      t.amount,
      t.currency,
      t.date,
      t.memo,
      t.account_id,
      fa.name as account_name
    FROM transactions t
    JOIN financial_accounts fa ON t.account_id = fa.id
    WHERE t.budget_id = ${budgetId}
      AND t.category_id IS NULL
      AND t.is_deleted = false
      AND t.transfer_group_id IS NULL
      AND t.split_parent_id IS NULL
      AND t.merged_into_id IS NULL
    ORDER BY t.date DESC
  `;
  return rows.map((r: any) => ({
    id: r.id,
    payee: r.payee,
    amount: r.amount,
    currency: r.currency,
    date: r.date,
    memo: r.memo,
    accountId: r.account_id,
    accountName: r.account_name,
  }));
}

export async function getCategoriesForBudget(budgetId: string): Promise<Category[]> {
  const rows = await sql`
    SELECT c.id, c.name, cg.name as group_name, c.type
    FROM categories c
    JOIN category_groups cg ON c.group_id = cg.id
    WHERE c.budget_id = ${budgetId}
    ORDER BY cg.sort_order, c.sort_order
  `;
  return rows.map((r: any) => ({
    id: r.id,
    name: r.name,
    groupName: r.group_name,
    type: r.type,
  }));
}

export interface Account {
  id: string;
  name: string;
  currency: string;
}

export async function getAccountsForBudget(budgetId: string): Promise<Account[]> {
  const rows = await sql`
    SELECT id, name, currency
    FROM financial_accounts
    WHERE budget_id = ${budgetId} AND is_archived = false
    ORDER BY name
  `;
  return rows.map((r: any) => ({ id: r.id, name: r.name, currency: r.currency }));
}

export async function createTransfer(
  budgetId: string,
  sourceTxnId: string,
  sourceAccountId: string,
  destAccountId: string,
  amount: number,
  currency: string,
  date: string,
  payee: string | null,
  memo: string | null,
  sourceAccountName: string,
  destAccountName: string,
): Promise<string> {
  // Create transfer group
  const [tg] = await sql`
    INSERT INTO transfer_groups (id, type) VALUES (gen_random_uuid(), 'within_budget') RETURNING id
  `;

  // Link the existing (source) transaction to the group
  await sql`
    UPDATE transactions
    SET transfer_group_id = ${tg.id}, category_id = NULL, status = 'cleared', payee = ${payee || ('Transfer: ' + destAccountName)}, updated_at = NOW()
    WHERE id = ${sourceTxnId}
  `;

  // Get destination account currency (may differ from source)
  const [destAcc] = await sql`SELECT currency FROM financial_accounts WHERE id = ${destAccountId}`;
  const destCurrency = destAcc?.currency || currency;

  // Create the counterpart transaction on the dest account
  const [newTxn] = await sql`
    INSERT INTO transactions (id, budget_id, account_id, date, payee, memo, amount, currency, transfer_group_id, status, origin, created_at, updated_at)
    VALUES (gen_random_uuid(), ${budgetId}, ${destAccountId}, ${date}, ${payee || ('Transfer: ' + sourceAccountName)}, ${memo}, ${-amount}, ${destCurrency}, ${tg.id}, 'cleared', 'transfer', NOW(), NOW())
    RETURNING id, budget_id, account_id, date, payee, memo, amount, currency, transfer_group_id, status, origin
  `;

  // Create mirror transaction if mirror link exists for dest account
  const [mirrorLink] = await sql`
    SELECT id, budget_a_id, account_a_id, budget_b_id, account_b_id
    FROM account_mirror_links
    WHERE is_active = true AND (account_a_id = ${destAccountId} OR account_b_id = ${destAccountId})
    LIMIT 1
  `;
  if (mirrorLink) {
    const isA = mirrorLink.account_a_id === destAccountId;
    const mirrorAccountId = isA ? mirrorLink.account_b_id : mirrorLink.account_a_id;
    const mirrorBudgetId = isA ? mirrorLink.budget_b_id : mirrorLink.budget_a_id;
    await sql`
      INSERT INTO transactions (id, budget_id, account_id, date, payee, memo, amount, currency, status, origin, mirror_transaction_id, created_at, updated_at)
      VALUES (gen_random_uuid(), ${mirrorBudgetId}, ${mirrorAccountId}, ${date}, ${newTxn.payee}, ${memo}, ${-newTxn.amount}, ${destCurrency}, 'cleared', 'mirror', ${newTxn.id}, NOW(), NOW())
      RETURNING id
    `.then(async ([mirror]) => {
      if (mirror) {
        await sql`UPDATE transactions SET mirror_transaction_id = ${mirror.id} WHERE id = ${newTxn.id}`;
      }
    });
  }

  return tg.id;
}

export async function assignCategory(
  txnId: string,
  categoryId: string,
): Promise<void> {
  await sql`
    UPDATE transactions
    SET category_id = ${categoryId}, status = 'cleared', updated_at = NOW()
    WHERE id = ${txnId}
  `;
}

export async function bulkAssignByPayee(
  budgetId: string,
  payee: string,
  categoryId: string,
): Promise<number> {
  const rows = await sql`
    UPDATE transactions
    SET category_id = ${categoryId}, status = 'cleared', updated_at = NOW()
    WHERE budget_id = ${budgetId}
      AND LOWER(payee) = LOWER(${payee})
      AND category_id IS NULL
      AND is_deleted = false
      AND transfer_group_id IS NULL
    RETURNING id
  `;
  return rows.length;
}
