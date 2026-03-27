'use client';

import { useEffect, useState } from 'react';
import { useBudget } from '@/components/providers';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatCurrency } from '@/lib/currency';
import { Wallet, TrendingUp, TrendingDown } from 'lucide-react';

interface AccountGroup {
  id: string;
  name: string;
  type: string;
  accounts: Array<{
    id: string;
    name: string;
    isLoanAccount: boolean;
    balances: Array<{ currency: string; balance: number }>;
  }>;
}

interface Transaction {
  id: string;
  date: string;
  payee: string;
  amount: number;
  currency: string;
  categoryName: string | null;
}

export default function DashboardPage() {
  const { currentBudget, loading: budgetLoading } = useBudget();
  const [groups, setGroups] = useState<AccountGroup[]>([]);
  const [recentTxns, setRecentTxns] = useState<Transaction[]>([]);
  const [, setLoading] = useState(true);

  useEffect(() => {
    if (!currentBudget) return;

    setLoading(true);
    Promise.all([
      fetch(`/api/accounts?budgetId=${currentBudget.id}`).then((r) => r.json()),
      fetch(`/api/transactions?budgetId=${currentBudget.id}&limit=10`).then((r) => r.json()),
    ]).then(([accountData, txnData]) => {
      setGroups(accountData);
      setRecentTxns(txnData.data || []);
      setLoading(false);
    });
  }, [currentBudget]);

  if (budgetLoading || !currentBudget) {
    return <div className="text-muted-foreground">Loading...</div>;
  }

  // Calculate totals
  let totalAssets = 0;
  let totalLiabilities = 0;

  groups.forEach((group) => {
    group.accounts.forEach((account) => {
      account.balances.forEach((b) => {
        // For simplicity, sum in original currency (proper conversion needs exchange rates)
        if (account.isLoanAccount) {
          if (b.balance < 0) totalLiabilities += b.balance;
          else totalAssets += b.balance;
        } else {
          if (b.balance >= 0) totalAssets += b.balance;
          else totalLiabilities += b.balance;
        }
      });
    });
  });

  const netWorth = totalAssets + totalLiabilities;

  // Calculate monthly totals from recent txns
  const currentMonth = new Date().toISOString().slice(0, 7);
  const monthlyIncome = recentTxns
    .filter((t) => t.date.startsWith(currentMonth) && t.amount > 0)
    .reduce((sum, t) => sum + t.amount, 0);
  const monthlyExpense = recentTxns
    .filter((t) => t.date.startsWith(currentMonth) && t.amount < 0)
    .reduce((sum, t) => sum + t.amount, 0);

  return (
    <div className="space-y-6 p-6">
      <h2 className="text-2xl font-bold">{currentBudget.name}</h2>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Net Worth</CardTitle>
            <Wallet className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {formatCurrency(netWorth, currentBudget.defaultCurrency)}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Assets</CardTitle>
            <TrendingUp className="h-4 w-4 text-green-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600">
              {formatCurrency(totalAssets, currentBudget.defaultCurrency)}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Income (month)</CardTitle>
            <TrendingUp className="h-4 w-4 text-green-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600">
              {formatCurrency(monthlyIncome, currentBudget.defaultCurrency)}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Expenses (month)</CardTitle>
            <TrendingDown className="h-4 w-4 text-red-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-600">
              {formatCurrency(monthlyExpense, currentBudget.defaultCurrency)}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Accounts Summary */}
        <Card>
          <CardHeader>
            <CardTitle>Accounts</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {groups.map((group) => (
              <div key={group.id}>
                <h4 className="text-sm font-medium text-muted-foreground mb-2">{group.name}</h4>
                {group.accounts.map((account) => (
                  <div key={account.id} className="flex items-center justify-between py-1.5">
                    <span className="text-sm">{account.name}</span>
                    <div className="text-right">
                      {account.balances.length === 0 ? (
                        <span className="text-sm text-muted-foreground">
                          {formatCurrency(0, currentBudget.defaultCurrency)}
                        </span>
                      ) : (
                        account.balances.map((b) => (
                          <div key={b.currency} className="text-sm tabular-nums">
                            {formatCurrency(b.balance, b.currency)}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ))}
            {groups.length === 0 && (
              <p className="text-sm text-muted-foreground">No accounts yet</p>
            )}
          </CardContent>
        </Card>

        {/* Recent Transactions */}
        <Card>
          <CardHeader>
            <CardTitle>Recent Transactions</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {recentTxns.map((txn) => (
                <div key={txn.id} className="flex items-center justify-between py-1.5">
                  <div>
                    <div className="text-sm font-medium">{txn.payee || 'No payee'}</div>
                    <div className="text-xs text-muted-foreground">
                      {txn.date} {txn.categoryName && `· ${txn.categoryName}`}
                    </div>
                  </div>
                  <div className={`text-sm font-medium tabular-nums ${
                    txn.amount < 0 ? 'text-red-600' : 'text-green-600'
                  }`}>
                    {formatCurrency(txn.amount, txn.currency)}
                  </div>
                </div>
              ))}
              {recentTxns.length === 0 && (
                <p className="text-sm text-muted-foreground">No transactions yet</p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
