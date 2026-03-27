import { NextRequest, NextResponse } from 'next/server';
import { getRatesForMonth, updateRatesForMonth } from '@/lib/exchange-rates';

// POST /api/exchange-rates/update — fetch rates and save for current month (idempotent)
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

  try {
    // Always run — updateRatesForMonth uses upsert, safe to re-run
    await updateRatesForMonth(month);
    const rates = await getRatesForMonth(month);
    return NextResponse.json({ success: true, month, currencies: Object.keys(rates) });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to update rates', details: String(error) }, { status: 500 });
  }
}
