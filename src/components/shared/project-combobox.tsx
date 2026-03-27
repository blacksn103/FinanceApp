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
import { ChevronsUpDown, X } from 'lucide-react';

interface ProjectComboboxProps {
  value: string;
  onChange: (value: string) => void;
  recentProjects: string[];
  disabled?: boolean;
  className?: string;
  placeholder?: string;
}

export function ProjectCombobox({ value, onChange, recentProjects, disabled, className, placeholder }: ProjectComboboxProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const justSelectedRef = useRef(false);

  const handleSelect = (project: string) => {
    onChange(project);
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
          <span className="truncate">{value || placeholder || 'Project...'}</span>
          <span className="ml-1 flex items-center gap-0.5 shrink-0">
            {value && (
              <span
                role="button"
                tabIndex={-1}
                onClick={(e) => { e.stopPropagation(); e.preventDefault(); onChange(''); }}
                onMouseDown={(e) => e.preventDefault()}
                className="p-0.5 rounded hover:bg-muted-foreground/20 transition-colors"
                title="Clear project"
              >
                <X className="h-3 w-3 opacity-40 hover:opacity-80" />
              </span>
            )}
            <ChevronsUpDown className="h-3.5 w-3.5 opacity-50" />
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[280px] p-0" align="start">
        <Command shouldFilter={true}>
          <CommandInput placeholder="Search or type new..." value={search} onValueChange={setSearch} />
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
                  Use &quot;{search.trim()}&quot; as new project
                </button>
              ) : (
                'Type to search or add new project'
              )}
            </CommandEmpty>
            {recentProjects.length > 0 && (
              <CommandGroup heading="Recent Projects">
                {recentProjects.map((project) => (
                  <CommandItem
                    key={project}
                    value={project}
                    onSelect={() => handleSelect(project)}
                  >
                    {project}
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
