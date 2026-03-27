import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth-utils';
import { YnabClient } from '@/lib/sync/ynab-client';

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const budgetId = request.nextUrl.searchParams.get('budgetId');
  if (!budgetId) {
    return NextResponse.json({ error: 'budgetId is required' }, { status: 400 });
  }

  const token = process.env.YNAB_TOKEN;
  if (!token) {
    return NextResponse.json({ error: 'YNAB_TOKEN not set in .env' }, { status: 500 });
  }

  try {
    const client = new YnabClient(token);
    const accounts = await client.getAccounts(budgetId);

    // Return only open accounts, sorted by name
    const openAccounts = accounts
      .filter((a) => !a.deleted && !a.closed)
      .sort((a, b) => a.name.localeCompare(b.name));

    return NextResponse.json(openAccounts);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch YNAB accounts';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
