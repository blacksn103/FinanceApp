'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useBudget } from '@/components/providers';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { formatCurrency } from '@/lib/currency';
import { Plus, Wallet, Building2, Bitcoin, HandCoins } from 'lucide-react';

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

const groupIcons: Record<string, React.ElementType> = {
  cash: Wallet,
  banks: Building2,
  crypto: Bitcoin,
  loans: HandCoins,
};

export default function AccountsPage() {
  const { currentBudget, loading: budgetLoading } = useBudget();
  const [groups, setGroups] = useState<AccountGroup[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!currentBudget) return;
    setLoading(true);
    fetch(`/api/accounts?budgetId=${currentBudget.id}`)
      .then((r) => r.json())
      .then((data) => {
        setGroups(data);
        setLoading(false);
      });
  }, [currentBudget]);

  if (budgetLoading || !currentBudget) {
    return <div className="text-muted-foreground">Loading...</div>;
  }

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold">Accounts</h2>
        <Button size="sm">
          <Plus className="h-4 w-4 mr-2" />
          Add Account
        </Button>
      </div>

      {loading ? (
        <div className="text-muted-foreground">Loading accounts...</div>
      ) : (
        <div className="space-y-6">
          {groups.map((group) => {
            const Icon = groupIcons[group.type] || Wallet;
            const groupTotal = group.accounts.reduce((sum, a) => {
              return sum + a.balances.reduce((s, b) => s + b.balance, 0);
            }, 0);

            return (
              <Card key={group.id}>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Icon className="h-5 w-5 text-muted-foreground" />
                      <CardTitle className="text-base">{group.name}</CardTitle>
                    </div>
                    <span className="text-sm font-medium tabular-nums">
                      {formatCurrency(groupTotal, currentBudget.defaultCurrency)}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="pt-0">
                  <div className="divide-y">
                    {group.accounts.map((account) => (
                      <Link
                        key={account.id}
                        href={`/accounts/${account.id}`}
                        className="flex items-center justify-between py-3 hover:bg-muted/50 -mx-2 px-2 rounded transition-colors"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium">{account.name}</span>
                          {account.isLoanAccount && (
                            <Badge variant="outline" className="text-xs">Loan</Badge>
                          )}
                        </div>
                        <div className="text-right">
                          {account.balances.length === 0 ? (
                            <span className="text-sm text-muted-foreground tabular-nums">
                              {formatCurrency(0, currentBudget.defaultCurrency)}
                            </span>
                          ) : (
                            account.balances.map((b) => (
                              <div key={b.currency} className={`text-sm font-medium tabular-nums ${
                                b.balance < 0 ? 'text-red-600' : ''
                              }`}>
                                {formatCurrency(b.balance, b.currency)}
                              </div>
                            ))
                          )}
                        </div>
                      </Link>
                    ))}
                    {group.accounts.length === 0 && (
                      <p className="py-3 text-sm text-muted-foreground">No accounts in this group</p>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
