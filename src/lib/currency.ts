import { CURRENCY_SYMBOLS } from './constants';

export function formatCurrency(amountCents: number, currency: string): string {
  const amount = amountCents / 100;
  const symbol = CURRENCY_SYMBOLS[currency] || currency;
  const formatted = Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return amountCents < 0 ? `-${symbol}${formatted}` : `${symbol}${formatted}`;
}

export function formatCurrencyCompact(amountCents: number, currency: string): string {
  const amount = amountCents / 100;
  const formatted = Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return amountCents < 0 ? `-${formatted} ${currency}` : `${formatted} ${currency}`;
}

export function parseCurrencyInput(input: string): number {
  const cleaned = input.replace(/[^0-9.-]/g, '');
  const amount = parseFloat(cleaned);
  if (isNaN(amount)) return 0;
  return Math.round(amount * 100);
}
