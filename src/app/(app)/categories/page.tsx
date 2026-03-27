'use client';

import { useEffect, useState, useRef } from 'react';
import { useBudget } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  ChevronDown,
  ChevronRight,
  Plus,
  Pencil,
  Trash2,
  Check,
  X,
  GripVertical,
} from 'lucide-react';
import { cn } from '@/lib/utils';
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

interface Category {
  id: string;
  name: string;
  type: string;
  isSystem: boolean;
}

interface CategoryGroup {
  id: string;
  name: string;
  type: string;
  categories: Category[];
}

// Sortable wrapper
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

// Droppable zone for a group — enables dropping categories into empty groups
function DroppableGroupZone({ groupId, children }: { groupId: string; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: `dropzone:${groupId}` });
  return (
    <div ref={setNodeRef} className={cn('min-h-[4px]', isOver && 'bg-blue-100/50 dark:bg-blue-950/30 rounded')}>
      {children}
    </div>
  );
}

export default function CategoriesPage() {
  const { currentBudget, loading: budgetLoading } = useBudget();
  const [groups, setGroups] = useState<CategoryGroup[]>([]);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());

  // Inline add state
  const [addingGroupType, setAddingGroupType] = useState<string | null>(null);
  const [newGroupName, setNewGroupName] = useState('');
  const [addingCatInGroup, setAddingCatInGroup] = useState<string | null>(null);
  const [newCatName, setNewCatName] = useState('');

  // Inline edit state
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editGroupName, setEditGroupName] = useState('');
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState('');

  const newGroupRef = useRef<HTMLInputElement>(null);
  const newCatRef = useRef<HTMLInputElement>(null);
  const editGroupRef = useRef<HTMLInputElement>(null);
  const editCatRef = useRef<HTMLInputElement>(null);

  // DnD
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  );

  const fetchCategories = () => {
    if (!currentBudget) return;
    fetch(`/api/categories?budgetId=${currentBudget.id}`)
      .then((r) => r.json())
      .then((data) => {
        setGroups(data);
        setExpandedGroups(new Set(data.map((g: CategoryGroup) => g.id)));
      });
  };

  useEffect(() => {
    fetchCategories();
  }, [currentBudget]);

  useEffect(() => {
    if (addingGroupType && newGroupRef.current) newGroupRef.current.focus();
  }, [addingGroupType]);

  useEffect(() => {
    if (addingCatInGroup && newCatRef.current) newCatRef.current.focus();
  }, [addingCatInGroup]);

  useEffect(() => {
    if (editingGroupId && editGroupRef.current) editGroupRef.current.focus();
  }, [editingGroupId]);

  useEffect(() => {
    if (editingCatId && editCatRef.current) editCatRef.current.focus();
  }, [editingCatId]);

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  // --- Add handlers ---

  const handleAddGroup = async () => {
    if (!currentBudget || !newGroupName.trim() || !addingGroupType) return;
    await fetch('/api/categories/groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        budgetId: currentBudget.id,
        name: newGroupName.trim(),
        type: addingGroupType,
      }),
    });
    setNewGroupName('');
    setAddingGroupType(null);
    fetchCategories();
  };

  const handleAddCategory = async (groupId: string) => {
    if (!currentBudget || !newCatName.trim()) return;
    const group = groups.find((g) => g.id === groupId);
    await fetch('/api/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        budgetId: currentBudget.id,
        groupId,
        name: newCatName.trim(),
        type: group?.type || 'expense',
      }),
    });
    setNewCatName('');
    setAddingCatInGroup(null);
    fetchCategories();
  };

  // --- Edit handlers ---

  const handleEditGroup = async (groupId: string) => {
    if (!editGroupName.trim()) return;
    await fetch(`/api/categories/groups/${groupId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: editGroupName.trim() }),
    });
    setEditingGroupId(null);
    fetchCategories();
  };

  const handleEditCategory = async (catId: string) => {
    if (!editCatName.trim()) return;
    await fetch(`/api/categories/${catId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: editCatName.trim() }),
    });
    setEditingCatId(null);
    fetchCategories();
  };

  // --- Delete handlers ---

  const handleDeleteGroup = async (groupId: string) => {
    await fetch(`/api/categories/groups/${groupId}`, { method: 'DELETE' });
    fetchCategories();
  };

  const handleDeleteCategory = async (catId: string) => {
    await fetch(`/api/categories/${catId}`, { method: 'DELETE' });
    fetchCategories();
  };

  // --- DnD handlers ---

  const findGroupForCategory = (catId: string) =>
    groups.find((g) => g.categories.some((c) => c.id === catId));

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event;
    if (!over) return;

    const activeId = active.id as string;
    const overId = over.id as string;

    const sourceGroup = findGroupForCategory(activeId);
    if (!sourceGroup) return;

    // Determine target group
    let targetGroupId: string | null = null;
    if (overId.startsWith('dropzone:')) {
      targetGroupId = overId.replace('dropzone:', '');
    } else {
      const overGroup = findGroupForCategory(overId);
      if (overGroup) targetGroupId = overGroup.id;
    }
    if (!targetGroupId || sourceGroup.id === targetGroupId) return;

    const targetGroup = groups.find((g) => g.id === targetGroupId);
    if (!targetGroup) return;

    const cat = sourceGroup.categories.find((c) => c.id === activeId);
    if (!cat) return;

    setGroups((prev) =>
      prev.map((g) => {
        if (g.id === sourceGroup.id) {
          return { ...g, categories: g.categories.filter((c) => c.id !== activeId) };
        }
        if (g.id === targetGroup.id) {
          const overIndex = g.categories.findIndex((c) => c.id === overId);
          const newCats = [...g.categories];
          if (overIndex >= 0) {
            newCats.splice(overIndex, 0, cat);
          } else {
            newCats.push(cat);
          }
          return { ...g, categories: newCats };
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

    const currentGroup = findGroupForCategory(activeId);
    if (!currentGroup) return;

    // Reorder within same group
    if (!overId.startsWith('dropzone:')) {
      const oldIndex = currentGroup.categories.findIndex((c) => c.id === activeId);
      const newIndex = currentGroup.categories.findIndex((c) => c.id === overId);
      if (oldIndex >= 0 && newIndex >= 0) {
        const reordered = arrayMove(currentGroup.categories, oldIndex, newIndex);
        setGroups((prev) =>
          prev.map((g) => (g.id === currentGroup.id ? { ...g, categories: reordered } : g))
        );
      }
    }

    // Persist sort orders + groupId
    const finalGroup = groups.find((g) => g.categories.some((c) => c.id === activeId)) || currentGroup;
    await fetch('/api/categories/reorder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order: finalGroup.categories.map((c, i) => ({ id: c.id, sortOrder: i, groupId: finalGroup.id })),
      }),
    });
  };

  if (budgetLoading || !currentBudget) {
    return <div className="text-muted-foreground p-6">Loading...</div>;
  }

  const isSystemGroup = (g: CategoryGroup) => g.name === 'System';
  const incomeGroups = groups.filter((g) => g.type === 'income' && !isSystemGroup(g));
  const expenseGroups = groups.filter((g) => g.type === 'expense' && !isSystemGroup(g));
  const systemGroups = groups.filter(isSystemGroup);

  const renderGroup = (group: CategoryGroup) => {
    const isExpanded = expandedGroups.has(group.id);
    const isEditingGroup = editingGroupId === group.id;
    const isAddingCat = addingCatInGroup === group.id;

    return (
      <div key={group.id} className="border-b last:border-b-0">
        {/* Group row */}
        <div className="flex items-center gap-1 px-4 py-2.5 bg-muted/40 hover:bg-muted/60 transition-colors group/row">
          <button onClick={() => toggleGroup(group.id)} className="shrink-0 p-0.5">
            {isExpanded ? (
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
            )}
          </button>

          {isEditingGroup ? (
            <div className="flex items-center gap-1 flex-1">
              <Input
                ref={editGroupRef}
                value={editGroupName}
                onChange={(e) => setEditGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleEditGroup(group.id);
                  if (e.key === 'Escape') setEditingGroupId(null);
                }}
                className="h-7 text-sm font-semibold"
              />
              <button onClick={() => handleEditGroup(group.id)} className="text-green-600 hover:text-green-500 p-1">
                <Check className="h-3.5 w-3.5" />
              </button>
              <button onClick={() => setEditingGroupId(null)} className="text-muted-foreground hover:text-foreground p-1">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <>
              <span className="font-semibold text-sm flex-1">{group.name}</span>
              <div className="flex items-center gap-0.5 opacity-0 group-hover/row:opacity-100 transition-opacity">
                <button
                  onClick={() => {
                    setAddingCatInGroup(group.id);
                    setNewCatName('');
                    if (!isExpanded) toggleGroup(group.id);
                  }}
                  className="text-muted-foreground hover:text-foreground p-1"
                  title="Add category"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => {
                    setEditingGroupId(group.id);
                    setEditGroupName(group.name);
                  }}
                  className="text-muted-foreground hover:text-foreground p-1"
                  title="Rename group"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => {
                    const msg = group.categories.length > 0
                      ? `Delete group "${group.name}" and its ${group.categories.length} categories?`
                      : `Delete group "${group.name}"?`;
                    if (confirm(msg)) handleDeleteGroup(group.id);
                  }}
                  className="text-muted-foreground hover:text-red-500 p-1"
                  title="Delete group"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          )}
        </div>

        {/* Categories — droppable zone */}
        {isExpanded && (
          <DroppableGroupZone groupId={group.id}>
            <SortableContext items={group.categories.map((c) => c.id)} strategy={verticalListSortingStrategy}>
              {group.categories.map((cat) => {
                const isEditingCat = editingCatId === cat.id;

                if (isEditingCat) {
                  return (
                    <div
                      key={cat.id}
                      className="flex items-center gap-1 px-4 pl-10 py-2 border-t border-muted/50"
                    >
                      <Input
                        ref={editCatRef}
                        value={editCatName}
                        onChange={(e) => setEditCatName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleEditCategory(cat.id);
                          if (e.key === 'Escape') setEditingCatId(null);
                        }}
                        className="h-7 text-sm flex-1"
                      />
                      <button onClick={() => handleEditCategory(cat.id)} className="text-green-600 hover:text-green-500 p-1">
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button onClick={() => setEditingCatId(null)} className="text-muted-foreground hover:text-foreground p-1">
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                }

                return (
                  <SortableItem key={cat.id} id={cat.id}>
                    {(dragListeners) => (
                      <div className="flex items-center gap-2 px-4 pl-6 py-2 hover:bg-muted/30 transition-colors group/cat border-t border-muted/50">
                        <button
                          {...dragListeners}
                          className="cursor-grab text-muted-foreground/40 hover:text-muted-foreground transition-colors p-0.5 shrink-0"
                          tabIndex={-1}
                        >
                          <GripVertical className="h-3.5 w-3.5" />
                        </button>
                        <span className={cn('text-sm flex-1', cat.isSystem && 'text-muted-foreground italic')}>
                          {cat.name}
                        </span>
                        {!cat.isSystem && (
                          <div className="flex items-center gap-0.5 opacity-0 group-hover/cat:opacity-100 transition-opacity">
                            <button
                              onClick={() => {
                                setEditingCatId(cat.id);
                                setEditCatName(cat.name);
                              }}
                              className="text-muted-foreground hover:text-foreground p-1"
                              title="Rename"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              onClick={() => handleDeleteCategory(cat.id)}
                              className="text-muted-foreground hover:text-red-500 p-1"
                              title="Delete"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </SortableItem>
                );
              })}
            </SortableContext>

            {/* Inline add category */}
            {isAddingCat && (
              <div className="flex items-center gap-1 px-4 pl-10 py-1.5 border-t border-muted/50 bg-blue-50 dark:bg-blue-950/20">
                <Input
                  ref={newCatRef}
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddCategory(group.id);
                    if (e.key === 'Escape') setAddingCatInGroup(null);
                  }}
                  placeholder="New category name..."
                  className="h-7 text-sm"
                />
                <button
                  onClick={() => handleAddCategory(group.id)}
                  disabled={!newCatName.trim()}
                  className="text-green-600 hover:text-green-500 p-1 disabled:opacity-30"
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
                <button onClick={() => setAddingCatInGroup(null)} className="text-muted-foreground hover:text-foreground p-1">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </DroppableGroupZone>
        )}
      </div>
    );
  };

  const renderAddGroupRow = (type: 'income' | 'expense') => {
    if (addingGroupType === type) {
      return (
        <div className="flex items-center gap-1 px-4 py-2 bg-blue-50 dark:bg-blue-950/20 border-t">
          <Input
            ref={newGroupRef}
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddGroup();
              if (e.key === 'Escape') setAddingGroupType(null);
            }}
            placeholder="New group name..."
            className="h-7 text-sm font-semibold"
          />
          <Select value={addingGroupType} onValueChange={setAddingGroupType}>
            <SelectTrigger className="h-7 w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="income">Income</SelectItem>
              <SelectItem value="expense">Expense</SelectItem>
            </SelectContent>
          </Select>
          <button
            onClick={handleAddGroup}
            disabled={!newGroupName.trim()}
            className="text-green-600 hover:text-green-500 p-1 disabled:opacity-30"
          >
            <Check className="h-3.5 w-3.5" />
          </button>
          <button onClick={() => setAddingGroupType(null)} className="text-muted-foreground hover:text-foreground p-1">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="border-b bg-background px-6 py-3">
        <h1 className="text-xl font-bold">Categories</h1>
      </div>

      {/* Toolbar */}
      <div className="border-b bg-muted/30 px-6 py-2 flex items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          onClick={() => {
            setAddingGroupType('expense');
            setNewGroupName('');
          }}
        >
          <Plus className="h-3.5 w-3.5" />
          Category Group
        </Button>
      </div>

      {/* Category list */}
      <div className="flex-1 overflow-auto">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragOver={handleDragOver} onDragEnd={handleDragEnd}>
          {/* Income section */}
          {incomeGroups.length > 0 && (
            <div>
              <div className="px-4 py-2 text-xs font-semibold text-green-600 uppercase tracking-wider bg-green-50/50 dark:bg-green-950/20 border-b">
                Income
              </div>
              {incomeGroups.map(renderGroup)}
              {renderAddGroupRow('income')}
            </div>
          )}

          {/* Expense section */}
          <div>
            <div className="px-4 py-2 text-xs font-semibold text-red-600 uppercase tracking-wider bg-red-50/50 dark:bg-red-950/20 border-b">
              Expense
            </div>
            {expenseGroups.map(renderGroup)}
            {renderAddGroupRow('expense')}
          </div>

          {/* Show income section add row if no income groups yet */}
          {incomeGroups.length === 0 && (
            <div>
              <div className="px-4 py-2 text-xs font-semibold text-green-600 uppercase tracking-wider bg-green-50/50 dark:bg-green-950/20 border-b">
                Income
              </div>
              {renderAddGroupRow('income')}
              {addingGroupType !== 'income' && (
                <div className="px-4 py-3 text-sm text-muted-foreground border-b">
                  No income groups yet
                </div>
              )}
            </div>
          )}

          {/* System section */}
          {systemGroups.length > 0 && (
            <div>
              <div className="px-4 py-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider bg-muted/30 border-b">
                System
              </div>
              {systemGroups.map(renderGroup)}
            </div>
          )}
        </DndContext>
      </div>
    </div>
  );
}
