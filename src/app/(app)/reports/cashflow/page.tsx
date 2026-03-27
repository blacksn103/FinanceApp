'use client';

import { useEffect, useState, useMemo } from 'react';
import { useBudget } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/currency';
import { cn } from '@/lib/utils';
import { ChevronLeft, ChevronRight, ToggleLeft, ToggleRight } from 'lucide-react';

interface AccountCashflow {
  accountId: string;
  accountName: string;
  currency: string;
  groupId: string;
  groupName: string;
  isArchived: boolean;
  opening: number;
  inflow: number;
  outflow: number;
  net: number;
  closing: number;
  openingBudget: number;
  inflowBudget: number;
  outflowBudget: number;
  netBudget: number;
  closingBudget: number;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function monthStr(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function parseMonth(s: string): [number, number] {
  const [y, m] = s.split('-').map(Number);
  return [y, m];
}

function prevMonth(year: number, month: number): [number, number] {
  return month === 1 ? [year - 1, 12] : [year, month - 1];
}

function nextMonth(year: number, month: number): [number, number] {
  return month === 12 ? [year + 1, 1] : [year, month + 1];
}

function AmountCell({ amount, currency, className, href }: { amount: number; currency: string; className?: string; href?: string }) {
  const color = amount > 0 ? 'text-green-600' : amount < 0 ? 'text-red-500' : 'text-muted-foreground';
  const prefix = amount > 0 ? '+' : '';
  const text = amount === 0 ? formatCurrency(0, currency) : `${prefix}${formatCurrency(amount, currency)}`;

  if (href && amount !== 0) {
    return (
      <td className={cn('px-3 py-2 text-right tabular-nums text-sm whitespace-nowrap', className)}>
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(color, 'underline decoration-dotted underline-offset-2 hover:decoration-solid cursor-pointer')}
        >
          {text}
        </a>
      </td>
    );
  }

  return (
    <td className={cn('px-3 py-2 text-right tabular-nums text-sm whitespace-nowrap', color, className)}>
      {text}
    </td>
  );
}

export default function CashflowReportPage() {
  const { currentBudget } = useBudget();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [data, setData] = useState<AccountCashflow[]>([]);
  const [budgetCurrency, setBudgetCurrency] = useState('USD');
  const [loading, setLoading] = useState(true);
  const [convertToBudget, setConvertToBudget] = useState(false);
  const [hideZero, setHideZero] = useState(true);

  useEffect(() => {
    if (!currentBudget) return;
    setLoading(true);
    fetch(`/api/reports/cashflow?budgetId=${currentBudget.id}&month=${monthStr(year, month)}`)
      .then((r) => r.json())
      .then((d) => {
        setData(d.accounts || []);
        setBudgetCurrency(d.budgetCurrency || 'USD');
      })
      .finally(() => setLoading(false));
  }, [currentBudget, year, month]);

  const goPrev = () => { const [y, m] = prevMonth(year, month); setYear(y); setMonth(m); };
  const goNext = () => { const [y, m] = nextMonth(year, month); setYear(y); setMonth(m); };

  // Group accounts by groupName
  const grouped = useMemo(() => {
    const filtered = hideZero
      ? data.filter((a) => a.opening !== 0 || a.inflow !== 0 || a.outflow !== 0 || a.closing !== 0)
      : data;

    const groups = new Map<string, { groupName: string; accounts: AccountCashflow[] }>();
    for (const acc of filtered) {
      if (!groups.has(acc.groupId)) {
        groups.set(acc.groupId, { groupName: acc.groupName, accounts: [] });
      }
      groups.get(acc.groupId)!.accounts.push(acc);
    }
    return Array.from(groups.values());
  }, [data, hideZero]);

  // Totals per currency (when not converting)
  const totals = useMemo(() => {
    if (convertToBudget) {
      const filtered = hideZero
        ? data.filter((a) => a.opening !== 0 || a.inflow !== 0 || a.outflow !== 0 || a.closing !== 0)
        : data;
      return [{
        currency: budgetCurrency,
        opening: filtered.reduce((s, a) => s + a.openingBudget, 0),
        inflow: filtered.reduce((s, a) => s + a.inflowBudget, 0),
        outflow: filtered.reduce((s, a) => s + a.outflowBudget, 0),
        net: filtered.reduce((s, a) => s + a.netBudget, 0),
        closing: filtered.reduce((s, a) => s + a.closingBudget, 0),
      }];
    }
    // Group totals by currency
    const byCurrency = new Map<string, { opening: number; inflow: number; outflow: number; net: number; closing: number }>();
    const filtered = hideZero
      ? data.filter((a) => a.opening !== 0 || a.inflow !== 0 || a.outflow !== 0 || a.closing !== 0)
      : data;
    for (const a of filtered) {
      const cur = a.currency;
      const existing = byCurrency.get(cur) || { opening: 0, inflow: 0, outflow: 0, net: 0, closing: 0 };
      existing.opening += a.opening;
      existing.inflow += a.inflow;
      existing.outflow += a.outflow;
      existing.net += a.net;
      existing.closing += a.closing;
      byCurrency.set(cur, existing);
    }
    return Array.from(byCurrency.entries()).map(([currency, t]) => ({ currency, ...t }));
  }, [data, convertToBudget, budgetCurrency, hideZero]);

  const lastDayOfMonth = new Date(year, month, 0).getDate();

  if (!currentBudget) return <div className="p-6">Loading...</div>;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="p-4 border-b space-y-3">
        <h2 className="text-xl font-bold">Cashflow</h2>

        <div className="flex items-center justify-between flex-wrap gap-3">
          {/* Month selector */}
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={goPrev}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-sm font-medium min-w-[140px] text-center">
              {MONTH_NAMES[month - 1]} {year}
            </span>
            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={goNext}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          {/* Toggles */}
          <div className="flex items-center gap-4">
            <button
              onClick={() => setHideZero(!hideZero)}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              {hideZero
                ? <ToggleRight className="h-4 w-4 text-primary" />
                : <ToggleLeft className="h-4 w-4" />
              }
              Hide zero accounts
            </button>
            <button
              onClick={() => setConvertToBudget(!convertToBudget)}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              {convertToBudget
                ? <ToggleRight className="h-4 w-4 text-primary" />
                : <ToggleLeft className="h-4 w-4" />
              }
              All in {budgetCurrency}
            </button>
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="flex justify-center py-12 text-muted-foreground">Loading...</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-muted sticky top-0 z-10">
              <tr className="border-b text-xs text-muted-foreground uppercase tracking-wider">
                <th className="px-3 py-2 text-left font-medium">Account</th>
                <th className="px-3 py-2 text-right font-medium">
                  Balance
                  <div className="text-[10px] normal-case tracking-normal text-muted-foreground/70">
                    {String(month).padStart(2, '0')}.{String(1).padStart(2, '0')}.{year}
                  </div>
                </th>
                <th className="px-3 py-2 text-right font-medium" colSpan={2}>
                  {MONTH_NAMES[month - 1]} {year}
                </th>
                <th className="px-3 py-2 text-right font-medium">Net</th>
                <th className="px-3 py-2 text-right font-medium">
                  Balance
                  <div className="text-[10px] normal-case tracking-normal text-muted-foreground/70">
                    {String(month).padStart(2, '0')}.{String(lastDayOfMonth).padStart(2, '0')}.{year}
                  </div>
                </th>
              </tr>
            </thead>
            <tbody>
              {grouped.map((group) => (
                <GroupSection
                  key={group.groupName}
                  group={group}
                  convertToBudget={convertToBudget}
                  budgetCurrency={budgetCurrency}
                  monthStart={`${year}-${String(month).padStart(2, '0')}-01`}
                  monthEnd={`${year}-${String(month).padStart(2, '0')}-${String(lastDayOfMonth).padStart(2, '0')}`}
                />
              ))}

              {/* Totals */}
              {totals.map((t) => (
                <tr key={`total-${t.currency}`} className="border-t-2 font-semibold bg-muted/30">
                  <td className="px-3 py-2 text-sm">Total ({t.currency})</td>
                  <AmountCell amount={t.opening} currency={t.currency} />
                  <AmountCell amount={t.inflow} currency={t.currency} />
                  <AmountCell amount={t.outflow} currency={t.currency} />
                  <AmountCell amount={t.net} currency={t.currency} />
                  <AmountCell amount={t.closing} currency={t.currency} />
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function GroupSection({
  group,
  convertToBudget,
  budgetCurrency,
  monthStart,
  monthEnd,
}: {
  group: { groupName: string; accounts: AccountCashflow[] };
  convertToBudget: boolean;
  budgetCurrency: string;
  monthStart: string;
  monthEnd: string;
}) {
  const accountUrl = (accId: string, from: string, to: string) => {
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    return `/accounts/${accId}?${params.toString()}`;
  };

  return (
    <>
      <tr className="bg-muted/20">
        <td colSpan={6} className="px-3 py-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          {group.groupName}
        </td>
      </tr>
      {group.accounts.map((acc) => {
        const cur = convertToBudget ? budgetCurrency : acc.currency;
        const opening = convertToBudget ? acc.openingBudget : acc.opening;
        const inflow = convertToBudget ? acc.inflowBudget : acc.inflow;
        const outflow = convertToBudget ? acc.outflowBudget : acc.outflow;
        const net = convertToBudget ? acc.netBudget : acc.net;
        const closing = convertToBudget ? acc.closingBudget : acc.closing;
        const monthHref = accountUrl(acc.accountId, monthStart, monthEnd);

        return (
          <tr key={acc.accountId} className="border-b hover:bg-muted/10">
            <td className="px-3 py-2 text-sm">{acc.accountName}</td>
            <AmountCell amount={opening} currency={cur} />
            <AmountCell amount={inflow} currency={cur} href={monthHref} />
            <AmountCell amount={outflow} currency={cur} href={monthHref} />
            <AmountCell amount={net} currency={cur} href={monthHref} />
            <AmountCell amount={closing} currency={cur} />
          </tr>
        );
      })}
    </>
  );
}
