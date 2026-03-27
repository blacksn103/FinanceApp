import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { syncConnections, financialAccounts } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const budgetId = request.nextUrl.searchParams.get('budgetId');
  if (!budgetId) {
    return NextResponse.json({ error: 'budgetId required' }, { status: 400 });
  }

  const connections = await db
    .select({
      id: syncConnections.id,
      budgetId: syncConnections.budgetId,
      accountId: syncConnections.accountId,
      provider: syncConnections.provider,
      config: syncConnections.config,
      lastSyncAt: syncConnections.lastSyncAt,
      lastSyncResult: syncConnections.lastSyncResult,
      createdAt: syncConnections.createdAt,
      accountName: financialAccounts.name,
      accountCurrency: financialAccounts.currency,
    })
    .from(syncConnections)
    .leftJoin(financialAccounts, eq(syncConnections.accountId, financialAccounts.id))
    .where(eq(syncConnections.budgetId, budgetId));

  return NextResponse.json(connections);
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const { budgetId, accountId, provider, config } = body;

  if (!budgetId || !provider) {
    return NextResponse.json({ error: 'budgetId, provider required' }, { status: 400 });
  }

  const [connection] = await db
    .insert(syncConnections)
    .values({
      budgetId,
      accountId,
      provider,
      config: config || {},
    })
    .returning();

  return NextResponse.json(connection, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const { id, accountId, config } = body;

  if (!id) {
    return NextResponse.json({ error: 'id required' }, { status: 400 });
  }

  const updates: Record<string, unknown> = {};
  if (accountId !== undefined) updates.accountId = accountId;
  if (config !== undefined) updates.config = config;

  const [updated] = await db
    .update(syncConnections)
    .set(updates)
    .where(eq(syncConnections.id, id))
    .returning();

  return NextResponse.json(updated);
}

export async function DELETE(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const id = request.nextUrl.searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'id required' }, { status: 400 });
  }

  await db.delete(syncConnections).where(eq(syncConnections.id, id));
  return NextResponse.json({ success: true });
}
