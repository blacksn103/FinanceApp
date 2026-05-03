import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { apiKeys } from '@/db/schema';
import { eq, isNull, and, desc } from 'drizzle-orm';
import { getSession } from '@/lib/auth-utils';
import { generateApiKey, hashApiKey } from '@/lib/api-keys';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rows = await db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      key_prefix: apiKeys.keyPrefix,
      last_used_at: apiKeys.lastUsedAt,
      created_at: apiKeys.createdAt,
    })
    .from(apiKeys)
    .where(and(eq(apiKeys.userId, session.user.id), isNull(apiKeys.revokedAt)))
    .orderBy(desc(apiKeys.createdAt));

  return NextResponse.json({ keys: rows });
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { name } = (await request.json()) as { name?: string };
  const trimmedName = (name || '').trim();
  if (!trimmedName) return NextResponse.json({ error: 'name required' }, { status: 400 });
  if (trimmedName.length > 80) return NextResponse.json({ error: 'name too long' }, { status: 400 });

  const { full, prefix } = generateApiKey();
  const keyHash = await hashApiKey(full);

  const [created] = await db
    .insert(apiKeys)
    .values({
      userId: session.user.id,
      name: trimmedName,
      keyHash,
      keyPrefix: prefix,
    })
    .returning({
      id: apiKeys.id,
      name: apiKeys.name,
      key_prefix: apiKeys.keyPrefix,
      created_at: apiKeys.createdAt,
    });

  // Return the full key ONCE — the user must save it, we won't show it again.
  return NextResponse.json({ ...created, key: full }, { status: 201 });
}
