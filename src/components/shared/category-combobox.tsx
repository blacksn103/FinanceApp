'use client';

import { useRef } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { useState } from 'react';
import { cn } from '@/lib/utils';
import { ChevronsUpDown, Sparkles, ArrowLeftRight, Copy, Check } from 'lucide-react';

interface CategoryGroup {
  id: string;
  name: string;
  type: string;
  categories: Array<{ id: string; name: string; isSystem: boolean }>;
}

interface TransferAccount {
  id: string;
  name: string;
  currency: string;
}

interface CategoryComboboxProps {
  value: string;
  onChange: (value: string) => void;
  groups: CategoryGroup[];
  suggestedCategoryIds?: string[];
  placeholder?: string;
  className?: string;
  transferAccounts?: TransferAccount[];
  onTransferSelect?: (account: TransferAccount) => void;
  transferLabel?: string;
}

export function CategoryCombobox({
  value, onChange, groups, suggestedCategoryIds, placeholder, className,
  transferAccounts, onTransferSelect, transferLabel,
}: CategoryComboboxProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const justSelectedRef = useRef(false);

  // Find selected category label
  let selectedLabel = transferLabel || '';
  if (!selectedLabel) {
    for (const g of groups) {
      const cat = g.categories.find((c) => c.id === value);
      if (cat) {
        selectedLabel = `${g.name}: ${cat.name}`;
        break;
      }
    }
  }

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (selectedLabel) {
      navigator.clipboard.writeText(selectedLabel);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  // Build suggested categories list (resolve IDs to names)
  const suggestedCategories = suggestedCategoryIds
    ?.map((catId) => {
      for (const g of groups) {
        const cat = g.categories.find((c) => c.id === catId);
        if (cat) return { id: cat.id, name: cat.name, groupName: g.name };
      }
      return null;
    })
    .filter((c): c is { id: string; name: string; groupName: string } => c !== null)
    ?? [];

  const handleItemSelect = (catId: string) => {
    onChange(catId);
    setOpen(false);
    setTimeout(() => {
      justSelectedRef.current = true;
    }, 50);
  };

  const handleTransferSelect = (acc: TransferAccount) => {
    onTransferSelect?.(acc);
    setOpen(false);
    setTimeout(() => {
      justSelectedRef.current = true;
    }, 50);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              if (justSelectedRef.current) {
                justSelectedRef.current = false;
              } else {
                e.stopPropagation();
                e.preventDefault();
                if (!open) setOpen(true);
              }
            }
          }}
          className={cn(
            'flex h-8 w-full items-center justify-between rounded-md border border-input bg-background px-2 text-sm ring-offset-background',
            'hover:bg-accent hover:text-accent-foreground',
            'focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2',
            !value && !transferLabel && 'text-muted-foreground',
            className,
          )}
        >
          <span className="truncate">{selectedLabel || placeholder || 'Category...'}</span>
          <span className="ml-1 flex items-center gap-0.5 shrink-0">
            {selectedLabel && (
              <span
                role="button"
                tabIndex={-1}
                onClick={handleCopy}
                onMouseDown={(e) => e.preventDefault()}
                className="p-0.5 rounded hover:bg-muted-foreground/20 transition-colors"
                title="Copy category"
              >
                {copied ? <Check className="h-3 w-3 text-green-500" /> : <Copy className="h-3 w-3 opacity-40 hover:opacity-80" />}
              </span>
            )}
            <ChevronsUpDown className="h-3.5 w-3.5 opacity-50" />
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[280px] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search category..." />
          <CommandList>
            <CommandEmpty>No category found.</CommandEmpty>
            {(value || transferLabel) && (
              <CommandGroup>
                <CommandItem
                  value="__clear_category__"
                  onSelect={() => {
                    onChange('');
                    setOpen(false);
                  }}
                >
                  <span className="text-muted-foreground">Clear category</span>
                </CommandItem>
              </CommandGroup>
            )}
            {transferAccounts && transferAccounts.length > 0 && (
              <CommandGroup heading="Transfer to">
                {transferAccounts.map((acc) => (
                  <CommandItem
                    key={`transfer-${acc.id}`}
                    value={`Transfer ${acc.name}`}
                    onSelect={() => handleTransferSelect(acc)}
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5 mr-2 text-muted-foreground" />
                    <span>{acc.name}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{acc.currency}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {suggestedCategories.length > 0 && (
              <CommandGroup heading="Suggested">
                {suggestedCategories.map((cat) => (
                  <CommandItem
                    key={`suggested-${cat.id}`}
                    value={`suggested ${cat.groupName} ${cat.name}`}
                    onSelect={() => handleItemSelect(cat.id)}
                  >
                    <Sparkles className="h-3 w-3 mr-2 text-amber-500" />
                    <span>{cat.name}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{cat.groupName}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {groups
              .filter((g) => !g.categories.every((c) => c.isSystem))
              .map((group) => (
                <CommandGroup key={group.id} heading={group.name}>
                  {group.categories
                    .filter((c) => !c.isSystem)
                    .map((cat) => (
                      <CommandItem
                        key={cat.id}
                        value={`${group.name} ${cat.name}`}
                        onSelect={() => handleItemSelect(cat.id)}
                      >
                        {cat.name}
                      </CommandItem>
                    ))}
                </CommandGroup>
              ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
