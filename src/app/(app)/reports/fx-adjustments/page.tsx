'use client';

import { useEffect, useState } from 'react';
import { useBudget } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/currency';
import { cn } from '@/lib/utils';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface AccountRow {
  accountId: string;
  accountName: string;
  currency: string;
  groupName: string;
  nativeBalance: number;
  prevRate: number | null;
  currRate: number | null;
  prevBudgetValue: number;
  currBudgetValue: number;
  adjustment: number;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function monthStr(year: number, month: number) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function prevMonthLabel(year: number, month: number): string {
  if (month === 1) return `${MONTH_NAMES[11]} ${year - 1}`;
  return `${MONTH_NAMES[month - 2]} ${year}`;
}

function formatRate(rate: number | null): string {
  if (rate === null) return '—';
  if (rate >= 100) return rate.toFixed(2);
  if (rate >= 1) return rate.toFixed(4);
  return rate.toFixed(8);
}

export default function FxAdjustmentsPage() {
  const { currentBudget } = useBudget();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);

  const [loading, setLoading] = useState(true);
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [budgetCurrency, setBudgetCurrency] = useState('USD');
  const [prevMonth, setPrevMonth] = useState('');

  useEffect(() => {
    if (!currentBudget) return;
    setLoading(true);
    const m = monthStr(year, month);
    fetch(`/api/reports/fx-adjustments?budgetId=${currentBudget.id}&month=${m}`)
      .then((r) => r.json())
      .then((d) => {
        setAccounts(d.accounts || []);
        setBudgetCurrency(d.budgetCurrency || 'USD');
        setPrevMonth(d.prevMonth || '');
      })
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

  // Group by groupName
  const grouped = new Map<string, AccountRow[]>();
  for (const acc of accounts) {
    const list = grouped.get(acc.groupName) || [];
    list.push(acc);
    grouped.set(acc.groupName, list);
  }

  // Grand total adjustment
  let grandTotal = 0;
  for (const acc of accounts) {
    grandTotal += acc.adjustment;
  }

  const pm = prevMonthLabel(year, month);
  const cm = `${MONTH_NAMES[month - 1]} ${year}`;

  if (!currentBudget) return <div className="p-6">Loading...</div>;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="p-4 border-b space-y-3">
        <h2 className="text-xl font-bold">Currency Adjustments</h2>
        <p className="text-xs text-muted-foreground">
          Effect of exchange rate changes on foreign-currency balances at month transition.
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

      {/* Table */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="flex justify-center py-12 text-muted-foreground">Loading...</div>
        ) : accounts.length === 0 ? (
          <div className="flex justify-center py-12 text-muted-foreground">
            No foreign-currency accounts or no adjustments for this month.
          </div>
        ) : (
          <table className="w-full text-sm border-collapse">
            <thead className="bg-muted sticky top-0 z-10">
              <tr className="border-b text-xs text-muted-foreground uppercase tracking-wider">
                <th className="px-3 py-2 text-left font-medium sticky left-0 bg-muted z-20 min-w-[160px]">Account</th>
                <th className="px-2 py-2 text-right font-medium min-w-[110px]">
                  <div>Balance</div>
                  <div className="font-normal normal-case tracking-normal">end of {pm}</div>
                </th>
                <th className="px-2 py-2 text-right font-medium min-w-[90px]">
                  <div>Rate</div>
                  <div className="font-normal normal-case tracking-normal">{pm}</div>
                </th>
                <th className="px-2 py-2 text-right font-medium min-w-[90px]">
                  <div>Rate</div>
                  <div className="font-normal normal-case tracking-normal">{cm}</div>
                </th>
                <th className="px-2 py-2 text-right font-medium min-w-[110px]">
                  <div>In {budgetCurrency}</div>
                  <div className="font-normal normal-case tracking-normal">end of {pm}</div>
                </th>
                <th className="px-2 py-2 text-right font-medium min-w-[110px]">
                  <div>In {budgetCurrency}</div>
                  <div className="font-normal normal-case tracking-normal">start of {cm}</div>
                </th>
                <th className="px-2 py-2 text-right font-medium min-w-[110px] bg-muted/70">
                  <div>FX Adj.</div>
                  <div className="font-normal normal-case tracking-normal">in {budgetCurrency}</div>
                </th>
              </tr>
            </thead>
            <tbody>
              {Array.from(grouped.entries()).map(([groupName, groupAccounts]) => {
                const groupAdj = groupAccounts.reduce((s, a) => s + a.adjustment, 0);
                return (
                  <GroupSection
                    key={groupName}
                    groupName={groupName}
                    accounts={groupAccounts}
                    budgetCurrency={budgetCurrency}
                    groupAdjustment={groupAdj}
                  />
                );
              })}

              {/* Grand total */}
              <tr className="border-t-2 bg-muted/30">
                <td className="px-3 py-3 font-bold sticky left-0 bg-muted/30">Total Adjustments</td>
                <td />
                <td />
                <td />
                <td />
                <td />
                <td className={cn(
                  'px-2 py-3 text-right tabular-nums font-bold bg-muted/50',
                  grandTotal > 0 ? 'text-green-600' : grandTotal < 0 ? 'text-red-500' : 'text-muted-foreground'
                )}>
                  {formatCurrency(grandTotal, budgetCurrency)}
                </td>
              </tr>
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function GroupSection({
  groupName,
  accounts,
  budgetCurrency,
  groupAdjustment,
}: {
  groupName: string;
  accounts: AccountRow[];
  budgetCurrency: string;
  groupAdjustment: number;
}) {
  return (
    <>
      {/* Group header */}
      <tr className="bg-muted/20">
        <td
          className="px-3 py-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider sticky left-0 bg-muted/20"
          colSpan={7}
        >
          {groupName}
        </td>
      </tr>
      {/* Account rows */}
      {accounts.map((acc) => (
        <tr key={acc.accountId} className="border-b hover:bg-muted/10">
          <td className="px-3 py-2 pl-6 text-sm sticky left-0 bg-background">
            <div>{acc.accountName}</div>
            <div className="text-[10px] text-muted-foreground">{acc.currency}</div>
          </td>
          <td className="px-2 py-2 text-right tabular-nums text-xs whitespace-nowrap">
            {formatCurrency(acc.nativeBalance, acc.currency)}
          </td>
          <td className="px-2 py-2 text-right tabular-nums text-xs whitespace-nowrap text-muted-foreground">
            {formatRate(acc.prevRate)}
          </td>
          <td className="px-2 py-2 text-right tabular-nums text-xs whitespace-nowrap text-muted-foreground">
            {formatRate(acc.currRate)}
          </td>
          <td className="px-2 py-2 text-right tabular-nums text-xs whitespace-nowrap">
            {formatCurrency(acc.prevBudgetValue, budgetCurrency)}
          </td>
          <td className="px-2 py-2 text-right tabular-nums text-xs whitespace-nowrap">
            {formatCurrency(acc.currBudgetValue, budgetCurrency)}
          </td>
          <td className={cn(
            'px-2 py-2 text-right tabular-nums text-xs whitespace-nowrap font-semibold',
            acc.adjustment > 0 ? 'text-green-600' : acc.adjustment < 0 ? 'text-red-500' : 'text-muted-foreground'
          )}>
            {formatCurrency(acc.adjustment, budgetCurrency)}
          </td>
        </tr>
      ))}
    </>
  );
}
