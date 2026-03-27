import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { transactions } from '@/db/schema';
import { getSession, checkBudgetAccess } from '@/lib/auth-utils';
import { buildPayeeCategoryMap, lookupCategory } from '@/lib/auto-categorize';
import Papa from 'papaparse';

interface CsvRow {
  Date?: string;
  Payee?: string;
  Memo?: string;
  Inflow?: string;
  Outflow?: string;
  [key: string]: string | undefined;
}

/**
 * Parse date from DD.MM.YYYY or YYYY-MM-DD format to YYYY-MM-DD.
 */
function parseDate(raw: string): string | null {
  // DD.MM.YYYY
  const dotMatch = raw.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (dotMatch) {
    return `${dotMatch[3]}-${dotMatch[2]}-${dotMatch[1]}`;
  }
  // YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw;
  }
  return null;
}

/**
 * Parse amount string: strip currency symbols, spaces, handle comma as decimal.
 * "€50.00" → 5000, "1 234,56" → 123456
 */
function parseAmount(raw: string): number {
  if (!raw || raw.trim() === '') return 0;
  // Strip currency symbols and spaces
  let cleaned = raw.replace(/[€$£₽¥\s]/g, '');
  // Handle comma as decimal separator (e.g. "1.234,56" → "1234.56")
  if (cleaned.includes(',') && cleaned.includes('.')) {
    // Thousands separator is dot, decimal is comma
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (cleaned.includes(',')) {
    // Comma might be decimal separator
    cleaned = cleaned.replace(',', '.');
  }
  const num = parseFloat(cleaned);
  if (isNaN(num)) return 0;
  return Math.round(num * 100); // Convert to cents
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const formData = await request.formData();
  const file = formData.get('file') as File | null;
  const accountId = formData.get('accountId') as string | null;
  const budgetId = formData.get('budgetId') as string | null;
  const currency = formData.get('currency') as string | null;

  if (!file || !accountId || !budgetId || !currency) {
    return NextResponse.json({ error: 'file, accountId, budgetId, and currency are required' }, { status: 400 });
  }

  const hasAccess = await checkBudgetAccess(session.user.id, budgetId, session.user.role);
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const csvText = await file.text();
  const parsed = Papa.parse<CsvRow>(csvText, {
    header: true,
    skipEmptyLines: true,
  });

  if (parsed.errors.length > 0 && parsed.data.length === 0) {
    return NextResponse.json({ error: 'Failed to parse CSV', details: parsed.errors }, { status: 400 });
  }

  // Validate required columns
  const fields = parsed.meta.fields || [];
  const hasDate = fields.includes('Date');
  if (!hasDate) {
    return NextResponse.json({ error: 'CSV must contain a "Date" column' }, { status: 400 });
  }
  const hasInflow = fields.includes('Inflow');
  const hasOutflow = fields.includes('Outflow');
  if (!hasInflow && !hasOutflow) {
    return NextResponse.json({ error: 'CSV must contain "Inflow" and/or "Outflow" columns' }, { status: 400 });
  }

  // Build payee → category map for auto-categorization
  const categoryMap = await buildPayeeCategoryMap(budgetId);

  let created = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (let i = 0; i < parsed.data.length; i++) {
    const row = parsed.data[i];
    const lineNum = i + 2; // +2 for header + 0-index

    // Parse date
    const dateRaw = (row.Date || '').trim();
    const date = parseDate(dateRaw);
    if (!date) {
      errors.push(`Row ${lineNum}: invalid date "${dateRaw}"`);
      skipped++;
      continue;
    }

    // Parse amounts
    const inflow = parseAmount(row.Inflow || '');
    const outflow = parseAmount(row.Outflow || '');

    if (inflow === 0 && outflow === 0) {
      skipped++;
      continue;
    }

    // Signed amount: inflow positive, outflow negative
    const amount = inflow > 0 ? inflow : -outflow;

    const payee = (row.Payee || '').trim().substring(0, 200) || null;
    const memo = (row.Memo || '').trim().substring(0, 500) || null;
    const categoryId = lookupCategory(payee, categoryMap);

    try {
      await db.insert(transactions).values({
        budgetId,
        accountId,
        date,
        payee,
        memo,
        amount,
        currency,
        categoryId,
        status: 'pending',
        origin: 'manual',
        createdBy: session.user.id,
      });
      created++;
    } catch (error) {
      errors.push(`Row ${lineNum}: database error`);
      skipped++;
    }
  }

  return NextResponse.json({
    created,
    skipped,
    total: parsed.data.length,
    errors: errors.slice(0, 10), // Return first 10 errors
  });
}
