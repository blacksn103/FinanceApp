'use client';

import { useState, useEffect, useCallback } from 'react';
import { useBudget } from '@/components/providers';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSession } from 'next-auth/react';
import { ChevronLeft, ChevronRight, Loader2, Key } from 'lucide-react';
import Link from 'next/link';

function getMonthStr(offset: number): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonth(month: string): string {
  const [y, m] = month.split('-');
  const date = new Date(Number(y), Number(m) - 1, 1);
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long' });
}

export default function SettingsPage() {
  const { currentBudget } = useBudget();
  const { data: session } = useSession();
  const [rates, setRates] = useState<Record<string, number>>({});
  const [selectedMonth, setSelectedMonth] = useState(getMonthStr(0));

  const currentMonth = getMonthStr(0);

  const loadRates = useCallback(async (month: string) => {
    try {
      const res = await fetch(`/api/exchange-rates?month=${month}`);
      if (res.ok) {
        const data = await res.json();
        setRates(data.rates || {});
      } else {
        setRates({});
      }
    } catch {
      setRates({});
    }
  }, []);

  useEffect(() => {
    loadRates(selectedMonth);
  }, [selectedMonth, loadRates]);

  const handlePrevMonth = () => {
    const [y, m] = selectedMonth.split('-').map(Number);
    const d = new Date(y, m - 2, 1);
    setSelectedMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };

  const handleNextMonth = () => {
    const [y, m] = selectedMonth.split('-').map(Number);
    const d = new Date(y, m, 1);
    const next = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (next <= currentMonth) {
      setSelectedMonth(next);
    }
  };


  // Change password form state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const handleChangePassword = async () => {
    setPasswordMessage(null);
    if (!currentPassword || !newPassword) {
      setPasswordMessage({ type: 'error', text: 'Fill in all fields' });
      return;
    }
    if (newPassword.length < 6) {
      setPasswordMessage({ type: 'error', text: 'New password must be at least 6 characters' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMessage({ type: 'error', text: 'Passwords do not match' });
      return;
    }
    setPasswordLoading(true);
    try {
      const res = await fetch('/api/user/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (res.ok) {
        setPasswordMessage({ type: 'success', text: 'Password changed successfully' });
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      } else {
        const data = await res.json();
        setPasswordMessage({ type: 'error', text: data.error || 'Failed to change password' });
      }
    } catch {
      setPasswordMessage({ type: 'error', text: 'Network error' });
    }
    setPasswordLoading(false);
  };

  if (!currentBudget) return <div>Loading...</div>;

  const isCurrentMonth = selectedMonth === currentMonth;

  return (
    <div className="space-y-6 p-6">
      <h2 className="text-2xl font-bold">Settings</h2>

      <Card>
        <CardHeader>
          <CardTitle>Current User</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Name</span>
            <span>{session?.user?.name}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Email</span>
            <span>{session?.user?.email}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Role</span>
            <span className="capitalize">{session?.user?.role}</span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>API Keys</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground mb-3">
            Connect Claude (or any MCP client) to FinanceApp to read and edit transactions via chat.
          </p>
          <Link href="/settings/api-keys">
            <Button variant="outline">
              <Key className="h-4 w-4 mr-2" />
              Manage API Keys
            </Button>
          </Link>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Change Password</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1">
            <label className="text-sm text-muted-foreground">Current Password</label>
            <Input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label className="text-sm text-muted-foreground">New Password</label>
            <Input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label className="text-sm text-muted-foreground">Confirm New Password</label>
            <Input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </div>
          {passwordMessage && (
            <p className={`text-sm ${passwordMessage.type === 'success' ? 'text-green-600' : 'text-red-600'}`}>
              {passwordMessage.text}
            </p>
          )}
          <Button onClick={handleChangePassword} disabled={passwordLoading}>
            {passwordLoading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
            Change Password
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Current Budget</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Name</span>
            <span>{currentBudget.name}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Default Currency</span>
            <span>{currentBudget.defaultCurrency}</span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle>Exchange Rates</CardTitle>
            <div className="flex items-center gap-1">
              <Button size="icon" variant="ghost" className="h-7 w-7" onClick={handlePrevMonth}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="text-sm font-medium min-w-[140px] text-center">
                {formatMonth(selectedMonth)}
              </span>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                onClick={handleNextMonth}
                disabled={isCurrentMonth}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-muted-foreground mb-3">
            Base currency: EUR. Rates are fixed on the 1st of each month and do not change.
          </p>
          <div className="space-y-1.5">
            {Object.entries(rates)
              .filter(([c]) => c !== 'EUR')
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([currency, rate]) => (
                <div key={currency} className="flex justify-between text-sm">
                  <span>1 EUR =</span>
                  <span className="tabular-nums font-medium">{rate.toFixed(4)} {currency}</span>
                </div>
              ))}
            {Object.keys(rates).length === 0 && (
              <p className="text-sm text-muted-foreground">
                No rates available for {formatMonth(selectedMonth)}.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

    </div>
  );
}
