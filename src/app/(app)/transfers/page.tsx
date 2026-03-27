'use client';

import { useEffect, useState } from 'react';
import { useBudget } from '@/components/providers';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CURRENCIES } from '@/lib/constants';
import { parseCurrencyInput } from '@/lib/currency';

interface Account {
  id: string;
  name: string;
  currency: string;
  isLoanAccount: boolean;
}

interface AccountGroup {
  accounts: Account[];
}

export default function TransfersPage() {
  const { currentBudget, budgets } = useBudget();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  // Within budget form
  const [sourceAccountId, setSourceAccountId] = useState('');
  const [destAccountId, setDestAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [memo, setMemo] = useState('');
  const [fee, setFee] = useState('');

  // Cross-budget form
  const [destBudgetId, setDestBudgetId] = useState('');
  const [destAccounts, setDestAccounts] = useState<Account[]>([]);
  const [crossDestAccountId, setCrossDestAccountId] = useState('');
  const [crossAmount, setCrossAmount] = useState('');
  const [crossCurrency, setCrossCurrency] = useState('');
  const [crossDestAmount, setCrossDestAmount] = useState('');
  const [crossDestCurrency, setCrossDestCurrency] = useState('');
  const [crossDate, setCrossDate] = useState(new Date().toISOString().split('T')[0]);
  const [crossMemo, setCrossMemo] = useState('');
  const [crossFee, setCrossFee] = useState('');
  const [crossSourceAccountId, setCrossSourceAccountId] = useState('');

  useEffect(() => {
    if (!currentBudget) return;
    setCurrency(currentBudget.defaultCurrency);
    setCrossCurrency(currentBudget.defaultCurrency);
    fetch(`/api/accounts?budgetId=${currentBudget.id}`)
      .then((r) => r.json())
      .then((groups: AccountGroup[]) => {
        const all = groups.flatMap((g) => g.accounts);
        setAccounts(all);
      });
  }, [currentBudget]);

  useEffect(() => {
    if (!destBudgetId) return;
    const destBudget = budgets.find((b) => b.id === destBudgetId);
    if (destBudget) setCrossDestCurrency(destBudget.defaultCurrency);
    fetch(`/api/accounts?budgetId=${destBudgetId}`)
      .then((r) => r.json())
      .then((groups: AccountGroup[]) => {
        setDestAccounts(groups.flatMap((g) => g.accounts));
      });
  }, [destBudgetId]);

  const handleWithinTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentBudget) return;
    setSaving(true);
    setMessage('');

    const res = await fetch('/api/transfers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'within_budget',
        sourceBudgetId: currentBudget.id,
        sourceAccountId,
        destAccountId,
        amount: parseCurrencyInput(amount),
        currency,
        date,
        memo,
        fee: fee ? parseCurrencyInput(fee) : undefined,
      }),
    });

    setSaving(false);
    if (res.ok) {
      setMessage('Transfer created successfully!');
      setAmount('');
      setFee('');
      setMemo('');
    } else {
      const err = await res.json();
      setMessage(`Error: ${err.error}`);
    }
  };

  const handleCrossTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentBudget) return;
    setSaving(true);
    setMessage('');

    const res = await fetch('/api/transfers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'cross_budget',
        sourceBudgetId: currentBudget.id,
        sourceAccountId: crossSourceAccountId,
        destBudgetId,
        destAccountId: crossDestAccountId,
        amount: parseCurrencyInput(crossAmount),
        currency: crossCurrency,
        destAmount: parseCurrencyInput(crossDestAmount),
        destCurrency: crossDestCurrency,
        date: crossDate,
        memo: crossMemo,
        fee: crossFee ? parseCurrencyInput(crossFee) : undefined,
      }),
    });

    setSaving(false);
    if (res.ok) {
      setMessage('Cross-budget transfer created successfully!');
      setCrossAmount('');
      setCrossDestAmount('');
      setCrossFee('');
      setCrossMemo('');
    } else {
      const err = await res.json();
      setMessage(`Error: ${err.error}`);
    }
  };

  if (!currentBudget) return <div>Loading...</div>;

  const regularAccounts = accounts.filter((a) => !a.isLoanAccount);

  return (
    <div className="space-y-6 p-6">
      <h2 className="text-2xl font-bold">Transfers</h2>

      {message && (
        <div className={`p-3 rounded text-sm ${message.startsWith('Error') ? 'bg-red-50 text-red-600' : 'bg-green-50 text-green-600'}`}>
          {message}
        </div>
      )}

      <Tabs defaultValue="within">
        <TabsList>
          <TabsTrigger value="within">Within Budget</TabsTrigger>
          <TabsTrigger value="cross">Between Budgets</TabsTrigger>
        </TabsList>

        <TabsContent value="within">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Transfer between accounts</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleWithinTransfer} className="grid grid-cols-2 gap-4">
                <div>
                  <Label>From Account</Label>
                  <Select value={sourceAccountId} onValueChange={setSourceAccountId}>
                    <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
                    <SelectContent>
                      {accounts.map((a) => (
                        <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>To Account</Label>
                  <Select value={destAccountId} onValueChange={setDestAccountId}>
                    <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
                    <SelectContent>
                      {accounts.map((a) => (
                        <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Amount</Label>
                  <Input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
                </div>
                <div>
                  <Label>Currency</Label>
                  <Select value={currency} onValueChange={setCurrency}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Date</Label>
                  <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                </div>
                <div>
                  <Label>Fee (optional)</Label>
                  <Input value={fee} onChange={(e) => setFee(e.target.value)} placeholder="0.00" />
                </div>
                <div className="col-span-2">
                  <Label>Memo</Label>
                  <Input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="Memo" />
                </div>
                <div className="col-span-2">
                  <Button type="submit" disabled={saving}>
                    {saving ? 'Creating...' : 'Create Transfer'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="cross">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Transfer between budgets</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCrossTransfer} className="grid grid-cols-2 gap-4">
                <div>
                  <Label>From Account ({currentBudget.name})</Label>
                  <Select value={crossSourceAccountId} onValueChange={setCrossSourceAccountId}>
                    <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
                    <SelectContent>
                      {regularAccounts.map((a) => (
                        <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>To Budget</Label>
                  <Select value={destBudgetId} onValueChange={setDestBudgetId}>
                    <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
                    <SelectContent>
                      {budgets.filter((b) => b.id !== currentBudget.id).map((b) => (
                        <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Send Amount</Label>
                  <div className="flex gap-2">
                    <Input value={crossAmount} onChange={(e) => setCrossAmount(e.target.value)} placeholder="0.00" />
                    <Select value={crossCurrency} onValueChange={setCrossCurrency}>
                      <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div>
                  <Label>To Account</Label>
                  <Select value={crossDestAccountId} onValueChange={setCrossDestAccountId}>
                    <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
                    <SelectContent>
                      {destAccounts.filter((a) => !a.isLoanAccount).map((a) => (
                        <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Receive Amount</Label>
                  <div className="flex gap-2">
                    <Input value={crossDestAmount} onChange={(e) => setCrossDestAmount(e.target.value)} placeholder="0.00" />
                    <Select value={crossDestCurrency} onValueChange={setCrossDestCurrency}>
                      <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div>
                  <Label>Date</Label>
                  <Input type="date" value={crossDate} onChange={(e) => setCrossDate(e.target.value)} />
                </div>
                <div>
                  <Label>Fee (source side, optional)</Label>
                  <Input value={crossFee} onChange={(e) => setCrossFee(e.target.value)} placeholder="0.00" />
                </div>
                <div>
                  <Label>Memo</Label>
                  <Input value={crossMemo} onChange={(e) => setCrossMemo(e.target.value)} placeholder="Memo" />
                </div>
                <div className="col-span-2">
                  <Button type="submit" disabled={saving}>
                    {saving ? 'Creating...' : 'Create Cross-Budget Transfer'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
