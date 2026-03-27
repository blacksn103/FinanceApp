'use client';

import { useBudget } from '@/components/providers';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ArrowLeftRight, TrendingUp, PieChart, RefreshCw, Scale } from 'lucide-react';
import Link from 'next/link';

export default function ReportsPage() {
  const { currentBudget } = useBudget();

  if (!currentBudget) return <div>Loading...</div>;

  return (
    <div className="space-y-6 p-6">
      <h2 className="text-2xl font-bold">Reports</h2>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Link href="/reports/fees">
          <Card className="h-full hover:bg-muted/30 transition-colors cursor-pointer">
            <CardHeader>
              <div className="flex items-center gap-2">
                <ArrowLeftRight className="h-5 w-5 text-blue-500" />
                <CardTitle className="text-base">Transfer Fees</CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                All fees paid on transfers between accounts.
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/reports/cashflow">
          <Card className="h-full hover:bg-muted/30 transition-colors cursor-pointer">
            <CardHeader>
              <div className="flex items-center gap-2">
                <TrendingUp className="h-5 w-5 text-green-500" />
                <CardTitle className="text-base">Cashflow</CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Monthly inflows, outflows, and balances per account.
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/reports/pnl">
          <Card className="h-full hover:bg-muted/30 transition-colors cursor-pointer">
            <CardHeader>
              <div className="flex items-center gap-2">
                <PieChart className="h-5 w-5 text-purple-500" />
                <CardTitle className="text-base">Profit & Loss</CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Income vs expenses by category across months.
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/reports/balance-sheet">
          <Card className="h-full hover:bg-muted/30 transition-colors cursor-pointer">
            <CardHeader>
              <div className="flex items-center gap-2">
                <Scale className="h-5 w-5 text-indigo-500" />
                <CardTitle className="text-base">Balance Sheet</CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Reconciliation: opening balance + P&L = closing balance.
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/reports/fx-adjustments">
          <Card className="h-full hover:bg-muted/30 transition-colors cursor-pointer">
            <CardHeader>
              <div className="flex items-center gap-2">
                <RefreshCw className="h-5 w-5 text-orange-500" />
                <CardTitle className="text-base">Currency Adjustments</CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                FX rate change effects on foreign-currency balances.
              </p>
            </CardContent>
          </Card>
        </Link>
      </div>
    </div>
  );
}
