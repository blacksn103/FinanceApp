import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { transactions } from '@/db/schema';
import { eq, and, sql, isNotNull } from 'drizzle-orm';
import { getSession, checkBudgetAccess } from '@/lib/auth-utils';

/**
 * GET /api/projects?budgetId=...
 * Returns distinct project names for a budget.
 */
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const budgetId = request.nextUrl.searchParams.get('budgetId');
  if (!budgetId) {
    return NextResponse.json({ error: 'budgetId required' }, { status: 400 });
  }

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const rows = await db
    .selectDistinct({ project: transactions.project })
    .from(transactions)
    .where(and(
      eq(transactions.budgetId, budgetId),
      eq(transactions.isDeleted, false),
      isNotNull(transactions.project),
      sql`${transactions.project} != ''`,
    ))
    .orderBy(transactions.project);

  return NextResponse.json(rows.map((r) => r.project));
}
