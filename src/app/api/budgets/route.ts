import { NextResponse } from 'next/server';
import { getSession, getUserBudgets } from '@/lib/auth-utils';

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const userBudgets = await getUserBudgets(session.user.id, session.user.role);
  return NextResponse.json(userBudgets);
}
