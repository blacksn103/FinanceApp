import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { scheduledTransactions } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';

export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json();
  const { payee, memo, amount, currency, categoryId, project, client, frequency, nextDate } = body;

  const [existing] = await db
    .select()
    .from(scheduledTransactions)
    .where(eq(scheduledTransactions.id, params.id))
    .limit(1);

  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (payee !== undefined) updates.payee = payee;
  if (memo !== undefined) updates.memo = memo;
  if (amount !== undefined) updates.amount = amount;
  if (currency !== undefined) updates.currency = currency;
  if (categoryId !== undefined) updates.categoryId = categoryId || null;
  if (project !== undefined) updates.project = project || null;
  if (client !== undefined) updates.client = client || null;
  if (frequency !== undefined) updates.frequency = frequency;
  if (nextDate !== undefined) updates.nextDate = nextDate;

  const [updated] = await db
    .update(scheduledTransactions)
    .set(updates)
    .where(eq(scheduledTransactions.id, params.id))
    .returning();

  return NextResponse.json(updated);
}

export async function DELETE(_request: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const [existing] = await db
    .select()
    .from(scheduledTransactions)
    .where(eq(scheduledTransactions.id, params.id))
    .limit(1);

  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  await db
    .update(scheduledTransactions)
    .set({ isActive: false, updatedAt: new Date() })
    .where(eq(scheduledTransactions.id, params.id));

  return NextResponse.json({ ok: true });
}
