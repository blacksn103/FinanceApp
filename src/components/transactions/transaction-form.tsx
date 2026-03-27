'use client';

import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CURRENCIES } from '@/lib/constants';
import { parseCurrencyInput } from '@/lib/currency';
import { CategoryCombobox } from '@/components/shared/category-combobox';

interface CategoryGroup {
  id: string;
  name: string;
  type: string;
  categories: Array<{ id: string; name: string; isSystem: boolean }>;
}

interface TransactionFormProps {
  budgetId: string;
  accountId?: string;
  defaultCurrency: string;
  onSuccess: () => void;
  onCancel: () => void;
}

export function TransactionForm({
  budgetId,
  accountId,
  defaultCurrency,
  onSuccess,
  onCancel,
}: TransactionFormProps) {
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [payee, setPayee] = useState('');
  const [memo, setMemo] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [currency, setCurrency] = useState(defaultCurrency);
  const [categoryId, setCategoryId] = useState('');
  const [project, setProject] = useState('');
  const [client] = useState('');
  const [selectedAccountId, setSelectedAccountId] = useState(accountId || '');
  const [isExpense, setIsExpense] = useState(true);
  const [categoryGroups, setCategoryGroups] = useState<CategoryGroup[]>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; name: string }>>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // Fetch categories
    fetch(`/api/categories?budgetId=${budgetId}`)
      .then((r) => r.json())
      .then((data) => setCategoryGroups(data));

    // Fetch accounts if none provided
    if (!accountId) {
      fetch(`/api/accounts?budgetId=${budgetId}`)
        .then((r) => r.json())
        .then((groups: Array<{ accounts: Array<{ id: string; name: string }> }>) => {
          const allAccounts = groups.flatMap((g) => g.accounts);
          setAccounts(allAccounts);
          if (allAccounts.length > 0 && !selectedAccountId) {
            setSelectedAccountId(allAccounts[0].id);
          }
        });
    }
  }, [budgetId, accountId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);

    const amountCents = parseCurrencyInput(amountStr);
    const finalAmount = isExpense ? -Math.abs(amountCents) : Math.abs(amountCents);

    const res = await fetch('/api/transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        budgetId,
        accountId: selectedAccountId || accountId,
        date,
        payee,
        memo,
        amount: finalAmount,
        currency,
        categoryId: categoryId || null,
        project: project || null,
        client: client || null,
      }),
    });

    setSaving(false);
    if (res.ok) {
      onSuccess();
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">New Transaction</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div>
            <Label className="text-xs">Date</Label>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>

          {!accountId && (
            <div>
              <Label className="text-xs">Account</Label>
              <Select value={selectedAccountId} onValueChange={setSelectedAccountId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div>
            <Label className="text-xs">Payee</Label>
            <Input value={payee} onChange={(e) => setPayee(e.target.value)} placeholder="Payee" />
          </div>

          <div>
            <Label className="text-xs">Amount</Label>
            <div className="flex gap-1">
              <Button
                type="button"
                size="sm"
                variant={isExpense ? 'destructive' : 'outline'}
                className="px-2 shrink-0"
                onClick={() => setIsExpense(!isExpense)}
              >
                {isExpense ? '-' : '+'}
              </Button>
              <Input
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                placeholder="0.00"
                className="text-right"
              />
            </div>
          </div>

          <div>
            <Label className="text-xs">Currency</Label>
            <Select value={currency} onValueChange={setCurrency}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {CURRENCIES.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label className="text-xs">Category</Label>
            <CategoryCombobox
              value={categoryId}
              onChange={setCategoryId}
              groups={categoryGroups}
            />
          </div>

          <div>
            <Label className="text-xs">Memo</Label>
            <Input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="Memo" />
          </div>

          <div>
            <Label className="text-xs">Project</Label>
            <Input value={project} onChange={(e) => setProject(e.target.value)} placeholder="Project" />
          </div>

          <div className="col-span-full flex gap-2 justify-end pt-2">
            <Button type="button" variant="outline" size="sm" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? 'Saving...' : 'Save'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
