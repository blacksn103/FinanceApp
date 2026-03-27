'use client';

import { Suspense, useEffect, useState, useCallback } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useBudget } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { RefreshCw, Plus, Trash2, Loader2, ArrowLeftRight } from 'lucide-react';

interface SyncConnection {
  id: string;
  budgetId: string;
  accountId: string;
  provider: string;
  config: {
    syncStartDate?: string;
    ynabBudgetId?: string;
    ynabAccountId?: string;
    currency?: string;
  };
  lastSyncAt: string | null;
  lastSyncResult: { created: number; skipped: number; errors: number; processed: number } | null;
  createdAt: string;
  accountName: string | null;
  accountCurrency: string | null;
}

interface Account {
  id: string;
  name: string;
  currency: string;
}

interface MirrorLink {
  id: string;
  budgetAId: string;
  accountAId: string;
  budgetBId: string;
  accountBId: string;
  accountAName: string | null;
  accountACurrency: string | null;
  accountBName: string | null;
  accountBCurrency: string | null;
  budgetAName: string | null;
  budgetBName: string | null;
}

const SYNC_ENDPOINTS: Record<string, string> = {
  gnosis_pay: '/api/sync/gnosis-pay',
  ynab: '/api/sync/ynab',
  zenmoney: '/api/sync/zenmoney',
  airwallex: '/api/sync/airwallex',
  zerion: '/api/sync/zerion',
  tron: '/api/sync/tron',
  aspire: '/api/sync/aspire',
  mercury: '/api/sync/mercury',
  tbank: '/api/sync/tbank',
  enablebanking: '/api/sync/enablebanking',
  wise: '/api/sync/wise',
};

interface EbBankAccount {
  uid: string;
  iban?: string;
  name?: string;
  currency?: string;
}

export default function SyncPageWrapper() {
  return (
    <Suspense fallback={<div className="p-6">Loading...</div>}>
      <SyncPage />
    </Suspense>
  );
}

function SyncPage() {
  const { currentBudget, budgets } = useBudget();
  const searchParams = useSearchParams();
  const router = useRouter();
  const [connections, setConnections] = useState<SyncConnection[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);

  // Enable Banking account mapping state
  const [ebMappingConnectionId, setEbMappingConnectionId] = useState<string | null>(null);
  const [ebMappingAccounts, setEbMappingAccounts] = useState<EbBankAccount[]>([]);
  const [ebMappingSelections, setEbMappingSelections] = useState<Record<string, string>>({});
  const [ebMappingLoading, setEbMappingLoading] = useState(false);

  // Add form state
  const [newProvider, setNewProvider] = useState<string>('');
  const [newAccountId, setNewAccountId] = useState('');
  const [newSyncStartDate, setNewSyncStartDate] = useState('2026-01-01');
  const [newYnabBudgetId, setNewYnabBudgetId] = useState('');
  const [newYnabAccountId, setNewYnabAccountId] = useState('');
  const [ynabAccounts, setYnabAccounts] = useState<{ id: string; name: string; type: string; balance: number }[]>([]);
  const [ynabAccountsLoading, setYnabAccountsLoading] = useState(false);
  const [newZenmoneyAccountId, setNewZenmoneyAccountId] = useState('');
  const [newWalletAddress, setNewWalletAddress] = useState('');
  const [newAspireAccountId, setNewAspireAccountId] = useState('');
  const [newMercuryAccountId, setNewMercuryAccountId] = useState('');
  const [newMercuryEntity, setNewMercuryEntity] = useState<'primary' | 'secondary'>('primary');
  const [newTbankAccountNumber, setNewTbankAccountNumber] = useState('');
  const [newWiseProfileId, setNewWiseProfileId] = useState('');
  const [newWiseBalanceId, setNewWiseBalanceId] = useState('');
  const [newEbBankCountry, setNewEbBankCountry] = useState('PT');
  const [newEbBankName, setNewEbBankName] = useState('');
  const [ebBanks, setEbBanks] = useState<{ name: string; country: string; logo: string; maxConsentDays: number }[]>([]);
  const [ebBanksLoading, setEbBanksLoading] = useState(false);
  const [addLoading, setAddLoading] = useState(false);

  // Mirror links state
  const [mirrorLinks, setMirrorLinks] = useState<MirrorLink[]>([]);
  const [showAddMirrorForm, setShowAddMirrorForm] = useState(false);
  const [mirrorBudgetAId, setMirrorBudgetAId] = useState('');
  const [mirrorAccountAId, setMirrorAccountAId] = useState('');
  const [mirrorBudgetBId, setMirrorBudgetBId] = useState('');
  const [mirrorAccountBId, setMirrorAccountBId] = useState('');
  const [mirrorAccountsA, setMirrorAccountsA] = useState<Account[]>([]);
  const [mirrorAccountsB, setMirrorAccountsB] = useState<Account[]>([]);
  const [mirrorAddLoading, setMirrorAddLoading] = useState(false);

  const loadConnections = async () => {
    if (!currentBudget) return;
    const res = await fetch(`/api/sync/connections?budgetId=${currentBudget.id}`);
    if (res.ok) {
      setConnections(await res.json());
    }
  };

  const loadAccounts = async () => {
    if (!currentBudget) return;
    const res = await fetch(`/api/accounts?budgetId=${currentBudget.id}`);
    if (res.ok) {
      const data = await res.json();
      const flat: Account[] = [];
      for (const group of data) {
        for (const acc of group.accounts || []) {
          flat.push({ id: acc.id, name: acc.name, currency: acc.currency });
        }
      }
      setAccounts(flat);
    }
  };

  const loadYnabAccounts = async (budgetId: string) => {
    if (!budgetId) { setYnabAccounts([]); return; }
    setYnabAccountsLoading(true);
    try {
      const res = await fetch(`/api/sync/ynab/accounts?budgetId=${budgetId}`);
      if (res.ok) {
        setYnabAccounts(await res.json());
      } else {
        setYnabAccounts([]);
      }
    } catch {
      setYnabAccounts([]);
    }
    setYnabAccountsLoading(false);
  };

  const loadMirrorLinks = async () => {
    const res = await fetch('/api/mirror-links');
    if (res.ok) {
      setMirrorLinks(await res.json());
    }
  };

  const loadAccountsForBudget = async (budgetId: string): Promise<Account[]> => {
    const res = await fetch(`/api/accounts?budgetId=${budgetId}`);
    if (!res.ok) return [];
    const data = await res.json();
    const flat: Account[] = [];
    for (const group of data) {
      for (const acc of group.accounts || []) {
        flat.push({ id: acc.id, name: acc.name, currency: acc.currency });
      }
    }
    return flat;
  };

  useEffect(() => {
    if (currentBudget) {
      setLoading(true);
      Promise.all([loadConnections(), loadAccounts(), loadMirrorLinks()]).finally(() => setLoading(false));
    }
  }, [currentBudget?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Handle Enable Banking callback — show mapping modal if multiple accounts returned
  useEffect(() => {
    const ebConnectedId = searchParams.get('eb_connected');
    if (!ebConnectedId || connections.length === 0) return;
    const conn = connections.find((c) => c.id === ebConnectedId);
    if (!conn) return;
    const cfg = conn.config as any;
    const ebAccounts: EbBankAccount[] = cfg?.ebAccounts || [];
    if (ebAccounts.length === 0) return;

    if (ebAccounts.length === 1 && conn.accountId) {
      // Single account, already assigned — nothing to do
      router.replace('/sync');
      return;
    }

    // Show mapping modal
    setEbMappingConnectionId(ebConnectedId);
    setEbMappingAccounts(ebAccounts);
    // Pre-select accounts by currency match
    const selections: Record<string, string> = {};
    const usedAccountIds = new Set<string>();
    for (const ebAcc of ebAccounts) {
      const match = accounts.find(
        (a) => a.currency === ebAcc.currency && !usedAccountIds.has(a.id),
      );
      if (match) {
        selections[ebAcc.uid] = match.id;
        usedAccountIds.add(match.id);
      }
    }
    setEbMappingSelections(selections);
  }, [searchParams, connections, accounts]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load YNAB accounts when provider is ynab and budget ID is available
  // Load Enable Banking banks when provider and country are set
  useEffect(() => {
    if (newProvider === 'enablebanking' && newEbBankCountry) {
      setEbBanksLoading(true);
      fetch(`/api/sync/enablebanking/banks?country=${newEbBankCountry}`)
        .then((r) => r.json())
        .then((data) => setEbBanks(Array.isArray(data) ? data : []))
        .catch(() => setEbBanks([]))
        .finally(() => setEbBanksLoading(false));
    } else {
      setEbBanks([]);
    }
    setNewEbBankName('');
  }, [newProvider, newEbBankCountry]);

  useEffect(() => {
    if (newProvider === 'ynab' && newYnabBudgetId) {
      loadYnabAccounts(newYnabBudgetId);
    } else {
      setYnabAccounts([]);
    }
    setNewYnabAccountId('');
  }, [newProvider, newYnabBudgetId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (mirrorBudgetAId) {
      loadAccountsForBudget(mirrorBudgetAId).then(setMirrorAccountsA);
    } else {
      setMirrorAccountsA([]);
    }
    setMirrorAccountAId('');
  }, [mirrorBudgetAId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (mirrorBudgetBId) {
      loadAccountsForBudget(mirrorBudgetBId).then(setMirrorAccountsB);
    } else {
      setMirrorAccountsB([]);
    }
    setMirrorAccountBId('');
  }, [mirrorBudgetBId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSync = async (conn: SyncConnection, fullSync = false) => {
    const endpoint = SYNC_ENDPOINTS[conn.provider];
    if (!endpoint) {
      alert(`Unknown provider: ${conn.provider}`);
      return;
    }
    if (fullSync && !confirm(`Run full sync for ${providerLabel(conn.provider)}? This will re-fetch all transactions from ${(conn.config as any).syncStartDate || 'the beginning'}.`)) {
      return;
    }
    setSyncingId(conn.id);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectionId: conn.id, fullSync }),
      });
      if (res.ok) {
        await loadConnections();
      } else {
        const err = await res.json();
        alert(`Sync error: ${err.error || 'Unknown error'}`);
      }
    } catch (e) {
      alert(`Sync failed: ${e}`);
    } finally {
      setSyncingId(null);
    }
  };

  const handleAdd = async () => {
    if (!currentBudget || !newProvider) return;
    // Enable Banking doesn't require account selection upfront
    if (newProvider !== 'enablebanking' && !newAccountId) return;
    setAddLoading(true);
    try {
      const config: Record<string, string> = {
        syncStartDate: newSyncStartDate,
      };

      if (newProvider === 'ynab') {
        if (!newYnabBudgetId || !newYnabAccountId) {
          alert('YNAB Budget ID and Account ID are required');
          setAddLoading(false);
          return;
        }
        config.ynabBudgetId = newYnabBudgetId;
        config.ynabAccountId = newYnabAccountId;
      }

      if (newProvider === 'zenmoney') {
        if (!newZenmoneyAccountId) {
          alert('Zenmoney Account ID is required');
          setAddLoading(false);
          return;
        }
        config.zenmoneyAccountId = newZenmoneyAccountId;
      }

      if (newProvider === 'zerion' || newProvider === 'tron') {
        if (!newWalletAddress) {
          alert('Wallet address is required');
          setAddLoading(false);
          return;
        }
        config.walletAddress = newWalletAddress;
      }

      if (newProvider === 'aspire') {
        if (!newAspireAccountId) {
          alert('Aspire Account ID is required');
          setAddLoading(false);
          return;
        }
        config.aspireAccountId = newAspireAccountId;
      }

      if (newProvider === 'mercury') {
        if (!newMercuryAccountId) {
          alert('Mercury Account ID is required');
          setAddLoading(false);
          return;
        }
        config.mercuryAccountId = newMercuryAccountId;
        config.mercuryEntity = newMercuryEntity;
      }

      if (newProvider === 'tbank') {
        if (!newTbankAccountNumber) {
          alert('T-Bank Account Number is required');
          setAddLoading(false);
          return;
        }
        config.tbankAccountNumber = newTbankAccountNumber;
      }

      if (newProvider === 'wise') {
        if (!newWiseProfileId || !newWiseBalanceId) {
          alert('Wise Profile ID and Balance ID are required');
          setAddLoading(false);
          return;
        }
        config.wiseProfileId = newWiseProfileId;
        config.wiseBalanceId = newWiseBalanceId;
      }

      if (newProvider === 'enablebanking') {
        if (!newEbBankName || !newEbBankCountry) {
          alert('Bank and country are required');
          setAddLoading(false);
          return;
        }
        config.ebBankName = newEbBankName;
        config.ebBankCountry = newEbBankCountry;

        // Create a placeholder connection (no account yet — will be assigned after bank auth)
        const res = await fetch('/api/sync/connections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            budgetId: currentBudget.id,
            accountId: null, // Will be set after account mapping
            provider: newProvider,
            config,
          }),
        });
        if (!res.ok) {
          const err = await res.json();
          alert(`Error: ${err.error}`);
          setAddLoading(false);
          return;
        }
        const connection = await res.json();

        // Immediately start bank auth flow
        try {
          const authRes = await fetch('/api/sync/enablebanking/auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              connectionId: connection.id,
              bankName: newEbBankName,
              bankCountry: newEbBankCountry,
            }),
          });
          const authData = await authRes.json();
          if (authData.url) {
            window.location.href = authData.url;
            return;
          } else {
            alert(`Auth error: ${authData.error || 'No redirect URL'}`);
          }
        } catch (e) {
          alert(`Auth error: ${e}`);
        }
        setAddLoading(false);
        return;
      }

      const res = await fetch('/api/sync/connections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          budgetId: currentBudget.id,
          accountId: newAccountId,
          provider: newProvider,
          config,
        }),
      });
      if (res.ok) {
        setShowAddForm(false);
        setNewProvider('');
        setNewAccountId('');
        setNewSyncStartDate('2024-01-01');
        setNewYnabBudgetId('');
        setNewYnabAccountId('');
        setNewZenmoneyAccountId('');
        setNewWalletAddress('');
        setNewAspireAccountId('');
        setNewMercuryAccountId('');
        setNewMercuryEntity('llc');
        setNewTbankAccountNumber('');
        await loadConnections();
      } else {
        const err = await res.json();
        alert(`Error: ${err.error}`);
      }
    } finally {
      setAddLoading(false);
    }
  };

  const handleDelete = async (connectionId: string) => {
    if (!confirm('Delete this sync connection?')) return;
    await fetch(`/api/sync/connections?id=${connectionId}`, { method: 'DELETE' });
    await loadConnections();
  };

  const handleAddMirrorLink = async () => {
    if (!mirrorBudgetAId || !mirrorAccountAId || !mirrorBudgetBId || !mirrorAccountBId) return;
    setMirrorAddLoading(true);
    try {
      const res = await fetch('/api/mirror-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          budgetAId: mirrorBudgetAId,
          accountAId: mirrorAccountAId,
          budgetBId: mirrorBudgetBId,
          accountBId: mirrorAccountBId,
        }),
      });
      if (res.ok) {
        setShowAddMirrorForm(false);
        setMirrorBudgetAId('');
        setMirrorAccountAId('');
        setMirrorBudgetBId('');
        setMirrorAccountBId('');
        await loadMirrorLinks();
      } else {
        const err = await res.json();
        alert(`Error: ${err.error}`);
      }
    } finally {
      setMirrorAddLoading(false);
    }
  };

  const handleDeleteMirrorLink = async (linkId: string) => {
    if (!confirm('Remove this mirror link? Existing mirrored transactions will remain.')) return;
    await fetch(`/api/mirror-links?id=${linkId}`, { method: 'DELETE' });
    await loadMirrorLinks();
  };

  // Handle Enable Banking account mapping — create connections for each mapped bank account
  const handleEbMappingConfirm = async () => {
    if (!currentBudget || !ebMappingConnectionId) return;
    const originalConn = connections.find((c) => c.id === ebMappingConnectionId);
    if (!originalConn) return;
    const cfg = originalConn.config as any;

    const mappedEntries = ebMappingAccounts
      .filter((ebAcc) => ebMappingSelections[ebAcc.uid] && ebMappingSelections[ebAcc.uid] !== '_skip')
      .map((ebAcc) => ({ ebAcc, accountId: ebMappingSelections[ebAcc.uid] }));

    if (mappedEntries.length === 0) {
      alert('Please select at least one account to map');
      return;
    }

    setEbMappingLoading(true);
    try {
      // Update the original connection with the first mapped account
      const first = mappedEntries[0];
      await fetch('/api/sync/connections', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: ebMappingConnectionId,
          accountId: first.accountId,
          config: { ...cfg, ebAccountUid: first.ebAcc.uid },
        }),
      });

      // Create additional connections for remaining accounts
      for (let i = 1; i < mappedEntries.length; i++) {
        const entry = mappedEntries[i];
        await fetch('/api/sync/connections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            budgetId: currentBudget.id,
            accountId: entry.accountId,
            provider: 'enablebanking',
            config: {
              ...cfg,
              ebAccountUid: entry.ebAcc.uid,
            },
          }),
        });
      }

      // Clean up — delete unmapped bank accounts from config to avoid confusion
      setEbMappingConnectionId(null);
      setEbMappingAccounts([]);
      setEbMappingSelections({});
      router.replace('/sync');
      await loadConnections();
    } catch (e) {
      alert(`Error mapping accounts: ${e}`);
    } finally {
      setEbMappingLoading(false);
    }
  };

  // Filter accounts B to same currency as selected account A
  const selectedAccountA = mirrorAccountsA.find((a) => a.id === mirrorAccountAId);
  const filteredAccountsB = selectedAccountA
    ? mirrorAccountsB.filter((a) => a.currency === selectedAccountA.currency)
    : mirrorAccountsB;

  const providerLabel = (provider: string) => {
    switch (provider) {
      case 'gnosis_pay': return 'Gnosis Pay';
      case 'ynab': return 'YNAB';
      case 'zenmoney': return 'Zenmoney';
      case 'airwallex': return 'Airwallex';
      case 'aspire': return 'Aspire';
      case 'zerion': return 'Zerion';
      case 'tron': return 'Tron';
      case 'mercury': return 'Mercury';
      case 'tbank': return 'T-Bank';
      case 'enablebanking': return 'Enable Banking';
      case 'wise': return 'Wise';
      default: return provider;
    }
  };

  const providerColor = (provider: string) => {
    switch (provider) {
      case 'gnosis_pay': return 'bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300';
      case 'ynab': return 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300';
      case 'zenmoney': return 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300';
      case 'airwallex': return 'bg-orange-100 dark:bg-orange-900/30 text-orange-700 dark:text-orange-300';
      case 'aspire': return 'bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300';
      case 'zerion': return 'bg-teal-100 dark:bg-teal-900/30 text-teal-700 dark:text-teal-300';
      case 'tron': return 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300';
      case 'mercury': return 'bg-cyan-100 dark:bg-cyan-900/30 text-cyan-700 dark:text-cyan-300';
      case 'enablebanking': return 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300';
      case 'wise': return 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300';
      default: return 'bg-gray-100 dark:bg-gray-900/30 text-gray-700 dark:text-gray-300';
    }
  };

  if (!currentBudget) return <div className="p-6">No budget selected</div>;

  return (
    <div className="p-6 max-w-3xl">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Sync</h1>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowAddForm(true)}
          disabled={showAddForm}
        >
          <Plus className="h-4 w-4 mr-1" />
          Add Connection
        </Button>
      </div>

      {showAddForm && (
        <div className="border rounded-lg p-4 mb-6 space-y-3 bg-muted/30">
          <h3 className="font-medium">New Sync Connection</h3>

          <div className="space-y-2">
            <label className="text-sm text-muted-foreground">Provider</label>
            <Select value={newProvider} onValueChange={setNewProvider}>
              <SelectTrigger>
                <SelectValue placeholder="Select provider..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="airwallex">Airwallex</SelectItem>
                <SelectItem value="aspire">Aspire</SelectItem>
                <SelectItem value="gnosis_pay">Gnosis Pay</SelectItem>
                <SelectItem value="ynab">YNAB</SelectItem>
                <SelectItem value="zenmoney">Zenmoney</SelectItem>
                <SelectItem value="zerion">Zerion</SelectItem>
                <SelectItem value="tron">Tron</SelectItem>
                <SelectItem value="mercury">Mercury</SelectItem>
                <SelectItem value="tbank">T-Bank</SelectItem>
                <SelectItem value="enablebanking">Enable Banking (Open Banking)</SelectItem>
                <SelectItem value="wise">Wise (Business API)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {newProvider === 'airwallex' && (
            <p className="text-xs text-muted-foreground">API credentials read from AIRWALLEX_API_KEY, AIRWALLEX_CLIENT_ID, AIRWALLEX_ACCOUNT_ID in .env</p>
          )}
          {newProvider === 'aspire' && (
            <p className="text-xs text-muted-foreground">API credentials read from ASPIRE_CLIENT_ID, ASPIRE_CLIENT_SECRET in .env.</p>
          )}
          {newProvider === 'gnosis_pay' && (
            <p className="text-xs text-muted-foreground">Private key is read from GNOSISPAY_PRIVATE_KEY in .env</p>
          )}
          {newProvider === 'ynab' && (
            <p className="text-xs text-muted-foreground">API token is read from YNAB_TOKEN in .env</p>
          )}
          {newProvider === 'zenmoney' && (
            <p className="text-xs text-muted-foreground">API token is read from ZENMONEY_TOKEN in .env (OAuth token from zerro.app)</p>
          )}
          {newProvider === 'zerion' && (
            <p className="text-xs text-muted-foreground">API key is read from ZERION_API_KEY in .env. Account currency determines tokens: USD = USDC/USDT, ETH = ETH</p>
          )}
          {newProvider === 'tron' && (
            <p className="text-xs text-muted-foreground">API key is read from TRON_API_KEY in .env. USD account = USDT, TRX account = native TRX</p>
          )}
          {newProvider === 'mercury' && (
            <p className="text-xs text-muted-foreground">API key is read from MERCURY_API_KEY_1 or MERCURY_API_KEY_2 in .env</p>
          )}
          {newProvider === 'tbank' && (
            <p className="text-xs text-muted-foreground">API token is read from TBANK_TOKEN in .env</p>
          )}

          {newProvider !== 'enablebanking' && (
            <div className="space-y-2">
              <label className="text-sm text-muted-foreground">Account</label>
              <Select value={newAccountId} onValueChange={setNewAccountId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select account..." />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((acc) => (
                    <SelectItem key={acc.id} value={acc.id}>
                      {acc.name} ({acc.currency})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {newProvider === 'enablebanking' && (
            <p className="text-xs text-muted-foreground">Accounts will be mapped after bank authorization</p>
          )}

          {newProvider === 'ynab' && (
            <>
              <div className="space-y-2">
                <label className="text-sm text-muted-foreground">YNAB Budget ID</label>
                <Input
                  value={newYnabBudgetId}
                  onChange={(e) => setNewYnabBudgetId(e.target.value)}
                  placeholder="YNAB Budget ID"
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm text-muted-foreground">YNAB Account</label>
                {ynabAccountsLoading ? (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
                    <Loader2 className="h-4 w-4 animate-spin" /> Loading YNAB accounts...
                  </div>
                ) : ynabAccounts.length > 0 ? (
                  <Select value={newYnabAccountId} onValueChange={setNewYnabAccountId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select YNAB account" />
                    </SelectTrigger>
                    <SelectContent>
                      {ynabAccounts.map((acc) => (
                        <SelectItem key={acc.id} value={acc.id}>
                          {acc.name} ({acc.type})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    value={newYnabAccountId}
                    onChange={(e) => setNewYnabAccountId(e.target.value)}
                    placeholder="Enter YNAB Account ID manually"
                  />
                )}
              </div>
            </>
          )}

          {newProvider === 'zenmoney' && (
            <div className="space-y-2">
              <label className="text-sm text-muted-foreground">Zenmoney Account ID</label>
              <Input
                value={newZenmoneyAccountId}
                onChange={(e) => setNewZenmoneyAccountId(e.target.value)}
                placeholder="e.g. 22fdea45-0b17-4aab-9dc4-c3e7013ccf4e"
              />
            </div>
          )}

          {(newProvider === 'zerion' || newProvider === 'tron') && (
            <div className="space-y-2">
              <label className="text-sm text-muted-foreground">Wallet Address</label>
              <Input
                value={newWalletAddress}
                onChange={(e) => setNewWalletAddress(e.target.value)}
                placeholder={newProvider === 'tron' ? 'T...' : '0x... or Solana address'}
              />
            </div>
          )}

          {newProvider === 'aspire' && (
            <div className="space-y-2">
              <label className="text-sm text-muted-foreground">Aspire Account ID</label>
              <Input
                value={newAspireAccountId}
                onChange={(e) => setNewAspireAccountId(e.target.value)}
                placeholder="e.g. 9d6d2e6b-4833-4b73-bdeb-a80718916cb3"
              />
            </div>
          )}

          {newProvider === 'mercury' && (
            <>
              <div className="space-y-2">
                <label className="text-sm text-muted-foreground">Mercury Entity</label>
                <Select value={newMercuryEntity} onValueChange={(v) => setNewMercuryEntity(v as 'primary' | 'secondary')}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="llc">Mercury LLC</SelectItem>
                    <SelectItem value="secondary">Mercury (secondary)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <label className="text-sm text-muted-foreground">Mercury Account ID</label>
                <Input
                  value={newMercuryAccountId}
                  onChange={(e) => setNewMercuryAccountId(e.target.value)}
                  placeholder="e.g. 9d6d2e6b-4833-4b73-bdeb-a80718916cb3"
                />
              </div>
            </>
          )}

          {newProvider === 'tbank' && (
            <div className="space-y-2">
              <label className="text-sm text-muted-foreground">T-Bank Account Number</label>
              <Input
                value={newTbankAccountNumber}
                onChange={(e) => setNewTbankAccountNumber(e.target.value)}
                placeholder="e.g. 40802810300000990185"
              />
            </div>
          )}

          {newProvider === 'wise' && (
            <>
              <p className="text-xs text-muted-foreground">API token is read from WISE_API_TOKEN in .env. Only business profiles work without SCA.</p>
              <div className="space-y-2">
                <label className="text-sm text-muted-foreground">Wise Profile ID</label>
                <Input
                  value={newWiseProfileId}
                  onChange={(e) => setNewWiseProfileId(e.target.value)}
                  placeholder="e.g. 36688355"
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm text-muted-foreground">Wise Balance ID</label>
                <Input
                  value={newWiseBalanceId}
                  onChange={(e) => setNewWiseBalanceId(e.target.value)}
                  placeholder="e.g. 50292874"
                />
              </div>
            </>
          )}

          {newProvider === 'enablebanking' && (
            <>
              <div className="space-y-2">
                <label className="text-sm text-muted-foreground">Country</label>
                <Select value={newEbBankCountry} onValueChange={setNewEbBankCountry}>
                  <SelectTrigger><SelectValue placeholder="Select country" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PT">Portugal</SelectItem>
                    <SelectItem value="LT">Lithuania</SelectItem>
                    <SelectItem value="DE">Germany</SelectItem>
                    <SelectItem value="NL">Netherlands</SelectItem>
                    <SelectItem value="FR">France</SelectItem>
                    <SelectItem value="ES">Spain</SelectItem>
                    <SelectItem value="GB">United Kingdom</SelectItem>
                    <SelectItem value="IE">Ireland</SelectItem>
                    <SelectItem value="IT">Italy</SelectItem>
                    <SelectItem value="FI">Finland</SelectItem>
                    <SelectItem value="SE">Sweden</SelectItem>
                    <SelectItem value="EE">Estonia</SelectItem>
                    <SelectItem value="LV">Latvia</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <label className="text-sm text-muted-foreground">Bank Name</label>
                {ebBanks.length > 0 ? (
                  <Select value={newEbBankName} onValueChange={setNewEbBankName}>
                    <SelectTrigger><SelectValue placeholder="Select bank" /></SelectTrigger>
                    <SelectContent>
                      {ebBanks.map((b) => (
                        <SelectItem key={b.name} value={b.name}>{b.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    value={newEbBankName}
                    onChange={(e) => setNewEbBankName(e.target.value)}
                    placeholder="e.g. Revolut"
                  />
                )}
                {ebBanksLoading && <span className="text-xs text-muted-foreground">Loading banks...</span>}
              </div>
            </>
          )}

          <div className="space-y-2">
            <label className="text-sm text-muted-foreground">Sync Start Date</label>
            <Input
              type="date"
              value={newSyncStartDate}
              onChange={(e) => setNewSyncStartDate(e.target.value)}
            />
          </div>

          <div className="flex gap-2">
            <Button size="sm" onClick={handleAdd} disabled={addLoading || (!newAccountId && newProvider !== 'enablebanking') || !newProvider}>
              {addLoading && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => { setShowAddForm(false); setNewProvider(''); }}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="text-muted-foreground">Loading...</div>
      ) : connections.length === 0 ? (
        <div className="text-muted-foreground">
          No sync connections configured. Add one to start importing transactions.
        </div>
      ) : (
        <div className="space-y-3">
          {connections.map((conn) => (
            <div key={conn.id} className="border rounded-lg p-4">
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-medium flex items-center gap-2">
                    <span className={`text-xs px-2 py-0.5 rounded uppercase ${providerColor(conn.provider)}`}>
                      {providerLabel(conn.provider)}
                    </span>
                    <span>{conn.accountName || conn.accountId || (conn.config as any)?.ebBankName || 'Pending setup'}</span>
                    {conn.accountCurrency && (
                      <span className="text-xs text-muted-foreground">{conn.accountCurrency}</span>
                    )}
                  </div>
                  {conn.lastSyncAt && (
                    <div className="text-xs text-muted-foreground mt-1">
                      Last sync: {new Date(conn.lastSyncAt).toLocaleString()}
                    </div>
                  )}
                  {conn.provider === 'enablebanking' && (conn.config as any)?.ebConsentValidUntil && (() => {
                    const validUntil = new Date((conn.config as any).ebConsentValidUntil);
                    const daysLeft = Math.ceil((validUntil.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
                    return (
                      <div className={`text-xs mt-1 ${daysLeft <= 0 ? 'text-red-600 font-medium' : daysLeft <= 14 ? 'text-amber-600' : 'text-muted-foreground'}`}>
                        Consent: {daysLeft <= 0 ? 'Expired' : `${daysLeft} days left`} (until {validUntil.toLocaleDateString()})
                      </div>
                    );
                  })()}
                  {conn.lastSyncResult && (
                    <div className="text-xs mt-1 space-x-3">
                      <span className="text-green-600">+{conn.lastSyncResult.created} new</span>
                      <span className="text-muted-foreground">{conn.lastSyncResult.skipped} skipped</span>
                      {conn.lastSyncResult.errors > 0 && (
                        <span className="text-red-600">{conn.lastSyncResult.errors} errors</span>
                      )}
                      <span className="text-muted-foreground">{conn.lastSyncResult.processed} total</span>
                    </div>
                  )}
                </div>
                <div className="flex gap-1">
                  {conn.provider === 'enablebanking' && !(conn.config as any).ebAccountUid ? (
                    <>
                      {/* Has bank accounts from callback but not yet mapped */}
                      {(conn.config as any).ebAccounts?.length > 0 ? (
                        <Button
                          size="sm"
                          variant="default"
                          onClick={() => {
                            const cfg = conn.config as any;
                            setEbMappingConnectionId(conn.id);
                            setEbMappingAccounts(cfg.ebAccounts);
                            setEbMappingSelections({});
                          }}
                        >
                          Map Accounts
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="default"
                          onClick={async () => {
                            const cfg = conn.config as any;
                            if (!cfg.ebBankName || !cfg.ebBankCountry) {
                              alert('Bank not configured');
                              return;
                            }
                            setSyncingId(conn.id);
                            try {
                              const res = await fetch('/api/sync/enablebanking/auth', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  connectionId: conn.id,
                                  bankName: cfg.ebBankName,
                                  bankCountry: cfg.ebBankCountry,
                                }),
                              });
                              const data = await res.json();
                              if (data.url) {
                                window.location.href = data.url;
                              } else {
                                alert(`Error: ${data.error || 'No redirect URL'}`);
                              }
                            } catch (e) {
                              alert(`Error: ${e}`);
                            } finally {
                              setSyncingId(null);
                            }
                          }}
                          disabled={syncingId === conn.id}
                        >
                          {syncingId === conn.id ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
                          Connect Bank
                        </Button>
                      )}
                    </>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleSync(conn)}
                        disabled={syncingId === conn.id}
                      >
                        {syncingId === conn.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <RefreshCw className="h-4 w-4" />
                        )}
                        <span className="ml-1">Sync</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleSync(conn, true)}
                        disabled={syncingId === conn.id}
                        title="Full sync from start date"
                      >
                        Full Sync
                      </Button>
                      {/* Reconnect button for Enable Banking when consent is expiring/expired */}
                      {conn.provider === 'enablebanking' && (() => {
                        const cfg = conn.config as any;
                        const validUntil = cfg?.ebConsentValidUntil ? new Date(cfg.ebConsentValidUntil) : null;
                        if (!validUntil) return null;
                        const daysLeft = Math.ceil((validUntil.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
                        const isExpired = daysLeft <= 0;
                        const isExpiring = daysLeft <= 14;
                        if (!isExpired && !isExpiring) return null;
                        return (
                          <Button
                            size="sm"
                            variant={isExpired ? 'destructive' : 'outline'}
                            onClick={async () => {
                              setSyncingId(conn.id);
                              try {
                                const res = await fetch('/api/sync/enablebanking/auth', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({
                                    connectionId: conn.id,
                                    bankName: cfg.ebBankName,
                                    bankCountry: cfg.ebBankCountry,
                                    reconnect: true,
                                  }),
                                });
                                const data = await res.json();
                                if (data.url) {
                                  window.location.href = data.url;
                                } else {
                                  alert(`Error: ${data.error || 'No redirect URL'}`);
                                }
                              } catch (e) {
                                alert(`Error: ${e}`);
                              } finally {
                                setSyncingId(null);
                              }
                            }}
                            disabled={syncingId === conn.id}
                            title={isExpired ? 'Consent expired' : `Consent expires in ${daysLeft} days`}
                          >
                            {syncingId === conn.id ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
                            {isExpired ? 'Reconnect (expired)' : `Reconnect (${daysLeft}d)`}
                          </Button>
                        );
                      })()}
                    </>
                  )}

                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    onClick={() => handleDelete(conn.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Enable Banking Account Mapping Modal */}
      {ebMappingConnectionId && ebMappingAccounts.length > 0 && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-background rounded-lg p-6 max-w-lg w-full mx-4 space-y-4">
            <h3 className="text-lg font-semibold">Map Bank Accounts</h3>
            <p className="text-sm text-muted-foreground">
              The bank returned {ebMappingAccounts.length} accounts. Map each one to a FinanceApp account:
            </p>
            <div className="space-y-3">
              {ebMappingAccounts.map((ebAcc) => (
                <div key={ebAcc.uid} className="border rounded p-3 space-y-2">
                  <div className="text-sm font-medium">
                    {ebAcc.name || ebAcc.iban || ebAcc.uid}
                    {ebAcc.currency && <span className="ml-2 text-muted-foreground">({ebAcc.currency})</span>}
                  </div>
                  {ebAcc.iban && <div className="text-xs text-muted-foreground">IBAN: {ebAcc.iban}</div>}
                  <Select
                    value={ebMappingSelections[ebAcc.uid] || ''}
                    onValueChange={(v) =>
                      setEbMappingSelections((prev) => ({ ...prev, [ebAcc.uid]: v }))
                    }
                  >
                    <SelectTrigger><SelectValue placeholder="Select FinanceApp account..." /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="_skip">— Skip (don&apos;t sync) —</SelectItem>
                      {accounts
                        .filter((a) => {
                          // Show same-currency accounts first, but allow all
                          return true;
                        })
                        .sort((a, b) => {
                          // Prioritize matching currency
                          if (a.currency === ebAcc.currency && b.currency !== ebAcc.currency) return -1;
                          if (b.currency === ebAcc.currency && a.currency !== ebAcc.currency) return 1;
                          return a.name.localeCompare(b.name);
                        })
                        .map((a) => (
                          <SelectItem key={a.id} value={a.id}>
                            {a.name} ({a.currency})
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
            <div className="flex gap-2 pt-2">
              <Button
                onClick={handleEbMappingConfirm}
                disabled={ebMappingLoading || Object.values(ebMappingSelections).filter((v) => v && v !== '_skip').length === 0}
              >
                {ebMappingLoading && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                Confirm Mapping
              </Button>
              <Button
                variant="ghost"
                onClick={async () => {
                  // Cancel — delete the pending connection
                  if (ebMappingConnectionId) {
                    await fetch(`/api/sync/connections?id=${ebMappingConnectionId}`, { method: 'DELETE' });
                  }
                  setEbMappingConnectionId(null);
                  setEbMappingAccounts([]);
                  router.replace('/sync');
                  await loadConnections();
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Account Mirror Links — global across all budgets */}
      <div className="mt-10 border-t pt-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold">Account Mirror Links</h2>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowAddMirrorForm(true)}
            disabled={showAddMirrorForm}
          >
            <Plus className="h-4 w-4 mr-1" />
            Add Mirror Link
          </Button>
        </div>

        <p className="text-xs text-muted-foreground mb-4">
          Link two accounts across different budgets. When a transaction is created in one, a mirror transaction with opposite sign is automatically created in the other. Both accounts must be in the same currency.
        </p>

        {showAddMirrorForm && (
          <div className="border rounded-lg p-4 mb-4 space-y-3 bg-muted/30">
            <h3 className="font-medium">New Mirror Link</h3>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-sm text-muted-foreground">Budget A</label>
                <Select value={mirrorBudgetAId} onValueChange={setMirrorBudgetAId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select budget..." />
                  </SelectTrigger>
                  <SelectContent>
                    {budgets.map((b) => (
                      <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <label className="text-sm text-muted-foreground">Account A</label>
                <Select value={mirrorAccountAId} onValueChange={setMirrorAccountAId} disabled={!mirrorBudgetAId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select account..." />
                  </SelectTrigger>
                  <SelectContent>
                    {mirrorAccountsA.map((a) => (
                      <SelectItem key={a.id} value={a.id}>{a.name} ({a.currency})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <label className="text-sm text-muted-foreground">Budget B</label>
                <Select value={mirrorBudgetBId} onValueChange={setMirrorBudgetBId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select budget..." />
                  </SelectTrigger>
                  <SelectContent>
                    {budgets.filter((b) => b.id !== mirrorBudgetAId).map((b) => (
                      <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <label className="text-sm text-muted-foreground">Account B {selectedAccountA ? `(${selectedAccountA.currency} only)` : ''}</label>
                <Select value={mirrorAccountBId} onValueChange={setMirrorAccountBId} disabled={!mirrorBudgetBId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select account..." />
                  </SelectTrigger>
                  <SelectContent>
                    {filteredAccountsB.map((a) => (
                      <SelectItem key={a.id} value={a.id}>{a.name} ({a.currency})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={handleAddMirrorLink}
                disabled={mirrorAddLoading || !mirrorAccountAId || !mirrorAccountBId}
              >
                {mirrorAddLoading && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => {
                setShowAddMirrorForm(false);
                setMirrorBudgetAId('');
                setMirrorBudgetBId('');
              }}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {mirrorLinks.length === 0 ? (
          <div className="text-muted-foreground text-sm">
            No mirror links configured.
          </div>
        ) : (
          <div className="space-y-2">
            {mirrorLinks.map((link) => (
              <div key={link.id} className="border rounded-lg p-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-medium">{link.budgetAName}</span>
                  <span className="text-muted-foreground">/</span>
                  <span>{link.accountAName} ({link.accountACurrency})</span>
                  <ArrowLeftRight className="h-4 w-4 text-muted-foreground mx-1" />
                  <span className="font-medium">{link.budgetBName}</span>
                  <span className="text-muted-foreground">/</span>
                  <span>{link.accountBName} ({link.accountBCurrency})</span>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => handleDeleteMirrorLink(link.id)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
