'use client';

import { useState, useRef } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { cn } from '@/lib/utils';
import { ChevronsUpDown, Copy, Check } from 'lucide-react';

interface PayeeComboboxProps {
  value: string;
  onChange: (value: string) => void;
  recentPayees: string[];
  disabled?: boolean;
  className?: string;
}

export function PayeeCombobox({ value, onChange, recentPayees, disabled, className }: PayeeComboboxProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [copied, setCopied] = useState(false);
  const justSelectedRef = useRef(false);

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (value) {
      navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const handleSelect = (payee: string) => {
    onChange(payee);
    setOpen(false);
    justSelectedRef.current = true;
    setTimeout(() => { justSelectedRef.current = false; }, 50);
  };

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) setSearch(''); }}>
      <PopoverTrigger asChild>
        <button
          disabled={disabled}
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
            !value && 'text-muted-foreground',
            disabled && 'opacity-50 cursor-not-allowed',
            className,
          )}
        >
          <span className="truncate">{value || 'Payee...'}</span>
          <span className="ml-1 flex items-center gap-0.5 shrink-0">
            {value && (
              <span
                role="button"
                tabIndex={-1}
                onClick={handleCopy}
                onMouseDown={(e) => e.preventDefault()}
                className="p-0.5 rounded hover:bg-muted-foreground/20 transition-colors"
                title="Copy payee"
              >
                {copied ? <Check className="h-3 w-3 text-green-500" /> : <Copy className="h-3 w-3 opacity-40 hover:opacity-80" />}
              </span>
            )}
            <ChevronsUpDown className="h-3.5 w-3.5 opacity-50" />
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[320px] p-0" align="start">
        <Command shouldFilter={true}>
          <CommandInput placeholder="Search payee or type new..." value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>
              {search.trim() ? (
                <button
                  className="w-full text-left px-2 py-1.5 text-sm hover:bg-accent rounded cursor-pointer"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelect(search.trim());
                    setSearch('');
                  }}
                >
                  Use &quot;{search.trim()}&quot; as new payee
                </button>
              ) : (
                'Type to search or add new payee'
              )}
            </CommandEmpty>
            {recentPayees.length > 0 && (
              <CommandGroup heading="Recent Payees">
                {recentPayees.map((payee) => (
                  <CommandItem
                    key={payee}
                    value={payee}
                    onSelect={() => handleSelect(payee)}
                  >
                    {payee}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
