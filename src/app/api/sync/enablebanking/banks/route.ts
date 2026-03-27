import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth-utils';
import { createEnableBankingClient } from '@/lib/sync/enablebanking-client';

/** GET /api/sync/enablebanking/banks?country=PT — list available banks */
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const country = request.nextUrl.searchParams.get('country');
  if (!country) {
    return NextResponse.json({ error: 'country param required' }, { status: 400 });
  }

  try {
    const client = createEnableBankingClient();
    const aspsps = await client.getAspsps(country);
    // Return simplified list
    const banks = aspsps.map((a) => ({
      name: a.name,
      country: a.country,
      logo: a.logo,
      psuTypes: a.psu_types,
      maxConsentDays: Math.floor(a.maximum_consent_validity / 86400),
      beta: a.beta,
    }));
    return NextResponse.json(banks);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
