import { db } from '@/db';
import { categories, categoryGroups } from '@/db/schema';
import { eq, and } from 'drizzle-orm';

/**
 * Get or create a system category group ("System") for a budget.
 */
async function getOrCreateSystemGroup(budgetId: string): Promise<string> {
  const [existing] = await db
    .select()
    .from(categoryGroups)
    .where(and(
      eq(categoryGroups.budgetId, budgetId),
      eq(categoryGroups.name, 'System'),
    ))
    .limit(1);

  if (existing) return existing.id;

  const [created] = await db
    .insert(categoryGroups)
    .values({ budgetId, name: 'System', type: 'expense' })
    .returning();

  return created.id;
}

/**
 * Get or create a system category by name for a budget.
 * Type defaults to 'income' for Starting Balance, 'expense' for others.
 */
export async function getOrCreateSystemCategory(
  budgetId: string,
  name: string,
  type: 'income' | 'expense' = 'expense',
): Promise<string> {
  const [existing] = await db
    .select()
    .from(categories)
    .where(and(
      eq(categories.budgetId, budgetId),
      eq(categories.name, name),
      eq(categories.isSystem, true),
    ))
    .limit(1);

  if (existing) return existing.id;

  const groupId = await getOrCreateSystemGroup(budgetId);

  const [created] = await db
    .insert(categories)
    .values({ budgetId, groupId, name, type, isSystem: true })
    .returning();

  return created.id;
}
