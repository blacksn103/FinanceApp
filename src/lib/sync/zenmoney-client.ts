const ZENMONEY_API_BASE = 'https://api.zenmoney.ru';

export interface ZenmoneyTransaction {
  id: string;
  changed: number;
  created: number;
  deleted: boolean;
  incomeInstrument: number;
  incomeAccount: string;
  income: number; // decimal (e.g. 19584.19)
  outcomeInstrument: number;
  outcomeAccount: string;
  outcome: number; // decimal
  tag: string[] | null;
  merchant: string | null;
  payee: string | null;
  originalPayee: string | null;
  comment: string | null;
  date: string; // YYYY-MM-DD
}

interface ZenmoneyDiffResponse {
  serverTimestamp: number;
  transaction?: ZenmoneyTransaction[];
}

export class ZenmoneyClient {
  private token: string;

  constructor(token: string) {
    this.token = token;
  }

  /**
   * Fetch transactions since a given date for specific account IDs.
   */
  async getTransactionsSince(
    accountId: string,
    sinceDate: string,
  ): Promise<ZenmoneyTransaction[]> {
    // serverTimestamp=0 fetches everything; we filter by date client-side
    const res = await fetch(`${ZENMONEY_API_BASE}/v8/diff/`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        serverTimestamp: 0,
        currentClientTimestamp: Math.floor(Date.now() / 1000),
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Zenmoney API error: ${res.status} - ${errText}`);
    }

    const data = (await res.json()) as ZenmoneyDiffResponse;

    if (!data.transaction) return [];

    return data.transaction.filter(
      (tx) =>
        !tx.deleted &&
        tx.date >= sinceDate &&
        (tx.incomeAccount === accountId || tx.outcomeAccount === accountId),
    );
  }
}
