const API_BASE = 'https://api.airwallex.com/api/v1';

export interface AirwallexTransaction {
  id: string;
  batch_id: string | null;
  source_id: string;
  funding_source_id: string | null;
  source_type: string;
  transaction_type: string;
  currency: string;
  amount: number;
  client_rate: number | null;
  currency_pair: string | null;
  net: number;
  fee: number;
  estimated_settled_at: string | null;
  settled_at: string | null;
  description: string | null;
  status: string;
  created_at: string;
}

interface AirwallexResponse {
  has_more: boolean;
  items: AirwallexTransaction[];
}

export class AirwallexClient {
  private apiKey: string;
  private clientId: string;
  private accountId?: string;
  private cachedToken: string | null = null;
  private tokenExpiresAt: number | null = null;

  constructor(apiKey: string, clientId: string, accountId?: string) {
    this.apiKey = apiKey;
    this.clientId = clientId;
    this.accountId = accountId;
  }

  private async getAccessToken(): Promise<string> {
    if (this.cachedToken && this.tokenExpiresAt && Date.now() < this.tokenExpiresAt) {
      return this.cachedToken;
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-api-key': this.apiKey,
      'x-client-id': this.clientId,
    };

    if (this.accountId) {
      headers['x-login-as'] = this.accountId;
    }

    const res = await fetch(`${API_BASE}/authentication/login`, {
      method: 'POST',
      headers,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Airwallex auth failed: ${res.status} - ${errText}`);
    }

    const data = (await res.json()) as { token: string; expires_at: string };

    this.cachedToken = data.token;
    this.tokenExpiresAt = new Date(data.expires_at).getTime() - 60000; // 1min safety margin

    return data.token;
  }

  async getFinancialTransactions(
    currency: string,
    fromDate: string,
    pageSize = 200,
  ): Promise<AirwallexTransaction[]> {
    const all: AirwallexTransaction[] = [];
    let pageNum = 0;
    let hasMore = true;

    while (hasMore) {
      const token = await this.getAccessToken();

      const url = new URL(`${API_BASE}/financial_transactions`);
      url.searchParams.set('currency', currency);
      url.searchParams.set('from_created_at', fromDate);
      url.searchParams.set('page_num', pageNum.toString());
      url.searchParams.set('page_size', pageSize.toString());

      const res = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Airwallex API error: ${res.status} - ${errText}`);
      }

      const data = (await res.json()) as AirwallexResponse;
      all.push(...data.items);
      hasMore = data.has_more;
      pageNum++;

      if (hasMore) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    return all;
  }
}

/**
 * Extract payee name from Airwallex description.
 * "FROM EPIC GROWTH LLC CONTRACTOR:AGE" → "EPIC GROWTH LLC"
 * "TO JOHN DOE" → "JOHN DOE"
 */
export function extractPayeeName(description: string | null, transactionType: string): string | null {
  if (!description) return null;

  const fromMatch = description.match(/^FROM\s+(.+?)(?:\s+CONTRACTOR|$)/i);
  if (fromMatch) return fromMatch[1].trim();

  const toMatch = description.match(/^TO\s+(.+)/i);
  if (toMatch) return toMatch[1].trim();

  if (description.length <= 50) return description;

  return null;
}
