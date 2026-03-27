import { auth } from '@/auth';
import { db } from '@/db';
import { budgetUsers, budgets } from '@/db/schema';
import { eq, and } from 'drizzle-orm';

export async function getSession() {
  const session = await auth();
  if (!session?.user) return null;
  return session;
}

export async function getUserBudgets(userId: string, role?: string) {
  const result = await db
    .select({
      id: budgets.id,
      name: budgets.name,
      defaultCurrency: budgets.defaultCurrency,
      description: budgets.description,
      isActive: budgets.isActive,
      role: budgetUsers.role,
    })
    .from(budgetUsers)
    .innerJoin(budgets, eq(budgetUsers.budgetId, budgets.id))
    .where(
      and(eq(budgetUsers.userId, userId), eq(budgets.isActive, true)),
    );

  return result;
}

export async function checkBudgetAccess(userId: string, budgetId: string, userRole?: string) {
  if (userRole === 'admin') return true;

  const result = await db
    .select()
    .from(budgetUsers)
    .where(and(eq(budgetUsers.userId, userId), eq(budgetUsers.budgetId, budgetId)))
    .limit(1);

  return result.length > 0;
}
