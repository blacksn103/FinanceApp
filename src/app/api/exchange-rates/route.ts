import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { exchangeRates } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';

// GET /api/exchange-rates?month=2026-03
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const month = request.nextUrl.searchParams.get('month');
  if (!month) {
    return NextResponse.json({ error: 'month required (YYYY-MM)' }, { status: 400 });
  }

  const rates = await db
    .select()
    .from(exchangeRates)
    .where(eq(exchangeRates.month, month));

  // Return as a map: { "EUR": 0.92, "GBP": 0.79, ... }
  const rateMap: Record<string, number> = {};
  for (const r of rates) {
    rateMap[r.targetCurrency] = r.rate;
  }
  // Base currency always has rate 1
  if (rates.length > 0) {
    rateMap[rates[0].baseCurrency] = 1;
  }

  return NextResponse.json({ month, baseCurrency: rates[0]?.baseCurrency || 'EUR', rates: rateMap });
}

// POST /api/exchange-rates — upsert rates for a month
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const { month, baseCurrency, rates } = body as {
    month: string;
    baseCurrency: string;
    rates: Record<string, number>;
  };

  if (!month || !baseCurrency || !rates) {
    return NextResponse.json({ error: 'month, baseCurrency, and rates required' }, { status: 400 });
  }

  const results = [];
  for (const [targetCurrency, rate] of Object.entries(rates)) {
    if (targetCurrency === baseCurrency) continue;

    // Check if exists
    const existing = await db
      .select()
      .from(exchangeRates)
      .where(and(
        eq(exchangeRates.month, month),
        eq(exchangeRates.baseCurrency, baseCurrency),
        eq(exchangeRates.targetCurrency, targetCurrency),
      ))
      .limit(1);

    if (existing.length > 0) {
      const [updated] = await db
        .update(exchangeRates)
        .set({ rate, updatedAt: new Date() })
        .where(eq(exchangeRates.id, existing[0].id))
        .returning();
      results.push(updated);
    } else {
      const [created] = await db
        .insert(exchangeRates)
        .values({ month, baseCurrency, targetCurrency, rate, source: 'manual' })
        .returning();
      results.push(created);
    }
  }

  return NextResponse.json(results);
}
