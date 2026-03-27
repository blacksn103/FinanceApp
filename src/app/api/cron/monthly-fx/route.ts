import { NextRequest, NextResponse } from 'next/server';
import { getRatesForMonth, updateRatesForMonth } from '@/lib/exchange-rates';

/**
 * POST /api/cron/monthly-fx
 *
 * Called on the 1st of each month (or manually).
 * Fetches and saves exchange rates for the current month — only if not already saved.
 *
 * Auth: Bearer {CRON_SECRET} or authenticated session.
 */
export async function POST(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  const cronSecret = process.env.CRON_SECRET;

  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    const { getSession } = await import('@/lib/auth-utils');
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  // Always update rates (upsert) — handles partial failures from previous runs
  await updateRatesForMonth(month);

  return NextResponse.json({
    success: true,
    month,
  });
}
