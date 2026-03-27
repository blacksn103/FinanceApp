import OpenAI from 'openai';
import { Category, Account } from './db.js';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export interface MatchResult {
  categoryId: string;
  categoryName: string;
  groupName: string;
}

export async function matchCategory(
  userReply: string,
  categories: Category[],
): Promise<MatchResult | null> {
  const categoryList = categories
    .map((c, i) => `${i}: ${c.groupName} > ${c.name}`)
    .join('\n');

  const response = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    temperature: 0,
    messages: [
      {
        role: 'system',
        content: `You match user input to a budget category. The user will type a category name in Russian or English — it may be exact, abbreviated, or approximate. Find the best match from the numbered list below. Return ONLY the number (index) of the matching category. If absolutely nothing matches, return -1.

Categories:
${categoryList}`,
      },
      {
        role: 'user',
        content: userReply,
      },
    ],
  });

  const raw = response.choices[0]?.message?.content?.trim() ?? '';
  const idx = parseInt(raw, 10);

  if (isNaN(idx) || idx < 0 || idx >= categories.length) {
    // Fallback: try direct substring match
    const lower = userReply.toLowerCase();
    const found = categories.find((c) => c.name.toLowerCase() === lower)
      || categories.find((c) => c.name.toLowerCase().includes(lower))
      || categories.find((c) => lower.includes(c.name.toLowerCase()));
    if (!found) return null;
    return {
      categoryId: found.id,
      categoryName: found.name,
      groupName: found.groupName,
    };
  }

  const c = categories[idx];
  return {
    categoryId: c.id,
    categoryName: c.name,
    groupName: c.groupName,
  };
}

export interface TransferIntent {
  accountId: string;
  accountName: string;
}

const TRANSFER_PATTERNS = [
  /^transfer\s+(?:from|to|из|в|с|на|от)\s+(.+)$/i,
  /^трансфер\s+(?:from|to|из|в|с|на|от)\s+(.+)$/i,
  /^перевод\s+(?:from|to|из|в|с|на|от)\s+(.+)$/i,
  /^transfer\s+(.+)$/i,
  /^трансфер\s+(.+)$/i,
  /^перевод\s+(.+)$/i,
];

export function isTransferIntent(text: string): boolean {
  return TRANSFER_PATTERNS.some((p) => p.test(text.trim()));
}

export async function matchAccount(
  userReply: string,
  accounts: Account[],
): Promise<TransferIntent | null> {
  // Extract the account name part
  let accountQuery = userReply.trim();
  for (const p of TRANSFER_PATTERNS) {
    const m = accountQuery.match(p);
    if (m) { accountQuery = m[1].trim(); break; }
  }

  // Try direct match first
  const lower = accountQuery.toLowerCase();
  const direct = accounts.find((a) => a.name.toLowerCase() === lower)
    || accounts.find((a) => a.name.toLowerCase().includes(lower))
    || accounts.find((a) => lower.includes(a.name.toLowerCase()));
  if (direct) {
    return { accountId: direct.id, accountName: direct.name };
  }

  // LLM fallback
  const accountList = accounts.map((a, i) => `${i}: ${a.name} (${a.currency})`).join('\n');

  const response = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    temperature: 0,
    messages: [
      {
        role: 'system',
        content: `You match user input to a financial account. The user will type an account name — it may be exact, abbreviated, or approximate. Find the best match from the numbered list below. Return ONLY the number (index). If nothing matches, return -1.

Accounts:
${accountList}`,
      },
      { role: 'user', content: accountQuery },
    ],
  });

  const raw = response.choices[0]?.message?.content?.trim() ?? '';
  const idx = parseInt(raw, 10);
  if (isNaN(idx) || idx < 0 || idx >= accounts.length) return null;

  const a = accounts[idx];
  return { accountId: a.id, accountName: a.name };
}
