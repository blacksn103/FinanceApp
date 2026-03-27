'use client';

import { formatCurrency, formatCurrencyCompact } from '@/lib/currency';
import { cn } from '@/lib/utils';

interface CurrencyDisplayProps {
  amountCents: number;
  currency: string;
  budgetCurrency?: string;
  amountInBudgetCurrency?: number | null;
  className?: string;
  showOriginal?: boolean;
}

export function CurrencyDisplay({
  amountCents,
  currency,
  budgetCurrency,
  amountInBudgetCurrency,
  className,
  showOriginal = true,
}: CurrencyDisplayProps) {
  const isForeignCurrency = budgetCurrency && currency !== budgetCurrency;
  const displayAmount = isForeignCurrency && amountInBudgetCurrency != null
    ? amountInBudgetCurrency
    : amountCents;
  const displayCurrency = isForeignCurrency && amountInBudgetCurrency != null
    ? budgetCurrency
    : currency;

  return (
    <div className={cn('text-right', className)}>
      <div className={cn(
        'font-medium tabular-nums',
        amountCents < 0 ? 'text-red-600' : amountCents > 0 ? 'text-green-600' : '',
      )}>
        {formatCurrency(displayAmount, displayCurrency)}
      </div>
      {isForeignCurrency && showOriginal && (
        <div className="text-xs text-muted-foreground tabular-nums">
          {formatCurrencyCompact(amountCents, currency)}
        </div>
      )}
    </div>
  );
}
