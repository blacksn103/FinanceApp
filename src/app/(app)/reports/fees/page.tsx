'use client';

import { useBudget } from '@/components/providers';
import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ArrowLeftRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { formatCurrency } from '@/lib/currency';

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function shiftMonth(year: number, month: number, delta: number): [number, number] {
  let m = month + delta;
  let y = year;
  while (m > 12) { m -= 12; y++; }
  while (m < 1) { m += 12; y--; }
  return [y, m];
}

interface FeeEntry {
  groupId: string;
  date: string;
  feeAmount: number;
  feeCurrency: string;
  legs: Array<{ accountName: string; amount: number }>;
}

export default function FeesReportPage() {
  const { currentBudget } = useBudget();
  const [fees, setFees] = useState<FeeEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [exchangeRates, setExchangeRates] = useState<Record<string, number>>({});

  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);

  const budgetCurrency = currentBudget?.defaultCurrency || 'USD';

  const shift = (delta: number) => {
    const [y, m] = shiftMonth(year, month, delta);
    setYear(y);
    setMonth(m);
  };

  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  const lastDay = new Date(year, month, 0).getDate();
  const from = `${monthKey}-01`;
  const to = `${monthKey}-${String(lastDay).padStart(2, '0')}`;

  // Fetch exchange rates for selected month
  useEffect(() => {
    fetch(`/api/exchange-rates?month=${monthKey}`)
      .then((r) => r.json())
      .then((data) => setExchangeRates(data.rates || {}));
  }, [monthKey]);

  const convertToBudget = useCallback((amountCents: number, fromCurrency: string): number => {
    if (fromCurrency === budgetCurrency) return amountCents;
    const fromRate = exchangeRates[fromCurrency] || (fromCurrency === 'EUR' ? 1 : 0);
    const toRate = exchangeRates[budgetCurrency] || (budgetCurrency === 'EUR' ? 1 : 0);
    if (!fromRate || !toRate) return amountCents;
    return Math.round(amountCents / fromRate * toRate);
  }, [exchangeRates, budgetCurrency]);

  useEffect(() => {
    if (!currentBudget) return;
    setLoading(true);
    const params = new URLSearchParams({ budgetId: currentBudget.id, from, to });
    fetch(`/api/reports/fees?${params}`)
      .then((r) => r.json())
      .then((data) => {
        setFees(data.fees || []);
      })
      .finally(() => setLoading(false));
  }, [currentBudget, from, to]);

  if (!currentBudget) return <div>Loading...</div>;

  const totalInBudget = fees.reduce((sum, f) => sum + convertToBudget(f.feeAmount, f.feeCurrency), 0);

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold">Transfer Fees</h2>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => shift(-1)}>
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <span className="text-sm font-medium min-w-[80px] text-center">
            {MONTH_SHORT[month - 1]} {year}
          </span>
          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => shift(1)}>
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            Total fees: {formatCurrency(totalInBudget, budgetCurrency)}
            <span className="text-sm font-normal text-muted-foreground ml-2">
              ({fees.length} transfer{fees.length !== 1 ? 's' : ''})
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-muted-foreground">Loading...</p>
          ) : fees.length === 0 ? (
            <p className="text-muted-foreground">No transfer fees found for {MONTH_SHORT[month - 1]} {year}.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="pb-2 font-medium">Date</th>
                  <th className="pb-2 font-medium">Transfer</th>
                  <th className="pb-2 font-medium text-right">Fee</th>
                </tr>
              </thead>
              <tbody>
                {fees.map((f) => {
                  const sorted = [...f.legs].sort((a, b) => a.amount - b.amount);
                  const fromAcc = sorted[0];
                  const toAcc = sorted[sorted.length - 1];
                  const isForeignFee = f.feeCurrency !== budgetCurrency;
                  const feeInBudget = convertToBudget(f.feeAmount, f.feeCurrency);
                  return (
                    <tr key={f.groupId} className="border-b hover:bg-muted/30">
                      <td className="py-2 tabular-nums">{f.date}</td>
                      <td className="py-2">
                        <span className="inline-flex items-center gap-1.5">
                          <ArrowLeftRight className="h-3.5 w-3.5 text-blue-400 shrink-0" />
                          {fromAcc?.accountName || '?'}
                          <span className="text-muted-foreground">→</span>
                          {toAcc?.accountName || '?'}
                        </span>
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        <div className="text-red-600">{formatCurrency(isForeignFee ? feeInBudget : f.feeAmount, budgetCurrency)}</div>
                        {isForeignFee && (
                          <div className="text-muted-foreground text-xs">
                            {formatCurrency(f.feeAmount, f.feeCurrency)}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="font-medium">
                  <td className="pt-3" colSpan={2}>Total</td>
                  <td className="pt-3 text-right tabular-nums text-red-600">
                    {formatCurrency(totalInBudget, budgetCurrency)}
                  </td>
                </tr>
              </tfoot>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
