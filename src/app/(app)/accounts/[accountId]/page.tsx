'use client';

import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useBudget } from '@/components/providers';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatCurrency, parseCurrencyInput } from '@/lib/currency';
import { cn } from '@/lib/utils';
import { CategoryCombobox } from '@/components/shared/category-combobox';
import { PayeeCombobox } from '@/components/shared/payee-combobox';
import { DatePicker } from '@/components/shared/date-picker';
import { ProjectCombobox } from '@/components/shared/project-combobox';
import { pushUndoAction, executeUndo } from '@/lib/undo-stack';
import { Plus, Search, Trash2, CheckCircle2, Loader2, Tags, X, ArrowLeftRight, GitMerge, Unlink, Upload, Copy, Link2, FolderKanban, Lock, ChevronDown, CalendarClock, Pencil, SlidersHorizontal } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { ToastAction } from '@/components/ui/toast';

interface Transaction {
  id: string;
  date: string;
  payee: string;
  memo: string;
  amount: number;
  currency: string;
  accountId: string;
  accountName: string | null;
  categoryName: string | null;
  categoryId: string | null;
  status: string;
  transferGroupId: string | null;
  transferAccountName: string | null;
  externalId: string | null;
  hasMerged: boolean;
  project: string | null;
  mirrorTransactionId: string | null;
  origin: 'synced' | 'transfer' | 'mirror' | 'manual';
}

interface ScheduledTransaction {
  id: string;
  budgetId: string;
  accountId: string;
  payee: string | null;
  memo: string | null;
  amount: number;
  currency: string;
  categoryId: string | null;
  categoryName: string | null;
  project: string | null;
  frequency: string;
  nextDate: string;
  isActive: boolean;
}

interface AccountInfo {
  id: string;
  name: string;
  currency: string;
  isLoanAccount: boolean;
  balances: Array<{ currency: string; balance: number }>;
}

interface CategoryGroup {
  id: string;
  name: string;
  type: string;
  categories: Array<{ id: string; name: string; isSystem: boolean }>;
}

interface EditableRow {
  id: string | null; // null = new transaction
  date: string;
  payee: string;
  categoryId: string;
  memo: string;
  project: string;
  outflow: string;
  inflow: string;
  currency: string;
  // Transfer fields
  isTransfer?: boolean;
  transferToAccountId?: string;
  transferToAccountName?: string;
  transferToAmount?: string; // destination amount (for cross-currency)
  transferFee?: string;
  transferFeeCurrency?: string;
  transferGroupId?: string | null;
  /** true when the current leg is the primary leg of the transfer (amount locked) */
  transferPrimaryLeg?: boolean;
  /** true when the transfer has merged legs (all fields locked, view-only) */
  transferLocked?: boolean;
  /** repeat interval for new recurring transactions */
  repeatInterval?: 'monthly' | null;
}

const emptyRow = (defaultCurrency: string): EditableRow => ({
  id: null,
  date: new Date().toISOString().split('T')[0],
  payee: '',
  categoryId: '',
  memo: '',
  project: '',
  outflow: '',
  inflow: '',
  currency: defaultCurrency,
});

const txnToRow = (txn: Transaction): EditableRow => ({
  id: txn.id,
  date: txn.date,
  payee: txn.payee || '',
  categoryId: txn.categoryId || '',
  memo: txn.memo || '',
  project: txn.project || '',
  outflow: txn.amount < 0 ? (Math.abs(txn.amount) / 100).toFixed(2) : '',
  inflow: txn.amount >= 0 ? (txn.amount / 100).toFixed(2) : '',
  currency: txn.currency,
  isTransfer: !!txn.transferGroupId,
  transferGroupId: txn.transferGroupId,
});

export default function AccountDetailPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const accountId = params.accountId as string;
  const isAllMode = accountId === 'all';
  const { currentBudget } = useBudget();
  const [txns, setTxns] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [accountInfo, setAccountInfo] = useState<AccountInfo | null>(null);
  const [editingRow, setEditingRow] = useState<EditableRow | null>(null);
  const [categoryGroups, setCategoryGroups] = useState<CategoryGroup[]>([]);
  const [allAccounts, setAllAccounts] = useState<Array<{ id: string; name: string; currency: string }>>([]);
  const [saving, setSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState(searchParams.get('search') || '');
  const [searchField, setSearchField] = useState<string>(searchParams.get('searchField') || ''); // '' = all fields
  const [showSearchScope, setShowSearchScope] = useState(false);
  const [selectedTxns, setSelectedTxns] = useState<Set<string>>(new Set());
  const [accountFilter, setAccountFilter] = useState<Set<string>>(new Set()); // empty = show all
  const [showAccountFilter, setShowAccountFilter] = useState(false);
  const [exchangeRates, setExchangeRates] = useState<Record<string, number>>({});
  const [pageNum, setPageNum] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  const hasMoreRef = useRef(false);
  const pageNumRef = useRef(1);
  const { toast } = useToast();
  const tableRef = useRef<HTMLTableElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const skipNextEnterRef = useRef(false);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const urlFrom = searchParams.get('from') || '';
  const urlTo = searchParams.get('to') || '';
  const urlUncategorized = searchParams.get('uncategorized') || '';
  const [dateFrom, setDateFrom] = useState(urlFrom);
  const [dateTo, setDateTo] = useState(urlTo);
  const [showDateFilter, setShowDateFilter] = useState(false);
  const [activeDatePreset, setActiveDatePreset] = useState<string>(urlFrom || urlTo ? 'custom' : 'all');
  const [scheduledTxns, setScheduledTxns] = useState<ScheduledTransaction[]>([]);
  const [editingScheduled, setEditingScheduled] = useState<ScheduledTransaction | null>(null);
  const [attentionCount, setAttentionCount] = useState(0);
  const [attentionFilter, setAttentionFilter] = useState(false);

  // Budget-wide projects for autocomplete
  const [budgetProjects, setBudgetProjects] = useState<string[]>([]);
  useEffect(() => {
    if (!currentBudget) return;
    fetch(`/api/projects?budgetId=${currentBudget.id}`)
      .then((r) => r.json())
      .then((data: string[]) => setBudgetProjects(data))
      .catch(() => {});
  }, [currentBudget]);

  // Fetch count of transactions needing attention (pending or uncategorized)
  const fetchAttentionCount = useCallback(() => {
    if (!currentBudget) return;
    const params = new URLSearchParams({
      budgetId: currentBudget.id,
      needsAttention: '1',
      limit: '1',
      page: '1',
    });
    if (!isAllMode) params.set('accountId', accountId);
    fetch(`/api/transactions?${params}`)
      .then((r) => r.json())
      .then((data) => setAttentionCount(data.total || 0))
      .catch(() => {});
  }, [currentBudget, accountId, isAllMode]);

  useEffect(() => { fetchAttentionCount(); }, [fetchAttentionCount]);
  // Refresh attention count when transactions are refetched (after approve, categorize, save, delete)
  useEffect(() => { fetchAttentionCount(); }, [txns]); // eslint-disable-line react-hooks/exhaustive-deps

  // Project column toggle (per-budget, persisted in localStorage)
  const [showProject, setShowProject] = useState(false);
  useEffect(() => {
    if (currentBudget) {
      const saved = localStorage.getItem(`projectColumnVisible:${currentBudget.id}`);
      setShowProject(saved === 'true');
    }
  }, [currentBudget]);

  // Running balance column toggle (per-budget, persisted in localStorage)
  const [showBalance, setShowBalance] = useState(false);
  useEffect(() => {
    if (currentBudget) {
      const saved = localStorage.getItem(`balanceColumnVisible:${currentBudget.id}`);
      setShowBalance(saved === 'true');
    }
  }, [currentBudget]);
  // Close account filter dropdown on outside click
  const accountFilterRef2 = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showAccountFilter) return;
    const handler = (e: MouseEvent) => {
      if (accountFilterRef2.current && !accountFilterRef2.current.contains(e.target as Node)) {
        setShowAccountFilter(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showAccountFilter]);

  // Close date filter dropdown on outside click
  const dateFilterRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showDateFilter) return;
    const handler = (e: MouseEvent) => {
      if (dateFilterRef.current && !dateFilterRef.current.contains(e.target as Node)) {
        setShowDateFilter(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showDateFilter]);

  // Close search scope dropdown on outside click
  const searchScopeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showSearchScope) return;
    const handler = (e: MouseEvent) => {
      if (searchScopeRef.current && !searchScopeRef.current.contains(e.target as Node)) {
        setShowSearchScope(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showSearchScope]);

  const applyDatePreset = (preset: string) => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth(); // 0-indexed
    const pad = (n: number) => String(n).padStart(2, '0');
    const fmt = (year: number, month: number, day: number) =>
      `${year}-${pad(month)}-${pad(day)}`;

    switch (preset) {
      case 'this_month':
        setDateFrom(fmt(y, m + 1, 1));
        setDateTo('');
        break;
      case 'last_3_months': {
        const d = new Date(y, m - 2, 1);
        setDateFrom(fmt(d.getFullYear(), d.getMonth() + 1, 1));
        setDateTo('');
        break;
      }
      case 'this_year':
        setDateFrom(fmt(y, 1, 1));
        setDateTo('');
        break;
      case 'last_year':
        setDateFrom(fmt(y - 1, 1, 1));
        setDateTo(fmt(y - 1, 12, 31));
        break;
      case 'all':
      default:
        setDateFrom('');
        setDateTo('');
        break;
    }
    setActiveDatePreset(preset);
  };

  const dateFilterLabel = activeDatePreset === 'all' ? null
    : activeDatePreset === 'this_month' ? 'This Month'
    : activeDatePreset === 'last_3_months' ? 'Last 3 Months'
    : activeDatePreset === 'this_year' ? 'This Year'
    : activeDatePreset === 'last_year' ? 'Last Year'
    : activeDatePreset === 'custom' ? `${dateFrom || '...'} — ${dateTo || '...'}`
    : null;

  const toggleProjectColumn = () => {
    const next = !showProject;
    setShowProject(next);
    if (currentBudget) {
      localStorage.setItem(`projectColumnVisible:${currentBudget.id}`, String(next));
    }
  };

  const toggleBalanceColumn = () => {
    const next = !showBalance;
    setShowBalance(next);
    if (currentBudget) {
      localStorage.setItem(`balanceColumnVisible:${currentBudget.id}`, String(next));
    }
  };

  // Column resize
  // Columns: checkbox(30), Date, [Account], Payee, Category, Memo, [Project], Outflow, Inflow, [Balance]
  const computeWidths = () => {
    if (isAllMode) {
      const base = showProject
        ? [30, 100, 140, 160, 160, 110, 110, 100, 100]
        : [30, 100, 140, 180, 180, 140, 100, 100];
      return base; // No balance in all-mode
    }
    const base = [30, 110]; // checkbox, date
    if (showProject) {
      base.push(170, 170, 120, 110, 100, 100); // Payee, Category, Memo, Project, Outflow, Inflow
    } else {
      base.push(190, 190, 150, 100, 100); // Payee, Category, Memo, Outflow, Inflow
    }
    if (showBalance) base.push(110); // Balance
    return base;
  };
  const [colWidths, setColWidths] = useState(computeWidths);
  useEffect(() => {
    setColWidths(computeWidths());
  }, [showProject, showBalance, isAllMode]); // eslint-disable-line react-hooks/exhaustive-deps
  const resizeRef = useRef<{ colIndex: number; startX: number; startWidth: number } | null>(null);

  const handleResizeStart = (e: React.MouseEvent, colIndex: number) => {
    e.preventDefault();
    resizeRef.current = { colIndex, startX: e.clientX, startWidth: colWidths[colIndex] };

    const handleMouseMove = (ev: MouseEvent) => {
      if (!resizeRef.current) return;
      const { colIndex, startX, startWidth } = resizeRef.current;
      const diff = ev.clientX - startX;
      const newWidth = Math.max(60, startWidth + diff);
      setColWidths((prev) => {
        const next = [...prev];
        next[colIndex] = newWidth;
        return next;
      });
    };

    const handleMouseUp = () => {
      resizeRef.current = null;
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  };

  const searchRef = useRef(searchQuery);
  searchRef.current = searchQuery;
  const dateFromRef = useRef(dateFrom);
  dateFromRef.current = dateFrom;
  const dateToRef = useRef(dateTo);
  dateToRef.current = dateTo;
  const searchFieldRef = useRef(searchField);
  searchFieldRef.current = searchField;
  const attentionFilterRef = useRef(attentionFilter);
  attentionFilterRef.current = attentionFilter;
  const fetchIdRef = useRef(0);

  const fetchTransactions = useCallback((page = 1, search?: string) => {
    if (!currentBudget) return;
    if (page === 1) {
      setLoading(true);
      // Reset scroll state refs so infinite scroll doesn't fire during reload
      hasMoreRef.current = false;
      pageNumRef.current = 1;
    } else {
      if (loadingMoreRef.current) return; // prevent duplicate fetches
      setLoadingMore(true);
      loadingMoreRef.current = true;
    }
    const q = search !== undefined ? search : searchRef.current;
    const params = new URLSearchParams({
      budgetId: currentBudget.id,
      page: String(page),
      limit: '50',
    });
    if (!isAllMode) {
      params.set('accountId', accountId);
    } else if (accountFilter.size > 0) {
      params.set('accountIds', Array.from(accountFilter).join(','));
    }
    if (q) params.set('search', q);
    if (searchFieldRef.current) params.set('searchField', searchFieldRef.current);
    if (dateFromRef.current) params.set('from', dateFromRef.current);
    if (dateToRef.current) params.set('to', dateToRef.current);
    if (urlUncategorized) params.set('uncategorized', urlUncategorized);
    if (attentionFilterRef.current) params.set('needsAttention', '1');
    const thisId = ++fetchIdRef.current;
    fetch(`/api/transactions?${params}`)
      .then((r) => r.json())
      .then((data) => {
        // Ignore stale responses from earlier requests
        if (thisId !== fetchIdRef.current) return;
        const newTxns = data.data || [];
        if (page === 1) {
          setTxns(newTxns);
          setPageNum(1);
        } else {
          setTxns((prev) => [...prev, ...newTxns]);
        }
        setPageNum(data.page);
        pageNumRef.current = data.page;
        const more = data.page < data.totalPages;
        setHasMore(more);
        hasMoreRef.current = more;
      })
      .catch((err) => {
        console.error('Failed to fetch transactions:', err);
      })
      .finally(() => {
        // Always reset loading flags, even for stale requests
        if (page === 1) { setLoading(false); }
        else { setLoadingMore(false); loadingMoreRef.current = false; }
      });
  }, [currentBudget, accountId, accountFilter.size]);

  // Refetch when account filter changes
  const accountFilterRef = useRef(accountFilter);
  useEffect(() => {
    if (accountFilterRef.current !== accountFilter) {
      accountFilterRef.current = accountFilter;
      fetchTransactions(1);
    }
  }, [accountFilter, fetchTransactions]);

  const fetchAccountInfo = useCallback(() => {
    if (!currentBudget || isAllMode) return;
    fetch(`/api/accounts?budgetId=${currentBudget.id}`)
      .then((r) => r.json())
      .then((groups: Array<{ accounts: AccountInfo[] }>) => {
        for (const g of groups) {
          const found = g.accounts.find((a: AccountInfo) => a.id === accountId);
          if (found) {
            setAccountInfo(found);
            break;
          }
        }
      });
  }, [currentBudget, accountId, isAllMode]);

  const fetchScheduled = useCallback(() => {
    if (!currentBudget || isAllMode) return;
    fetch(`/api/scheduled-transactions?budgetId=${currentBudget.id}&accountId=${accountId}`)
      .then((r) => r.json())
      .then((data: ScheduledTransaction[]) => setScheduledTxns(data))
      .catch(() => {});
  }, [currentBudget, accountId, isAllMode]);

  useEffect(() => {
    fetchTransactions();
    fetchAccountInfo();
    fetchScheduled();
  }, [fetchTransactions, fetchAccountInfo, fetchScheduled]);

  // Re-fetch when sync completes (sidebar dispatches this event)
  useEffect(() => {
    const handler = () => {
      fetchTransactions(1, searchQuery);
      fetchAccountInfo();
      fetchScheduled();
    };
    window.addEventListener('transactions-changed', handler);
    return () => window.removeEventListener('transactions-changed', handler);
  }, [fetchTransactions, fetchAccountInfo, fetchScheduled, searchQuery]);

  // Keep a ref to fetchTransactions so the scroll handler always uses the latest
  const fetchTransactionsRef = useRef(fetchTransactions);
  fetchTransactionsRef.current = fetchTransactions;

  // Infinite scroll: IntersectionObserver on sentinel element
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (
          entries[0].isIntersecting &&
          hasMoreRef.current &&
          !loadingMoreRef.current
        ) {
          fetchTransactionsRef.current(pageNumRef.current + 1, searchRef.current);
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []); // stable — reads current values from refs

  // Debounced server-side search
  useEffect(() => {
    const timer = setTimeout(() => {
      fetchTransactions(1, searchQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, searchField]); // eslint-disable-line react-hooks/exhaustive-deps

  // Refetch when date filters or attention filter change
  useEffect(() => {
    fetchTransactions(1);
  }, [dateFrom, dateTo, attentionFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!currentBudget) return;
    fetch(`/api/categories?budgetId=${currentBudget.id}`)
      .then((r) => r.json())
      .then((data) => setCategoryGroups(data));
    // Fetch all accounts for transfer suggestions
    fetch(`/api/accounts?budgetId=${currentBudget.id}`)
      .then((r) => r.json())
      .then((groups: Array<{ accounts: Array<{ id: string; name: string; currency: string }> }>) => {
        const accs = groups.flatMap((g) => g.accounts).filter((a) => isAllMode || a.id !== accountId);
        setAllAccounts(accs);
      });
    // Fetch exchange rates for conversions
    const month = (() => {
      const now = new Date();
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    })();
    fetch(`/api/exchange-rates?month=${month}`)
      .then((r) => r.json())
      .then((data) => setExchangeRates(data.rates || {}));
  }, [currentBudget, accountId]);

  // Currency conversion helper using fetched rates (EUR-based)
  const convertAmount = useCallback((amountCents: number, fromCurrency: string, toCurrency: string): number => {
    if (fromCurrency === toCurrency) return amountCents;
    const fromRate = exchangeRates[fromCurrency] || (fromCurrency === 'EUR' ? 1 : 0);
    const toRate = exchangeRates[toCurrency] || (toCurrency === 'EUR' ? 1 : 0);
    if (!fromRate || !toRate) return amountCents;
    return Math.round(amountCents / fromRate * toRate);
  }, [exchangeRates]);

  const accountCurrency = accountInfo?.currency || currentBudget?.defaultCurrency || 'USD';

  const handleAddTransaction = () => {
    setEditingRow(emptyRow(accountCurrency));
  };

  const handleClickRow = async (txn: Transaction) => {
    if (editingRow?.id === txn.id) return;

    // For transfers, load the full transfer group to edit all legs together
    if (txn.transferGroupId) {
      const res = await fetch(`/api/transfers/${txn.transferGroupId}`);
      if (res.ok) {
        const data = await res.json();
        const primary = data.primary;
        const secondary = data.secondary;
        // This account's leg and the other account's leg
        const txnAccountId = isAllMode ? txn.accountId : accountId;
        const thisLeg = [primary, secondary].find((l) => l?.accountId === txnAccountId) || primary;
        const otherLeg = [primary, secondary].find((l) => l && l !== thisLeg) || secondary;
        const thisAmount = thisLeg ? Math.abs(thisLeg.amount) : 0;
        const otherAmount = otherLeg ? Math.abs(otherLeg.amount) : 0;
        // Fee stored on transfer group as positive cents
        const feeAmount = data.fee?.amount || 0;

        // Find the other account info
        const otherAccountId = otherLeg?.accountId;
        const otherAccountInfo = allAccounts.find((a) => a.id === otherAccountId);

        // Is this account's leg the primary (immutable) one?
        const isPrimaryLeg = data.primaryLegId === thisLeg?.id;

        setEditingRow({
          id: txn.id,
          date: txn.date,
          payee: txn.payee || '',
          categoryId: '',
          memo: txn.memo || '',
          project: txn.project || '',
          outflow: txn.amount < 0 ? (thisAmount / 100).toFixed(2) : '',
          inflow: txn.amount >= 0 ? (thisAmount / 100).toFixed(2) : '',
          currency: txn.currency,
          isTransfer: true,
          transferToAccountId: otherAccountId,
          transferToAccountName: otherAccountInfo?.name || otherLeg?.accountName || '',
          transferToAmount: (otherAmount / 100).toFixed(2),
          transferFee: feeAmount !== 0 ? (feeAmount / 100).toFixed(2) : '0.00',
          transferFeeCurrency: data.fee?.currency || accountCurrency,
          transferGroupId: txn.transferGroupId,
          transferPrimaryLeg: isPrimaryLeg,
          transferLocked: data.hasMergedLegs,
        });
      } else {
        setEditingRow(txnToRow(txn));
      }
      return;
    }

    setEditingRow(txnToRow(txn));
  };

  const handleSave = async () => {
    if (!currentBudget || !editingRow) return;
    setSaving(true);

    const outflowCents = parseCurrencyInput(editingRow.outflow);
    const inflowCents = parseCurrencyInput(editingRow.inflow);
    const amount = inflowCents > 0 ? inflowCents : -outflowCents;

    // Unconvert: transfer → regular transaction (user selected a category instead of transfer)
    if (!editingRow.isTransfer && editingRow.transferGroupId && editingRow.id) {
      const res = await fetch(`/api/transfers/${editingRow.transferGroupId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          unconvert: editingRow.id,
          categoryId: editingRow.categoryId || null,
        }),
      });
      setSaving(false);
      if (res.ok) {
        // Remove other legs from local state, update this one
        setTxns((prev) => {
          const otherLegIds = new Set(
            prev.filter((t) => t.transferGroupId === editingRow.transferGroupId && t.id !== editingRow.id).map((t) => t.id),
          );
          return prev
            .filter((t) => !otherLegIds.has(t.id))
            .map((t) =>
              t.id === editingRow.id
                ? {
                    ...t,
                    date: editingRow.date,
                    payee: editingRow.payee,
                    memo: editingRow.memo,
                    amount,
                    categoryId: editingRow.categoryId || null,
                    categoryName: editingRow.categoryId
                      ? categoryGroups.flatMap((g) => g.categories).find((c) => c.id === editingRow.categoryId)?.name || null
                      : null,
                    transferGroupId: null,
                    transferAccountName: null,
                  }
                : t,
            );
        });
        setEditingRow(null);
        fetchAccountInfo();
        window.dispatchEvent(new Event('transactions-changed'));
      }
      return;
    }

    // Transfer: edit existing transfer group
    if (editingRow.isTransfer && editingRow.transferGroupId && editingRow.id) {
      const otherAmountCents = parseCurrencyInput(editingRow.transferToAmount || '');
      const thisAmountCents = outflowCents > 0 ? outflowCents : inflowCents;
      const feeCents = parseCurrencyInput(editingRow.transferFee || '');

      // When on primary leg, "other" = secondary; when on secondary leg, "this" = secondary
      const secondaryAmountToSend = editingRow.transferPrimaryLeg ? otherAmountCents : thisAmountCents;
      // When on secondary leg, "other" = primary (send as primaryAmount for non-synced legs)
      const primaryAmountToSend = editingRow.transferPrimaryLeg ? undefined : otherAmountCents;

      const res = await fetch(`/api/transfers/${editingRow.transferGroupId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: editingRow.date,
          memo: editingRow.memo,
          payee: editingRow.payee || undefined,
          secondaryAmount: secondaryAmountToSend,
          primaryAmount: primaryAmountToSend,
          // Only send secondaryAccountId when viewing from primary leg side
          // (transferToAccountId is the "other" leg's account — only equals secondary when we're on primary)
          secondaryAccountId: editingRow.transferPrimaryLeg ? editingRow.transferToAccountId : undefined,
          fee: feeCents,
        }),
      });
      setSaving(false);
      if (res.ok) {
        // Update in-place
        setTxns((prev) =>
          prev.map((t) =>
            t.id === editingRow.id
              ? {
                  ...t,
                  date: editingRow.date,
                  payee: editingRow.payee,
                  memo: editingRow.memo,
                  amount,
                  transferAccountName: editingRow.transferToAccountName || t.transferAccountName,
                }
              : t,
          ),
        );
        setEditingRow(null);
        fetchAccountInfo();
        window.dispatchEvent(new Event('transactions-changed'));
      }
      return;
    }

    // Transfer: new transfer creation (or converting existing txn into a transfer)
    if (editingRow.isTransfer && !editingRow.transferGroupId && editingRow.transferToAccountId) {
      const destAcct = allAccounts.find((a) => a.id === editingRow.transferToAccountId);
      const toAmountCents = parseCurrencyInput(editingRow.transferToAmount || '');
      const feeCents = parseCurrencyInput(editingRow.transferFee || '');
      const isSourceSide = outflowCents > 0;

      // When entering inflow, this account is the destination; the other account is source
      const thisAccId = isAllMode ? txns.find((t) => t.id === editingRow.id)?.accountId || accountId : accountId;
      const sourceAccId = isSourceSide ? thisAccId : editingRow.transferToAccountId;
      const destAccId = isSourceSide ? editingRow.transferToAccountId : thisAccId;
      const srcCurrency = isSourceSide ? accountCurrency : (destAcct?.currency || accountCurrency);
      const dstCurrency = isSourceSide ? (destAcct?.currency || accountCurrency) : accountCurrency;
      const srcAmount = isSourceSide ? outflowCents : (toAmountCents || inflowCents);
      const dstAmount = isSourceSide ? (toAmountCents || outflowCents) : inflowCents;

      // If converting an existing txn, pass its ID so the API reuses it
      // instead of creating a new leg (avoids cascade-deleting its mirror)
      const isConverting = !!editingRow.id;
      const convertingSourceSide = isConverting && isSourceSide;
      const convertingDestSide = isConverting && !isSourceSide;

      const res = await fetch('/api/transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'within_budget',
          sourceBudgetId: currentBudget.id,
          sourceAccountId: sourceAccId,
          destAccountId: destAccId,
          amount: srcAmount,
          currency: srcCurrency,
          destAmount: dstAmount,
          destCurrency: dstCurrency,
          date: editingRow.date,
          memo: editingRow.memo,
          payee: editingRow.payee || undefined,
          fee: feeCents || undefined,
          // Reuse existing transaction as primary/secondary leg when converting
          primaryTransactionId: convertingSourceSide ? editingRow.id : undefined,
          secondaryTransactionId: convertingDestSide ? editingRow.id : undefined,
        }),
      });
      setSaving(false);
      if (res.ok) {
        const data = await res.json().catch(() => null);
        const transferGroupId = data?.transferGroupId || null;
        const transferAccName = editingRow.transferToAccountName || destAcct?.name || null;
        if (editingRow.id) {
          // Converting existing txn → replace in-place with transfer data
          setTxns((prev) =>
            prev.map((t) =>
              t.id === editingRow.id
                ? {
                    ...t,
                    date: editingRow.date,
                    payee: editingRow.payee,
                    memo: editingRow.memo,
                    amount,
                    categoryId: null,
                    categoryName: null,
                    status: 'cleared',
                    transferGroupId,
                    transferAccountName: transferAccName,
                  }
                : t,
            ),
          );
        } else {
          // Brand new transfer — insert at top
          const newTxn: Transaction = {
            id: `temp-${Date.now()}`,
            date: editingRow.date,
            payee: editingRow.payee,
            memo: editingRow.memo,
            amount,
            currency: editingRow.currency,
            accountId,
            accountName: accountInfo?.name || null,
            categoryId: null,
            categoryName: null,
            status: 'cleared',
            transferGroupId,
            transferAccountName: transferAccName,
            externalId: null,
            hasMerged: false,
            project: null,
            mirrorTransactionId: null,
            origin: 'transfer',
          };
          setTxns((prev) => [newTxn, ...prev]);
        }
        setEditingRow(null);
        fetchAccountInfo();
        window.dispatchEvent(new Event('transactions-changed'));
      }
      return;
    }

    // Capture for post-save sibling check
    const savedPayee = editingRow.payee;
    const savedCategoryId = editingRow.categoryId;
    const savedId = editingRow.id;
    const isTransfer = !!editingRow.transferGroupId;

    // Helper to resolve categoryName from local state
    const resolveCategoryName = (catId: string | null) =>
      catId ? categoryGroups.flatMap((g) => g.categories).find((c) => c.id === catId)?.name || null : null;

    if (editingRow.id) {
      // Update existing
      const res = await fetch(`/api/transactions/${editingRow.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: editingRow.date,
          payee: editingRow.payee,
          memo: editingRow.memo,
          project: editingRow.project || null,
          amount,
          currency: editingRow.currency,
          categoryId: editingRow.categoryId || null,
        }),
      });
      setSaving(false);
      if (res.ok) {
        const updated = await res.json();
        // Update in-place instead of refetching all pages
        setTxns((prev) =>
          prev.map((t) =>
            t.id === updated.id
              ? {
                  id: updated.id,
                  date: updated.date,
                  payee: updated.payee || '',
                  memo: updated.memo || '',
                  amount: updated.amount,
                  currency: updated.currency,
                  accountId: t.accountId,
                  accountName: t.accountName,
                  categoryId: updated.categoryId,
                  categoryName: resolveCategoryName(updated.categoryId),
                  status: updated.status,
                  transferGroupId: updated.transferGroupId,
                  transferAccountName: t.transferAccountName,
                  externalId: t.externalId,
                  hasMerged: t.hasMerged,
                  project: updated.project,
                  mirrorTransactionId: t.mirrorTransactionId,
                  origin: t.origin,
                }
              : t,
          ),
        );
        setEditingRow(null);
        fetchAccountInfo();
        window.dispatchEvent(new Event('transactions-changed'));
        if (!isTransfer && savedCategoryId) {
          checkUncategorizedSiblings(savedPayee, savedCategoryId, savedId || undefined);
        }
      }
    } else {
      // Create new — manual transactions are auto-approved (cleared)
      const res = await fetch('/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          budgetId: currentBudget.id,
          accountId,
          date: editingRow.date,
          payee: editingRow.payee,
          memo: editingRow.memo,
          project: editingRow.project || null,
          amount,
          currency: editingRow.currency,
          categoryId: editingRow.categoryId || null,
          status: 'cleared',
          repeatInterval: editingRow.repeatInterval || null,
        }),
      });
      setSaving(false);
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        toast({
          title: 'Ошибка',
          description: err?.error || 'Не удалось создать транзакцию',
          variant: 'destructive',
        });
        return;
      }
      {
        const payload = await res.json().catch(() => null);
        // Response may be { transaction, scheduledTransaction } or just the transaction object
        const created = payload?.transaction ?? (payload?.id ? payload : null);
        if (created) {
          // Insert at top instead of refetching all pages
          const newTxn: Transaction = {
            id: created.id,
            date: created.date,
            payee: created.payee || '',
            memo: created.memo || '',
            amount: created.amount,
            currency: created.currency,
            accountId: created.accountId || accountId,
            accountName: accountInfo?.name || null,
            categoryId: created.categoryId,
            categoryName: resolveCategoryName(created.categoryId),
            status: created.status,
            transferGroupId: created.transferGroupId,
            transferAccountName: null,
            externalId: created.externalId || null,
            hasMerged: false,
            project: created.project,
            mirrorTransactionId: created.mirrorTransactionId || null,
            origin: 'manual',
          };
          setTxns((prev) => [newTxn, ...prev]);
        }
        // Refresh scheduled list if repeat was set or future-dated (becomes scheduled)
        const today = new Date().toISOString().split('T')[0];
        if (editingRow.repeatInterval || editingRow.date > today) {
          fetchScheduled();
        }
        setEditingRow(null);
        fetchAccountInfo();
        window.dispatchEvent(new Event('transactions-changed'));
        if (savedCategoryId && created) {
          checkUncategorizedSiblings(savedPayee, savedCategoryId, created?.id);
        }
      }
    }
  };

  // After saving a transaction with a category, check if there are other
  // uncategorized transactions with the same payee and offer to bulk-assign
  const checkUncategorizedSiblings = async (payee: string, categoryId: string, excludeId?: string) => {
    if (!currentBudget || !payee || !categoryId) return;
    try {
      const params = new URLSearchParams({ budgetId: currentBudget.id, payee });
      if (excludeId) params.set('excludeId', excludeId);
      const res = await fetch(`/api/transactions/uncategorized-by-payee?${params}`);
      if (!res.ok) return;
      const { count, ids } = await res.json() as { count: number; ids: string[] };
      if (count === 0) return;

      const categoryName = categoryGroups
        .flatMap((g) => g.categories)
        .find((c) => c.id === categoryId)?.name || 'selected category';

      toast({
        title: `${count} more "${payee}" without category`,
        description: `Assign "${categoryName}" to all?`,
        action: (
          <ToastAction
            altText="Apply to all"
            onClick={async () => {
              await fetch('/api/transactions/bulk', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'assignCategory', ids, categoryId }),
              });
              // Update affected transactions in-place
              const idSet = new Set(ids);
              setTxns((prev) =>
                prev.map((t) =>
                  idSet.has(t.id)
                    ? { ...t, categoryId, categoryName, status: 'cleared' }
                    : t,
                ),
              );
              window.dispatchEvent(new Event('transactions-changed'));
            }}
          >
            Apply
          </ToastAction>
        ),
      });
    } catch {
      // Silently ignore — this is a nice-to-have feature
    }
  };

  const handleDelete = async () => {
    if (!editingRow?.id) return;
    const deletedId = editingRow.id;
    const deletedTransferGroupId = editingRow.transferGroupId;

    // For transfers, delete all legs at once
    if (deletedTransferGroupId) {
      // Collect leg IDs before deleting
      const legIds = txns
        .filter((t) => t.transferGroupId === deletedTransferGroupId)
        .map((t) => t.id);
      const res = await fetch(`/api/transfers/${deletedTransferGroupId}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        pushUndoAction({ type: 'delete-transfer', transactionIds: legIds });
        setEditingRow(null);
        setTxns((prev) => prev.filter((t) => t.transferGroupId !== deletedTransferGroupId));
        fetchAccountInfo();
        toast({
          title: 'Transfer deleted',
          action: <ToastAction altText="Undo" onClick={() => executeUndo().then(() => { fetchTransactions(pageNum, searchQuery); fetchAccountInfo(); })}>Undo</ToastAction>,
        });
      }
      return;
    }

    const res = await fetch(`/api/transactions/${deletedId}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      pushUndoAction({ type: 'delete-transactions', ids: [deletedId] });
      setEditingRow(null);
      setTxns((prev) => prev.filter((t) => t.id !== deletedId));
      fetchAccountInfo();
      toast({
        title: 'Transaction deleted',
        action: <ToastAction altText="Undo" onClick={() => executeUndo().then(() => { fetchTransactions(pageNum, searchQuery); fetchAccountInfo(); })}>Undo</ToastAction>,
      });
    }
  };

  const handleCancel = () => {
    setEditingRow(null);
  };

  const lastSelectedIndexRef = useRef<number | null>(null);
  const toggleSelect = (id: string, index?: number, shiftKey?: boolean) => {
    setSelectedTxns((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastSelectedIndexRef.current !== null && index !== undefined) {
        const start = Math.min(lastSelectedIndexRef.current, index);
        const end = Math.max(lastSelectedIndexRef.current, index);
        for (let i = start; i <= end; i++) {
          if (txns[i]) next.add(txns[i].id);
        }
      } else {
        if (next.has(id)) next.delete(id);
        else next.add(id);
      }
      return next;
    });
    if (index !== undefined && !shiftKey) {
      lastSelectedIndexRef.current = index;
    }
  };

  const toggleSelectAll = () => {
    if (selectedTxns.size === txns.length) {
      setSelectedTxns(new Set());
    } else {
      setSelectedTxns(new Set(txns.map((t) => t.id)));
    }
  };

  const handleBulkApprove = async () => {
    if (selectedTxns.size === 0) return;
    const ids = Array.from(selectedTxns);
    await fetch('/api/transactions/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'approve', ids }),
    });
    const idSet = new Set(ids);
    setTxns((prev) =>
      prev.map((t) => (idSet.has(t.id) ? { ...t, status: 'cleared' } : t)),
    );
    setSelectedTxns(new Set());
    window.dispatchEvent(new Event('transactions-changed'));
  };

  const handleBulkAssignCategory = async (categoryId: string) => {
    if (selectedTxns.size === 0 || !categoryId) return;
    const ids = Array.from(selectedTxns);
    await fetch('/api/transactions/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'assignCategory', ids, categoryId }),
    });
    const idSet = new Set(ids);
    const categoryName = categoryGroups
      .flatMap((g) => g.categories)
      .find((c) => c.id === categoryId)?.name || null;
    setTxns((prev) =>
      prev.map((t) =>
        idSet.has(t.id) ? { ...t, categoryId, categoryName, status: 'cleared' } : t,
      ),
    );
    setSelectedTxns(new Set());
    window.dispatchEvent(new Event('transactions-changed'));
  };

  const handleBulkAssignProject = async (project: string) => {
    if (selectedTxns.size === 0) return;
    const ids = Array.from(selectedTxns);
    await fetch('/api/transactions/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'assignProject', ids, project: project || null }),
    });
    const idSet = new Set(ids);
    setTxns((prev) =>
      prev.map((t) =>
        idSet.has(t.id) ? { ...t, project: project || null } : t,
      ),
    );
    setSelectedTxns(new Set());
    window.dispatchEvent(new Event('transactions-changed'));
  };

  const handleMerge = async () => {
    if (selectedTxns.size !== 2) return;
    const ids = Array.from(selectedTxns);
    const res = await fetch('/api/transactions/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'merge', ids }),
    });
    let data;
    try {
      data = await res.json();
    } catch {
      toast({ title: 'Cannot merge', description: 'Server error', variant: 'destructive' });
      return;
    }
    if (!res.ok) {
      toast({
        title: 'Cannot merge',
        description: data.error || 'Merge failed',
        variant: 'destructive',
      });
      return;
    }
    // Remove secondary from local state, mark primary as merged
    const secondaryId = data.secondaryId;
    const primaryId = data.primaryId;
    setTxns((prev) =>
      prev
        .filter((t) => t.id !== secondaryId)
        .map((t) => (t.id === primaryId ? { ...t, hasMerged: true } : t)),
    );
    setSelectedTxns(new Set());
    fetchAccountInfo();
    window.dispatchEvent(new Event('transactions-changed'));
  };

  const handleUnmerge = async (primaryId: string) => {
    const res = await fetch('/api/transactions/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'unmerge', ids: [primaryId] }),
    });
    if (res.ok) {
      // Refetch to show restored transaction
      fetchTransactions(1, searchQuery);
      fetchAccountInfo();
      setEditingRow(null);
      window.dispatchEvent(new Event('transactions-changed'));
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      // Skip save if a dropdown just selected an item (e.g. category combobox)
      if (skipNextEnterRef.current) {
        skipNextEnterRef.current = false;
        e.preventDefault();
        return;
      }
      e.preventDefault();
      handleSave();
    }
  };

  // Delete selected (checkbox) transactions
  const handleDeleteSelected = useCallback(async () => {
    if (selectedTxns.size === 0) return;
    // Find transfer groups among selected transactions to delete all legs
    const transferGroupIds = new Set<string>();
    const plainIds: string[] = [];
    Array.from(selectedTxns).forEach((id) => {
      const txn = txns.find((t) => t.id === id);
      if (txn?.transferGroupId) {
        transferGroupIds.add(txn.transferGroupId);
      } else {
        plainIds.push(id);
      }
    });
    // Delete transfer groups
    await Promise.all(
      Array.from(transferGroupIds).map((gid) =>
        fetch(`/api/transfers/${gid}`, { method: 'DELETE' })
      )
    );
    // Delete plain transactions in bulk
    if (plainIds.length > 0) {
      await fetch('/api/transactions/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', ids: plainIds }),
      });
    }
    // Collect all deleted IDs for undo
    const allDeletedIds = [...plainIds];
    for (const gid of Array.from(transferGroupIds)) {
      const legs = txns.filter((t) => t.transferGroupId === gid);
      allDeletedIds.push(...legs.map((t) => t.id));
    }
    pushUndoAction({ type: 'delete-transactions', ids: allDeletedIds });

    // Remove from local state instead of refetching
    const deletedPlainIds = new Set(plainIds);
    setTxns((prev) =>
      prev.filter((t) =>
        !deletedPlainIds.has(t.id) &&
        !(t.transferGroupId && transferGroupIds.has(t.transferGroupId))
      ),
    );
    setSelectedTxns(new Set());
    fetchAccountInfo();
    toast({
      title: `${allDeletedIds.length} transaction(s) deleted`,
      action: <ToastAction altText="Undo" onClick={() => executeUndo().then(() => { fetchTransactions(pageNum, searchQuery); fetchAccountInfo(); })}>Undo</ToastAction>,
    });
  }, [selectedTxns, txns, fetchAccountInfo, toast, fetchTransactions, pageNum, searchQuery]);

  // Global keyboard shortcuts: Escape to cancel, Delete/Backspace to delete
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const inTextInput = el.tagName === 'TEXTAREA' ||
        (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'checkbox');

      if (e.key === 'Escape' && editingRow) {
        e.preventDefault();
        handleCancel();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !inTextInput) {
        if (editingRow?.id) {
          e.preventDefault();
          handleDelete();
        } else if (selectedTxns.size > 0) {
          e.preventDefault();
          handleDeleteSelected();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [editingRow, selectedTxns, handleDeleteSelected]);

  // Build payee → categoryId frequency map for auto-suggestion
  const payeeCategoryMap = useMemo(() => {
    const map = new Map<string, Map<string, number>>();
    for (const t of txns) {
      if (!t.payee || !t.categoryId || t.transferGroupId) continue;
      let catCounts = map.get(t.payee);
      if (!catCounts) { catCounts = new Map(); map.set(t.payee, catCounts); }
      catCounts.set(t.categoryId, (catCounts.get(t.categoryId) || 0) + 1);
    }
    // Convert to sorted arrays (most frequent first)
    const result = new Map<string, string[]>();
    Array.from(map.entries()).forEach(([payee, catCounts]) => {
      const sorted = Array.from(catCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .map((entry) => entry[0]);
      result.set(payee, sorted);
    });
    return result;
  }, [txns]);

  if (!currentBudget) return <div className="p-6">Loading...</div>;

  // Compute unique recent payees (non-transfer, non-empty) for autocomplete
  const recentPayees = Array.from(
    new Set(txns.filter((t) => t.payee && !t.payee.startsWith('Transfer: ')).map((t) => t.payee))
  );

  // Budget-wide projects for autocomplete (merge with any from current txns not yet in API response)
  const recentProjects = Array.from(
    new Set([...budgetProjects, ...txns.filter((t) => t.project).map((t) => t.project!)])
  );

  const totalCols = (showProject ? 8 : 7) + (isAllMode ? 1 : 0) + (!isAllMode && showBalance ? 1 : 0);

  // Running balance: account total balance, then subtract each txn going down (newest first)
  const runningBalances = (() => {
    if (!showBalance || isAllMode || !accountInfo) return new Map<string, number>();
    const totalBalance = accountInfo.balances?.[0]?.balance || 0;
    const map = new Map<string, number>();
    let balance = totalBalance;
    for (const txn of txns) {
      map.set(txn.id, balance);
      balance -= txn.amount;
    }
    return map;
  })();

  const renderEditableRow = (row: EditableRow, isNew: boolean) => {
    const isTransfer = row.isTransfer || !!row.transferGroupId;
    const destAccount = row.transferToAccountId ? allAccounts.find((a) => a.id === row.transferToAccountId) : null;
    const isCrossCurrency = destAccount ? destAccount.currency !== accountCurrency : false;
    const locked = !!row.transferLocked;

    return (
    <>
      <tr
        key={row.id || 'new'}
        className={cn("bg-blue-50 dark:bg-blue-950/30", locked && "[&_input]:pointer-events-none [&_input]:opacity-60 [&_button]:pointer-events-none [&_button]:opacity-60")}
        onKeyDown={locked ? undefined : handleKeyDown}
      >
        <td className="px-2 py-1.5" />
        <td className="px-2 py-1.5">
          <DatePicker
            value={row.date}
            onChange={(v) => setEditingRow({ ...row, date: v })}
          />
        </td>
        {isAllMode && (
          <td className="px-2 py-1.5 text-xs text-muted-foreground truncate">
            {/* Account name from the transaction being edited */}
            {txns.find((t) => t.id === row.id)?.accountName || ''}
          </td>
        )}
        <td className="px-2 py-1.5">
          <PayeeCombobox
            value={row.payee}
            onChange={(payee) => {
              const suggestedCats = payeeCategoryMap.get(payee);
              const topCategoryId = suggestedCats?.[0] || row.categoryId;
              setEditingRow({ ...row, payee, categoryId: isTransfer ? row.categoryId : topCategoryId });
              skipNextEnterRef.current = true;
              setTimeout(() => { skipNextEnterRef.current = false; }, 300);
            }}
            recentPayees={recentPayees}
            disabled={false}
          />
        </td>
        <td className="px-2 py-1.5">
          <CategoryCombobox
            value={row.categoryId}
            onChange={(v) => {
              setEditingRow({ ...row, categoryId: v, isTransfer: false, transferToAccountId: undefined, transferToAccountName: undefined });
              skipNextEnterRef.current = true;
              setTimeout(() => { skipNextEnterRef.current = false; }, 300);
            }}
            groups={categoryGroups}
            suggestedCategoryIds={row.payee ? payeeCategoryMap.get(row.payee) : undefined}
            transferAccounts={allAccounts}
            onTransferSelect={(acc) => {
              // Auto-calculate destination amount from current outflow/inflow
              const srcCents = parseCurrencyInput(row.outflow) || parseCurrencyInput(row.inflow);
              const feeCents = parseCurrencyInput(row.transferFee || '');
              let destAmount = '';
              if (srcCents > 0 && acc.currency !== accountCurrency) {
                const netCents = row.outflow ? srcCents - feeCents : srcCents;
                const destCents = convertAmount(Math.abs(netCents), accountCurrency, acc.currency);
                destAmount = (destCents / 100).toFixed(2);
              } else if (srcCents > 0) {
                const netCents = row.outflow ? srcCents - feeCents : srcCents;
                destAmount = (Math.abs(netCents) / 100).toFixed(2);
              }
              setEditingRow({
                ...row,
                isTransfer: true,
                transferToAccountId: acc.id,
                transferToAccountName: acc.name,
                transferToAmount: destAmount,
                transferFee: row.transferFee || '0.00',
                categoryId: '',
              });
              skipNextEnterRef.current = true;
              setTimeout(() => { skipNextEnterRef.current = false; }, 300);
            }}
            transferLabel={isTransfer && row.transferToAccountName ? `Transfer: ${row.transferToAccountName}` : undefined}
          />
        </td>
        <td className="px-2 py-1.5">
          <Input
            value={row.memo}
            onChange={(e) => setEditingRow({ ...row, memo: e.target.value })}
            placeholder="Memo"
            className="h-8 text-sm"
          />
        </td>
        {showProject && (
          <td className="px-2 py-1.5">
            <ProjectCombobox
              value={row.project}
              onChange={(project) => setEditingRow({ ...row, project })}
              recentProjects={recentProjects}
            />
          </td>
        )}
        <td className="px-2 py-1.5">
          <Input
            value={row.outflow}
            onChange={(e) => {
              const newOutflow = e.target.value;
              const updates: Partial<EditableRow> = { outflow: newOutflow, inflow: '' };
              // Auto-calculate destination amount for transfers
              if (isTransfer) {
                const srcCents = parseCurrencyInput(newOutflow);
                const feeCents = parseCurrencyInput(row.transferFee || '');
                const netCents = srcCents - feeCents;
                if (isCrossCurrency && destAccount) {
                  const destCents = convertAmount(Math.abs(netCents), accountCurrency, destAccount.currency);
                  updates.transferToAmount = (destCents / 100).toFixed(2);
                } else {
                  updates.transferToAmount = (Math.abs(netCents) / 100).toFixed(2);
                }
              }
              setEditingRow({ ...row, ...updates });
            }}
            placeholder="0.00"
            className={`h-8 text-sm text-right text-red-600 ${isTransfer && row.transferPrimaryLeg ? 'opacity-60 cursor-not-allowed' : ''}`}
            disabled={isTransfer && !!row.transferPrimaryLeg}
            title={isTransfer && row.transferPrimaryLeg ? 'Primary leg — amount is locked' : undefined}
          />
        </td>
        <td className="px-2 py-1.5">
          <Input
            value={row.inflow}
            onChange={(e) => {
              const newInflow = e.target.value;
              const updates: Partial<EditableRow> = { inflow: newInflow, outflow: '' };
              // Auto-calculate source sends for transfers
              if (isTransfer) {
                const inflowCents = parseCurrencyInput(newInflow);
                const feeCents = parseCurrencyInput(row.transferFee || '');
                if (isCrossCurrency && destAccount) {
                  const inflowInSource = convertAmount(Math.abs(inflowCents), accountCurrency, destAccount.currency);
                  const sourceSends = inflowInSource + feeCents;
                  updates.transferToAmount = (sourceSends / 100).toFixed(2);
                } else {
                  updates.transferToAmount = (Math.abs(inflowCents + feeCents) / 100).toFixed(2);
                }
              }
              setEditingRow({ ...row, ...updates });
            }}
            placeholder="0.00"
            className={`h-8 text-sm text-right text-green-600 ${isTransfer && row.transferPrimaryLeg ? 'opacity-60 cursor-not-allowed' : ''}`}
            disabled={isTransfer && !!row.transferPrimaryLeg}
            title={isTransfer && row.transferPrimaryLeg ? 'Primary leg — amount is locked' : undefined}
          />
        </td>
        {!isAllMode && showBalance && <td />}
      </tr>
      {/* Transfer details row (destination amount + fee) */}
      {isTransfer && (
        <tr className={cn("bg-blue-50 dark:bg-blue-950/30", locked && "[&_input]:pointer-events-none [&_input]:opacity-60")}>
          <td colSpan={totalCols} className="px-4 py-1.5">
            <div className="flex items-center gap-3 text-sm">
              <span className="text-muted-foreground">Other account:</span>
              <Input
                value={row.transferToAmount || ''}
                onChange={(e) => {
                  const newOtherAmount = e.target.value;
                  const otherCents = parseCurrencyInput(newOtherAmount);
                  let fee = '0.00';
                  if (otherCents > 0) {
                    if (row.outflow) {
                      const outflowCents = parseCurrencyInput(row.outflow);
                      if (isCrossCurrency && destAccount) {
                        const destInSource = convertAmount(otherCents, destAccount.currency, accountCurrency);
                        fee = ((outflowCents - destInSource) / 100).toFixed(2);
                      } else {
                        fee = ((outflowCents - otherCents) / 100).toFixed(2);
                      }
                    } else if (row.inflow) {
                      const inflowCents = parseCurrencyInput(row.inflow);
                      if (isCrossCurrency && destAccount) {
                        const inflowInSource = convertAmount(inflowCents, accountCurrency, destAccount.currency);
                        fee = ((otherCents - inflowInSource) / 100).toFixed(2);
                      } else {
                        fee = ((otherCents - inflowCents) / 100).toFixed(2);
                      }
                    }
                  }
                  setEditingRow({ ...row, transferToAmount: newOtherAmount, transferFee: fee });
                }}
                placeholder="0.00"
                className="h-7 w-32 text-sm text-right"
              />
              <span className="text-xs text-muted-foreground">{isCrossCurrency ? destAccount?.currency : accountCurrency}</span>
              <span className="text-muted-foreground ml-4">Fee:</span>
              <Input
                value={row.transferFee || ''}
                onChange={(e) => {
                  const newFee = e.target.value;
                  const updates: Partial<EditableRow> = { transferFee: newFee };
                  const feeCents = parseCurrencyInput(newFee);
                  if (row.outflow) {
                    const srcCents = parseCurrencyInput(row.outflow);
                    const netCents = srcCents - feeCents;
                    if (isCrossCurrency && destAccount) {
                      const destCents = convertAmount(Math.abs(netCents), accountCurrency, destAccount.currency);
                      updates.transferToAmount = (destCents / 100).toFixed(2);
                    } else {
                      updates.transferToAmount = (Math.abs(netCents) / 100).toFixed(2);
                    }
                  } else if (row.inflow) {
                    const inflowCents = parseCurrencyInput(row.inflow);
                    if (isCrossCurrency && destAccount) {
                      const inflowInSource = convertAmount(inflowCents, accountCurrency, destAccount.currency);
                      const sourceSends = inflowInSource + feeCents;
                      updates.transferToAmount = (sourceSends / 100).toFixed(2);
                    } else {
                      updates.transferToAmount = ((inflowCents + feeCents) / 100).toFixed(2);
                    }
                  }
                  setEditingRow({ ...row, ...updates });
                }}
                placeholder="0.00"
                className="h-7 w-24 text-sm text-right"
              />
              <span className="text-xs text-muted-foreground">{row.transferFeeCurrency || accountCurrency}</span>
            </div>
          </td>
        </tr>
      )}
      {/* Action bar below the editable row */}
      <tr className="border-b bg-blue-50 dark:bg-blue-950/30">
        <td colSpan={totalCols} className="px-4 py-1.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1">
              {/* Repeat selector — only for new transactions, not transfers */}
              {!row.id && !isTransfer && (
                <div className="flex items-center gap-1.5 mr-2">
                  <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" />
                  <Select
                    value={row.repeatInterval || 'never'}
                    onValueChange={(v) => setEditingRow({ ...row, repeatInterval: v === 'monthly' ? 'monthly' : null })}
                  >
                    <SelectTrigger className="h-7 w-28 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="never">Never</SelectItem>
                      <SelectItem value="monthly">Monthly</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
              {row.id && !locked && (
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-red-500 hover:text-red-600 hover:bg-red-50" onClick={handleDelete}>
                  <Trash2 className="h-3.5 w-3.5 mr-1" />
                  Delete
                </Button>
              )}
              {row.id && txns.find((t) => t.id === row.id)?.hasMerged && (
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-blue-500 hover:text-blue-600 hover:bg-blue-50" onClick={() => handleUnmerge(row.id!)}>
                  <Unlink className="h-3.5 w-3.5 mr-1" />
                  Unmerge
                </Button>
              )}
              {row.id && (
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground" onClick={() => {
                  navigator.clipboard.writeText(row.id!);
                  toast({ title: 'Copied', description: row.id! });
                }}>
                  <Copy className="h-3.5 w-3.5 mr-1" />
                  Copy ID
                </Button>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {locked && (
                <span className="text-xs text-amber-600 inline-flex items-center gap-1">
                  <Lock className="h-3 w-3" />
                  Locked — unmerge first to edit
                </span>
              )}
              <Button size="sm" variant="ghost" className="h-7 px-3 text-xs" onClick={handleCancel}>
                {locked ? 'Close' : 'Cancel'}
              </Button>
              {!locked && (
                <Button size="sm" className="h-7 px-3 text-xs" onClick={handleSave} disabled={saving}>
                  {saving ? 'Saving...' : 'Save'}
                </Button>
              )}
            </div>
          </div>
        </td>
      </tr>
    </>
  );
  };

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !currentBudget || !accountInfo) return;
    setImporting(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('accountId', accountId);
      formData.append('budgetId', currentBudget.id);
      formData.append('currency', accountInfo.currency);
      const res = await fetch('/api/transactions/import-csv', { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) {
        toast({ title: 'Import failed', description: data.error, variant: 'destructive' });
      } else {
        toast({ title: 'CSV imported', description: `${data.created} created, ${data.skipped} skipped out of ${data.total}` });
        if (data.created > 0) {
          fetchTransactions(1);
          setPageNum(1);
          fetchAccountInfo();
          window.dispatchEvent(new Event('transactions-changed'));
        }
      }
    } catch {
      toast({ title: 'Import failed', description: 'Network error', variant: 'destructive' });
    } finally {
      setImporting(false);
      if (csvInputRef.current) csvInputRef.current.value = '';
    }
  };

  return (
    <div className="h-full flex flex-col">
      {/* Hidden CSV file input */}
      <input ref={csvInputRef} type="file" accept=".csv" className="hidden" onChange={handleImportCsv} />

      {/* Account header */}
      <div className="border-b bg-background px-6 py-3">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-bold">{isAllMode ? 'All Transactions' : (accountInfo?.name || 'Account')}</h1>
          {!isAllMode && accountInfo?.isLoanAccount && (
            <Badge variant="outline">Loan Account</Badge>
          )}
        </div>
      </div>

      {/* Toolbar */}
      <div className="border-b bg-muted/30 px-6 py-2 flex items-center justify-between">
        <div className="flex items-center gap-2">
          {!isAllMode && (
            <>
              <Button size="sm" variant="outline" onClick={handleAddTransaction} className="gap-1.5">
                <Plus className="h-3.5 w-3.5" />
                Add Transaction
              </Button>
              <Button size="sm" variant="outline" onClick={() => csvInputRef.current?.click()} disabled={importing} className="gap-1.5">
                {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                Import CSV
              </Button>
            </>
          )}
          {isAllMode && (
            <div className="relative" ref={accountFilterRef2}>
              <Button
                size="sm"
                variant={accountFilter.size > 0 ? 'secondary' : 'outline'}
                onClick={() => setShowAccountFilter(!showAccountFilter)}
                className="gap-1.5"
              >
                <Search className="h-3.5 w-3.5" />
                {accountFilter.size > 0
                  ? `${accountFilter.size} account${accountFilter.size > 1 ? 's' : ''}`
                  : 'All Accounts'}
                <ChevronDown className="h-3 w-3" />
              </Button>
              {showAccountFilter && (
                <div className="absolute top-full left-0 mt-1 z-50 bg-popover border rounded-md shadow-lg p-2 min-w-[220px] max-h-[300px] overflow-auto">
                  <button
                    className="w-full text-left px-2 py-1 text-xs text-muted-foreground hover:bg-muted rounded"
                    onClick={() => { setAccountFilter(new Set()); setShowAccountFilter(false); }}
                  >
                    Show All
                  </button>
                  <div className="border-t my-1" />
                  {allAccounts.map((acc) => (
                    <label key={acc.id} className="flex items-center gap-2 px-2 py-1 hover:bg-muted rounded cursor-pointer">
                      <input
                        type="checkbox"
                        checked={accountFilter.has(acc.id)}
                        onChange={() => {
                          const next = new Set(accountFilter);
                          if (next.has(acc.id)) next.delete(acc.id);
                          else next.add(acc.id);
                          setAccountFilter(next);
                        }}
                        className="rounded border-gray-300"
                      />
                      <span className="text-sm truncate">{acc.name}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
          {selectedTxns.size > 0 && (
            <>
              <Button size="sm" variant="default" onClick={handleBulkApprove} className="gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Approve ({selectedTxns.size})
              </Button>
              <div className="flex items-center gap-1.5">
                <Tags className="h-3.5 w-3.5 text-muted-foreground" />
                <CategoryCombobox
                  value=""
                  onChange={(categoryId) => handleBulkAssignCategory(categoryId)}
                  groups={categoryGroups}
                  placeholder={`Category (${selectedTxns.size})`}
                />
              </div>
              <div className="flex items-center gap-1.5">
                <FolderKanban className="h-3.5 w-3.5 text-muted-foreground" />
                <ProjectCombobox
                  value=""
                  onChange={(project) => handleBulkAssignProject(project)}
                  recentProjects={recentProjects}
                  placeholder={`Project (${selectedTxns.size})`}
                />
              </div>
              {selectedTxns.size === 2 && (
                <Button size="sm" variant="outline" onClick={handleMerge} className="gap-1.5">
                  <GitMerge className="h-3.5 w-3.5" />
                  Merge
                </Button>
              )}
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant={showProject ? 'secondary' : 'ghost'}
            size="sm"
            onClick={toggleProjectColumn}
            className="h-8 gap-1.5 text-xs"
            title={showProject ? 'Hide Project column' : 'Show Project column'}
          >
            <FolderKanban className="h-3.5 w-3.5" />
            Projects
          </Button>
          {!isAllMode && (
            <Button
              variant={showBalance ? 'secondary' : 'ghost'}
              size="sm"
              onClick={toggleBalanceColumn}
              className="h-8 gap-1.5 text-xs"
              title={showBalance ? 'Hide Balance column' : 'Show Balance column'}
            >
              Balance
            </Button>
          )}
          <div className="relative" ref={dateFilterRef}>
            <Button
              variant={activeDatePreset !== 'all' ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setShowDateFilter(!showDateFilter)}
              className="h-8 gap-1.5 text-xs"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              {dateFilterLabel || 'Filter'}
              {activeDatePreset !== 'all' && (
                <button
                  className="ml-0.5 hover:text-foreground"
                  onClick={(e) => { e.stopPropagation(); applyDatePreset('all'); setShowDateFilter(false); }}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </Button>
            {showDateFilter && (
              <div className="absolute top-full right-0 mt-1 z-50 bg-popover border rounded-md shadow-lg p-3 min-w-[300px]">
                <div className="flex flex-wrap gap-1.5 mb-3">
                  {([
                    ['this_month', 'This Month'],
                    ['last_3_months', 'Last 3 Months'],
                    ['this_year', 'This Year'],
                    ['last_year', 'Last Year'],
                    ['all', 'All Dates'],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      onClick={() => { applyDatePreset(key); if (key !== 'all') setShowDateFilter(false); else setShowDateFilter(false); }}
                      className={cn(
                        'px-3 py-1.5 text-xs rounded-full border transition-colors',
                        activeDatePreset === key
                          ? 'bg-primary text-primary-foreground border-primary'
                          : 'hover:bg-muted border-transparent',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="border-t pt-3">
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-muted-foreground w-10">From</label>
                    <Input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => {
                        setDateFrom(e.target.value);
                        setActiveDatePreset('custom');
                      }}
                      className="h-7 text-xs flex-1"
                    />
                    <label className="text-xs text-muted-foreground w-6 text-center">To</label>
                    <Input
                      type="date"
                      value={dateTo}
                      onChange={(e) => {
                        setDateTo(e.target.value);
                        setActiveDatePreset('custom');
                      }}
                      className="h-7 text-xs flex-1"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
          <div className="relative" ref={searchScopeRef}>
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); if (e.target.value) setShowSearchScope(true); }}
              onFocus={() => { if (searchQuery) setShowSearchScope(true); }}
              placeholder={searchField ? `Search in ${searchField}...` : 'Search...'}
              className="pl-8 pr-8 h-8 w-52 text-sm"
            />
            {searchQuery && (
              <button
                onClick={() => { setSearchQuery(''); setSearchField(''); setShowSearchScope(false); }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            {showSearchScope && searchQuery && (
              <div className="absolute top-full right-0 mt-1 z-50 bg-popover border rounded-md shadow-lg py-1 min-w-[280px]">
                {([
                  ['', 'All fields'],
                  ['payee', 'Payee'],
                  ['category', 'Category'],
                  ['memo', 'Memo'],
                  ['project', 'Project'],
                ] as const).map(([field, label]) => (
                  <button
                    key={field}
                    onClick={() => { setSearchField(field); setShowSearchScope(false); }}
                    className={cn(
                      'w-full text-left px-3 py-1.5 text-sm hover:bg-muted flex items-center gap-2',
                      searchField === field && 'bg-muted',
                    )}
                  >
                    {field ? (
                      <>
                        <span className="text-muted-foreground text-xs w-16 text-right">{label}:</span>
                        <span>Find &quot;<strong>{searchQuery}</strong>&quot; in {label}</span>
                      </>
                    ) : (
                      <span className="ml-[calc(4rem+0.5rem)]">Find &quot;<strong>{searchQuery}</strong>&quot; in any field</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Attention banner */}
      {attentionCount > 0 && !attentionFilter && (
        <div className="flex items-center justify-between px-4 py-2 bg-primary/10 border-b">
          <div className="flex items-center gap-2 text-sm">
            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-primary text-primary-foreground text-xs font-medium">{attentionCount}</span>
            <span>{attentionCount === 1 ? 'transaction' : 'transactions'} to approve or categorize.</span>
          </div>
          <Button size="sm" onClick={() => setAttentionFilter(true)} className="h-7 text-xs">
            View
          </Button>
        </div>
      )}
      {attentionFilter && (
        <div className="flex items-center justify-between px-4 py-2 bg-primary/10 border-b">
          <span className="text-sm">Showing transactions that need attention</span>
          <Button size="sm" variant="ghost" onClick={() => setAttentionFilter(false)} className="h-7 text-xs gap-1">
            <X className="h-3 w-3" />
            Clear filter
          </Button>
        </div>
      )}

      {/* Transaction table */}
      <div className="flex-1 overflow-auto" ref={scrollContainerRef}>
        <table className="w-full text-sm table-fixed" ref={tableRef}>
          <colgroup>
            {colWidths.map((w, i) => (
              <col key={i} style={{ width: w }} />
            ))}
          </colgroup>
          <thead className="bg-muted sticky top-0 z-10">
            <tr className="border-b text-left text-xs text-muted-foreground uppercase tracking-wider">
              <th className="px-2 py-2 w-[30px] border-r border-border">
                <input
                  type="checkbox"
                  checked={txns.length > 0 && selectedTxns.size === txns.length}
                  onChange={toggleSelectAll}
                  className="rounded border-gray-300"
                />
              </th>
              {(() => {
                const cols = ['Date'];
                if (isAllMode) cols.push('Account');
                cols.push('Payee', 'Category', 'Memo');
                if (showProject) cols.push('Project');
                cols.push('Outflow', 'Inflow');
                if (!isAllMode && showBalance) cols.push('Balance');
                return cols;
              })().map((label, i, arr) => {
                const isAmount = label === 'Outflow' || label === 'Inflow' || label === 'Balance';
                const isLast = i === arr.length - 1;
                return (
                  <th key={label} className="relative px-4 py-2 select-none border-r border-border" style={isAmount ? { textAlign: 'right' } : undefined}>
                    {label}
                    {!isLast && (
                      <div
                        className="absolute right-0 top-0 bottom-0 w-1 cursor-col-resize hover:bg-primary/30 active:bg-primary/50"
                        onMouseDown={(e) => handleResizeStart(e, i + 1)}
                      />
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {/* Scheduled transactions section */}
            {!isAllMode && scheduledTxns.length > 0 && (
              <>
                <tr>
                  <td colSpan={totalCols} className="px-4 py-1.5 bg-muted/40 border-b text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    <span className="inline-flex items-center gap-1.5">
                      <CalendarClock className="h-3.5 w-3.5" />
                      Scheduled
                    </span>
                  </td>
                </tr>
                {scheduledTxns.map((stxn) =>
                  editingScheduled?.id === stxn.id ? (
                    <tr key={stxn.id} className="bg-amber-50 dark:bg-amber-950/20 border-b">
                      <td className="px-2 py-1.5" />
                      <td className="px-2 py-1.5 text-xs text-muted-foreground">{stxn.nextDate}</td>
                      {isAllMode && <td />}
                      <td className="px-2 py-1.5">
                        <Input
                          value={editingScheduled.payee || ''}
                          onChange={(e) => setEditingScheduled({ ...editingScheduled, payee: e.target.value })}
                          placeholder="Payee"
                          className="h-7 text-xs"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <CategoryCombobox
                          value={editingScheduled.categoryId || ''}
                          onChange={(v) => setEditingScheduled({ ...editingScheduled, categoryId: v, categoryName: null })}
                          groups={categoryGroups}
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <Input
                          value={editingScheduled.memo || ''}
                          onChange={(e) => setEditingScheduled({ ...editingScheduled, memo: e.target.value })}
                          placeholder="Memo"
                          className="h-7 text-xs"
                        />
                      </td>
                      {showProject && <td />}
                      <td className="px-2 py-1.5">
                        <Input
                          value={editingScheduled.amount < 0 ? (Math.abs(editingScheduled.amount) / 100).toFixed(2) : ''}
                          onChange={(e) => {
                            const v = parseCurrencyInput(e.target.value);
                            setEditingScheduled({ ...editingScheduled, amount: v > 0 ? -v : editingScheduled.amount });
                          }}
                          placeholder="0.00"
                          className="h-7 text-xs text-right text-red-600"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <Input
                          value={editingScheduled.amount >= 0 ? (editingScheduled.amount / 100).toFixed(2) : ''}
                          onChange={(e) => {
                            const v = parseCurrencyInput(e.target.value);
                            setEditingScheduled({ ...editingScheduled, amount: v > 0 ? v : editingScheduled.amount });
                          }}
                          placeholder="0.00"
                          className="h-7 text-xs text-right text-green-600"
                        />
                      </td>
                      {!isAllMode && showBalance && <td />}
                    </tr>
                  ) : (
                    <tr
                      key={stxn.id}
                      className="group border-b hover:bg-muted/20 transition-colors border-l-2 border-l-amber-400 bg-amber-50/30 dark:bg-amber-950/10"
                    >
                      <td className="px-2 py-2" />
                      <td className="px-4 py-2 tabular-nums text-xs text-muted-foreground">
                        <div className="flex items-center gap-1">
                          {stxn.nextDate}
                          {stxn.frequency === 'monthly' && (
                            <span className="text-[10px] bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 px-1 py-0.5 rounded font-medium leading-none">
                              monthly
                            </span>
                          )}
                        </div>
                      </td>
                      {isAllMode && <td />}
                      <td className="px-4 py-2 font-medium truncate text-sm">{stxn.payee || '-'}</td>
                      <td className="px-4 py-2 truncate text-sm">
                        {stxn.categoryName ? (
                          <span className="text-muted-foreground">{stxn.categoryName}</span>
                        ) : (
                          <span className="text-xs text-muted-foreground italic">No category</span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-muted-foreground truncate text-sm">{stxn.memo || ''}</td>
                      {showProject && <td className="px-4 py-2 text-muted-foreground truncate text-sm">{stxn.project || ''}</td>}
                      <td className="px-4 py-2 text-right tabular-nums text-sm text-red-600">
                        {stxn.amount < 0 ? formatCurrency(Math.abs(stxn.amount), stxn.currency) : ''}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums text-sm text-green-600">
                        <div className="flex items-center justify-end gap-2">
                          {stxn.amount >= 0 ? formatCurrency(stxn.amount, stxn.currency) : ''}
                          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity" onClick={(e) => e.stopPropagation()}>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 w-6 p-0"
                              title="Edit scheduled"
                              onClick={() => setEditingScheduled(stxn)}
                            >
                              <Pencil className="h-3 w-3" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 w-6 p-0 text-red-500 hover:text-red-600"
                              title="Delete scheduled"
                              onClick={async () => {
                                await fetch(`/api/scheduled-transactions/${stxn.id}`, { method: 'DELETE' });
                                setScheduledTxns((prev) => prev.filter((s) => s.id !== stxn.id));
                              }}
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        </div>
                      </td>
                      {!isAllMode && showBalance && <td />}
                    </tr>
                  )
                )}
                {/* Save/cancel bar for scheduled edit */}
                {editingScheduled && (
                  <tr className="border-b bg-amber-50 dark:bg-amber-950/20">
                    <td colSpan={totalCols} className="px-4 py-1.5">
                      <div className="flex items-center justify-between">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-red-500 hover:text-red-600"
                          onClick={async () => {
                            await fetch(`/api/scheduled-transactions/${editingScheduled.id}`, { method: 'DELETE' });
                            setScheduledTxns((prev) => prev.filter((s) => s.id !== editingScheduled.id));
                            setEditingScheduled(null);
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5 mr-1" />
                          Delete
                        </Button>
                        <div className="flex items-center gap-1.5">
                          <Button size="sm" variant="ghost" className="h-7 px-3 text-xs" onClick={() => setEditingScheduled(null)}>Cancel</Button>
                          <Button
                            size="sm"
                            className="h-7 px-3 text-xs"
                            onClick={async () => {
                              await fetch(`/api/scheduled-transactions/${editingScheduled.id}`, {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  payee: editingScheduled.payee,
                                  memo: editingScheduled.memo,
                                  amount: editingScheduled.amount,
                                  categoryId: editingScheduled.categoryId,
                                  project: editingScheduled.project,
                                }),
                              });
                              setScheduledTxns((prev) => prev.map((s) => s.id === editingScheduled.id ? editingScheduled : s));
                              setEditingScheduled(null);
                            }}
                          >
                            Save
                          </Button>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
                <tr>
                  <td colSpan={totalCols} className="h-0 border-b-2 border-border" />
                </tr>
              </>
            )}

            {/* New transaction row at top */}
            {editingRow && !editingRow.id && renderEditableRow(editingRow, true)}

            {/* Existing transactions */}
            {txns.map((txn, txnIndex) =>
              editingRow?.id === txn.id ? (
                renderEditableRow(editingRow, false)
              ) : (
                <tr
                  key={txn.id}
                  className={cn(
                    "border-b hover:bg-muted/30 transition-colors cursor-pointer",
                    txn.origin === 'transfer' && "border-l-2 border-l-blue-400",
                    txn.origin === 'mirror' && "border-l-2 border-l-purple-400",
                    txn.origin === 'manual' && "border-l-2 border-l-amber-300",
                  )}
                  onClick={() => handleClickRow(txn)}
                >
                  <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={selectedTxns.has(txn.id)}
                        onClick={(e) => { e.stopPropagation(); toggleSelect(txn.id, txnIndex, e.shiftKey); }}
                        readOnly
                        className="rounded border-gray-300"
                      />
                      {txn.status === 'pending' && (
                        <span className="w-2.5 h-2.5 rounded-full bg-blue-500 shrink-0" title="Needs approval" />
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-2 tabular-nums whitespace-nowrap overflow-hidden text-ellipsis max-w-[100px]">{txn.date}</td>
                  {isAllMode && (
                    <td className="px-4 py-2 truncate">
                      <Link href={`/accounts/${txn.accountId}`} className="text-blue-600 hover:underline text-xs" onClick={(e) => e.stopPropagation()}>
                        {txn.accountName || '-'}
                      </Link>
                    </td>
                  )}
                  <td className="px-4 py-2 font-medium truncate">
                    <span className="inline-flex items-center gap-1">
                      {txn.mirrorTransactionId && (
                        <span title="Mirrored in another budget"><Link2 className="h-3 w-3 text-purple-400 shrink-0" /></span>
                      )}
                      {txn.payee || '-'}
                    </span>
                  </td>
                  <td className="px-4 py-2 truncate">
                    <span className="inline-flex items-center gap-1">
                      {txn.hasMerged && (
                        <span title="Merged transaction"><GitMerge className="h-3 w-3 text-muted-foreground/50 shrink-0" /></span>
                      )}
                      {txn.transferGroupId ? (
                        <span className="text-muted-foreground inline-flex items-center gap-1">
                          <ArrowLeftRight className="h-3 w-3 shrink-0" />
                          Transfer: {txn.transferAccountName || ''}
                          {txn.hasMerged && (
                            <span title="Locked — this transfer has merged transactions. Unmerge first to edit."><Lock className="h-3 w-3 text-amber-500 shrink-0" /></span>
                          )}
                        </span>
                      ) : txn.categoryName ? (
                        <span className="text-muted-foreground">{txn.categoryName}</span>
                      ) : (
                        <span className="text-xs bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400 px-2 py-0.5 rounded font-medium">
                          This needs a category
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-muted-foreground truncate">{txn.memo || ''}</td>
                  {showProject && (
                    <td className="px-4 py-2 text-muted-foreground truncate">{txn.project || ''}</td>
                  )}
                  <td className="px-4 py-2 text-right tabular-nums text-red-600">
                    {txn.amount < 0 ? formatCurrency(Math.abs(txn.amount), txn.currency) : ''}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums text-green-600">
                    {txn.amount >= 0 ? formatCurrency(txn.amount, txn.currency) : ''}
                  </td>
                  {!isAllMode && showBalance && (
                    <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                      {formatCurrency(runningBalances.get(txn.id) || 0, accountCurrency)}
                    </td>
                  )}
                </tr>
              )
            )}

            {txns.length === 0 && !loading && (
              <tr>
                <td colSpan={totalCols} className="px-4 py-12 text-center text-muted-foreground">
                  No transactions yet. Click &quot;Add Transaction&quot; to create one.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <div ref={sentinelRef} className="h-1" />
        {loadingMore && (
          <div className="flex justify-center py-4">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        )}
      </div>
    </div>
  );
}
