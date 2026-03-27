'use client';

import { SessionProvider } from 'next-auth/react';
import { createContext, useContext, useState, useEffect, ReactNode } from 'react';

interface Budget {
  id: string;
  name: string;
  defaultCurrency: string;
  role: string;
}

interface BudgetContextType {
  budgets: Budget[];
  currentBudget: Budget | null;
  setCurrentBudget: (budget: Budget) => void;
  loading: boolean;
}

const BudgetContext = createContext<BudgetContextType>({
  budgets: [],
  currentBudget: null,
  setCurrentBudget: () => {},
  loading: true,
});

export function useBudget() {
  return useContext(BudgetContext);
}

function BudgetProvider({ children }: { children: ReactNode }) {
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [currentBudget, setCurrentBudgetState] = useState<Budget | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/budgets')
      .then((res) => res.json())
      .then((data) => {
        setBudgets(data);
        // Restore from localStorage or use first
        const savedId = localStorage.getItem('currentBudgetId');
        const saved = data.find((b: Budget) => b.id === savedId);
        setCurrentBudgetState(saved || data[0] || null);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const setCurrentBudget = (budget: Budget) => {
    setCurrentBudgetState(budget);
    localStorage.setItem('currentBudgetId', budget.id);
  };

  return (
    <BudgetContext.Provider value={{ budgets, currentBudget, setCurrentBudget, loading }}>
      {children}
    </BudgetContext.Provider>
  );
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <BudgetProvider>{children}</BudgetProvider>
    </SessionProvider>
  );
}
