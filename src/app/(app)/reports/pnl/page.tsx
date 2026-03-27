'use client';

import { useEffect, useState } from 'react';
import { useBudget } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/currency';
import { cn } from '@/lib/utils';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface CategoryRow {
  categoryId: string;
  name: string;
  byMonth: Record<string, number>;
  total: number;
}

interface GroupRow {
  groupId: string;
  groupName: string;
  groupType: string;
  categories: CategoryRow[];
  byMonth: Record<string, number>;
  total: number;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function monthLabel(m: string): string {
  const [y, mo] = m.split('-').map(Number);
  return `${MONTH_SHORT[mo - 1]} ${y}`;
}

function monthBounds(m: string): { start: string; end: string } {
  const [y, mo] = m.split('-').map(Number);
  const lastDay = new Date(y, mo, 0).getDate();
  return {
    start: `${m}-01`,
    end: `${m}-${String(lastDay).padStart(2, '0')}`,
  };
}

function shiftMonth(year: number, month: number, delta: number): [number, number] {
  let m = month + delta;
  let y = year;
  while (m > 12) { m -= 12; y++; }
  while (m < 1) { m += 12; y--; }
  return [y, m];
}

function monthStr(y: number, m: number) {
  return `${y}-${String(m).padStart(2, '0')}`;
}

function Amt({ amount, currency, href, bold }: { amount: number; currency: string; href?: string; bold?: boolean }) {
  const color = amount > 0 ? 'text-green-600' : amount < 0 ? 'text-red-500' : 'text-muted-foreground';
  const text = formatCurrency(amount, currency);
  const cls = cn('px-2 py-2 text-right tabular-nums text-xs whitespace-nowrap', bold && 'font-semibold');

  if (href && amount !== 0) {
    return (
      <td className={cls}>
        <a href={href} target="_blank" rel="noopener noreferrer"
          className={cn(color, 'underline decoration-dotted underline-offset-2 hover:decoration-solid')}>
          {text}
        </a>
      </td>
    );
  }
  return <td className={cn(cls, color)}>{text}</td>;
}

export default function PnlReportPage() {
  const { currentBudget } = useBudget();
  const now = new Date();

  // Default: last 3 months
  const [fromY, fromM] = shiftMonth(now.getFullYear(), now.getMonth() + 1, -2);
  const [fromYear, setFromYear] = useState(fromY);
  const [fromMonth, setFromMonth] = useState(fromM);
  const [toYear, setToYear] = useState(now.getFullYear());
  const [toMonth, setToMonth] = useState(now.getMonth() + 1);

  const [loading, setLoading] = useState(true);
  const [months, setMonths] = useState<string[]>([]);
  const [incomeGroups, setIncomeGroups] = useState<GroupRow[]>([]);
  const [expenseGroups, setExpenseGroups] = useState<GroupRow[]>([]);
  const [totalIncomeByMonth, setTotalIncomeByMonth] = useState<Record<string, number>>({});
  const [totalExpensesByMonth, setTotalExpensesByMonth] = useState<Record<string, number>>({});
  const [totalIncome, setTotalIncome] = useState(0);
  const [totalExpenses, setTotalExpenses] = useState(0);
  const [uncategorizedByMonth, setUncategorizedByMonth] = useState<Record<string, number>>({});
  const [uncategorizedTotal, setUncategorizedTotal] = useState(0);
  const [transferFeesByMonth, setTransferFeesByMonth] = useState<Record<string, number>>({});
  const [transferFeesTotal, setTransferFeesTotal] = useState(0);
  const [fxAdjustmentsByMonth, setFxAdjustmentsByMonth] = useState<Record<string, number>>({});
  const [fxAdjustmentsTotal, setFxAdjustmentsTotal] = useState(0);
  const [netIncome, setNetIncome] = useState(0);
  const [budgetCurrency, setBudgetCurrency] = useState('USD');

  useEffect(() => {
    if (!currentBudget) return;
    setLoading(true);
    const fm = monthStr(fromYear, fromMonth);
    const tm = monthStr(toYear, toMonth);
    fetch(`/api/reports/pnl?budgetId=${currentBudget.id}&fromMonth=${fm}&toMonth=${tm}`)
      .then((r) => r.json())
      .then((d) => {
        setMonths(d.months || []);
        setIncomeGroups(d.incomeGroups || []);
        setExpenseGroups(d.expenseGroups || []);
        setTotalIncomeByMonth(d.totalIncomeByMonth || {});
        setTotalExpensesByMonth(d.totalExpensesByMonth || {});
        setTotalIncome(d.totalIncome || 0);
        setTotalExpenses(d.totalExpenses || 0);
        setUncategorizedByMonth(d.uncategorizedByMonth || {});
        setUncategorizedTotal(d.uncategorizedTotal || 0);
        setTransferFeesByMonth(d.transferFeesByMonth || {});
        setTransferFeesTotal(d.transferFeesTotal || 0);
        setFxAdjustmentsByMonth(d.fxAdjustmentsByMonth || {});
        setFxAdjustmentsTotal(d.fxAdjustmentsTotal || 0);
        setNetIncome(d.netIncome || 0);
        setBudgetCurrency(d.budgetCurrency || 'USD');
      })
      .finally(() => setLoading(false));
  }, [currentBudget, fromYear, fromMonth, toYear, toMonth]);

  const shiftFrom = (delta: number) => {
    const [y, m] = shiftMonth(fromYear, fromMonth, delta);
    setFromYear(y); setFromMonth(m);
  };
  const shiftTo = (delta: number) => {
    const [y, m] = shiftMonth(toYear, toMonth, delta);
    setToYear(y); setToMonth(m);
  };

  const showTotal = months.length > 1;
  const colCount = months.length + 1 + (showTotal ? 1 : 0); // category + months + total

  if (!currentBudget) return <div className="p-6">Loading...</div>;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="p-4 border-b space-y-3">
        <h2 className="text-xl font-bold">Profit & Loss</h2>
        <div className="flex items-center gap-4 flex-wrap">
          <div className="flex items-center gap-1">
            <span className="text-xs text-muted-foreground mr-1">From</span>
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => shiftFrom(-1)}>
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <span className="text-sm font-medium min-w-[80px] text-center">
              {MONTH_SHORT[fromMonth - 1]} {fromYear}
            </span>
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => shiftFrom(1)}>
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
          <div className="flex items-center gap-1">
            <span className="text-xs text-muted-foreground mr-1">To</span>
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => shiftTo(-1)}>
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <span className="text-sm font-medium min-w-[80px] text-center">
              {MONTH_SHORT[toMonth - 1]} {toYear}
            </span>
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => shiftTo(1)}>
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
          <span className="text-xs text-muted-foreground">All in {budgetCurrency}</span>
        </div>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="flex justify-center py-12 text-muted-foreground">Loading...</div>
        ) : (
          <table className="w-full text-sm border-collapse">
            <thead className="bg-muted sticky top-0 z-10">
              <tr className="border-b text-xs text-muted-foreground uppercase tracking-wider">
                <th className="px-3 py-2 text-left font-medium sticky left-0 bg-muted z-20 min-w-[180px]">Category</th>
                {months.map((m) => (
                  <th key={m} className="px-2 py-2 text-right font-medium min-w-[100px]">{monthLabel(m)}</th>
                ))}
                {showTotal && (
                  <th className="px-2 py-2 text-right font-medium min-w-[110px] bg-muted/70">Total</th>
                )}
              </tr>
            </thead>
            <tbody>
              {/* Income */}
              <tr className="bg-green-50 dark:bg-green-950/20">
                <td colSpan={colCount} className="px-3 py-2 text-xs font-bold text-green-700 dark:text-green-400 uppercase tracking-wider sticky left-0">
                  Income
                </td>
              </tr>
              {incomeGroups.map((group) => (
                <GroupSection key={group.groupId} group={group} months={months} currency={budgetCurrency} showTotal={showTotal} />
              ))}
              <tr className="border-t bg-green-50/50 dark:bg-green-950/10">
                <td className="px-3 py-2 text-sm font-semibold sticky left-0 bg-green-50/50 dark:bg-green-950/10">Total Income</td>
                {months.map((m) => (
                  <Amt key={m} amount={totalIncomeByMonth[m] || 0} currency={budgetCurrency} bold />
                ))}
                {showTotal && <Amt amount={totalIncome} currency={budgetCurrency} bold />}
              </tr>

              {/* Expenses */}
              <tr className="bg-red-50 dark:bg-red-950/20">
                <td colSpan={colCount} className="px-3 py-2 text-xs font-bold text-red-700 dark:text-red-400 uppercase tracking-wider sticky left-0">
                  Expenses
                </td>
              </tr>
              {expenseGroups.map((group) => (
                <GroupSection key={group.groupId} group={group} months={months} currency={budgetCurrency} showTotal={showTotal} />
              ))}
              <tr className="border-t bg-red-50/50 dark:bg-red-950/10">
                <td className="px-3 py-2 text-sm font-semibold sticky left-0 bg-red-50/50 dark:bg-red-950/10">Total Expenses</td>
                {months.map((m) => (
                  <Amt key={m} amount={totalExpensesByMonth[m] || 0} currency={budgetCurrency} bold />
                ))}
                {showTotal && <Amt amount={totalExpenses} currency={budgetCurrency} bold />}
              </tr>

              {/* Uncategorized */}
              {uncategorizedTotal !== 0 && (
                <tr className="border-t">
                  <td className="px-3 py-2 text-sm text-muted-foreground sticky left-0 bg-background">Uncategorized</td>
                  {months.map((m) => {
                    const { start, end } = monthBounds(m);
                    const href = `/accounts/all?from=${start}&to=${end}&uncategorized=1`;
                    return <Amt key={m} amount={uncategorizedByMonth[m] || 0} currency={budgetCurrency} href={href} />;
                  })}
                  {showTotal && <Amt amount={uncategorizedTotal} currency={budgetCurrency} />}
                </tr>
              )}

              {/* System */}
              {(transferFeesTotal !== 0 || fxAdjustmentsTotal !== 0) && (
                <>
                  <tr className="bg-orange-50 dark:bg-orange-950/20">
                    <td colSpan={colCount} className="px-3 py-2 text-xs font-bold text-orange-700 dark:text-orange-400 uppercase tracking-wider sticky left-0">
                      System
                    </td>
                  </tr>
                  {transferFeesTotal !== 0 && (
                    <tr className="border-b hover:bg-muted/10">
                      <td className="px-3 py-2 pl-6 text-sm sticky left-0 bg-background">Transfer Fees</td>
                      {months.map((m) => {
                        const { start, end } = monthBounds(m);
                        const href = `/reports/fees?from=${start}&to=${end}`;
                        return <Amt key={m} amount={transferFeesByMonth[m] || 0} currency={budgetCurrency} href={href} />;
                      })}
                      {showTotal && <Amt amount={transferFeesTotal} currency={budgetCurrency} bold />}
                    </tr>
                  )}
                  {fxAdjustmentsTotal !== 0 && (
                    <tr className="border-b hover:bg-muted/10">
                      <td className="px-3 py-2 pl-6 text-sm sticky left-0 bg-background">FX Adjustments</td>
                      {months.map((m) => (
                        <Amt key={m} amount={fxAdjustmentsByMonth[m] || 0} currency={budgetCurrency} href="/reports/fx-adjustments" />
                      ))}
                      {showTotal && <Amt amount={fxAdjustmentsTotal} currency={budgetCurrency} bold />}
                    </tr>
                  )}
                </>
              )}

              {/* Net */}
              <tr className="border-t-2 bg-muted/30">
                <td className="px-3 py-3 font-bold sticky left-0 bg-muted/30">Net Income</td>
                {months.map((m) => {
                  const net = (totalIncomeByMonth[m] || 0) + (totalExpensesByMonth[m] || 0)
                    + (uncategorizedByMonth[m] || 0) + (transferFeesByMonth[m] || 0) + (fxAdjustmentsByMonth[m] || 0);
                  return <Amt key={m} amount={net} currency={budgetCurrency} bold />;
                })}
                {showTotal && <Amt amount={netIncome} currency={budgetCurrency} bold />}
              </tr>
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function GroupSection({
  group,
  months,
  currency,
  showTotal,
}: {
  group: GroupRow;
  months: string[];
  currency: string;
  showTotal: boolean;
}) {
  return (
    <>
      <tr className="bg-muted/20">
        <td className="px-3 py-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider sticky left-0 bg-muted/20">
          {group.groupName}
        </td>
        {months.map((m) => (
          <td key={m} className="px-2 py-1.5 text-right text-xs font-semibold tabular-nums text-muted-foreground">
            {formatCurrency(group.byMonth[m] || 0, currency)}
          </td>
        ))}
        {showTotal && (
          <td className="px-2 py-1.5 text-right text-xs font-semibold tabular-nums text-muted-foreground bg-muted/40">
            {formatCurrency(group.total, currency)}
          </td>
        )}
      </tr>
      {group.categories.map((cat) => {
        return (
          <tr key={cat.categoryId} className="border-b hover:bg-muted/10">
            <td className="px-3 py-2 pl-6 text-sm sticky left-0 bg-background">{cat.name}</td>
            {months.map((m) => {
              const { start, end } = monthBounds(m);
              const href = `/accounts/all?from=${start}&to=${end}&search=${encodeURIComponent(cat.name)}&searchField=category`;
              return <Amt key={m} amount={cat.byMonth[m] || 0} currency={currency} href={href} />;
            })}
            {showTotal && (
              <Amt amount={cat.total} currency={currency} bold />
            )}
          </tr>
        );
      })}
    </>
  );
}
