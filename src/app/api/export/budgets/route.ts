import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { budgets } from '@/db/schema';
import { eq } from 'drizzle-orm';

/**
 * GET /api/export/budgets
 *
 * Returns list of active budgets (id, name, currency).
 * Auth: Bearer {CRON_SECRET} or authenticated session.
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  const cronSecret = process.env.CRON_SECRET;

  if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
    // OK
  } else {
    const { getSession } = await import('@/lib/auth-utils');
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  try {
    const rows = await db
      .select({
        id: budgets.id,
        name: budgets.name,
        currency: budgets.defaultCurrency,
      })
      .from(budgets)
      .where(eq(budgets.isActive, true));

    return NextResponse.json({ data: { budgets: rows } });
  } catch (error) {
    console.error('[ExportAPI] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
