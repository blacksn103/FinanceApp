const API_BASE = 'https://api.wise.com';

export interface WiseProfile {
  id: number;
  type: string; // 'PERSONAL' | 'BUSINESS'
  firstName?: string;
  lastName?: string;
  businessName?: string;
  fullName?: string;
}

export interface WiseBalance {
  id: number;
  currency: string;
  amount: { value: number; currency: string };
  type: string;
}

export interface WiseTransaction {
  type: string; // 'DEBIT' | 'CREDIT'
  date: string; // ISO 8601
  amount: { value: number; currency: string };
  totalFees: { value: number; currency: string };
  details: {
    type: string; // 'TRANSFER', 'CONVERSION', 'CARD', 'DEPOSIT', etc.
    description: string;
    recipient?: { name: string; bankAccount?: string };
    senderName?: string;
    paymentReference?: string;
    sourceAmount?: { value: number; currency: string };
    targetAmount?: { value: number; currency: string };
  };
  runningBalance: { value: number; currency: string };
  referenceNumber: string;
}

export class WiseClient {
  private token: string;

  constructor(token: string) {
    this.token = token;
  }

  private get headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.token}`,
      Accept: 'application/json',
    };
  }

  async getProfiles(): Promise<WiseProfile[]> {
    const res = await fetch(`${API_BASE}/v2/profiles`, { headers: this.headers });
    if (!res.ok) throw new Error(`Wise API error: ${res.status}`);
    return res.json();
  }

  async getBalances(profileId: number): Promise<WiseBalance[]> {
    const res = await fetch(`${API_BASE}/v4/profiles/${profileId}/balances?types=STANDARD`, {
      headers: this.headers,
    });
    if (!res.ok) throw new Error(`Wise API error: ${res.status}`);
    return res.json();
  }

  /**
   * Fetch statement transactions for a balance.
   * Max interval is 469 days. We split into 90-day chunks.
   * Note: Personal profiles in EU require SCA (will return 403).
   */
  async getTransactions(
    profileId: number,
    balanceId: number,
    currency: string,
    startDate: string,
  ): Promise<WiseTransaction[]> {
    const all: WiseTransaction[] = [];
    const start = new Date(startDate + 'T00:00:00.000Z');
    const now = new Date();

    // Split into 90-day chunks
    let chunkStart = start;
    while (chunkStart < now) {
      const chunkEnd = new Date(Math.min(chunkStart.getTime() + 90 * 24 * 60 * 60 * 1000, now.getTime()));

      const url = `${API_BASE}/v1/profiles/${profileId}/balance-statements/${balanceId}/statement.json?currency=${currency}&intervalStart=${chunkStart.toISOString()}&intervalEnd=${chunkEnd.toISOString()}&type=COMPACT`;

      const res = await fetch(url, { headers: this.headers });

      if (res.status === 403) {
        // SCA required (personal EU accounts) — skip
        const scaHeader = res.headers.get('x-2fa-approval-result');
        if (scaHeader === 'REJECTED') {
          throw new Error('SCA required — personal EU Wise accounts cannot be synced via API');
        }
        throw new Error(`Wise API 403: ${await res.text()}`);
      }

      if (!res.ok) {
        throw new Error(`Wise API error: ${res.status} - ${await res.text()}`);
      }

      const data = await res.json();
      const txns: WiseTransaction[] = data.transactions || [];
      all.push(...txns);

      chunkStart = chunkEnd;
      // Rate limit cooldown
      if (chunkStart < now) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    console.log(`[Wise] Fetched ${all.length} transactions for balance ${balanceId} (${currency})`);
    return all;
  }
}
