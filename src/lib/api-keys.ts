import { db } from '@/db';
import { apiKeys, users } from '@/db/schema';
import { eq, isNull, and } from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';

export interface ApiUser {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'user';
  apiKeyId: string;
}

const PREFIX = 'fa_';
const KEY_BYTES = 32;

export function generateApiKey(): { full: string; prefix: string } {
  const random = randomBytes(KEY_BYTES).toString('base64url');
  const full = `${PREFIX}${random}`;
  const prefix = full.slice(0, 10);
  return { full, prefix };
}

export async function hashApiKey(key: string): Promise<string> {
  return bcrypt.hash(key, 10);
}

export function maskApiKey(prefix: string): string {
  return `${prefix}${'•'.repeat(8)}`;
}

/**
 * Resolve an API key to a user. Returns null if invalid/revoked.
 *
 * The lookup is O(N_keys_for_prefix). We index by key_prefix (first 10 chars
 * including "fa_"), which has ~62^7 ≈ 3.5T combinations — collisions per user
 * are extremely unlikely in practice.
 */
export async function getUserFromApiKey(key: string | null | undefined): Promise<ApiUser | null> {
  if (!key || !key.startsWith(PREFIX)) return null;
  const prefix = key.slice(0, 10);

  const candidates = await db
    .select({
      keyId: apiKeys.id,
      keyHash: apiKeys.keyHash,
      userId: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      isActive: users.isActive,
    })
    .from(apiKeys)
    .innerJoin(users, eq(apiKeys.userId, users.id))
    .where(and(eq(apiKeys.keyPrefix, prefix), isNull(apiKeys.revokedAt)));

  for (const c of candidates) {
    if (!c.isActive) continue;
    const ok = await bcrypt.compare(key, c.keyHash);
    if (!ok) continue;

    db
      .update(apiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiKeys.id, c.keyId))
      .catch((err) => console.error('[api-keys] lastUsedAt update failed:', err));

    return {
      id: c.userId,
      email: c.email,
      name: c.name,
      role: c.role,
      apiKeyId: c.keyId,
    };
  }
  return null;
}

export function extractApiKey(headers: Headers): string | null {
  const xKey = headers.get('x-api-key');
  if (xKey) return xKey.trim();
  const auth = headers.get('authorization');
  if (auth?.startsWith('Bearer ')) return auth.slice('Bearer '.length).trim();
  return null;
}
