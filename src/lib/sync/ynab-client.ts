const YNAB_API_BASE = 'https://api.ynab.com/v1';

export interface YnabTransaction {
  id: string;
  date: string; // YYYY-MM-DD
  amount: number; // milliunits (1000 = 1 unit)
  memo: string | null;
  cleared: 'cleared' | 'uncleared' | 'reconciled';
  approved: boolean;
  account_id: string;
  payee_name: string | null;
  category_name: string | null;
  transfer_account_id: string | null;
  import_id: string | null;
  deleted: boolean;
}

interface YnabTransactionsResponse {
  data: {
    transactions: YnabTransaction[];
    server_knowledge: number;
  };
}

export interface YnabAccount {
  id: string;
  name: string;
  type: string;
  on_budget: boolean;
  closed: boolean;
  balance: number;
  cleared_balance: number;
  uncleared_balance: number;
  transfer_payee_id: string;
  deleted: boolean;
}

export class YnabClient {
  private token: string;

  constructor(token: string) {
    this.token = token;
  }

  async getAccounts(budgetId: string): Promise<YnabAccount[]> {
    const res = await fetch(`${YNAB_API_BASE}/budgets/${budgetId}/accounts`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`YNAB API error: ${res.status} - ${errText}`);
    }

    const body = await res.json();
    return body.data.accounts;
  }

  async getAccountTransactions(
    budgetId: string,
    accountId: string,
    sinceDate?: string,
  ): Promise<YnabTransaction[]> {
    let endpoint = `/budgets/${budgetId}/accounts/${accountId}/transactions`;
    if (sinceDate) {
      endpoint += `?since_date=${sinceDate}`;
    }

    const res = await fetch(`${YNAB_API_BASE}${endpoint}`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`YNAB API error: ${res.status} - ${errText}`);
    }

    const body = (await res.json()) as YnabTransactionsResponse;
    return body.data.transactions;
  }
}
