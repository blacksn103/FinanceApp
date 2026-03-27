const API_BASE = 'https://api.mercury.com/api/v1';

export interface MercuryTransaction {
  id: string;
  accountId: string;
  amount: number; // dollars as float, positive = credit, negative = debit
  status: 'pending' | 'sent' | 'cancelled' | 'failed' | 'reversed' | 'blocked';
  counterpartyName: string;
  counterpartyNickname: string | null;
  bankDescription: string | null;
  note: string | null;
  externalMemo: string | null;
  createdAt: string;
  postedAt: string | null;
  kind: string;
  mercuryCategory: string | null;
}

export interface MercuryAccount {
  id: string;
  name: string;
  status: string;
  type: string;
  currentBalance: number;
}

interface MercuryTransactionsResponse {
  total: number;
  transactions: MercuryTransaction[];
}

interface MercuryAccountsResponse {
  accounts: MercuryAccount[];
}

export class MercuryClient {
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  private get headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: 'application/json',
    };
  }

  async getAccounts(): Promise<MercuryAccount[]> {
    const res = await fetch(`${API_BASE}/accounts`, {
      headers: this.headers,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Mercury API error: ${res.status} - ${errText}`);
    }

    const data = (await res.json()) as MercuryAccountsResponse;
    return data.accounts;
  }

  async getTransactions(
    mercuryAccountId: string,
    startDate: string,
  ): Promise<MercuryTransaction[]> {
    const all: MercuryTransaction[] = [];
    let offset = 0;
    const limit = 500;

    while (true) {
      const url = new URL(`${API_BASE}/account/${mercuryAccountId}/transactions`);
      url.searchParams.set('start', startDate);
      url.searchParams.set('end', new Date().toISOString().split('T')[0]);
      url.searchParams.set('limit', limit.toString());
      url.searchParams.set('offset', offset.toString());

      const res = await fetch(url.toString(), {
        headers: this.headers,
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Mercury API error: ${res.status} - ${errText}`);
      }

      const data = (await res.json()) as MercuryTransactionsResponse;
      all.push(...data.transactions);

      if (data.transactions.length < limit || all.length >= data.total) {
        break;
      }

      offset += limit;
      await new Promise((r) => setTimeout(r, 200));
    }

    console.log(`[Mercury] Fetched ${all.length} transactions (total: ${all.length})`);
    return all;
  }
}
