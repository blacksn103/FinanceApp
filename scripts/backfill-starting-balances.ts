import 'dotenv/config';
import { db } from '../src/db';
import { financialAccounts, transactions, categories, categoryGroups } from '../src/db/schema';
import { eq, and, sql } from 'drizzle-orm';

const BUDGET_ID = '3469260e-7f47-4d05-94c1-4b961d227873'; // Mindly Apps
const DATE = '2026-01-01';

async function getOrCreateSystemCategory(budgetId: string): Promise<string> {
  // Check existing
  const [existing] = await db
    .select()
    .from(categories)
    .where(and(
      eq(categories.budgetId, budgetId),
      eq(categories.name, 'Starting Balance'),
      eq(categories.isSystem, true),
    ))
    .limit(1);

  if (existing) return existing.id;

  // Create system group
  let [group] = await db
    .select()
    .from(categoryGroups)
    .where(and(
      eq(categoryGroups.budgetId, budgetId),
      eq(categoryGroups.name, 'System'),
    ))
    .limit(1);

  if (!group) {
    [group] = await db
      .insert(categoryGroups)
      .values({ budgetId, name: 'System', type: 'expense', sortOrder: 999 })
      .returning();
  }

  const [cat] = await db
    .insert(categories)
    .values({ budgetId, groupId: group.id, name: 'Starting Balance', type: 'income', isSystem: true })
    .returning();

  return cat.id;
}

async function main() {
  const sbCategoryId = await getOrCreateSystemCategory(BUDGET_ID);
  console.log(`Starting Balance category: ${sbCategoryId}`);

  // Get all accounts in budget
  const accounts = await db
    .select({ id: financialAccounts.id, name: financialAccounts.name, currency: financialAccounts.currency })
    .from(financialAccounts)
    .where(eq(financialAccounts.budgetId, BUDGET_ID));

  // Check which already have a Starting Balance transaction
  const existingSB = await db
    .select({ accountId: transactions.accountId })
    .from(transactions)
    .where(and(
      eq(transactions.budgetId, BUDGET_ID),
      eq(transactions.categoryId, sbCategoryId),
      eq(transactions.payee, 'Starting Balance'),
    ));

  const hasStartingBalance = new Set(existingSB.map(r => r.accountId));

  let created = 0;
  for (const acc of accounts) {
    if (hasStartingBalance.has(acc.id)) {
      console.log(`  Skip ${acc.name} — already has Starting Balance`);
      continue;
    }

    await db.insert(transactions).values({
      budgetId: BUDGET_ID,
      accountId: acc.id,
      date: DATE,
      payee: 'Starting Balance',
      amount: 0,
      currency: acc.currency,
      categoryId: sbCategoryId,
      status: 'cleared',
    });

    console.log(`  Created Starting Balance for ${acc.name} (${acc.currency}) on ${DATE}`);
    created++;
  }

  console.log(`\nDone! Created ${created} Starting Balance transactions for ${accounts.length} accounts.`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
