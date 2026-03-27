'use client';

import { useEffect, useState } from 'react';
import { useBudget } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/currency';
import { cn } from '@/lib/utils';
import { ChevronLeft, ChevronRight, CheckCircle2, AlertTriangle } from 'lucide-react';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function monthStr(year: number, month: number) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

interface BalanceSheetData {
  month: string;
  budgetCurrency: string;
  openingBalance: number;
  closingBalance: number;
  pnlIncome: number;
  pnlExpenses: number;
  pnlNet: number;
  uncategorized: number;
  transfersNet: number;
  fxAdjustments: number;
  systemCategoryTotal: number;
  systemCategories: Array<{ name: string; total: number }>;
  totalMovement: number;
  expectedClosing: number;
  difference: number;
  diagnostics: {
    openingAtCurrRate: number;
    fxCheck: number;
    allTxnTotal: number;
    classifiedTotal: number;
    classificationGap: number;
    lostTransactions: Array<{
      id: string;
      date: string;
      payee: string | null;
      amount: number;
      currency: string;
      categoryId: string | null;
      hasTransferGroup: boolean;
      accountId: string;
      convertedAmount: number;
    }>;
  };
}

function Row({
  label,
  amount,
  currency,
  bold,
  indent,
  borderTop,
  highlight,
  href,
}: {
  label: string;
  amount: number;
  currency: string;
  bold?: boolean;
  indent?: boolean;
  borderTop?: boolean;
  highlight?: 'green' | 'red' | 'yellow';
  href?: string;
}) {
  const color = amount > 0 ? 'text-green-600' : amount < 0 ? 'text-red-500' : 'text-muted-foreground';
  const bgMap = {
    green: 'bg-green-50 dark:bg-green-950/20',
    red: 'bg-red-50 dark:bg-red-950/20',
    yellow: 'bg-yellow-50 dark:bg-yellow-950/20',
  };
  const bg = highlight ? bgMap[highlight] : '';

  return (
    <tr className={cn(borderTop && 'border-t-2', bg)}>
      <td className={cn('px-4 py-3 text-sm', bold && 'font-bold', indent && 'pl-8')}>
        {label}
      </td>
      <td className={cn('px-4 py-3 text-right tabular-nums text-sm whitespace-nowrap', bold && 'font-bold')}>
        {href && amount !== 0 ? (
          <a href={href} target="_blank" rel="noopener noreferrer"
            className={cn(color, 'underline decoration-dotted underline-offset-2 hover:decoration-solid')}>
            {formatCurrency(amount, currency)}
          </a>
        ) : (
          <span className={color}>{formatCurrency(amount, currency)}</span>
        )}
      </td>
    </tr>
  );
}

export default function BalanceSheetPage() {
  const { currentBudget } = useBudget();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<BalanceSheetData | null>(null);

  useEffect(() => {
    if (!currentBudget) return;
    setLoading(true);
    const m = monthStr(year, month);
    fetch(`/api/reports/balance-sheet?budgetId=${currentBudget.id}&month=${m}`)
      .then((r) => r.json())
      .then((d) => setData(d))
      .finally(() => setLoading(false));
  }, [currentBudget, year, month]);

  const shiftMonth = (delta: number) => {
    let m = month + delta;
    let y = year;
    while (m > 12) { m -= 12; y++; }
    while (m < 1) { m += 12; y--; }
    setYear(y);
    setMonth(m);
  };

  if (!currentBudget) return <div className="p-6">Loading...</div>;

  const cur = data?.budgetCurrency || 'USD';
  const balanced = data ? Math.abs(data.difference) < 1 : false; // < 1 cent tolerance

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="p-4 border-b space-y-3">
        <h2 className="text-xl font-bold">Balance Sheet</h2>
        <p className="text-xs text-muted-foreground">
          Reconciliation of opening balance + P&L movements = closing balance.
          All amounts in {cur} at selected month's exchange rate.
        </p>
        <div className="flex items-center gap-4 flex-wrap">
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => shiftMonth(-1)}>
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <span className="text-sm font-medium min-w-[120px] text-center">
              {MONTH_NAMES[month - 1]} {year}
            </span>
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => shiftMonth(1)}>
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="flex justify-center py-12 text-muted-foreground">Loading...</div>
        ) : !data ? (
          <div className="flex justify-center py-12 text-muted-foreground">No data</div>
        ) : (
          <div className="max-w-xl mx-auto py-6">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b text-xs text-muted-foreground uppercase tracking-wider">
                  <th className="px-4 py-2 text-left font-medium">Item</th>
                  <th className="px-4 py-2 text-right font-medium">Amount ({cur})</th>
                </tr>
              </thead>
              <tbody>
                <Row label="Opening Balance" amount={data.openingBalance} currency={cur} bold
                  href={`/reports/cashflow?month=${monthStr(year, month)}`} />

                {data.fxAdjustments !== 0 && (
                  <Row label="FX Adjustments" amount={data.fxAdjustments} currency={cur} indent
                    href={`/reports/fx-adjustments`} />
                )}

                {/* P&L breakdown */}
                <Row label="Income" amount={data.pnlIncome} currency={cur} indent
                  href={`/reports/pnl?from=${monthStr(year, month)}&to=${monthStr(year, month)}`} />
                <Row label="Expenses" amount={data.pnlExpenses} currency={cur} indent
                  href={`/reports/pnl?from=${monthStr(year, month)}&to=${monthStr(year, month)}`} />
                {data.uncategorized !== 0 && (
                  <Row label="Uncategorized" amount={data.uncategorized} currency={cur} indent />
                )}
                {data.transfersNet !== 0 && (
                  <Row label="Transfer Fees Net" amount={data.transfersNet} currency={cur} indent />
                )}
                {data.systemCategories?.length > 0 && data.systemCategories.map((sc) => (
                  <Row key={sc.name} label={sc.name} amount={sc.total} currency={cur} indent />
                ))}

                <Row label="Total Movement" amount={data.totalMovement} currency={cur} bold borderTop />

                <Row label="Closing Balance" amount={data.closingBalance} currency={cur} bold borderTop
                  href={`/reports/cashflow?month=${monthStr(year, month)}`} />

                {/* Reconciliation */}
                <Row label="Expected Closing" amount={data.expectedClosing} currency={cur} indent />

                <tr className={cn('border-t-2', balanced ? 'bg-green-50 dark:bg-green-950/20' : 'bg-red-50 dark:bg-red-950/20')}>
                  <td className="px-4 py-3 text-sm font-bold">
                    <div className="flex items-center gap-2">
                      {balanced ? (
                        <CheckCircle2 className="h-4 w-4 text-green-600" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-red-500" />
                      )}
                      Difference
                    </div>
                  </td>
                  <td className={cn(
                    'px-4 py-3 text-right tabular-nums text-sm font-bold',
                    balanced ? 'text-green-600' : 'text-red-500'
                  )}>
                    {formatCurrency(data.difference, cur)}
                  </td>
                </tr>
              </tbody>
            </table>

            {!balanced && data.diagnostics && (
              <div className="mt-6 border rounded-md p-4 bg-muted/20">
                <h3 className="text-sm font-semibold mb-3">Diagnostics</h3>
                <table className="w-full text-xs">
                  <tbody>
                    <tr className="border-b">
                      <td className="py-1.5 text-muted-foreground">Opening at curr rate</td>
                      <td className="py-1.5 text-right tabular-nums">{formatCurrency(data.diagnostics.openingAtCurrRate, cur)}</td>
                    </tr>
                    <tr className="border-b">
                      <td className="py-1.5 text-muted-foreground">Opening (prev rate) + FX Adj</td>
                      <td className="py-1.5 text-right tabular-nums">{formatCurrency(data.openingBalance + data.fxAdjustments, cur)}</td>
                    </tr>
                    <tr className={cn('border-b', data.diagnostics.fxCheck !== 0 && 'text-red-500')}>
                      <td className="py-1.5">FX Check (should be 0)</td>
                      <td className="py-1.5 text-right tabular-nums font-semibold">{formatCurrency(data.diagnostics.fxCheck, cur)}</td>
                    </tr>
                    <tr className="border-b">
                      <td className="py-1.5 text-muted-foreground">All txns in month (raw sum)</td>
                      <td className="py-1.5 text-right tabular-nums">{formatCurrency(data.diagnostics.allTxnTotal, cur)}</td>
                    </tr>
                    <tr className="border-b">
                      <td className="py-1.5 text-muted-foreground">Classified total (P&L + uncat + transfers + system)</td>
                      <td className="py-1.5 text-right tabular-nums">{formatCurrency(data.diagnostics.classifiedTotal, cur)}</td>
                    </tr>
                    <tr className={cn(data.diagnostics.classificationGap !== 0 && 'text-red-500')}>
                      <td className="py-1.5">Classification Gap (should be 0)</td>
                      <td className="py-1.5 text-right tabular-nums font-semibold">{formatCurrency(data.diagnostics.classificationGap, cur)}</td>
                    </tr>
                  </tbody>
                </table>
                {data.diagnostics.lostTransactions?.length > 0 && (
                  <>
                    <h4 className="text-xs font-semibold mt-4 mb-2">
                      Unclassified Transactions ({data.diagnostics.lostTransactions.length})
                    </h4>
                    <table className="w-full text-xs border">
                      <thead>
                        <tr className="bg-muted/50 text-left">
                          <th className="px-2 py-1">Date</th>
                          <th className="px-2 py-1">Payee</th>
                          <th className="px-2 py-1">Category</th>
                          <th className="px-2 py-1 text-right">Amount</th>
                          <th className="px-2 py-1 text-right">In {cur}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.diagnostics.lostTransactions.map((t) => (
                          <tr key={t.id} className="border-t">
                            <td className="px-2 py-1">{t.date}</td>
                            <td className="px-2 py-1">{t.payee || '—'}</td>
                            <td className="px-2 py-1 text-muted-foreground">
                              {t.categoryId || '—'}
                            </td>
                            <td className="px-2 py-1 text-right tabular-nums">
                              {formatCurrency(t.amount, t.currency)}
                            </td>
                            <td className="px-2 py-1 text-right tabular-nums">
                              {formatCurrency(t.convertedAmount, cur)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )}

                <p className="mt-3 text-[10px] text-muted-foreground">
                  FX Check ≠ 0 → FX adjustment calc differs from opening balance conversion.
                  Classification Gap ≠ 0 → some transactions are not captured by any category (e.g. category without a group).
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
