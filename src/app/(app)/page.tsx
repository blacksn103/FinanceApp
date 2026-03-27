'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useBudget } from '@/components/providers';

export default function HomePage() {
  const router = useRouter();
  const { currentBudget } = useBudget();

  useEffect(() => {
    if (!currentBudget) return;
    fetch(`/api/accounts?budgetId=${currentBudget.id}`)
      .then((r) => r.json())
      .then((groups: Array<{ accounts: Array<{ id: string }> }>) => {
        for (const g of groups) {
          if (g.accounts.length > 0) {
            router.replace(`/accounts/${g.accounts[0].id}`);
            return;
          }
        }
        // No accounts — go to categories as fallback
        router.replace('/categories');
      });
  }, [currentBudget, router]);

  return <div className="p-6 text-muted-foreground">Loading...</div>;
}
