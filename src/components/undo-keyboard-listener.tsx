'use client';

import { useEffect } from 'react';
import { executeUndo } from '@/lib/undo-stack';
import { toast } from '@/hooks/use-toast';

export function UndoKeyboardListener() {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
        const el = e.target as HTMLElement;
        const inTextInput =
          el.tagName === 'TEXTAREA' ||
          (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'checkbox') ||
          el.isContentEditable;
        if (inTextInput) return;

        e.preventDefault();
        executeUndo().then((undone) => {
          if (undone) {
            toast({ title: 'Undone', description: 'Delete action reversed.' });
          }
        });
      }
    };

    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, []);

  return null;
}
