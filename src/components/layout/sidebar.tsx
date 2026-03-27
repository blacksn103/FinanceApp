'use client';

import { useEffect, useState, useRef, useCallback } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import { cn } from '@/lib/utils';
import { useBudget } from '@/components/providers';
import { formatCurrency, parseCurrencyInput } from '@/lib/currency';
import { CURRENCIES } from '@/lib/constants';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Tags,
  Settings,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeft,
  LogOut,
  Plus,
  Pencil,
  Trash2,
  Check,
  X,
  GripVertical,
  RefreshCw,
  Loader2,
  BarChart3,
  List,
} from 'lucide-react';
import {
  DndContext,
  closestCenter,
  DragEndEvent,
  DragOverEvent,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
} from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { pushUndoAction } from '@/lib/undo-stack';

const navigation = [
  { name: 'Categories', href: '/categories', icon: Tags, adminOnly: false },
  { name: 'Sync', href: '/sync', icon: RefreshCw, adminOnly: true },
  { name: 'Reports', href: '/reports', icon: BarChart3, adminOnly: false },
  { name: 'All Transactions', href: '/accounts/all', icon: List, adminOnly: false },
  { name: 'Settings', href: '/settings', icon: Settings, adminOnly: false },
];

const GROUP_TYPES = [
  { value: 'banks', label: 'Banks' },
  { value: 'cash', label: 'Cash' },
  { value: 'crypto', label: 'Crypto' },
  { value: 'loans', label: 'Loans' },
  { value: 'other', label: 'Other' },
];

interface Account {
  id: string;
  name: string;
  currency: string;
  isLoanAccount: boolean;
  balances: Array<{ currency: string; balance: number }>;
  nativeBalance: number;
  nativeCurrency: string;
  budgetBalance: number;
  budgetCurrency: string;
  attentionCount: number;
  syncProvider: string | null;
  syncConnectionId: string | null;
  lastSyncAt: string | null;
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

function timeAgo(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diffMs = now - then;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  return `${diffDays}d ago`;
}

interface AccountGroup {
  id: string;
  name: string;
  type: string;
  accounts: Account[];
}

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  width: number;
}

// Generic sortable wrapper — passes drag listeners to children via render prop
function SortableItem({ id, children }: { id: string; children: (listeners: Record<string, Function> | undefined) => React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };
  return (
    <div ref={setNodeRef} style={style} {...attributes}>
      {children(listeners)}
    </div>
  );
}

// Prefix helpers for single-DndContext approach
const GROUP_PREFIX = 'group:';
const DROPZONE_PREFIX = 'dropzone:';
const groupSortId = (id: string) => `${GROUP_PREFIX}${id}`;
const dropzoneId = (id: string) => `${DROPZONE_PREFIX}${id}`;
const isGroupDrag = (id: string) => typeof id === 'string' && id.startsWith(GROUP_PREFIX);
const stripGroupPrefix = (id: string) => id.replace(GROUP_PREFIX, '');

// Droppable zone for a group's account area — allows dropping accounts into it
function DroppableGroupZone({ groupId, children }: { groupId: string; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: dropzoneId(groupId) });
  return (
    <div ref={setNodeRef} className={cn('space-y-0.5 min-h-[4px]', isOver && 'bg-slate-700/30 rounded')}>
      {children}
    </div>
  );
}

export function Sidebar({ collapsed, onToggle, width }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session } = useSession();
  const { budgets, currentBudget, setCurrentBudget } = useBudget();
  const [accountGroups, setAccountGroups] = useState<AccountGroup[]>([]);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());

  // Inline add group
  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupType, setNewGroupType] = useState('banks');
  const newGroupRef = useRef<HTMLInputElement>(null);

  // Inline add account
  const [addingAccountInGroup, setAddingAccountInGroup] = useState<string | null>(null);
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountIsLoan, setNewAccountIsLoan] = useState(false);
  const [newAccountCurrency, setNewAccountCurrency] = useState('');
  const [newAccountStartingBalance, setNewAccountStartingBalance] = useState('');
  const newAccountRef = useRef<HTMLInputElement>(null);

  // Inline edit group
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editGroupName, setEditGroupName] = useState('');
  const editGroupRef = useRef<HTMLInputElement>(null);

  // Inline edit account
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [editAccountName, setEditAccountName] = useState('');
  const editAccountRef = useRef<HTMLInputElement>(null);

  // Sync state
  const [syncingAccountId, setSyncingAccountId] = useState<string | null>(null);

  // DnD sensors
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  );

  const fetchAccounts = useCallback(() => {
    if (!currentBudget) return;
    fetch(`/api/accounts?budgetId=${currentBudget.id}`)
      .then((r) => r.json())
      .then((data) => {
        setAccountGroups(data);
        setExpandedGroups((prev) => {
          // Keep existing expanded state, add new groups
          const next = new Set(prev);
          for (const g of data) {
            if (!prev.size || !accountGroups.length) next.add(g.id);
          }
          return next;
        });
      });
  }, [currentBudget]);

  useEffect(() => {
    if (!currentBudget) return;
    fetch(`/api/accounts?budgetId=${currentBudget.id}`)
      .then((r) => r.json())
      .then((data) => {
        setAccountGroups(data);
        setExpandedGroups(new Set(data.map((g: AccountGroup) => g.id)));
      });
  }, [currentBudget]);

  const handleSyncAccount = useCallback(async (account: Account) => {
    if (!account.syncProvider || !account.syncConnectionId) return;
    const endpoint = SYNC_ENDPOINTS[account.syncProvider];
    if (!endpoint) return;
    setSyncingAccountId(account.id);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectionId: account.syncConnectionId }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        console.error('Sync error:', err.error || res.statusText);
      }
      fetchAccounts();
      window.dispatchEvent(new Event('transactions-changed'));
    } catch (e) {
      console.error('Sync failed:', e);
    } finally {
      setSyncingAccountId(null);
    }
  }, [fetchAccounts]);

  // Re-fetch balances when transactions change
  useEffect(() => {
    const handler = () => fetchAccounts();
    window.addEventListener('transactions-changed', handler);
    return () => window.removeEventListener('transactions-changed', handler);
  }, [fetchAccounts]);

  useEffect(() => {
    if (addingGroup && newGroupRef.current) newGroupRef.current.focus();
  }, [addingGroup]);

  useEffect(() => {
    if (addingAccountInGroup && newAccountRef.current) newAccountRef.current.focus();
  }, [addingAccountInGroup]);

  useEffect(() => {
    if (editingGroupId && editGroupRef.current) editGroupRef.current.focus();
  }, [editingGroupId]);

  useEffect(() => {
    if (editingAccountId && editAccountRef.current) editAccountRef.current.focus();
  }, [editingAccountId]);

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  // --- Group handlers ---

  const handleAddGroup = async () => {
    if (!currentBudget || !newGroupName.trim()) return;
    await fetch('/api/accounts/groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        budgetId: currentBudget.id,
        name: newGroupName.trim(),
        type: newGroupType,
      }),
    });
    setNewGroupName('');
    setAddingGroup(false);
    fetchAccounts();
  };

  const handleEditGroup = async (groupId: string) => {
    if (!editGroupName.trim()) return;
    await fetch(`/api/accounts/groups/${groupId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: editGroupName.trim() }),
    });
    setEditingGroupId(null);
    fetchAccounts();
  };

  const handleDeleteGroup = async (groupId: string) => {
    if (!confirm('Delete this account group? This will permanently delete any archived accounts and their transactions.')) return;
    const res = await fetch(`/api/accounts/groups/${groupId}`, { method: 'DELETE' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(`Failed to delete group: ${data.error || res.statusText}`);
      return;
    }
    fetchAccounts();
  };

  // --- Account handlers ---

  const handleAddAccount = async (groupId: string) => {
    if (!currentBudget || !newAccountName.trim()) return;
    const group = accountGroups.find((g) => g.id === groupId);
    const currency = newAccountCurrency || currentBudget.defaultCurrency || 'USD';
    const startingBalanceCents = parseCurrencyInput(newAccountStartingBalance);
    await fetch('/api/accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        budgetId: currentBudget.id,
        groupId,
        name: newAccountName.trim(),
        currency,
        isLoanAccount: group?.type === 'loans' || newAccountIsLoan,
        ...(startingBalanceCents ? { startingBalance: startingBalanceCents } : {}),
      }),
    });
    setNewAccountName('');
    setNewAccountIsLoan(false);
    setNewAccountCurrency('');
    setNewAccountStartingBalance('');
    setAddingAccountInGroup(null);
    fetchAccounts();
  };

  const handleEditAccount = async (accountId: string) => {
    if (!editAccountName.trim()) return;
    await fetch(`/api/accounts/${accountId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: editAccountName.trim() }),
    });
    setEditingAccountId(null);
    fetchAccounts();
  };

  const handleDeleteAccount = async (accountId: string) => {
    if (!confirm('Archive this account? You can undo with Ctrl+Z / Cmd+Z.')) return;
    const res = await fetch(`/api/accounts/${accountId}`, { method: 'DELETE' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(`Failed to archive: ${data.error || res.statusText}`);
      return;
    }
    pushUndoAction({ type: 'archive-account', accountId });
    fetchAccounts();
  };

  // --- DnD handlers ---

  // Helper: find which group an account belongs to
  const findGroupForAccount = (accountId: string) =>
    accountGroups.find((g) => g.accounts.some((a) => a.id === accountId));

  // Unified drag handler for single DndContext
  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event;
    if (!over) return;

    const activeId = active.id as string;
    const overId = over.id as string;

    // Only handle account cross-group moves (ignore group drags)
    if (isGroupDrag(activeId)) return;

    const sourceGroup = findGroupForAccount(activeId);
    if (!sourceGroup) return;

    // Determine target group: account's group, or a dropzone
    let targetGroupId: string | null = null;
    if (overId.startsWith(DROPZONE_PREFIX)) {
      targetGroupId = overId.replace(DROPZONE_PREFIX, '');
    } else if (!isGroupDrag(overId)) {
      const overGroup = findGroupForAccount(overId);
      if (overGroup) targetGroupId = overGroup.id;
    }
    if (!targetGroupId) return;

    const targetGroup = accountGroups.find((g) => g.id === targetGroupId);
    if (!targetGroup || sourceGroup.id === targetGroup.id) return;

    // Move account from source group to target group (optimistic UI)
    const account = sourceGroup.accounts.find((a) => a.id === activeId);
    if (!account) return;

    setAccountGroups((prev) =>
      prev.map((g) => {
        if (g.id === sourceGroup.id) {
          return { ...g, accounts: g.accounts.filter((a) => a.id !== activeId) };
        }
        if (g.id === targetGroup.id) {
          const overIndex = g.accounts.findIndex((a) => a.id === overId);
          const newAccounts = [...g.accounts];
          if (overIndex >= 0) {
            newAccounts.splice(overIndex, 0, account);
          } else {
            newAccounts.push(account);
          }
          return { ...g, accounts: newAccounts };
        }
        return g;
      })
    );
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const activeId = active.id as string;
    const overId = over.id as string;

    // --- Group reordering ---
    if (isGroupDrag(activeId) && isGroupDrag(overId)) {
      const realActiveId = stripGroupPrefix(activeId);
      const realOverId = stripGroupPrefix(overId);
      const oldIndex = accountGroups.findIndex((g) => g.id === realActiveId);
      const newIndex = accountGroups.findIndex((g) => g.id === realOverId);
      if (oldIndex === -1 || newIndex === -1) return;

      const reordered = arrayMove(accountGroups, oldIndex, newIndex);
      setAccountGroups(reordered);

      await fetch('/api/accounts/reorder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'groups',
          order: reordered.map((g, i) => ({ id: g.id, sortOrder: i })),
        }),
      });
      return;
    }

    // --- Account reordering ---
    if (isGroupDrag(activeId)) return; // group dropped on non-group, ignore

    const currentGroup = findGroupForAccount(activeId);
    if (!currentGroup) return;

    // Compute the final account list for this group after reorder
    let finalAccounts = [...currentGroup.accounts];

    // Reorder within the same group
    if (activeId !== overId && !isGroupDrag(overId) && !overId.startsWith(DROPZONE_PREFIX)) {
      const oldIndex = finalAccounts.findIndex((a) => a.id === activeId);
      const newIndex = finalAccounts.findIndex((a) => a.id === overId);
      if (oldIndex >= 0 && newIndex >= 0) {
        finalAccounts = arrayMove(finalAccounts, oldIndex, newIndex);
        setAccountGroups((prev) =>
          prev.map((g) => (g.id === currentGroup.id ? { ...g, accounts: finalAccounts } : g))
        );
      }
    }

    // Persist: update groupId + sortOrder for all accounts in the affected group
    const account = finalAccounts.find((a) => a.id === activeId);

    if (account && account.groupId !== currentGroup.id) {
      await fetch(`/api/accounts/${activeId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupId: currentGroup.id }),
      });
    }

    await fetch('/api/accounts/reorder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'accounts',
        order: finalAccounts.map((a, i) => ({ id: a.id, sortOrder: i })),
      }),
    });
  };

  if (collapsed) {
    return (
      <aside className="w-12 border-r bg-slate-900 flex flex-col items-center py-2">
        <button
          onClick={onToggle}
          className="p-2 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
        >
          <PanelLeft className="h-4 w-4" />
        </button>
      </aside>
    );
  }

  return (
    <aside className="border-r bg-slate-900 text-white flex flex-col shrink-0 overflow-hidden" style={{ width }}>
      {/* Budget selector + user */}
      <div className="p-3 border-b border-slate-700">
        <Select
          value={currentBudget?.id || ''}
          onValueChange={(id) => {
            const budget = budgets.find((b) => b.id === id);
            if (budget) setCurrentBudget(budget);
          }}
        >
          <SelectTrigger className="w-full bg-slate-800 border-slate-700 text-white text-sm font-semibold">
            <SelectValue placeholder="Select budget" />
          </SelectTrigger>
          <SelectContent>
            {budgets.map((budget) => (
              <SelectItem key={budget.id} value={budget.id}>
                {budget.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center justify-between mt-2 px-1">
          <span className="text-xs text-slate-400 truncate">
            {session?.user?.email}
          </span>
          <button
            onClick={() => signOut({ callbackUrl: '/login' })}
            className="text-slate-400 hover:text-white transition-colors"
            title="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Scrollable area: navigation + accounts together */}
      <ScrollArea className="flex-1">
        {/* Navigation menu */}
        <nav className="p-2 space-y-0.5">
          {navigation.filter((item) => !item.adminOnly || session?.user?.role === 'admin').map((item) => {
            const isActive = pathname === item.href || pathname.startsWith(item.href + '/');
            return (
              <Link
                key={item.name}
                href={item.href}
                className={cn(
                  'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white',
                )}
              >
                <item.icon className="h-4 w-4 shrink-0" />
                {item.name}
              </Link>
            );
          })}
        </nav>

        {/* Divider + Add group button */}
        <div className="mx-3 border-t border-slate-700 my-1" />
        <div className="px-3 py-1 flex items-center justify-between">
          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">Accounts</span>
          <button
            onClick={() => {
              setAddingGroup(true);
              setNewGroupName('');
              setNewGroupType('banks');
            }}
            className="text-slate-500 hover:text-slate-300 transition-colors p-0.5"
            title="Add account group"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Inline add group */}
        {addingGroup && (
          <div className="mx-2 mb-1 rounded-md bg-slate-800 p-2 space-y-1.5">
            <input
              ref={newGroupRef}
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddGroup();
                if (e.key === 'Escape') setAddingGroup(false);
              }}
              placeholder="Group name..."
              className="w-full bg-slate-700 border border-slate-600 rounded px-2 py-1 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-slate-500"
            />
            <div className="flex items-center gap-1">
              <select
                value={newGroupType}
                onChange={(e) => setNewGroupType(e.target.value)}
                className="flex-1 bg-slate-700 border border-slate-600 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-slate-500"
              >
                {GROUP_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
              <button
                onClick={handleAddGroup}
                disabled={!newGroupName.trim()}
                className="text-green-400 hover:text-green-300 p-1 disabled:opacity-30"
              >
                <Check className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => setAddingGroup(false)}
                className="text-slate-400 hover:text-slate-200 p-1"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Account groups — single DndContext for both group and account dragging */}
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragOver={handleDragOver} onDragEnd={handleDragEnd}>
          <SortableContext items={accountGroups.map((g) => groupSortId(g.id))} strategy={verticalListSortingStrategy}>
            <div className="p-2 pt-0 space-y-1">
              {accountGroups.map((group) => {
                const isExpanded = expandedGroups.has(group.id);
                const isEditingThisGroup = editingGroupId === group.id;
                const isAddingAccount = addingAccountInGroup === group.id;
                const budgetCurrency = group.accounts[0]?.budgetCurrency || currentBudget?.defaultCurrency || 'EUR';
                const groupTotalBudget = group.accounts.reduce((sum, a) => sum + a.budgetBalance, 0);

                return (
                  <SortableItem key={group.id} id={groupSortId(group.id)}>
                    {(groupDragListeners) => (
                      <>
                        {/* Group header */}
                        {isEditingThisGroup ? (
                          <div className="flex items-center gap-1 px-2 py-1">
                            <input
                              ref={editGroupRef}
                              value={editGroupName}
                              onChange={(e) => setEditGroupName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleEditGroup(group.id);
                                if (e.key === 'Escape') setEditingGroupId(null);
                              }}
                              className="flex-1 bg-slate-700 border border-slate-600 rounded px-2 py-0.5 text-xs text-white font-semibold focus:outline-none focus:border-slate-500"
                            />
                            <button onClick={() => handleEditGroup(group.id)} className="text-green-400 hover:text-green-300 p-0.5">
                              <Check className="h-3 w-3" />
                            </button>
                            <button onClick={() => setEditingGroupId(null)} className="text-slate-400 hover:text-slate-200 p-0.5">
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="group/grp grid grid-cols-[1fr_auto] items-center w-full px-3 py-1.5">
                            <div className="flex items-center gap-1 min-w-0">
                              <button
                                {...groupDragListeners}
                                className="cursor-grab text-slate-600 hover:text-slate-400 transition-colors -ml-1 p-0.5 shrink-0"
                                tabIndex={-1}
                              >
                                <GripVertical className="h-3 w-3" />
                              </button>
                              <button
                                onClick={() => toggleGroup(group.id)}
                                className="flex items-center gap-1.5 text-xs font-semibold text-slate-400 uppercase tracking-wider hover:text-slate-200 transition-colors min-w-0"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="h-3 w-3 shrink-0" />
                                ) : (
                                  <ChevronRight className="h-3 w-3 shrink-0" />
                                )}
                                <span className="truncate">{group.name}</span>
                              </button>
                            </div>
                            <div className="relative ml-1">
                              <span className="text-xs font-normal normal-case tabular-nums text-slate-500 whitespace-nowrap">
                                {formatCurrency(groupTotalBudget, budgetCurrency)}
                              </span>
                              <div className="absolute inset-0 flex items-center justify-end gap-0 opacity-0 group-hover/grp:opacity-100 transition-opacity bg-slate-900">
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setAddingAccountInGroup(group.id);
                                    setNewAccountName('');
                                    setNewAccountIsLoan(group.type === 'loans');
                                    setNewAccountCurrency(currentBudget?.defaultCurrency || 'USD');
                                    setNewAccountStartingBalance('');
                                    if (!isExpanded) toggleGroup(group.id);
                                  }}
                                  className="text-slate-500 hover:text-slate-300 p-0.5"
                                  title="Add account"
                                >
                                  <Plus className="h-3 w-3" />
                                </button>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingGroupId(group.id);
                                    setEditGroupName(group.name);
                                  }}
                                  className="text-slate-500 hover:text-slate-300 p-0.5"
                                  title="Rename group"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                                {group.accounts.length === 0 && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteGroup(group.id);
                                    }}
                                    className="text-slate-500 hover:text-red-400 p-0.5"
                                    title="Delete group"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Accounts in group — droppable zone for cross-group moves */}
                        {isExpanded && (
                          <DroppableGroupZone groupId={group.id}>
                            <SortableContext items={group.accounts.map((a) => a.id)} strategy={verticalListSortingStrategy}>
                              {group.accounts.map((account) => {
                                const isAccountActive = pathname === `/accounts/${account.id}`;
                                const isEditingThisAccount = editingAccountId === account.id;
                                const isForeignCurrency = account.nativeCurrency !== account.budgetCurrency;

                                if (isEditingThisAccount) {
                                  return (
                                    <div key={account.id} className="flex items-center gap-1 px-3 py-1">
                                      <input
                                        ref={editAccountRef}
                                        value={editAccountName}
                                        onChange={(e) => setEditAccountName(e.target.value)}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') handleEditAccount(account.id);
                                          if (e.key === 'Escape') setEditingAccountId(null);
                                        }}
                                        className="flex-1 bg-slate-700 border border-slate-600 rounded px-2 py-0.5 text-sm text-white focus:outline-none focus:border-slate-500"
                                      />
                                      <button onClick={() => handleEditAccount(account.id)} className="text-green-400 hover:text-green-300 p-0.5">
                                        <Check className="h-3 w-3" />
                                      </button>
                                      <button onClick={() => setEditingAccountId(null)} className="text-slate-400 hover:text-slate-200 p-0.5">
                                        <X className="h-3 w-3" />
                                      </button>
                                    </div>
                                  );
                                }

                                return (
                                  <SortableItem key={account.id} id={account.id}>
                                    {(accountDragListeners) => (
                                      <div
                                        className={cn(
                                          'group/acc grid grid-cols-[1fr_auto] items-center rounded-md px-3 py-1.5 text-sm transition-colors overflow-hidden cursor-pointer',
                                          isAccountActive
                                            ? 'bg-slate-700 text-white'
                                            : 'text-slate-300 hover:bg-slate-800 hover:text-white',
                                        )}
                                        onClick={() => router.push(`/accounts/${account.id}`)}
                                      >
                                        <div className="flex items-center min-w-0">
                                          <button
                                            {...accountDragListeners}
                                            className="cursor-grab text-slate-600 hover:text-slate-400 transition-colors -ml-1 mr-1 p-0.5 shrink-0"
                                            tabIndex={-1}
                                          >
                                            <GripVertical className="h-3 w-3" />
                                          </button>
                                          <Link
                                            href={`/accounts/${account.id}`}
                                            className="flex items-center min-w-0 overflow-hidden"
                                          >
                                            {account.attentionCount > 0 && (
                                              <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-400 mr-2 shrink-0" />
                                            )}
                                            <span className="truncate">{account.name}</span>
                                          </Link>
                                          {account.syncProvider && (
                                            <button
                                              onClick={(e) => {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                if (syncingAccountId !== account.id) {
                                                  handleSyncAccount(account);
                                                }
                                              }}
                                              className="ml-1 shrink-0 text-slate-500 hover:text-slate-300 transition-colors"
                                              title={account.lastSyncAt ? `Last sync: ${timeAgo(account.lastSyncAt)}\nClick to sync now` : 'Click to sync now'}
                                            >
                                              {syncingAccountId === account.id ? (
                                                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                              ) : (
                                                <RefreshCw className="h-2.5 w-2.5" />
                                              )}
                                            </button>
                                          )}
                                        </div>
                                        <div className="relative ml-1">
                                          <div className="flex flex-col items-end">
                                            <span className={cn(
                                              'text-xs tabular-nums leading-tight whitespace-nowrap',
                                              account.budgetBalance < 0 ? 'text-red-400' : 'text-slate-400',
                                            )}>
                                              {formatCurrency(account.budgetBalance, account.budgetCurrency)}
                                            </span>
                                            {isForeignCurrency && (
                                              <span className="text-[10px] tabular-nums leading-tight text-slate-500 whitespace-nowrap">
                                                {formatCurrency(account.nativeBalance, account.nativeCurrency)}
                                              </span>
                                            )}
                                          </div>
                                          <div className={cn(
                                            "absolute inset-0 flex items-center justify-end gap-0 opacity-0 group-hover/acc:opacity-100 transition-opacity",
                                            isAccountActive ? "bg-slate-700" : "bg-slate-800",
                                          )}>
                                            <button
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setEditingAccountId(account.id);
                                                setEditAccountName(account.name);
                                              }}
                                              className="text-slate-500 hover:text-slate-300 p-0.5"
                                              title="Rename"
                                            >
                                              <Pencil className="h-2.5 w-2.5" />
                                            </button>
                                            <button
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                handleDeleteAccount(account.id);
                                              }}
                                              className="text-slate-500 hover:text-red-400 p-0.5"
                                              title="Archive"
                                            >
                                              <Trash2 className="h-2.5 w-2.5" />
                                            </button>
                                          </div>
                                        </div>
                                      </div>
                                    )}
                                  </SortableItem>
                                );
                              })}
                            </SortableContext>

                            {/* Inline add account */}
                            {isAddingAccount && (
                              <div className="mx-2 mb-1 rounded bg-slate-800 p-2 space-y-1.5">
                                <input
                                  ref={newAccountRef}
                                  value={newAccountName}
                                  onChange={(e) => setNewAccountName(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleAddAccount(group.id);
                                    if (e.key === 'Escape') setAddingAccountInGroup(null);
                                  }}
                                  placeholder="Account name..."
                                  className="w-full bg-slate-700 border border-slate-600 rounded px-2 py-1 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-slate-500"
                                />
                                <div className="flex items-center gap-1">
                                  <select
                                    value={newAccountCurrency}
                                    onChange={(e) => setNewAccountCurrency(e.target.value)}
                                    className="bg-slate-700 border border-slate-600 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-slate-500"
                                  >
                                    {CURRENCIES.map((c) => (
                                      <option key={c} value={c}>{c}</option>
                                    ))}
                                  </select>
                                  <input
                                    value={newAccountStartingBalance}
                                    onChange={(e) => setNewAccountStartingBalance(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') handleAddAccount(group.id);
                                      if (e.key === 'Escape') setAddingAccountInGroup(null);
                                    }}
                                    placeholder="Starting balance"
                                    className="flex-1 bg-slate-700 border border-slate-600 rounded px-2 py-1 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-slate-500"
                                  />
                                </div>
                                <div className="flex items-center justify-end gap-1">
                                  <button
                                    onClick={() => setAddingAccountInGroup(null)}
                                    className="text-slate-400 hover:text-slate-200 px-2 py-0.5 text-xs"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    onClick={() => handleAddAccount(group.id)}
                                    disabled={!newAccountName.trim()}
                                    className="bg-slate-600 hover:bg-slate-500 text-white px-2 py-0.5 rounded text-xs disabled:opacity-30"
                                  >
                                    Add
                                  </button>
                                </div>
                              </div>
                            )}
                          </DroppableGroupZone>
                        )}
                      </>
                    )}
                  </SortableItem>
                );
              })}
            </div>
          </SortableContext>
        </DndContext>
      </ScrollArea>

      {/* Collapse button */}
      <div className="p-2 border-t border-slate-700">
        <button
          onClick={onToggle}
          className="flex items-center gap-2 w-full px-3 py-2 text-xs text-slate-400 hover:text-white hover:bg-slate-800 rounded-md transition-colors"
        >
          <PanelLeftClose className="h-4 w-4" />
          Collapse
        </button>
      </div>
    </aside>
  );
}
