import 'dotenv/config';
import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import bcrypt from 'bcryptjs';
import * as schema from '../src/db/schema';

const sql = neon(process.env.DATABASE_URL!);
const db = drizzle(sql, { schema });

/**
 * Seed script — creates a minimal setup for a new FinanceApp instance.
 *
 * Customize the values below before running:
 *   ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD, BUDGET_NAME, BUDGET_CURRENCY
 *
 * Usage: npx tsx scripts/seed.ts
 */

// ===== CUSTOMIZE THESE =====
const ADMIN_NAME = process.env.SEED_ADMIN_NAME || 'Admin';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL || 'admin@example.com';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || 'changeme123';
const BUDGET_NAME = process.env.SEED_BUDGET_NAME || 'Personal';
const BUDGET_CURRENCY = process.env.SEED_BUDGET_CURRENCY || 'EUR';
// ============================

async function seed() {
  console.log('Seeding database...');

  // --- Admin user ---
  const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 10);

  const [adminUser] = await db.insert(schema.users).values({
    name: ADMIN_NAME,
    email: ADMIN_EMAIL,
    passwordHash,
    role: 'admin',
  }).returning();

  console.log(`User created: ${adminUser.email}`);

  // --- Budget ---
  const [budget] = await db.insert(schema.budgets).values({
    name: BUDGET_NAME,
    defaultCurrency: BUDGET_CURRENCY,
  }).returning();

  console.log(`Budget created: ${budget.name} (${BUDGET_CURRENCY})`);

  // --- Budget access ---
  await db.insert(schema.budgetUsers).values({
    budgetId: budget.id,
    userId: adminUser.id,
    role: 'owner',
  });

  // --- Account Groups ---
  const groups = [
    { name: 'Banks', type: 'banks' as const, sortOrder: 0 },
    { name: 'Cash', type: 'cash' as const, sortOrder: 1 },
    { name: 'Crypto', type: 'crypto' as const, sortOrder: 2 },
    { name: 'Loans', type: 'loans' as const, sortOrder: 3 },
    { name: 'Other', type: 'other' as const, sortOrder: 4 },
  ];

  for (const g of groups) {
    await db.insert(schema.accountGroups).values({
      budgetId: budget.id,
      name: g.name,
      type: g.type,
      sortOrder: g.sortOrder,
    });
  }

  console.log('Account groups created: Banks, Cash, Crypto, Loans, Other');

  // --- System categories (required for every budget) ---
  const [systemGroup] = await db.insert(schema.categoryGroups).values({
    budgetId: budget.id,
    name: 'System',
    type: 'income',
    sortOrder: 999,
  }).returning();

  await db.insert(schema.categories).values([
    {
      groupId: systemGroup.id,
      budgetId: budget.id,
      name: 'Starting Balance',
      type: 'income',
      isSystem: true,
      sortOrder: 0,
    },
    {
      groupId: systemGroup.id,
      budgetId: budget.id,
      name: 'Transfer Fee',
      type: 'expense',
      isSystem: true,
      sortOrder: 1,
    },
    {
      groupId: systemGroup.id,
      budgetId: budget.id,
      name: 'Currency Adjustment',
      type: 'income',
      isSystem: true,
      sortOrder: 2,
    },
  ]);

  console.log('System categories created');

  console.log('\nSeeding complete!');
  console.log(`Login: ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}`);
  console.log('\nNext steps:');
  console.log('  1. Create accounts in the UI (Sync → or manually)');
  console.log('  2. Create expense/income categories in the UI');
  console.log('  3. Configure sync connections if needed');
}

seed().catch(console.error);
